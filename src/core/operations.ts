import fs from 'node:fs'
import path from 'node:path'
import type {
  CalendarTask,
  Project,
  ProjectMilestone,
  ProjectUpdate,
  ResourceRef,
  ResourceRelation,
  TaskReminder
} from '../shared/types'
import { normalizeProjectIcon } from '../shared/projectIcons'
import { validateTaskRelationships } from '../shared/projectPlanning'
import {
  normalizeResourceInput,
  normalizeResourceLabels,
  normalizeResourceRelation
} from '../shared/resourceDomain'
import { resolveTaskPriority } from '../shared/taskDefaults'
import { duplicateTaskRecord } from '../shared/taskDuplication'
import { initializeTaskRecurrence, reconcileTaskRecurrences } from '../shared/taskRecurrence'
import { normalizeTaskTags } from '../shared/taskTags'
import { CoreError } from './errors'
import {
  type OperationInput,
  type OperationName,
  operationSchemas,
  resolveOperationName
} from './inputs'
import {
  type FolderRecord,
  type JournalEntry,
  type TaskViewRecord,
  type WorkspaceStore,
  newId
} from './store'

export interface OperationContext {
  store: WorkspaceStore
  now: () => Date
}

export interface ParsedOperation<N extends OperationName = OperationName> {
  operation: N
  input: OperationInput<N>
}

export interface OperationOutcome {
  operation: OperationName
  result: unknown
  changes: JournalEntry[]
}

export function parseOperation(name: string, rawInput: unknown): ParsedOperation {
  const operation = resolveOperationName(name)
  if (!operation) throw new CoreError('invalid-input', `Unknown operation: ${name}`)
  const parsed = operationSchemas[operation].safeParse(rawInput ?? {})
  if (!parsed.success) {
    const issues = parsed.error.issues.map(
      (issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`
    )
    throw new CoreError('invalid-input', `Invalid input for ${operation}: ${issues.join('; ')}`, {
      issues
    })
  }
  return { operation, input: parsed.data } as ParsedOperation
}

type Handler<N extends OperationName> = (ctx: OperationContext, input: OperationInput<N>) => unknown

/** Applies an operation inside one transaction; any error rolls everything back. */
export function applyOperation(
  ctx: OperationContext,
  parsed: ParsedOperation,
  actor?: Parameters<WorkspaceStore['transact']>[1]
): OperationOutcome {
  const { result, journal } = ctx.store.transact(() => run(ctx, parsed), actor)
  return { operation: parsed.operation, result, changes: journal }
}

/** Same code path as apply, rolled back: what a plan reports is what apply would do. */
export function previewOperation(ctx: OperationContext, parsed: ParsedOperation): OperationOutcome {
  const { result, journal } = ctx.store.dryRun(() => run(ctx, parsed))
  return { operation: parsed.operation, result, changes: journal }
}

function run(ctx: OperationContext, parsed: ParsedOperation): unknown {
  const handler = handlers[parsed.operation] as Handler<OperationName>
  try {
    return handler(ctx, parsed.input as never)
  } catch (error) {
    if (error instanceof CoreError) throw error
    // Shared helpers (recurrence, dependency checks) report user mistakes as plain Errors.
    if (error instanceof Error && !('errcode' in error)) {
      throw new CoreError('invalid-input', error.message)
    }
    throw error
  }
}

// ---- helpers --------------------------------------------------------------------------

function iso(ctx: OperationContext): string {
  return ctx.now().toISOString()
}

function uniqueProjectName(store: WorkspaceStore, requested: string, exceptId?: string): string {
  const taken = new Set(
    store
      .listProjects()
      .filter((project) => project.id !== exceptId)
      .map((project) => project.name.toLowerCase())
  )
  let name = requested
  let suffix = 2
  while (taken.has(name.toLowerCase())) name = `${requested} ${suffix++}`
  return name
}

function clampMinutes(value: number): number {
  return Math.max(0, Math.round(value))
}

function buildReminders(
  reminders: Array<Omit<TaskReminder, 'id'> & { id?: string }>
): TaskReminder[] {
  return reminders.map((reminder) => ({
    id: reminder.id ?? newId('reminder'),
    type: reminder.type,
    value: reminder.value,
    enabled: reminder.enabled
  }))
}

function assertMilestoneBelongs(
  store: WorkspaceStore,
  milestoneId: string,
  projectId?: string
): void {
  if (!projectId) throw new CoreError('invalid-input', 'A milestone requires a project')
  const found = store.getMilestone(milestoneId)
  if (found.projectId !== projectId) {
    throw new CoreError('invalid-input', `Milestone ${milestoneId} is not in project ${projectId}`)
  }
}

/**
 * Writes a whole-task-set change through the recurrence reconciler, which creates, removes and
 * excludes occurrences of repeating series, and persists only what differs from `previous`.
 */
function commitTaskSet(
  ctx: OperationContext,
  previous: CalendarTask[],
  requested: CalendarTask[]
): CalendarTask[] {
  const errors = validateTaskRelationships(requested)
  if (errors.length) throw new CoreError('invalid-input', errors.join('; '))
  const next = reconcileTaskRecurrences(previous, requested, {
    now: ctx.now(),
    createTaskId: () => newId('task'),
    createReminderId: () => newId('reminder')
  })
  const before = new Map(previous.map((task) => [task.id, JSON.stringify(task)]))
  const keep = new Set(next.map((task) => task.id))
  for (const task of previous) if (!keep.has(task.id)) ctx.store.deleteTask(task.id)
  for (const task of next) {
    if (before.get(task.id) !== JSON.stringify(task)) ctx.store.putTask(task)
  }
  return next
}

/** Generates upcoming occurrences for repeating tasks; safe to call repeatedly. */
export function reconcileRecurrences(ctx: OperationContext): number {
  const { result } = ctx.store.transact(() => {
    const tasks = ctx.store.listTasks()
    const next = commitTaskSet(ctx, tasks, tasks)
    return next.length - tasks.length
  }, 'system')
  return result
}

function requireTask(tasks: CalendarTask[], id: string): CalendarTask {
  const task = tasks.find((candidate) => candidate.id === id)
  if (!task) throw new CoreError('not-found', `Task not found: ${id}`)
  return task
}

function setLinks(ctx: OperationContext, resourceId: string, projectIds: string[]): void {
  ctx.store.getResource(resourceId)
  ctx.store.setResourceLinks(resourceId, projectIds)
}

// ---- handlers -------------------------------------------------------------------------

const handlers: { [N in OperationName]: Handler<N> } = {
  'project.create': ({ store, now }, input) => {
    const stamp = now().toISOString()
    const name = uniqueProjectName(store, input.name || 'Untitled Project')
    const description = input.description?.trim() ?? ''
    const project: Project = {
      id: newId('project'),
      name,
      summary: description,
      description,
      state: 'active',
      startDate: input.startDate ?? stamp.slice(0, 10),
      endDate: input.endDate,
      tags: normalizeTaskTags(input.tags),
      timeBudgetMinutes:
        input.timeBudgetMinutes === undefined ? undefined : clampMinutes(input.timeBudgetMinutes),
      icon: normalizeProjectIcon(input.icon as never, name),
      updatedAt: stamp
    }
    store.putProject(project)
    for (const resourceId of input.resourceIds ?? []) {
      const resource = store.getResource(resourceId)
      store.setResourceLinks(resourceId, [...(resource.projectIds ?? []), project.id])
    }
    return store.getProject(project.id)
  },

  'project.update': ({ store, now }, input) => {
    const existing = store.getProject(input.projectId)
    const description =
      input.description === undefined ? existing.description : input.description.trim()
    const name =
      input.name === undefined ? existing.name : uniqueProjectName(store, input.name, existing.id)
    store.putProject({
      ...existing,
      name,
      description,
      summary: description ?? existing.summary,
      startDate: input.startDate === null ? undefined : (input.startDate ?? existing.startDate),
      endDate: input.endDate === null ? undefined : (input.endDate ?? existing.endDate),
      tags: input.tags === undefined ? existing.tags : normalizeTaskTags(input.tags),
      timeBudgetMinutes:
        input.timeBudgetMinutes === null
          ? undefined
          : input.timeBudgetMinutes === undefined
            ? existing.timeBudgetMinutes
            : clampMinutes(input.timeBudgetMinutes),
      icon: input.icon ? normalizeProjectIcon(input.icon as never, existing.id) : existing.icon,
      updatedAt: now().toISOString()
    })
    return store.getProject(existing.id)
  },

  'project.archive': ({ store, now }, input) => {
    const existing = store.getProject(input.projectId)
    store.putProject({
      ...existing,
      state: input.state ?? 'archived',
      updatedAt: now().toISOString()
    })
    return store.getProject(existing.id)
  },

  'project.delete': ({ store }, input) => {
    const project = store.getProject(input.projectId)
    const linked = store.listTasks({ projectId: project.id }).map((task) => task.id)
    let removedTaskIds: string[] = []
    let unassignedTaskIds: string[] = []
    if (input.linkedTasks === 'delete') {
      for (const id of linked) store.deleteTask(id)
      removedTaskIds = linked
    } else {
      unassignedTaskIds = store.unassignProjectTasks(project.id)
    }
    store.deleteProject(project.id)
    return { deletedProjectId: project.id, removedTaskIds, unassignedTaskIds }
  },

  'milestone.create': ({ store, now }, input) => {
    const stamp = now().toISOString()
    const milestone: ProjectMilestone = {
      id: newId('milestone'),
      title: input.title,
      endDate: input.endDate,
      createdAt: stamp,
      updatedAt: stamp
    }
    store.putMilestone(input.projectId, milestone)
    touchProject(store, input.projectId, stamp)
    return milestone
  },

  'milestone.update': ({ store, now }, input) => {
    const { milestone, projectId } = store.getMilestone(input.milestoneId)
    if (projectId !== input.projectId) {
      throw new CoreError('not-found', `Milestone not found: ${input.milestoneId}`)
    }
    const updated: ProjectMilestone = {
      ...milestone,
      title: input.title,
      endDate: input.endDate ?? undefined,
      updatedAt: now().toISOString()
    }
    store.putMilestone(projectId, updated)
    touchProject(store, projectId, updated.updatedAt)
    return updated
  },

  'milestone.delete': ({ store, now }, input) => {
    const { projectId } = store.getMilestone(input.milestoneId)
    if (projectId !== input.projectId) {
      throw new CoreError('not-found', `Milestone not found: ${input.milestoneId}`)
    }
    const movedTaskIds = store.listTasks({ milestoneId: input.milestoneId }).map((task) => task.id)
    store.deleteMilestone(input.milestoneId)
    touchProject(store, projectId, now().toISOString())
    return { milestoneId: input.milestoneId, movedTaskIds }
  },

  'milestone.reorder': ({ store, now }, input) => {
    const current = store.listMilestones(input.projectId).map((milestone) => milestone.id)
    const requested = new Set(input.milestoneIds)
    if (requested.size !== current.length || current.some((id) => !requested.has(id))) {
      throw new CoreError('invalid-input', 'milestoneIds must list every milestone exactly once')
    }
    store.reorderMilestones(input.projectId, input.milestoneIds)
    touchProject(store, input.projectId, now().toISOString())
    return store.listMilestones(input.projectId)
  },

  'update.create': ({ store, now }, input) => {
    if (!input.markdown.trim()) {
      throw new CoreError('invalid-input', 'Project update content is required')
    }
    const stamp = now().toISOString()
    const update: ProjectUpdate = {
      id: newId('update'),
      projectId: input.projectId,
      markdown: input.markdown,
      status: input.status,
      createdAt: stamp,
      updatedAt: stamp
    }
    store.putUpdate(update)
    touchProject(store, input.projectId, stamp)
    return update
  },

  'update.update': ({ store, now }, input) => {
    const existing = store.getUpdate(input.updateId)
    if (existing.projectId !== input.projectId) {
      throw new CoreError('not-found', `Project update not found: ${input.updateId}`)
    }
    if (!input.markdown.trim()) {
      throw new CoreError('invalid-input', 'Project update content is required')
    }
    const updated: ProjectUpdate = {
      ...existing,
      markdown: input.markdown,
      status: input.status,
      updatedAt: now().toISOString()
    }
    store.putUpdate(updated)
    touchProject(store, input.projectId, updated.updatedAt)
    return updated
  },

  'update.delete': ({ store, now }, input) => {
    const existing = store.getUpdate(input.updateId)
    if (existing.projectId !== input.projectId) {
      throw new CoreError('not-found', `Project update not found: ${input.updateId}`)
    }
    store.deleteUpdate(input.updateId)
    touchProject(store, input.projectId, now().toISOString())
    return { updateId: input.updateId, deleted: true }
  },

  'task.create': (ctx, input) => {
    const { store } = ctx
    if (input.projectId) store.getProject(input.projectId)
    if (input.milestoneId) assertMilestoneBelongs(store, input.milestoneId, input.projectId)
    const stamp = iso(ctx)
    const status = (input.status ?? 'pending') as CalendarTask['status']
    let task: CalendarTask = {
      id: newId('task'),
      title: input.title,
      description: input.description?.trim() || undefined,
      projectId: input.projectId,
      milestoneId: input.milestoneId,
      tags: normalizeTaskTags(input.tags),
      date: input.date,
      endDate: input.endDate,
      time: input.time,
      endTime: input.endTime,
      completed: status === 'completed',
      status,
      createdAt: stamp,
      updatedAt: stamp,
      priority: resolveTaskPriority(input.priority),
      taskType: input.taskType ?? 'assignment',
      reminders: buildReminders(input.reminders ?? []),
      dependencyIds: Array.from(new Set(input.dependencyIds ?? [])),
      parentTaskId: input.parentTaskId,
      estimateMinutes:
        input.estimateMinutes === undefined ? undefined : clampMinutes(input.estimateMinutes)
    }
    if (input.recurrence) task = initializeTaskRecurrence(task, input.recurrence)
    const previous = store.listTasks()
    commitTaskSet(ctx, previous, [...previous, task])
    return store.getTask(task.id)
  },

  'task.update': (ctx, input) => {
    const { store } = ctx
    const previous = store.listTasks()
    const existing = requireTask(previous, input.taskId)
    const projectId =
      input.projectId === undefined ? existing.projectId : (input.projectId ?? undefined)
    if (input.projectId) store.getProject(input.projectId)
    let milestoneId =
      input.milestoneId === undefined ? existing.milestoneId : (input.milestoneId ?? undefined)
    if (milestoneId) {
      if (input.milestoneId === undefined && projectId !== existing.projectId) {
        milestoneId = undefined // moved to another project: the old milestone no longer applies
      } else {
        assertMilestoneBelongs(store, milestoneId, projectId)
      }
    }
    const status = (input.status ??
      existing.status ??
      (existing.completed ? 'completed' : 'pending')) as CalendarTask['status']
    const updated: CalendarTask = {
      ...existing,
      ...(input.title === undefined ? {} : { title: input.title }),
      ...(input.description === undefined
        ? {}
        : { description: input.description?.trim() || undefined }),
      projectId,
      milestoneId,
      ...(input.tags === undefined ? {} : { tags: normalizeTaskTags(input.tags) }),
      ...(input.date === undefined ? {} : { date: input.date ?? undefined }),
      ...(input.endDate === undefined ? {} : { endDate: input.endDate ?? undefined }),
      ...(input.time === undefined ? {} : { time: input.time ?? undefined }),
      ...(input.endTime === undefined ? {} : { endTime: input.endTime ?? undefined }),
      ...(input.priority === undefined ? {} : { priority: input.priority }),
      ...(input.taskType === undefined ? {} : { taskType: input.taskType }),
      ...(input.reminders === undefined ? {} : { reminders: buildReminders(input.reminders) }),
      ...(input.estimateMinutes === undefined
        ? {}
        : { estimateMinutes: input.estimateMinutes ?? undefined }),
      ...(input.dependencyIds === undefined
        ? {}
        : { dependencyIds: Array.from(new Set(input.dependencyIds)) }),
      ...(input.parentTaskId === undefined
        ? {}
        : { parentTaskId: input.parentTaskId ?? undefined }),
      status,
      completed: status === 'completed',
      updatedAt: iso(ctx)
    }
    commitTaskSet(
      ctx,
      previous,
      previous.map((task) => (task.id === updated.id ? updated : task))
    )
    return store.getTask(updated.id)
  },

  'task.delete': (ctx, input) => {
    const previous = ctx.store.listTasks()
    requireTask(previous, input.taskId)
    const requested = previous
      .filter((task) => task.id !== input.taskId)
      .map((task) =>
        task.dependencyIds?.includes(input.taskId) || task.parentTaskId === input.taskId
          ? {
              ...task,
              dependencyIds: task.dependencyIds?.filter((id) => id !== input.taskId),
              parentTaskId: task.parentTaskId === input.taskId ? undefined : task.parentTaskId
            }
          : task
      )
    commitTaskSet(ctx, previous, requested)
    return { taskId: input.taskId, deleted: true }
  },

  'task.duplicate': (ctx, input) => {
    const previous = ctx.store.listTasks()
    const source = requireTask(previous, input.taskId)
    const copy = duplicateTaskRecord(source, {
      id: newId('task'),
      now: iso(ctx),
      schedule: input.schedule,
      reminderId: () => newId('reminder')
    })
    commitTaskSet(ctx, previous, [...previous, copy])
    return ctx.store.getTask(copy.id)
  },

  'task.recurrence': (ctx, input) => {
    const previous = ctx.store.listTasks()
    const selected = requireTask(previous, input.taskId)
    const anchorId = selected.recurrence?.generated ? selected.recurrence.anchorTaskId : selected.id
    const anchor = requireTask(previous, anchorId)
    const nextAnchor = input.recurrence
      ? initializeTaskRecurrence(anchor, input.recurrence)
      : { ...anchor, recurrence: undefined }
    commitTaskSet(
      ctx,
      previous,
      previous.map((task) => (task.id === anchor.id ? nextAnchor : task))
    )
    return ctx.store.getTask(anchor.id)
  },

  'resource.create': (ctx, input) => {
    const { store } = ctx
    const { projectIds, ...rest } = input
    if (
      rest.kind === 'note' ||
      rest.kind === 'notebook' ||
      rest.canonicalUri.startsWith('xingularity://')
    ) {
      throw new CoreError('invalid-input', 'Notebook resources are no longer supported')
    }
    const resource = normalizeResourceInput(rest as never, iso(ctx))
    const existing = store.findResourceByUri(resource.canonicalUri)
    if (existing) {
      throw new CoreError('conflict', `A resource already exists for ${resource.canonicalUri}`, {
        resourceId: existing.id
      })
    }
    for (const projectId of projectIds ?? []) store.getProject(projectId)
    store.putResource({ ...resource, projectIds: projectIds ?? [] })
    return store.getResource(resource.id)
  },

  'resource.update': (ctx, input) => {
    const { store } = ctx
    const existing = store.getResource(input.resourceId)
    const next: ResourceRef = {
      ...existing,
      ...(input.title === undefined ? {} : { title: input.title }),
      ...(input.canonicalUri === undefined ? {} : { canonicalUri: input.canonicalUri }),
      ...(input.labels === undefined ? {} : { labels: normalizeResourceLabels(input.labels) }),
      ...(input.projectIds === undefined ? {} : { projectIds: input.projectIds }),
      updatedAt: iso(ctx)
    }
    store.putResource(next)
    return store.getResource(existing.id)
  },

  'resource.delete': ({ store }, input) => {
    store.getResource(input.resourceId)
    for (const relation of store.listRelations()) {
      if (relation.fromId === input.resourceId || relation.toId === input.resourceId) {
        store.deleteRelation(relation.id)
      }
    }
    store.deleteResource(input.resourceId)
    return { resourceId: input.resourceId, deleted: true }
  },

  'resource.link': (ctx, input) => {
    setLinks(ctx, input.resourceId, input.projectIds)
    return ctx.store.getResource(input.resourceId)
  },

  'resource.relate': (ctx, input) => {
    const relation = normalizeResourceRelation(
      {
        ...input,
        id: undefined,
        fromKind: input.fromKind ?? 'resource',
        toKind: input.toKind ?? 'resource'
      },
      iso(ctx)
    )
    if (!relation) {
      throw new CoreError(
        'invalid-input',
        'A resource relation requires a valid type, fromId and toId'
      )
    }
    ctx.store.putRelation(relation as ResourceRelation)
    if (relation.type === 'project_contains_resource' && relation.toKind === 'resource') {
      const resource = ctx.store.getResource(relation.toId)
      ctx.store.setResourceLinks(resource.id, [
        ...new Set([...(resource.projectIds ?? []), relation.fromId])
      ])
    }
    return relation
  },

  'view.create': (ctx, input) => {
    const stamp = iso(ctx)
    const view: TaskViewRecord = {
      id: newId('view'),
      name: input.name,
      kind: input.kind,
      config: input.config,
      createdAt: stamp,
      updatedAt: stamp
    }
    ctx.store.putView(view)
    return view
  },

  'view.update': (ctx, input) => {
    const existing = ctx.store.getView(input.viewId)
    const view: TaskViewRecord = {
      ...existing,
      ...(input.name === undefined ? {} : { name: input.name }),
      ...(input.config === undefined ? {} : { config: input.config }),
      updatedAt: iso(ctx)
    }
    ctx.store.putView(view)
    return view
  },

  'view.delete': ({ store }, input) => {
    store.getView(input.viewId)
    store.deleteView(input.viewId)
    return { viewId: input.viewId, deleted: true }
  },

  'folder.add': (ctx, input) => {
    const folderPath = requireDirectory(input.path)
    const existing = ctx.store.listFolders().find((folder) => folder.path === folderPath)
    if (existing) throw new CoreError('conflict', `Folder already added: ${folderPath}`)
    const stamp = iso(ctx)
    const folder: FolderRecord = {
      id: newId('folder'),
      name: input.name ?? (path.basename(folderPath) || folderPath),
      createdAt: stamp,
      updatedAt: stamp
    }
    ctx.store.putFolder(folder)
    ctx.store.setFolderPath(folder.id, folderPath)
    return { ...folder, path: folderPath }
  },

  'folder.rename': (ctx, input) => {
    const { path: folderPath, ...existing } = ctx.store.getFolder(input.folderId)
    const folder: FolderRecord = { ...existing, name: input.name, updatedAt: iso(ctx) }
    ctx.store.putFolder(folder)
    return { ...folder, path: folderPath }
  },

  'folder.relocate': (ctx, input) => {
    const current = ctx.store.getFolder(input.folderId)
    const folderPath = requireDirectory(input.path)
    const folder: FolderRecord = {
      id: current.id,
      name: current.name,
      createdAt: current.createdAt,
      updatedAt: iso(ctx)
    }
    ctx.store.putFolder(folder)
    ctx.store.setFolderPath(folder.id, folderPath)
    return { ...folder, path: folderPath }
  },

  'folder.remove': ({ store }, input) => {
    store.getFolder(input.folderId)
    store.deleteFolder(input.folderId)
    return { folderId: input.folderId, removed: true, filesKept: true }
  },

  'folder.reorder': ({ store }, input) => {
    store.reorderFolders(input.folderIds)
    return { folderIds: input.folderIds }
  }
}

function requireDirectory(input: string): string {
  if (!path.isAbsolute(input)) {
    throw new CoreError('invalid-input', `Folder path must be absolute: ${input}`)
  }
  const resolved = path.resolve(input)
  let stats: fs.Stats
  try {
    stats = fs.statSync(resolved)
  } catch {
    throw new CoreError('not-found', `Folder does not exist: ${resolved}`)
  }
  if (!stats.isDirectory()) throw new CoreError('invalid-input', `Not a folder: ${resolved}`)
  return resolved
}

function touchProject(store: WorkspaceStore, projectId: string, stamp: string): void {
  const project = store.getProject(projectId)
  store.putProject({ ...project, updatedAt: stamp })
}
