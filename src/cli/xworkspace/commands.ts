import fs from 'node:fs'
import path from 'node:path'
import {
  type WorkspaceCore,
  CoreError,
  type OperationName,
  WorkspaceFolderTransport,
  WorkspaceSyncService,
  generateWorkspaceVaultKey
} from '../../core'
import { installAgentSkill } from '../../core/agentSkill'
import { exportWorkspace } from '../../core/export'
import { hasSampleData, seedSampleData } from '../../core/sampleData'
import { page, readContext, readStatus } from '../../core/readModel'
import { isTaskDone } from '../../shared/taskStatus'
import { type WorkspaceFileRef, parseFileRef } from '../../shared/workspaceFiles'
import { importLegacyVault } from '../../import/legacyVault'
import { type ParsedArgs, flagsToInput, numberFlag, stringFlag } from './args'

export interface CommandContext {
  core: WorkspaceCore
  args: string[]
  flags: ParsedArgs['flags']
  /** Reads piped stdin; only called for --input - . */
  readStdin: () => Promise<string>
}

export interface ReadCommand {
  summary: string
  read: (context: CommandContext) => unknown | Promise<unknown>
}

export interface WriteCommand {
  summary: string
  operation: OperationName
  /** Positional arguments consumed, in order, as these input keys. */
  ids?: string[]
  /** Input that the command itself decides, applied after flags. */
  fixed?: (flags: ParsedArgs['flags']) => Record<string, unknown>
}

export type Command = ReadCommand | WriteCommand

export function isWriteCommand(command: Command): command is WriteCommand {
  return 'operation' in command
}

const paged = (context: CommandContext, records: unknown[]): unknown =>
  page(records, numberFlag(context.flags, 'limit') ?? 50, numberFlag(context.flags, 'offset') ?? 0)

function need(context: CommandContext, index: number, what: string): string {
  const value = context.args[index]
  if (!value) throw new CoreError('invalid-input', `Missing ${what}`)
  return value
}

function needProject(context: CommandContext): string {
  const project = stringFlag(context.flags, 'project')
  if (!project) throw new CoreError('invalid-input', 'Missing --project <id>')
  return project
}

/** Accepts a folder id or, when unambiguous, its name. */
function resolveFolderId(core: WorkspaceCore, value: string): string {
  const folders = core.files.listFolders()
  const byId = folders.find((folder) => folder.id === value)
  if (byId) return byId.id
  const byName = folders.filter((folder) => folder.name.toLowerCase() === value.toLowerCase())
  if (byName.length === 1) return byName[0].id
  if (byName.length > 1) {
    throw new CoreError('invalid-input', `More than one folder is named ${value}; use its id`)
  }
  throw new CoreError('not-found', `Folder not found: ${value}`)
}

/** `<folder>:<path>`, or a bare path with --folder, or a bare path when only one folder exists. */
function needFileRef(context: CommandContext, index: number): WorkspaceFileRef {
  const value = need(context, index, 'file as <folder>:<path>')
  const folderFlag = stringFlag(context.flags, 'folder')
  const parsed = folderFlag ? null : parseFileRef(value)
  if (parsed)
    return { folderId: resolveFolderId(context.core, parsed.folderId), relPath: parsed.relPath }
  if (folderFlag) return { folderId: resolveFolderId(context.core, folderFlag), relPath: value }
  const folders = context.core.files.listFolders()
  if (folders.length === 1) return { folderId: folders[0].id, relPath: value }
  throw new CoreError('invalid-input', 'Name the folder: <folder>:<path> or --folder <id|name>')
}

async function fileContent(
  context: CommandContext,
  required: boolean
): Promise<string | undefined> {
  if (context.flags.has('stdin')) return context.readStdin()
  const file = stringFlag(context.flags, 'from-file')
  if (file) return fs.readFileSync(path.resolve(file), 'utf8')
  const content = context.flags.get('content')
  if (typeof content === 'string') return content
  if (required)
    throw new CoreError('invalid-input', 'Missing --content <text>, --from-file <path> or --stdin')
  return undefined
}

/** Runs a file operation, or previews it with --dry-run. */
function runFile(
  context: CommandContext,
  name: Parameters<WorkspaceCore['files']['run']>[0],
  input: unknown
): unknown {
  if (context.flags.has('dry-run')) {
    const { changes, result } = context.core.files.preview(name, input)
    return { dryRun: true, operation: name, changes, result }
  }
  return context.core.files.run(name, input, 'cli').result
}

export const COMMANDS: Record<string, Command> = {
  status: { summary: 'Counts and store identity', read: ({ core }) => readStatus(core) },
  context: {
    summary: 'Bounded snapshot of active projects and open tasks',
    read: ({ core, flags }) =>
      readContext(core, {
        query: stringFlag(flags, 'query'),
        project: stringFlag(flags, 'project'),
        limit: numberFlag(flags, 'limit')
      })
  },
  search: {
    summary: 'Search projects, tasks, milestones, updates, resources and notes',
    read: (context) => {
      const query = context.args.join(' ').trim() || stringFlag(context.flags, 'query')
      if (!query) throw new CoreError('invalid-input', 'Missing search text')
      context.core.files.indexAll()
      return context.core.store.search(query, numberFlag(context.flags, 'limit') ?? 20)
    }
  },
  changes: {
    summary: 'Recent writes, newest first (--actor app|cli|mcp|import)',
    read: ({ core, flags }) => {
      const actor = stringFlag(flags, 'actor')
      return core.store.recentChanges(
        numberFlag(flags, 'limit') ?? 50,
        actor ? [actor as never] : undefined
      )
    }
  },

  'project list': {
    summary: 'List projects (archived are hidden unless --all)',
    read: (context) =>
      paged(context, context.core.store.listProjects({ includeArchived: context.flags.has('all') }))
  },
  'project get': {
    summary: 'Show one project with milestones, updates and resources',
    read: (context) => context.core.store.getProject(need(context, 0, 'project id'))
  },
  'project create': { summary: 'Create a project', operation: 'project.create' },
  'project edit': {
    summary: 'Change a project',
    operation: 'project.update',
    ids: ['projectId']
  },
  'project archive': {
    summary: 'Archive a project (--restore to reactivate)',
    operation: 'project.archive',
    ids: ['projectId'],
    fixed: (flags) => (flags.has('restore') ? { state: 'active' } : {})
  },
  'project delete': {
    summary: 'Delete a project; --tasks delete|unassign is required',
    operation: 'project.delete',
    ids: ['projectId']
  },

  'milestone list': {
    summary: 'List milestones of a project',
    read: (context) => paged(context, context.core.store.listMilestones(needProject(context)))
  },
  'milestone create': { summary: 'Add a milestone', operation: 'milestone.create' },
  'milestone edit': {
    summary: 'Change a milestone',
    operation: 'milestone.update',
    ids: ['milestoneId']
  },
  'milestone delete': {
    summary: 'Delete a milestone; its tasks stay in the project',
    operation: 'milestone.delete',
    ids: ['milestoneId']
  },
  'milestone reorder': {
    summary: 'Set milestone order: --project <id> --milestone-ids a,b,c',
    operation: 'milestone.reorder'
  },

  'update list': {
    summary: 'List status updates of a project',
    read: (context) => paged(context, context.core.store.listUpdates(needProject(context)))
  },
  'update create': { summary: 'Post a status update', operation: 'update.create' },
  'update edit': { summary: 'Change an update', operation: 'update.update', ids: ['updateId'] },
  'update delete': { summary: 'Delete an update', operation: 'update.delete', ids: ['updateId'] },

  'task list': {
    summary: 'List tasks (--project, --milestone, --status, --open)',
    read: (context) => {
      const { core, flags } = context
      const tasks = core.store
        .listTasks({
          projectId: stringFlag(flags, 'project'),
          milestoneId: stringFlag(flags, 'milestone'),
          status: stringFlag(flags, 'status')
        })
        .filter((task) => !flags.has('open') || !isTaskDone(task))
      return paged(context, tasks)
    }
  },
  'task get': {
    summary: 'Show one task',
    read: (context) => context.core.store.getTask(need(context, 0, 'task id'))
  },
  'task create': { summary: 'Create a task', operation: 'task.create' },
  'task edit': { summary: 'Change a task', operation: 'task.update', ids: ['taskId'] },
  'task done': {
    summary: 'Mark a task completed',
    operation: 'task.update',
    ids: ['taskId'],
    fixed: () => ({ status: 'completed' })
  },
  'task reopen': {
    summary: 'Mark a completed task pending again',
    operation: 'task.update',
    ids: ['taskId'],
    fixed: () => ({ status: 'pending' })
  },
  'task delete': { summary: 'Delete a task', operation: 'task.delete', ids: ['taskId'] },
  'task duplicate': {
    summary: 'Copy a task',
    operation: 'task.duplicate',
    ids: ['taskId']
  },
  'task repeat': {
    summary: 'Make a task repeat: --rrule FREQ=WEEKLY [--horizon 6]; --off to stop',
    operation: 'task.recurrence',
    ids: ['taskId'],
    fixed: (flags) => {
      if (flags.has('off')) return { recurrence: null }
      const rrule = stringFlag(flags, 'rrule')
      if (!rrule) throw new CoreError('invalid-input', 'Missing --rrule (or --off)')
      const horizon = numberFlag(flags, 'horizon')
      const timezone = stringFlag(flags, 'timezone')
      return {
        recurrence: {
          rrule,
          ...(horizon === undefined ? {} : { horizon }),
          ...(timezone ? { timezone } : {})
        }
      }
    }
  },

  'resource list': {
    summary: 'List resources (--project to filter)',
    read: (context) => {
      const project = stringFlag(context.flags, 'project')
      const resources = context.core.store
        .listResources()
        .filter((resource) => !project || resource.projectIds?.includes(project))
      return paged(context, resources)
    }
  },
  'resource get': {
    summary: 'Show one resource',
    read: (context) => context.core.store.getResource(need(context, 0, 'resource id'))
  },
  'resource create': { summary: 'Add a link, file, folder or URL', operation: 'resource.create' },
  'resource edit': {
    summary: 'Change a resource',
    operation: 'resource.update',
    ids: ['resourceId']
  },
  'resource delete': {
    summary: 'Remove a resource',
    operation: 'resource.delete',
    ids: ['resourceId']
  },
  'resource link': {
    summary: 'Set the projects a resource belongs to: --projects a,b',
    operation: 'resource.link',
    ids: ['resourceId']
  },
  'resource relate': { summary: 'Relate two records', operation: 'resource.relate' },

  'view list': {
    summary: 'List saved task views',
    read: ({ core }) => core.store.listViews()
  },
  'view create': {
    summary: 'Save a task view (--kind table|board|calendar)',
    operation: 'view.create'
  },
  'view edit': { summary: 'Change a task view', operation: 'view.update', ids: ['viewId'] },
  'view delete': { summary: 'Delete a task view', operation: 'view.delete', ids: ['viewId'] },

  'folder list': {
    summary: 'List the folders shown on the Workspace page',
    read: ({ core }) => core.files.listFolders()
  },
  'folder add': {
    summary: 'Add a folder to the Workspace page: <path> [--name <name>]',
    read: (context) =>
      context.core.execute(
        'folder.add',
        {
          path: path.resolve(need(context, 0, 'folder path')),
          ...(stringFlag(context.flags, 'name') ? { name: stringFlag(context.flags, 'name') } : {})
        },
        'cli'
      ).result
  },
  'folder rename': {
    summary: 'Rename a folder in the app: <id|name> --name <name>',
    read: (context) => {
      const name = stringFlag(context.flags, 'name')
      if (!name) throw new CoreError('invalid-input', 'Missing --name <name>')
      const folderId = resolveFolderId(context.core, need(context, 0, 'folder'))
      return context.core.execute('folder.rename', { folderId, name }, 'cli').result
    }
  },
  'folder remove': {
    summary: 'Remove a folder from the app; its files stay on disk',
    read: (context) => {
      const folderId = resolveFolderId(context.core, need(context, 0, 'folder'))
      return context.core.execute('folder.remove', { folderId }, 'cli').result
    }
  },

  'note list': {
    summary: 'List notes with titles, tags and links (--folder, --tag)',
    read: (context) => {
      const { core, flags } = context
      const folder = stringFlag(flags, 'folder')
      const folderId = folder ? resolveFolderId(core, folder) : undefined
      if (folderId) core.files.indexFolder(folderId)
      else core.files.indexAll()
      const tag = stringFlag(flags, 'tag')?.toLowerCase()
      const notes = core.files.notes(folderId).filter((note) => !tag || note.tags.includes(tag))
      return paged(context, notes)
    }
  },
  'note tree': {
    summary: 'Show the folders, notes and drawings in a folder: <id|name>',
    read: (context) =>
      context.core.files.tree(resolveFolderId(context.core, need(context, 0, 'folder')))
  },
  'note read': {
    summary: 'Print a note or drawing with its revision: <folder>:<path>',
    read: (context) => {
      const ref = needFileRef(context, 0)
      return context.core.files.read(ref.folderId, ref.relPath)
    }
  },
  'note write': {
    summary:
      'Replace a note: <folder>:<path> --content <text> | --from-file <path> | --stdin [--revision <rev>]',
    read: async (context) => {
      const ref = needFileRef(context, 0)
      const content = await fileContent(context, true)
      const expectedRevision = stringFlag(context.flags, 'revision')
      return runFile(context, 'file.write', {
        ...ref,
        content,
        ...(expectedRevision ? { expectedRevision } : {})
      })
    }
  },
  'note create': {
    summary: 'Create a note (or --kind drawing|folder): <folder>:<path> [--content <text>]',
    read: async (context) => {
      const ref = needFileRef(context, 0)
      const kind = stringFlag(context.flags, 'kind') ?? 'note'
      const content = await fileContent(context, false)
      return runFile(context, 'file.create', {
        ...ref,
        kind,
        ...(content === undefined ? {} : { content })
      })
    }
  },
  'note move': {
    summary: 'Move or rename a file or folder: <folder>:<path> <new path | folder:new path>',
    read: (context) => {
      const ref = needFileRef(context, 0)
      const target = need(context, 1, 'new path')
      const parsed = parseFileRef(target)
      const toFolderId = parsed ? resolveFolderId(context.core, parsed.folderId) : ref.folderId
      return runFile(context, 'file.move', {
        ...ref,
        toFolderId,
        toRelPath: parsed ? parsed.relPath : target
      })
    }
  },
  'note delete': {
    summary: "Move a file or folder into the folder's .trash: <folder>:<path>",
    read: (context) => runFile(context, 'file.delete', needFileRef(context, 0))
  },
  'note backlinks': {
    summary: 'List notes that link to a note: <folder>:<path>',
    read: (context) => {
      const ref = needFileRef(context, 0)
      context.core.files.indexFolder(ref.folderId)
      return context.core.files.backlinks(ref.folderId, ref.relPath)
    }
  },

  export: {
    summary: 'Write workspace.json and one Markdown file per project: --out <folder>',
    read: ({ core, flags }) => {
      const out = stringFlag(flags, 'out')
      if (!out) throw new CoreError('invalid-input', 'Missing --out <folder>')
      return exportWorkspace(core, out)
    }
  },
  backup: {
    summary: 'Copy the database to a file: --out <file.db>',
    read: ({ core, flags }) => {
      const out = stringFlag(flags, 'out')
      if (!out) throw new CoreError('invalid-input', 'Missing --out <file>')
      fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true })
      core.store.backupTo(path.resolve(out))
      return { backup: out }
    }
  },
  seed: {
    summary:
      'Add fictional sample projects, tasks and resources for development (--force to add again)',
    read: ({ core, flags }) => {
      if (hasSampleData(core) && !flags.has('force')) {
        throw new CoreError(
          'conflict',
          'Sample data was already added. Use --force to add it again.'
        )
      }
      return seedSampleData(core)
    }
  },
  'skill install': {
    summary: 'Install the agent skill: --destination <skills folder>',
    read: ({ flags }) => {
      const destination = stringFlag(flags, 'destination')
      if (!destination)
        throw new CoreError('invalid-input', 'Missing --destination <skills folder>')
      return installAgentSkill(destination)
    }
  },
  'import-vault': {
    summary:
      'Import projects, tasks and resources from a previous vault folder (--dry-run, --force)',
    read: (context) =>
      importLegacyVault(context.core, need(context, 0, 'vault folder'), {
        dryRun: context.flags.has('dry-run'),
        force: context.flags.has('force')
      })
  },
  'sync status': {
    summary: 'Show Workspace cross-device sync folder, device ID, and folder sync modes',
    read: ({ core }) => {
      const folderRow = core.store.database
        .prepare("SELECT value FROM sync_meta WHERE key = 'folder_path'")
        .get() as { value: string } | undefined
      const lastRow = core.store.database
        .prepare("SELECT value FROM sync_meta WHERE key = 'last_synced_at'")
        .get() as { value: string } | undefined
      const modes = new Map<string, string>()
      for (const row of core.store.database
        .prepare('SELECT folder_id, mode FROM folder_sync')
        .all() as Array<{ folder_id: string; mode: string }>) {
        modes.set(row.folder_id, row.mode)
      }
      return {
        deviceId: core.store.deviceId,
        folderPath: folderRow?.value ?? null,
        lastSyncedAt: lastRow?.value ?? null,
        folders: core.files.listFolders().map((f) => ({
          folderId: f.id,
          name: f.name,
          mode: modes.get(f.id) === 'managed' ? 'managed' : 'external'
        }))
      }
    }
  },
  'sync configure': {
    summary: 'Configure Workspace encrypted sync folder: --folder <path>',
    read: ({ core, flags }) => {
      const folder = stringFlag(flags, 'folder')
      if (!folder) throw new CoreError('invalid-input', 'Missing --folder <path>')
      const resolved = path.resolve(folder)
      core.store.database
        .prepare(
          "INSERT INTO sync_meta (key, value) VALUES ('folder_path', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
        )
        .run(resolved)
      return { folderPath: resolved }
    }
  },
  'sync folder-mode': {
    summary: 'Set a workspace folder sync mode: <folder> --mode managed|external',
    read: ({ core, args, flags }) => {
      const target = args[0]
      if (!target) throw new CoreError('invalid-input', 'Missing <folder id or name>')
      const folderId = resolveFolderId(core, target)
      const mode = stringFlag(flags, 'mode')
      if (mode !== 'managed' && mode !== 'external') {
        throw new CoreError('invalid-input', 'Missing --mode managed|external')
      }
      core.store.database
        .prepare(
          'INSERT INTO folder_sync (folder_id, mode) VALUES (?, ?) ON CONFLICT(folder_id) DO UPDATE SET mode = excluded.mode'
        )
        .run(folderId, mode)
      return { folderId, mode }
    }
  },
  'sync now': {
    summary: 'Run one E2EE Workspace sync cycle (--key <64-hex> optional vault key)',
    read: async ({ core, flags }) => {
      const folderRow = core.store.database
        .prepare("SELECT value FROM sync_meta WHERE key = 'folder_path'")
        .get() as { value: string } | undefined
      if (!folderRow?.value) {
        throw new CoreError(
          'invalid-input',
          'Configure a sync folder first with `xworkspace sync configure --folder <path>`'
        )
      }
      const keyHex = stringFlag(flags, 'key')
      const vaultKey =
        keyHex && /^[a-f0-9]{64}$/i.test(keyHex)
          ? new Uint8Array(Buffer.from(keyHex, 'hex'))
          : generateWorkspaceVaultKey()
      const service = new WorkspaceSyncService(
        core,
        new WorkspaceFolderTransport(folderRow.value),
        vaultKey
      )
      const result = await service.syncNow()
      core.store.database
        .prepare(
          "INSERT INTO sync_meta (key, value) VALUES ('last_synced_at', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
        )
        .run(new Date().toISOString())
      return result
    }
  }
}

export { flagsToInput }
