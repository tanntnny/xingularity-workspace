import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { type WorkspaceCore, CoreError } from '../core'
import { ProjectStore } from './legacy/projectStore'
import { ResourceStore } from './legacy/resourceStore'
import { TaskStore } from './legacy/taskStore'
import { getVaultCalendarTasksPath } from './legacy/vaultData'
import { takeFormulaCellCount } from './legacy/sheetCalculation'
import { isObjectWorkspace } from './legacy/workspaceFormat'
import { validateTaskRelationships } from '../shared/projectPlanning'
import { normalizeResourceInput, notebookPathFromResource } from '../shared/resourceDomain'
import type {
  CalendarTask,
  Project,
  ResourceLocator,
  ResourceRef,
  ResourceRelation
} from '../shared/types'

export interface ImportReport {
  source: string
  format: 'workspace-format-2' | 'per-record-files'
  dryRun: boolean
  imported: {
    projects: number
    milestones: number
    updates: number
    tasks: number
    resources: number
    relations: number
  }
  /** Things the new product does not have, counted so nothing disappears silently. */
  skipped: {
    meetings: number
    notebookResources: number
    internalResources: number
  }
  /** Notebook resources whose note folder still exists, re-pointed at the folder or file. */
  convertedNotebookResources: number
  warnings: string[]
}

export interface ImportOptions {
  /** Import again even though this vault was imported before. Re-running overwrites edits made since. */
  force?: boolean
  /** Report what would be imported and write nothing. */
  dryRun?: boolean
}

const INTERNAL_KINDS = new Set(['note', 'project', 'task'])

function sourceKey(root: string): string {
  return `import:${createHash('sha256').update(path.resolve(root)).digest('hex').slice(0, 16)}`
}

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')) as T
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

/**
 * One-way import of projects, milestones, updates, tasks and resources from a previous vault.
 * The source is only read. Notes, calendar events, subscriptions, schedules and meetings stay
 * on disk untouched and are not carried over.
 */
export async function importLegacyVault(
  core: WorkspaceCore,
  root: string,
  options: ImportOptions = {}
): Promise<ImportReport> {
  const source = path.resolve(root)
  const stat = await fs.stat(source).catch(() => null)
  if (!stat?.isDirectory()) throw new CoreError('invalid-input', `Not a folder: ${source}`)

  const key = sourceKey(source)
  const previous = core.store.getMeta(key)
  if (previous && !options.force) {
    throw new CoreError('conflict', `This vault was already imported on ${previous}`, {
      importedAt: previous
    })
  }

  const objectFormat = isObjectWorkspace(source)
  const warnings: string[] = []
  takeFormulaCellCount()
  const [projectSnapshot, resourceSnapshot] = await Promise.all([
    new ProjectStore(source).read(),
    new ResourceStore(source).read()
  ])
  let tasks = await new TaskStore(source).read()
  if (tasks.length === 0 && !objectFormat) {
    const fallback = await readJson<CalendarTask[] | { tasks?: CalendarTask[] }>(
      getVaultCalendarTasksPath(source)
    )
    const list = Array.isArray(fallback) ? fallback : (fallback?.tasks ?? [])
    if (list.length) {
      tasks = list
      warnings.push('Tasks were read from calendar/tasks.json, an older layout.')
    }
  }
  const formulaCells = takeFormulaCellCount()
  if (formulaCells > 0) {
    warnings.push(
      `${formulaCells} spreadsheet formula cell${formulaCells === 1 ? '' : 's'} in the old vault were imported as their stored values.`
    )
  }
  if (projectSnapshot.projects.length === 0 && tasks.length === 0) {
    warnings.push(
      'No projects or tasks were found. If this vault is older than the per-record layout, open it once in the previous version of the app to upgrade it, then import again.'
    )
  }

  const report: ImportReport = {
    source,
    format: objectFormat ? 'workspace-format-2' : 'per-record-files',
    dryRun: options.dryRun ?? false,
    imported: { projects: 0, milestones: 0, updates: 0, tasks: 0, resources: 0, relations: 0 },
    skipped: { meetings: 0, notebookResources: 0, internalResources: 0 },
    convertedNotebookResources: 0,
    warnings
  }

  const prepared = await prepareResources(
    source,
    projectSnapshot.projects,
    resourceSnapshot,
    report
  )
  const apply = (): void => writeAll(core, projectSnapshot.projects, tasks, prepared, report)
  if (options.dryRun) {
    // Same code path as a real import, rolled back, so the counts are exact.
    core.store.dryRun(apply)
  } else {
    core.store.transact(() => {
      apply()
      core.store.setMeta(key, core.ctx.now().toISOString())
    }, 'import')
  }
  return report
}

interface PreparedResources {
  resources: ResourceRef[]
  /** Source resource id to the id it has in the new store (after conversion and de-duplication). */
  idMap: Map<string, string>
  locators: ResourceLocator[]
  relations: ResourceRelation[]
}

async function prepareResources(
  root: string,
  projects: Project[],
  snapshot: {
    resources: ResourceRef[]
    relations: ResourceRelation[]
    locators: ResourceLocator[]
  },
  report: ImportReport
): Promise<PreparedResources> {
  const candidates = new Map<string, ResourceRef>()
  for (const resource of snapshot.resources) candidates.set(resource.id, resource)
  for (const project of projects) {
    for (const ref of project.resourceRefs ?? []) {
      if (!candidates.has(ref.id)) candidates.set(ref.id, ref)
    }
  }

  const idMap = new Map<string, string>()
  const byUri = new Map<string, ResourceRef>()
  const locators: ResourceLocator[] = []

  for (const original of candidates.values()) {
    if (INTERNAL_KINDS.has(original.kind)) {
      report.skipped.internalResources += 1
      continue
    }
    let resource = original
    const notebookPath = notebookPathFromResource(original)
    if (original.type === 'notebook' || original.kind === 'notebook' || notebookPath) {
      const converted = notebookPath
        ? await convertNotebookResource(root, original, notebookPath)
        : null
      if (!converted) {
        report.skipped.notebookResources += 1
        report.warnings.push(`Notebook resource "${original.title}" was not carried over.`)
        continue
      }
      resource = converted.resource
      locators.push({ ...converted.locator, resourceId: resource.id })
      report.convertedNotebookResources += 1
    } else if (original.provider === 'google-drive') {
      if (!/^https?:\/\//i.test(original.canonicalUri)) {
        report.warnings.push(`Drive resource "${original.title}" has no web link and was skipped.`)
        report.skipped.internalResources += 1
        continue
      }
      resource = { ...original, provider: 'web', kind: 'url' }
    }
    const duplicate = byUri.get(resource.canonicalUri)
    if (duplicate) {
      idMap.set(original.id, duplicate.id)
      continue
    }
    byUri.set(resource.canonicalUri, resource)
    idMap.set(original.id, resource.id)
  }

  for (const locator of snapshot.locators) {
    const mapped = idMap.get(locator.resourceId)
    if (mapped && !locators.some((entry) => entry.resourceId === mapped)) {
      locators.push({ ...locator, resourceId: mapped })
    }
  }

  const relations: ResourceRelation[] = []
  for (const relation of snapshot.relations) {
    if (relation.fromKind !== 'project' && relation.fromKind !== 'resource') continue
    if (relation.toKind !== 'resource') continue
    const toId = idMap.get(relation.toId)
    const fromId = relation.fromKind === 'resource' ? idMap.get(relation.fromId) : relation.fromId
    if (!toId || !fromId) continue
    relations.push({ ...relation, fromId, toId })
  }

  return { resources: [...byUri.values()], idMap, locators, relations }
}

async function convertNotebookResource(
  root: string,
  resource: ResourceRef,
  notebookPath: string
): Promise<{ resource: ResourceRef; locator: ResourceLocator } | null> {
  for (const base of ['workspace', 'notebooks']) {
    const absolute = path.join(root, base, notebookPath)
    const stat = await fs.stat(absolute).catch(() => null)
    if (!stat) continue
    const converted = normalizeResourceInput({
      canonicalUri: pathToFileURL(absolute).href,
      provider: 'filesystem',
      kind: stat.isDirectory() ? 'local-folder' : 'local-file',
      title: resource.title,
      labels: resource.labels
    })
    return {
      resource: {
        ...converted,
        createdAt: resource.createdAt,
        projectIds: resource.projectIds
      },
      locator: {
        resourceId: converted.id,
        deviceId: '',
        provider: 'filesystem',
        path: absolute,
        observedName: path.basename(absolute),
        observedParent: path.dirname(absolute),
        updatedAt: new Date().toISOString()
      }
    }
  }
  return null
}

function writeAll(
  core: WorkspaceCore,
  projects: Project[],
  sourceTasks: CalendarTask[],
  prepared: PreparedResources,
  report: ImportReport
): void {
  const { store } = core
  const projectIds = new Set(projects.map((project) => project.id))
  const milestoneByProject = new Map<string, Set<string>>()
  const linkIds = new Map<string, Set<string>>()
  const link = (resourceId: string, projectId: string): void => {
    if (!projectIds.has(projectId)) return
    const set = linkIds.get(resourceId) ?? new Set<string>()
    set.add(projectId)
    linkIds.set(resourceId, set)
  }

  for (const project of projects) {
    store.putProject(project)
    report.imported.projects += 1
    const milestones = new Set<string>()
    ;(project.milestones ?? []).forEach((milestone, index) => {
      store.putMilestone(project.id, milestone, index)
      milestones.add(milestone.id)
      report.imported.milestones += 1
    })
    milestoneByProject.set(project.id, milestones)
    for (const update of project.updates ?? []) {
      store.putUpdate({ ...update, projectId: project.id })
      report.imported.updates += 1
    }
    report.skipped.meetings += project.meetings?.length ?? 0
    for (const ref of project.resourceRefs ?? []) {
      const mapped = prepared.idMap.get(ref.id)
      if (mapped) link(mapped, project.id)
    }
  }

  for (const resource of prepared.resources) {
    for (const projectId of resource.projectIds ?? []) link(resource.id, projectId)
  }
  for (const relation of prepared.relations) {
    if (relation.type === 'project_contains_resource' && relation.fromKind === 'project') {
      link(relation.toId, relation.fromId)
    }
  }

  for (const resource of prepared.resources) {
    store.putResource({ ...resource, projectIds: [...(linkIds.get(resource.id) ?? [])] })
    report.imported.resources += 1
  }
  for (const locator of prepared.locators) {
    store.putLocator({ ...locator, deviceId: store.deviceId })
  }
  for (const relation of prepared.relations) {
    store.putRelation(relation)
    report.imported.relations += 1
  }

  const taskIds = new Set(sourceTasks.map((task) => task.id))
  let tasks = sourceTasks.map((task) =>
    sanitizeTask(task, projectIds, milestoneByProject, taskIds, report)
  )
  if (validateTaskRelationships(tasks).length) {
    report.warnings.push('Task dependencies formed a cycle or pointed nowhere and were removed.')
    tasks = tasks.map((task) => ({ ...task, dependencyIds: [], parentTaskId: undefined }))
  }
  for (const task of tasks) {
    store.putTask(task)
    report.imported.tasks += 1
  }
}

function sanitizeTask(
  task: CalendarTask,
  projectIds: Set<string>,
  milestoneByProject: Map<string, Set<string>>,
  taskIds: Set<string>,
  report: ImportReport
): CalendarTask {
  // Schedules (the only writers of these fields) no longer exist.
  const rest: CalendarTask = { ...task }
  delete rest.automationSource
  delete rest.automationSourceKey
  let projectId = rest.projectId
  let milestoneId = rest.milestoneId
  if (projectId && !projectIds.has(projectId)) {
    report.warnings.push(`Task "${task.title}" pointed at a missing project and was unassigned.`)
    projectId = undefined
    milestoneId = undefined
  }
  if (milestoneId && !(projectId && milestoneByProject.get(projectId)?.has(milestoneId))) {
    milestoneId = undefined
  }
  const status = rest.status ?? (rest.completed ? 'completed' : 'pending')
  return {
    ...rest,
    projectId,
    milestoneId,
    status,
    completed: status === 'completed',
    tags: rest.tags ?? [],
    reminders: rest.reminders ?? [],
    createdAt: rest.createdAt ?? new Date().toISOString(),
    dependencyIds: (rest.dependencyIds ?? []).filter((id) => taskIds.has(id)),
    parentTaskId:
      rest.parentTaskId && taskIds.has(rest.parentTaskId) ? rest.parentTaskId : undefined
  }
}
