import { createHash } from 'node:crypto'
import { McpServer } from '@modelcontextprotocol/server'
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { z } from 'zod'
import {
  CoreError,
  FILE_OPERATION_NAMES,
  OPERATION_NAMES_WITH_ALIASES,
  WorkspaceCore,
  isCoreError,
  isFileOperation,
  resolveOperationName
} from '../core'
import { formatFileRef } from '../shared/workspaceFiles'
import { resolveStoreHome } from '../core/home'
import { page, readContext, readStatus } from '../core/readModel'

export interface WorkspaceMcpOptions {
  core: WorkspaceCore
  allowWrites?: boolean
  /** Refuse to serve a store other than the one the client first connected to. */
  expectedStoreId?: string
}

const pageSchema = {
  limit: z.number().int().min(1).max(100).default(20),
  offset: z.number().int().min(0).default(0),
  maxChars: z.number().int().min(1000).max(200000).default(24000)
}
const idSchema = z.string().min(1).max(512)

/** Drops fields an agent has no business reading and reduces links to plain web URLs. */
export function safeMcpValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(safeMcpValue)
  if (!value || typeof value !== 'object') return value
  const result: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) {
    if (/^(credentials?|settings|locators?|bindingPath)$/i.test(key)) continue
    if (typeof item === 'string' && /^(uri|url|canonicalUri)$/i.test(key)) {
      try {
        const url = new URL(item)
        if (!['https:', 'http:'].includes(url.protocol)) {
          result[key] = '[private locator]'
          continue
        }
        url.username = ''
        url.password = ''
        url.search = ''
        url.hash = ''
        result[key] = url.toString()
      } catch {
        result[key] = '[private locator]'
      }
    } else {
      result[key] = safeMcpValue(item)
    }
  }
  return result
}

type SourceKind =
  | 'project'
  | 'task'
  | 'milestone'
  | 'update'
  | 'resource'
  | 'folder'
  | 'note'
  | 'context'

function sourcesOf(data: unknown, storeId: string, kind: SourceKind): Record<string, unknown>[] {
  const records: Array<{ item: Record<string, unknown>; kind: string }> = []
  const push = (value: unknown, as: string): void => {
    if (value && typeof value === 'object')
      records.push({ item: value as Record<string, unknown>, kind: as })
  }
  if (Array.isArray(data)) data.forEach((item) => push(item, kind))
  else if (data && typeof data === 'object') {
    const object = data as Record<string, unknown>
    if (Array.isArray(object.records)) object.records.forEach((item) => push(item, kind))
    for (const [key, as] of [
      ['projects', 'project'],
      ['tasks', 'task'],
      ['resources', 'resource']
    ] as const) {
      if (Array.isArray(object[key])) (object[key] as unknown[]).forEach((item) => push(item, as))
    }
    if ('id' in object) push(object, kind)
  }
  const sources: Record<string, unknown>[] = []
  for (const { item, kind: recordKind } of records) {
    const id = String(item.id ?? '')
    if (!id) continue
    const entity = typeof item.entity === 'string' ? item.entity : recordKind
    sources.push({
      id,
      title: String(item.title ?? item.name ?? id),
      uri: `x-workspace://${storeId}/${entity}/${encodeURIComponent(id)}`,
      revision: createHash('sha256').update(JSON.stringify(item)).digest('hex'),
      excerpt: String(item.excerpt ?? item.snippet ?? item.description ?? '').slice(0, 2000)
    })
  }
  return sources.slice(0, 100)
}

/** The record an operation is about to change, so a reviewer can see before and after. */
function currentRecord(
  core: WorkspaceCore,
  operation: string,
  input: Record<string, unknown>
): unknown {
  if (isFileOperation(operation)) {
    if (operation === 'file.create' || operation === 'file.move') return null
    try {
      const file = core.files.read(String(input.folderId), String(input.relPath))
      return { ...file, id: formatFileRef(file) }
    } catch (error) {
      if (!isCoreError(error)) throw error
      return null
    }
  }
  const name = resolveOperationName(operation)
  if (!name || name.endsWith('.create')) return null
  const { store } = core
  const id = (key: string): string => String(input[key])
  try {
    if (name.startsWith('task.')) return store.getTask(id('taskId'))
    if (name.startsWith('milestone.') && input.milestoneId)
      return store.getMilestone(id('milestoneId')).milestone
    if (name.startsWith('update.') && input.updateId) return store.getUpdate(id('updateId'))
    if (
      name.startsWith('project.') ||
      name.startsWith('milestone.') ||
      name.startsWith('update.')
    ) {
      return store.getProject(id('projectId'))
    }
    if (name.startsWith('resource.') && input.resourceId) return store.getResource(id('resourceId'))
    if (name.startsWith('view.')) return store.getView(id('viewId'))
    if (name.startsWith('folder.') && input.folderId) return store.getFolder(id('folderId'))
  } catch (error) {
    if (!isCoreError(error)) throw error
  }
  return null
}

export function createWorkspaceMcp(options: WorkspaceMcpOptions): McpServer {
  const { core } = options
  const server = new McpServer(
    { name: 'xingular-workspace', version: '2.0.0' },
    {
      instructions:
        'Xingular Workspace holds the user’s personal projects, milestones, tasks and resources, plus the markdown notes and drawings in the folders they added to the Workspace page, separate from any repository. Search and retrieve it when asked about personal work. Cite returned sources. Preview changes before applying; a preview token validates a proposal and is not user approval.'
    }
  )
  const sessionTokens = new Set<string>()

  type ToolOutput = {
    content: Array<{ type: 'text'; text: string }>
    structuredContent: Record<string, unknown>
  }

  /** Builds the envelope and keeps the whole of it, not just the data, within maxChars. */
  function output(data: unknown, kind: SourceKind, maxChars: number): ToolOutput {
    const storeId = core.store.storeId
    const safe = safeMcpValue(data)
    const raw = JSON.stringify(safe)
    const envelope: Record<string, unknown> & { sources: Record<string, unknown>[] } = {
      ok: true,
      vaultId: storeId,
      retrievedAt: core.ctx.now().toISOString(),
      revision: createHash('sha256').update(raw).digest('hex'),
      data: safe,
      sources: sourcesOf(safe, storeId, kind),
      truncated: false
    }
    const size = (): number => JSON.stringify(envelope).length
    if (size() > maxChars) {
      envelope.truncated = true
      while (size() > maxChars && envelope.sources.length) envelope.sources.pop()
    }
    if (size() > maxChars) {
      const message = 'Result exceeded maxChars. Narrow the query or page the list.'
      let keep = Math.max(0, maxChars - size() + raw.length)
      do {
        envelope.data = { excerpt: raw.slice(0, keep), message }
        keep = Math.max(0, keep - Math.max(50, size() - maxChars))
      } while (size() > maxChars && keep > 0)
    }
    return {
      content: [{ type: 'text', text: JSON.stringify(envelope) }],
      structuredContent: envelope
    }
  }

  function tool<S extends z.ZodRawShape>(
    name: string,
    description: string,
    shape: S,
    kind: SourceKind,
    handler: (input: z.infer<z.ZodObject<S>>) => unknown,
    readOnly = true
  ): void {
    server.registerTool(
      name,
      {
        description,
        inputSchema: z.object(shape),
        annotations: { readOnlyHint: readOnly, destructiveHint: !readOnly }
      },
      async (input) => {
        try {
          if (options.expectedStoreId && core.store.storeId !== options.expectedStoreId) {
            throw new CoreError('conflict', 'The workspace store changed. Reconnect explicitly.')
          }
          const params = input as Record<string, unknown>
          return output(await handler(input), kind, Number(params.maxChars ?? 24000))
        } catch (error) {
          const result = {
            ok: false,
            error: {
              code: isCoreError(error) ? error.code : 'workspace-error',
              message: error instanceof Error ? error.message : String(error)
            }
          }
          return {
            isError: true,
            content: [{ type: 'text' as const, text: JSON.stringify(result) }],
            structuredContent: result
          }
        }
      }
    )
  }

  tool('x_workspace_status', 'Check the workspace store and record counts.', {}, 'context', () =>
    readStatus(core)
  )
  tool(
    'x_workspace_context',
    'Retrieve a bounded snapshot of active projects and open tasks, optionally with search hits.',
    { query: z.string().max(200).optional(), project: idSchema.optional(), ...pageSchema },
    'context',
    ({ query, project, limit }) => readContext(core, { query, project, limit })
  )
  tool(
    'x_workspace_search',
    'Search projects, milestones, updates, tasks, resources and notes.',
    { query: z.string().min(1).max(200), ...pageSchema },
    'context',
    ({ query, limit }) => {
      core.files.indexAll()
      return core.store.search(query, limit)
    }
  )
  tool('x_workspace_project_list', 'List projects.', pageSchema, 'project', ({ limit, offset }) =>
    page(core.store.listProjects(), limit, offset)
  )
  tool(
    'x_workspace_project_get',
    'Read a project with its milestones, updates and resources.',
    { id: idSchema, ...pageSchema },
    'project',
    ({ id }) => core.store.getProject(id)
  )
  tool(
    'x_workspace_task_list',
    'List tasks, optionally filtered by project and status.',
    { projectId: idSchema.optional(), status: z.string().optional(), ...pageSchema },
    'task',
    ({ projectId, status, limit, offset }) =>
      page(core.store.listTasks({ projectId, status }), limit, offset)
  )
  tool('x_workspace_task_get', 'Read a task.', { id: idSchema, ...pageSchema }, 'task', ({ id }) =>
    core.store.getTask(id)
  )
  tool(
    'x_workspace_milestone_list',
    'List the milestones of a project.',
    { projectId: idSchema, ...pageSchema },
    'milestone',
    ({ projectId, limit, offset }) => page(core.store.listMilestones(projectId), limit, offset)
  )
  tool(
    'x_workspace_milestone_get',
    'Read a milestone.',
    { projectId: idSchema, id: idSchema, ...pageSchema },
    'milestone',
    ({ id }) => core.store.getMilestone(id).milestone
  )
  tool(
    'x_workspace_update_list',
    'List the status updates of a project.',
    { projectId: idSchema, ...pageSchema },
    'update',
    ({ projectId, limit, offset }) => page(core.store.listUpdates(projectId), limit, offset)
  )
  tool(
    'x_workspace_update_get',
    'Read a status update.',
    { projectId: idSchema, id: idSchema, ...pageSchema },
    'update',
    ({ id }) => core.store.getUpdate(id)
  )
  tool(
    'x_workspace_resource_list',
    'List resource metadata.',
    pageSchema,
    'resource',
    ({ limit, offset }) => page(core.store.listResources(), limit, offset)
  )
  tool(
    'x_workspace_resource_get',
    'Read resource metadata.',
    { id: idSchema, ...pageSchema },
    'resource',
    ({ id }) => core.store.getResource(id)
  )

  tool(
    'x_workspace_folder_list',
    'List the folders of markdown notes and drawings on the Workspace page.',
    pageSchema,
    'folder',
    ({ limit, offset }) => page(core.files.listFolders(), limit, offset)
  )
  tool(
    'x_workspace_note_list',
    'List notes with titles, tags and links, optionally in one folder or with one tag.',
    { folderId: idSchema.optional(), tag: z.string().max(100).optional(), ...pageSchema },
    'note',
    ({ folderId, tag, limit, offset }) => {
      if (folderId) core.files.indexFolder(folderId)
      else core.files.indexAll()
      const wanted = tag?.toLowerCase()
      const notes = core.files
        .notes(folderId)
        .filter((note) => !wanted || note.tags.includes(wanted))
        .map((note) => ({ id: formatFileRef(note), ...note }))
      return page(notes, limit, offset)
    }
  )
  tool(
    'x_workspace_note_tree',
    'Show the subfolders, notes and drawings in a folder.',
    { folderId: idSchema, ...pageSchema },
    'folder',
    ({ folderId }) => core.files.tree(folderId)
  )
  tool(
    'x_workspace_note_get',
    'Read a note or drawing. The revision guards a later file.write against overwriting edits.',
    { folderId: idSchema, relPath: z.string().min(1).max(2000), ...pageSchema },
    'note',
    ({ folderId, relPath }) => {
      const file = core.files.read(folderId, relPath)
      return {
        id: formatFileRef(file),
        title: relPath,
        ...file,
        backlinks: core.files.backlinks(folderId, relPath).map((note) => note.relPath)
      }
    }
  )

  if (options.allowWrites) {
    tool(
      'x_workspace_mutation_preview',
      'Propose a workspace change. Does not change any record. Requires human approval before apply.',
      {
        operation: z.enum([...OPERATION_NAMES_WITH_ALIASES, ...FILE_OPERATION_NAMES]),
        input: z.record(z.string(), z.unknown())
      },
      'context',
      ({ operation, input }) => {
        const before = currentRecord(core, operation, input)
        const plan = core.plan(operation, input, 'mcp')
        sessionTokens.add(plan.approvalToken)
        return { ...plan, before, proposedInput: input }
      },
      false
    )
    tool(
      'x_workspace_mutation_apply',
      'Apply an exact preview after the client obtains human approval. Tokens are single-use and expire after five minutes.',
      { approvalToken: idSchema },
      'context',
      ({ approvalToken }) => {
        if (!sessionTokens.delete(approvalToken)) {
          throw new CoreError(
            'plan-invalid',
            'Preview does not belong to this MCP session or was already used'
          )
        }
        const outcome = core.applyPlan(approvalToken, 'mcp')
        return {
          kind: 'commit',
          operation: outcome.operation,
          result: outcome.result,
          changes: outcome.changes
        }
      },
      false
    )
  }
  return server
}

function flagValue(argv: string[], ...names: string[]): string | undefined {
  for (const name of names) {
    const index = argv.indexOf(name)
    if (index >= 0 && argv[index + 1]) return argv[index + 1]
  }
  return undefined
}

/** Serves the workspace over stdio. `argv` is everything after `xworkspace mcp`. */
export async function serveWorkspaceMcp(argv: string[] = []): Promise<void> {
  const home =
    flagValue(argv, '--home') ?? resolveStoreHome({ development: argv.includes('--dev') })
  const core = WorkspaceCore.open({ home, actor: 'mcp' })
  const server = createWorkspaceMcp({
    core,
    allowWrites: argv.includes('--allow-writes'),
    expectedStoreId: flagValue(argv, '--expected-store-id', '--expected-vault-id')
  })
  await server.connect(new StdioServerTransport())
  process.stdin.once('end', () => {
    void server.close()
    core.close()
  })
}
