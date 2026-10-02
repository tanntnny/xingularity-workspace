import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { McpServer } from '@modelcontextprotocol/server'
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { z } from 'zod'
import { XWorkspaceBindingStore } from '../cli/xWorkspaceBinding'
import { XWorkspaceError } from '../cli/xWorkspaceErrors'
import { WorkspaceService, type WorkspaceOperationInput } from '../main/workspaceService'
import { createPlan, applyPlan } from '../main/workspacePlans'
import { assertSafeRelativePath } from '../shared/pathSafety'

export interface WorkspaceMcpOptions {
  configDir?: string
  allowWrites?: boolean
  expectedVaultId?: string
  now?: () => Date
}

const pageSchema = {
  limit: z.number().int().min(1).max(100).default(20),
  offset: z.number().int().min(0).default(0),
  maxChars: z.number().int().min(1000).max(200000).default(24000)
}
const idSchema = z.string().min(1).max(512)
const operations = [
  'note.create', 'note.update', 'note.append', 'note.delete',
  'project.create', 'project.update', 'project.archive', 'project.delete',
  'project.task.create', 'project.task.update', 'project.task.delete',
  'project.milestone.create', 'project.milestone.update', 'project.milestone.delete',
  'project.update.create', 'project.update.update', 'project.update.delete',
  'project.meeting.create', 'project.meeting.update', 'project.meeting.delete',
  'resource.create', 'resource.update', 'resource.delete', 'resource.link', 'resource.relate', 'resource.refresh'
] as const

function validateMutation(operation: string, input: Record<string, unknown>): void {
  const requireString = (key: string) => {
    if (typeof input[key] !== 'string' || !(input[key] as string).trim()) throw new XWorkspaceError('invalid-input', `${key} is required`)
  }
  for (const key of ['path', 'name', 'title', 'markdown', 'projectId', 'taskId', 'milestoneId', 'updateId', 'meetingId', 'resourceId', 'canonicalUri', 'description', 'date', 'endDate', 'time', 'endTime', 'status', 'state', 'type', 'outcome', 'fromId', 'toId', 'linkedTasks']) {
    if (input[key] !== undefined && input[key] !== null && typeof input[key] !== 'string') throw new XWorkspaceError('invalid-input', `${key} must be a string`)
  }
  for (const key of ['tags', 'dependencyIds', 'projectIds']) {
    if (input[key] !== undefined && (!Array.isArray(input[key]) || !(input[key] as unknown[]).every((item) => typeof item === 'string'))) throw new XWorkspaceError('invalid-input', `${key} must be an array of strings`)
  }
  if (operation === 'project.task.create' || operation.startsWith('project.milestone.') && !operation.endsWith('.delete')) requireString('title')
  if (operation.startsWith('note.') && operation !== 'note.create') requireString('path')
  if (['note.update', 'note.append'].includes(operation) && typeof input.markdown !== 'string') throw new XWorkspaceError('invalid-input', 'markdown is required')
  if (operation.startsWith('project.update.') && !operation.endsWith('.delete')) { requireString('status'); if (typeof input.markdown !== 'string') throw new XWorkspaceError('invalid-input', 'markdown is required') }
  if (operation.startsWith('project.meeting.') && !operation.endsWith('.delete')) { requireString('type'); requireString('outcome'); if (typeof input.markdown !== 'string') throw new XWorkspaceError('invalid-input', 'markdown is required') }
}

async function mutationBefore(active: WorkspaceService, operation: string, input: Record<string, unknown>): Promise<unknown> {
  if (operation.endsWith('.create')) return null
  if (operation.startsWith('note.')) return active.readNote(String(input.path))
  if (operation.startsWith('project.task.')) return active.getTask(String(input.taskId))
  if (operation.startsWith('project.milestone.')) return active.getProjectMilestone(String(input.projectId), String(input.milestoneId))
  if (operation.startsWith('project.update.')) return active.getProjectUpdate(String(input.projectId), String(input.updateId))
  if (operation.startsWith('project.meeting.')) return active.getProjectMeeting(String(input.projectId), String(input.meetingId))
  if (operation.startsWith('project.')) return active.getProject(String(input.projectId))
  if (operation.startsWith('resource.') && input.resourceId) return active.getResource(String(input.resourceId))
  return null
}

export function safeMcpValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(safeMcpValue)
  if (!value || typeof value !== 'object') return value
  const result: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) {
    if (/^(credentials?|settings|locators?|attendees|syncCursor|messages|transcript|script|bindingPath)$/i.test(key)) continue
    if (typeof item === 'string' && /^(uri|url|canonicalUri)$/i.test(key)) {
      try {
        const url = new URL(item)
        if (!['https:', 'http:'].includes(url.protocol)) { result[key] = '[private locator]'; continue }
        url.username = ''; url.password = ''; url.search = ''; url.hash = ''
        result[key] = url.toString()
      } catch { result[key] = '[private locator]' }
    } else result[key] = safeMcpValue(item)
  }
  return result
}

type StorageScope = 'all' | 'notes' | 'projects' | 'tasks' | 'resources' | 'managed'

function storageScope(toolName: string, params: Record<string, unknown>, notePath?: string): StorageScope {
  if (toolName === 'x_workspace_context' || toolName === 'x_workspace_search') return 'managed'
  if (toolName === 'x_workspace_note_read' && notePath) return 'notes'
  if (toolName === 'x_workspace_note_list') return 'notes'
  if (toolName.startsWith('x_workspace_task_')) return 'tasks'
  if (toolName.startsWith('x_workspace_project_') || /^x_workspace_(milestone|update|meeting)_/.test(toolName)) return 'projects'
  if (toolName.startsWith('x_workspace_resource_')) return 'resources'
  if (toolName === 'x_workspace_mutation_preview') {
    const operation = String(params.operation ?? '')
    if (operation.startsWith('note.')) return 'notes'
    if (operation.startsWith('project.task.')) return 'tasks'
    if (operation.startsWith('project.')) return 'projects'
    if (operation.startsWith('resource.')) return 'resources'
  }
  return 'all'
}

async function assertSafeStorage(root: string, scope: StorageScope, notePath?: string): Promise<void> {
  const realRoot = await fs.realpath(root)
  const check = async (target: string): Promise<void> => {
    const real = await fs.realpath(target).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    if (real && real !== realRoot && !real.startsWith(realRoot + path.sep)) {
      const relative = path.relative(root, target).split(path.sep).join('/')
      throw new XWorkspaceError('unsafe-path', `Vault path "${relative}" resolves outside the bound vault. Keep this storage inside the vault or remove the external link.`)
    }
  }
  const directories = scope === 'all' ? ['projects', 'tasks', 'resources'] : scope === 'managed' ? [] : scope === 'projects' ? ['projects', 'tasks'] : [scope]
  for (const dir of directories.filter((item) => item !== 'notes')) {
    const target = path.join(root, dir)
    await check(target)
    for (const entry of await fs.readdir(target).catch(() => [] as string[])) await check(path.join(target, entry))
  }
  if (scope === 'managed') return
  const notebooks = path.join(root, 'notebooks')
  if (scope === 'all' || scope === 'notes') await check(notebooks)
  if (notePath) {
    const relative = assertSafeRelativePath(notePath)
    let current = notebooks
    for (const part of relative.split('/')) { current = path.join(current, part); await check(current) }
    return
  }
  if (scope !== 'all' && scope !== 'notes') return
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const target = path.join(dir, entry.name)
      await check(target)
      // Never follow symbolic directories while listing notes.
      if (entry.isDirectory()) await walk(target)
    }
  }
  await walk(notebooks)
}

export function createWorkspaceMcp(options: WorkspaceMcpOptions = {}): McpServer {
  const server = new McpServer({ name: 'xingular-workspace', version: '1.0.0' }, {
    instructions: 'Xingular Workspace is the user’s personal tasks, projects, notes, and planning vault, separate from the repository. Search and retrieve it when asked about personal work. Cite returned sources. Preview changes before applying; a preview token validates a proposal and is not user approval.'
  })
  const store = new XWorkspaceBindingStore(options)
  let pinnedVault = options.expectedVaultId
  const sessionTokens = new Set<string>()

  async function service(scope: StorageScope, notePath?: string): Promise<{ service: WorkspaceService; vaultId: string }> {
    const binding = await store.require()
    pinnedVault ??= binding.vaultId
    if (binding.vaultId !== pinnedVault) throw new XWorkspaceError('vault-binding-changed', 'The bound vault changed. Reconnect explicitly.')
    await assertSafeStorage(binding.rootPath, scope, notePath)
    return { service: new WorkspaceService({ rootPath: binding.rootPath, now: options.now }), vaultId: binding.vaultId }
  }

  async function output(data: unknown, vaultId: string, maxChars = 24000, sourceKind = 'context') {
    const safe = safeMcpValue(data)
    const raw = JSON.stringify(safe)
    const revision = createHash('sha256').update(raw).digest('hex')
    const sources: Record<string, unknown>[] = []
    const records = Array.isArray(safe) ? safe : safe && typeof safe === 'object'
      ? [...(Array.isArray((safe as Record<string, unknown>).records) ? (safe as { records: unknown[] }).records : []), ...(['notes', 'projects', 'tasks', 'resources'].flatMap((key) => {
          const items = (safe as Record<string, unknown>)[key]
          return Array.isArray(items) ? items.map((item) => ({ ...item, sourceKind: key })) : []
        })), ...('id' in safe || 'path' in safe ? [safe] : [])] : []
    for (const record of records) {
      if (!record || typeof record !== 'object') continue
      const item = record as Record<string, unknown>
      const id = String(item.id ?? item.path ?? item.relPath ?? '')
      if (!id) continue
      sources.push({ id, title: String(item.title ?? item.name ?? id), path: item.path ?? null,
        uri: `x-workspace://${vaultId}/${String(item.sourceKind ?? sourceKind)}/${encodeURIComponent(id)}`,
        revision: createHash('sha256').update(JSON.stringify(item)).digest('hex'),
        excerpt: String(item.excerpt ?? item.description ?? item.content ?? '').slice(0, 2000) })
    }
    const truncated = raw.length > maxChars || Boolean((safe as { budget?: { truncated?: boolean } } | null)?.budget?.truncated)
    const envelope = { ok: true, vaultId, retrievedAt: (options.now?.() ?? new Date()).toISOString(), revision,
      data: truncated ? { excerpt: raw.slice(0, maxChars), message: 'Result exceeded maxChars. Narrow the query or page the list.' } : safe,
      sources: sources.slice(0, 100), truncated }
    while (JSON.stringify(envelope).length > maxChars && envelope.sources.length) { envelope.sources.pop(); envelope.truncated = true }
    if (JSON.stringify(envelope).length > maxChars) {
      envelope.truncated = true
      const metadataSize = JSON.stringify({ ...envelope, data: null }).length + 160
      envelope.data = { excerpt: raw.slice(0, Math.max(0, maxChars - metadataSize)), message: 'Result exceeded maxChars. Narrow the query or page the list.' }
      while (JSON.stringify(envelope).length > maxChars && envelope.data && typeof envelope.data === 'object' && 'excerpt' in envelope.data && typeof envelope.data.excerpt === 'string') envelope.data.excerpt = envelope.data.excerpt.slice(0, Math.max(0, envelope.data.excerpt.length - 200))
    }
    return { content: [{ type: 'text' as const, text: JSON.stringify(envelope) }], structuredContent: envelope }
  }

  function tool<S extends z.ZodRawShape>(name: string, description: string, shape: S,
    handler: (input: z.infer<z.ZodObject<S>>, active: WorkspaceService, vaultId: string) => Promise<unknown>, readOnly = true) {
    server.registerTool(name, { description, inputSchema: z.object(shape), annotations: { readOnlyHint: readOnly, destructiveHint: !readOnly } }, async (input) => {
      try {
        const params = input as Record<string, unknown>
        const nested = params.input as Record<string, unknown> | undefined
        const notePath = typeof params.path === 'string' ? params.path : typeof nested?.path === 'string' ? nested.path : undefined
        const { service: active, vaultId } = await service(storageScope(name, { ...params, ...(nested ?? {}) }, notePath), notePath)
        return await output(await handler(input, active, vaultId), vaultId, Number(params.maxChars ?? 24000), name.replace('x_workspace_', ''))
      } catch (error) {
        const result = { ok: false, error: { code: error instanceof XWorkspaceError ? error.code : 'workspace-error', message: error instanceof Error ? error.message : String(error) } }
        return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify(result) }], structuredContent: result }
      }
    })
  }

  tool('x_workspace_status', 'Check the bound personal vault and record counts.', {}, async (_, active) => active.status())
  tool('x_workspace_context', 'Retrieve bounded personal workspace context, including tasks, calendar and planning.', {
    query: z.string().max(200).optional(), project: idSchema.optional(), ...pageSchema
  }, async ({ query, project, limit, maxChars }, active) => active.context({ query, project, limit, maxChars }))
  tool('x_workspace_search', 'Search personal notes, projects, and tasks.', { query: z.string().min(1).max(200), ...pageSchema }, async ({ query, limit }, active) => active.search(query, { limit }))
  const page = (records: unknown[], limit: number, offset: number) => ({ records: records.slice(offset, offset + limit), total: records.length, nextOffset: offset + limit < records.length ? offset + limit : null })
  tool('x_workspace_note_list', 'List personal notes.', pageSchema, async ({ limit, offset }, active) => page(await active.listNotes(), limit, offset))
  tool('x_workspace_note_read', 'Read one Markdown note and its revision.', { path: idSchema, ...pageSchema }, async ({ path: note }, active) => active.readNote(note))
  tool('x_workspace_project_list', 'List personal projects.', pageSchema, async ({ limit, offset }, active) => page(await active.listProjects(), limit, offset))
  tool('x_workspace_project_get', 'Read a personal project.', { id: idSchema, ...pageSchema }, async ({ id }, active) => active.getProject(id))
  tool('x_workspace_task_list', 'List personal tasks, optionally filtered by project and status.', { projectId: idSchema.optional(), status: z.string().optional(), ...pageSchema }, async ({ projectId, status, limit, offset }, active) => page((await active.listTasks(projectId)).filter((task) => !status || task.status === status), limit, offset))
  tool('x_workspace_task_get', 'Read a personal task.', { id: idSchema, ...pageSchema }, async ({ id }, active) => active.getTask(id))
  for (const kind of ['milestone', 'update', 'meeting'] as const) {
    tool(`x_workspace_${kind}_list`, `List project ${kind} records.`, { projectId: idSchema, ...pageSchema }, async ({ projectId, limit, offset }, active) => {
      const values = kind === 'milestone' ? await active.listProjectMilestones(projectId) : kind === 'update' ? await active.listProjectUpdates(projectId) : await active.listProjectMeetings(projectId)
      return page(values, limit, offset)
    })
    tool(`x_workspace_${kind}_get`, `Read a project ${kind}.`, { projectId: idSchema, id: idSchema, ...pageSchema }, async ({ projectId, id }, active) => kind === 'milestone' ? active.getProjectMilestone(projectId, id) : kind === 'update' ? active.getProjectUpdate(projectId, id) : active.getProjectMeeting(projectId, id))
  }
  tool('x_workspace_resource_list', 'List safe resource metadata.', pageSchema, async ({ limit, offset }, active) => page((await active.listResources()).resources, limit, offset))
  tool('x_workspace_resource_get', 'Read safe resource metadata.', { id: idSchema, ...pageSchema }, async ({ id }, active) => active.getResource(id))
  tool('x_workspace_resource_preview', 'Preview resource metadata without fetching external content.', { id: idSchema, ...pageSchema }, async ({ id }, active) => active.resourcePreview(id, false))
  if (options.allowWrites) {
    tool('x_workspace_mutation_preview', 'Propose a workspace change. Does not change canonical records. Requires human approval before apply.', { operation: z.enum(operations), input: z.record(z.string(), z.unknown()) }, async ({ operation, input }, active) => {
      validateMutation(operation, input)
      const before = await mutationBefore(active, operation, input)
      const binding = await store.require()
      const proposal = await createPlan(operation as WorkspaceOperationInput['operation'], input, active, store, binding) as { approvalToken: string }
      sessionTokens.add(proposal.approvalToken)
      return { ...proposal, before, proposedInput: input, recovery: operation.endsWith('.delete') ? 'Deleted records are retained by the workspace transaction recovery.' : undefined }
    }, false)
    tool('x_workspace_mutation_apply', 'Apply an exact preview after the client obtains human approval. Tokens are single-use and expire after five minutes.', { approvalToken: idSchema }, async ({ approvalToken }) => {
      if (!sessionTokens.delete(approvalToken)) throw new XWorkspaceError('plan-invalid', 'Preview does not belong to this MCP session or was already used')
      return applyPlan(approvalToken, store, options)
    }, false)
  }
  return server
}

export async function serveWorkspaceMcp(options: WorkspaceMcpOptions = {}): Promise<void> {
  const server = createWorkspaceMcp(options)
  await server.connect(new StdioServerTransport())
  process.stdin.once('end', () => void server.close())
}
