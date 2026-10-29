import type {
  CalendarTask,
  Project,
  ProjectMilestone,
  ProjectPropertiesPatch,
  ProjectUpdateStatus,
  ResourceInput,
  ResourceRef,
  ResourceUpdateInput,
  TaskRecurrenceDraft,
  UpdateProjectMilestoneInput
} from '../../../shared/types'
import type { ProjectIconStyle } from '../../../shared/types'
import { requireWorkspaceApi } from '../platform'
import { useNavigation } from './navigation'
import {
  patchTaskLocally,
  reportError,
  runOperation,
  updatePreferences,
  useWorkspaceStore
} from './workspaceStore'

const TASK_FIELDS = [
  'title',
  'description',
  'projectId',
  'milestoneId',
  'tags',
  'date',
  'endDate',
  'time',
  'endTime',
  'priority',
  'taskType',
  'status',
  'reminders',
  'estimateMinutes',
  'dependencyIds',
  'parentTaskId'
] as const
/** Fields the operation accepts as null to clear them. */
const CLEARABLE = new Set([
  'description',
  'projectId',
  'milestoneId',
  'date',
  'endDate',
  'time',
  'endTime',
  'estimateMinutes',
  'parentTaskId'
])

/** Turns a UI patch (where undefined means "clear") into a task.update input. */
export function toTaskUpdateInput(
  taskId: string,
  patch: Partial<CalendarTask>
): Record<string, unknown> {
  const input: Record<string, unknown> = { taskId }
  for (const field of TASK_FIELDS) {
    if (!(field in patch)) continue
    const value = patch[field]
    if (value === undefined) {
      if (CLEARABLE.has(field)) input[field] = null
    } else {
      input[field] = value
    }
  }
  if ('completed' in patch && !('status' in patch)) {
    input.status = patch.completed ? 'completed' : 'pending'
  }
  return input
}

// ---- tasks ----------------------------------------------------------------------------------

export async function createTask(
  projectId: string | undefined,
  title: string,
  milestoneId?: string,
  extra: Record<string, unknown> = {}
): Promise<CalendarTask> {
  return runOperation<CalendarTask>('task.create', {
    title: title.trim() || 'Untitled task',
    ...(projectId ? { projectId } : {}),
    ...(projectId && milestoneId ? { milestoneId } : {}),
    ...extra
  })
}

export async function updateTask(taskId: string, patch: Partial<CalendarTask>): Promise<void> {
  patchTaskLocally(taskId, patch)
  await runOperation('task.update', toTaskUpdateInput(taskId, patch)).catch(() => undefined)
}

export async function deleteTask(taskId: string): Promise<void> {
  const nav = useNavigation.getState()
  if (nav.taskId === taskId) nav.openTask(null)
  await runOperation('task.delete', { taskId }).catch(() => undefined)
}

export async function duplicateTask(taskId: string): Promise<CalendarTask | undefined> {
  return runOperation<CalendarTask>('task.duplicate', { taskId }).catch(() => undefined)
}

export async function configureRecurrence(
  taskId: string,
  recurrence: TaskRecurrenceDraft | null
): Promise<void> {
  await runOperation('task.recurrence', { taskId, recurrence }).catch(() => undefined)
}

/** Creates an untitled task and opens it in the edit dialog; closing it unsaved removes it. */
export async function startNewTask(
  defaults: { projectId?: string; milestoneId?: string; date?: string } = {}
): Promise<CalendarTask | undefined> {
  const task = await createTask(defaults.projectId, 'New task', defaults.milestoneId, {
    ...(defaults.date ? { date: defaults.date } : {})
  }).catch(() => undefined)
  if (task) useNavigation.getState().openTask(task.id, { draft: true })
  return task
}

// ---- projects ---------------------------------------------------------------------------------

export async function createProject(name = 'Untitled Project'): Promise<Project | undefined> {
  const project = await runOperation<Project>('project.create', { name }).catch(() => undefined)
  if (project) useNavigation.getState().openProject(project.id, 'home')
  return project
}

export async function saveProjectProperties(
  projectId: string,
  patch: ProjectPropertiesPatch
): Promise<void> {
  const rest: Omit<ProjectPropertiesPatch, 'resourceRefs'> = { ...patch }
  delete (rest as ProjectPropertiesPatch).resourceRefs
  await runOperation('project.update', { projectId, ...rest }).catch(() => undefined)
}

export async function updateProject(
  projectId: string,
  draft: { name: string; description: string; icon: ProjectIconStyle }
): Promise<void> {
  await runOperation('project.update', {
    projectId,
    name: draft.name.trim() || undefined,
    description: draft.description,
    icon: draft.icon
  }).catch(() => undefined)
}

export async function toggleProjectArchive(projectId: string): Promise<void> {
  const project = useWorkspaceStore.getState().snapshot?.projects.find((p) => p.id === projectId)
  if (!project) return
  await runOperation('project.archive', {
    projectId,
    state: project.state === 'archived' ? 'active' : 'archived'
  }).catch(() => undefined)
}

export async function toggleProjectFavorite(projectId: string): Promise<void> {
  const favorites = useWorkspaceStore.getState().preferences?.favoriteProjectIds ?? []
  await updatePreferences({
    favoriteProjectIds: favorites.includes(projectId)
      ? favorites.filter((id) => id !== projectId)
      : [...favorites, projectId]
  })
}

export async function deleteProject(
  projectId: string,
  linkedTasks: 'delete' | 'unassign'
): Promise<void> {
  const nav = useNavigation.getState()
  await runOperation('project.delete', { projectId, linkedTasks }).catch(() => undefined)
  if (nav.projectId === projectId) nav.openProject(null)
}

// ---- milestones and updates ---------------------------------------------------------------------

export async function createMilestone(projectId: string, title: string): Promise<ProjectMilestone> {
  return runOperation<ProjectMilestone>('milestone.create', { projectId, title })
}

export async function updateMilestone(
  projectId: string,
  milestoneId: string,
  patch: Pick<UpdateProjectMilestoneInput, 'title' | 'endDate'>
): Promise<void> {
  await runOperation('milestone.update', {
    projectId,
    milestoneId,
    title: patch.title,
    endDate: patch.endDate ?? null
  }).catch(() => undefined)
}

export async function deleteMilestone(projectId: string, milestoneId: string): Promise<void> {
  await runOperation('milestone.delete', { projectId, milestoneId }).catch(() => undefined)
}

export async function reorderMilestones(
  projectId: string,
  milestoneIds: string[]
): Promise<boolean> {
  try {
    await runOperation('milestone.reorder', { projectId, milestoneIds })
    return true
  } catch {
    return false
  }
}

export async function createUpdate(
  projectId: string,
  input: { markdown: string; status: ProjectUpdateStatus }
): Promise<void> {
  await runOperation('update.create', { projectId, ...input })
}

export async function editUpdate(
  projectId: string,
  updateId: string,
  input: { markdown: string; status: ProjectUpdateStatus }
): Promise<void> {
  await runOperation('update.update', { projectId, updateId, ...input })
}

export async function removeUpdate(projectId: string, updateId: string): Promise<void> {
  await runOperation('update.delete', { projectId, updateId })
}

// ---- resources ------------------------------------------------------------------------------------

const UNSUPPORTED_KINDS = new Set(['note', 'notebook', 'project', 'task'])

export async function createResource(
  input: ResourceInput,
  projectIds: string[] = []
): Promise<ResourceRef> {
  if ((input.kind && UNSUPPORTED_KINDS.has(input.kind)) || input.type === 'notebook') {
    const error = new Error('Notebook resources are no longer supported. Link the folder instead.')
    reportError(error)
    throw error
  }
  const created = await runOperation<ResourceRef>('resource.create', {
    canonicalUri: input.canonicalUri,
    ...(input.title ? { title: input.title } : {}),
    ...(input.kind ? { kind: input.kind } : {}),
    ...(input.mimeType ? { mimeType: input.mimeType } : {}),
    ...(input.labels?.length ? { labels: input.labels } : {}),
    projectIds
  })
  if (created.canonicalUri.startsWith('file:')) {
    await requireWorkspaceApi()
      .resources.refresh(created.id)
      .catch(() => undefined)
  }
  return created
}

export async function updateResource(input: ResourceUpdateInput): Promise<void> {
  await runOperation('resource.update', input).catch(() => undefined)
}

export async function setResourceProjectLinks(input: {
  resourceId: string
  projectIds: string[]
}): Promise<void> {
  await runOperation('resource.link', input).catch(() => undefined)
}

export async function removeResource(resourceId: string): Promise<void> {
  await runOperation('resource.delete', { resourceId }).catch(() => undefined)
}

export async function detachResource(projectId: string, resourceId: string): Promise<void> {
  const resource = useWorkspaceStore.getState().snapshot?.resources.find((r) => r.id === resourceId)
  await setResourceProjectLinks({
    resourceId,
    projectIds: (resource?.projectIds ?? []).filter((id) => id !== projectId)
  })
}

export async function openResource(resourceId: string): Promise<void> {
  await requireWorkspaceApi().resources.open(resourceId).catch(reportError)
}

export async function revealResource(resourceId: string): Promise<void> {
  await requireWorkspaceApi().resources.reveal(resourceId).catch(reportError)
}

export async function refreshResource(resourceId: string): Promise<void> {
  await requireWorkspaceApi().resources.refresh(resourceId).catch(reportError)
}

// ---- saved task views ------------------------------------------------------------------------------

export async function saveTaskView(input: {
  name: string
  kind: 'table' | 'board' | 'calendar'
  config: Record<string, unknown>
}): Promise<string | undefined> {
  const view = await runOperation<{ id: string }>('view.create', input).catch(() => undefined)
  return view?.id
}

export async function updateTaskView(
  viewId: string,
  patch: { name?: string; config?: Record<string, unknown> }
): Promise<void> {
  await runOperation('view.update', { viewId, ...patch }).catch(() => undefined)
}

export async function deleteTaskView(viewId: string): Promise<void> {
  const nav = useNavigation.getState()
  await runOperation('view.delete', { viewId }).catch(() => undefined)
  if (nav.taskViewId === viewId) nav.openTaskView(null)
}
