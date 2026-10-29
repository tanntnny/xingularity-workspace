import fs from 'node:fs'
import path from 'node:path'
import { type WorkspaceCore, CoreError, type OperationName } from '../../core'
import { installAgentSkill } from '../../core/agentSkill'
import { exportWorkspace } from '../../core/export'
import { hasSampleData, seedSampleData } from '../../core/sampleData'
import { page, readContext, readStatus } from '../../core/readModel'
import { isTaskDone } from '../../shared/taskStatus'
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
    summary: 'Search projects, tasks, milestones, updates and resources',
    read: (context) => {
      const query = context.args.join(' ').trim() || stringFlag(context.flags, 'query')
      if (!query) throw new CoreError('invalid-input', 'Missing search text')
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
  }
}

export { flagsToInput }
