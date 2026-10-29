import type { CalendarTask } from '../shared/types'
import { isTaskDone } from '../shared/taskStatus'
import { schemaVersion } from './db'
import type { WorkspaceCore } from './index'

export interface Page<T> {
  records: T[]
  total: number
  nextOffset: number | null
}

export function page<T>(records: T[], limit = 20, offset = 0): Page<T> {
  return {
    records: records.slice(offset, offset + limit),
    total: records.length,
    nextOffset: offset + limit < records.length ? offset + limit : null
  }
}

export interface WorkspaceStatus {
  storeId: string
  schemaVersion: number
  counts: {
    projects: number
    activeProjects: number
    milestones: number
    tasks: number
    openTasks: number
    resources: number
  }
}

export function readStatus(core: WorkspaceCore): WorkspaceStatus {
  const projects = core.store.listProjects()
  const tasks = core.store.listTasks()
  return {
    storeId: core.store.storeId,
    schemaVersion: schemaVersion(core.store.database),
    counts: {
      projects: projects.length,
      activeProjects: projects.filter((project) => project.state === 'active').length,
      milestones: projects.reduce((sum, project) => sum + (project.milestones?.length ?? 0), 0),
      tasks: tasks.length,
      openTasks: tasks.filter((task) => !isTaskDone(task)).length,
      resources: core.store.listResources().length
    }
  }
}

export interface ContextOptions {
  query?: string
  project?: string
  limit?: number
}

function dueKey(task: CalendarTask): string {
  return task.date ?? task.endDate ?? '9999-12-31'
}

/** A bounded snapshot for agents: what is active, what is due, and optional search hits. */
export function readContext(
  core: WorkspaceCore,
  options: ContextOptions = {}
): Record<string, unknown> {
  const limit = Math.max(1, Math.min(options.limit ?? 20, 100))
  const projects = core.store.listProjects({ includeArchived: false })
  const open = core.store
    .listTasks(options.project ? { projectId: options.project } : {})
    .filter((task) => !isTaskDone(task))
    .sort((a, b) => dueKey(a).localeCompare(dueKey(b)))
  const openByProject = new Map<string, number>()
  for (const task of core.store.listTasks()) {
    if (task.projectId && !isTaskDone(task)) {
      openByProject.set(task.projectId, (openByProject.get(task.projectId) ?? 0) + 1)
    }
  }
  return {
    generatedAt: core.ctx.now().toISOString(),
    status: readStatus(core),
    projects: projects
      .filter((project) => !options.project || project.id === options.project)
      .slice(0, limit)
      .map((project) => ({
        id: project.id,
        name: project.name,
        description: project.description?.slice(0, 500),
        endDate: project.endDate,
        openTasks: openByProject.get(project.id) ?? 0,
        nextMilestone: (project.milestones ?? []).find((milestone) => milestone.endDate)?.title,
        latestUpdate: project.updates?.at(-1)?.status
      })),
    tasks: open.slice(0, limit).map((task) => ({
      id: task.id,
      title: task.title,
      status: task.status,
      priority: task.priority,
      projectId: task.projectId,
      milestoneId: task.milestoneId,
      date: task.date,
      endDate: task.endDate
    })),
    ...(options.query ? { search: core.store.search(options.query, limit) } : {})
  }
}
