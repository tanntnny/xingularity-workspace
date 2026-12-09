import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type {
  CalendarTask,
  Project,
  ProjectMilestone,
  ProjectUpdate,
  ResourceLocator,
  ResourceRef,
  ResourceRelation
} from '../shared/types'
import { normalizeProjectIcon } from '../shared/projectIcons'
import { type Row, type SqlParam, openDatabase, toCoreError } from './db'
import { CoreError } from './errors'

export type Actor = 'app' | 'cli' | 'mcp' | 'import' | 'system'
export type EntityKind =
  | 'project'
  | 'milestone'
  | 'update'
  | 'task'
  | 'view'
  | 'resource'
  | 'relation'
  | 'folder'
  | 'note'

export interface JournalEntry {
  entity: EntityKind
  id: string
  op: 'create' | 'update' | 'delete'
  /** Row version before the write; null when the row did not exist. */
  before: number | null
  summary: string
}

export interface TaskViewRecord {
  id: string
  name: string
  kind: 'table' | 'board' | 'calendar'
  /** Filters, grouping, sorting and calendar mode; interpreted by the renderer. */
  config: Record<string, unknown>
  createdAt: string
  updatedAt: string
}

export interface ChangeRecord {
  seq: number
  at: string
  actor: Actor
  entity: EntityKind
  entityId: string
  op: JournalEntry['op']
  summary: string
}

export interface SearchHit {
  entity: 'project' | 'task' | 'resource' | 'milestone' | 'update' | 'note'
  id: string
  title: string
  snippet: string
}

export interface StoredPlan {
  operation: string
  input: string
  actor: string
  expiresAt: string
  /** JSON list of {entity, id, version} for every row the operation modifies. */
  touched: string
}

export interface StoreOptions {
  path: string
  actor?: Actor
  now?: () => Date
  deviceId?: string
}

type Json = Record<string, unknown>

/** Stored in their own tables (or dropped), so they are not duplicated in the project document. */
const PROJECT_DERIVED_FIELDS = [
  'milestones',
  'updates',
  'resourceRefs',
  'tasks',
  'meetings',
  'tasksSheetId',
  'milestonesSheetId'
] as const

const TABLES = {
  project: 'projects',
  milestone: 'milestones',
  update: 'project_updates',
  task: 'tasks',
  view: 'task_views',
  resource: 'resources',
  folder: 'workspace_folders'
} as const

export interface FolderRecord {
  id: string
  name: string
  createdAt: string
  updatedAt: string
}

export interface NoteIndexEntry {
  folderId: string
  relPath: string
  title: string
  tags: string[]
  links: string[]
  mtimeMs: number
  size: number
  updatedAt: string
}

export function newId(prefix: string): string {
  return `${prefix}-${randomUUID()}`
}

export class WorkspaceStore {
  readonly storeId: string
  readonly deviceId: string
  private depth = 0
  private journal: JournalEntry[] | null = null
  private readonly now: () => Date

  private constructor(
    private readonly db: DatabaseSync,
    private readonly actor: Actor,
    options: StoreOptions
  ) {
    this.now = options.now ?? (() => new Date())
    this.storeId = this.ensureMeta('storeId', () => randomUUID())
    this.deviceId = options.deviceId ?? this.ensureMeta('deviceId', () => randomUUID())
  }

  static open(options: StoreOptions): WorkspaceStore {
    return new WorkspaceStore(openDatabase(options.path), options.actor ?? 'app', options)
  }

  close(): void {
    this.db.close()
  }

  /** The underlying connection, for read-only diagnostics such as the schema version. */
  get database(): DatabaseSync {
    return this.db
  }

  /** Changes whenever another connection commits; cheap enough to poll about once a second. */
  dataVersion(): number {
    return (this.db.prepare('PRAGMA data_version').get() as { data_version: number }).data_version
  }

  backupTo(file: string): void {
    const escaped = file.replace(/'/g, "''")
    this.db.exec(`VACUUM INTO '${escaped}'`)
  }

  // ---- transactions -----------------------------------------------------------------

  /**
   * Commits fn atomically and returns what it wrote, attributed to `actor`. Nested calls join
   * the outer transaction and keep its actor.
   */
  transact<T>(fn: () => T, actor: Actor = this.actor): { result: T; journal: JournalEntry[] } {
    return this.runTransaction(fn, 'commit', actor)
  }

  /** Runs fn, reports what it would write, and rolls everything back. */
  dryRun<T>(fn: () => T): { result: T; journal: JournalEntry[] } {
    return this.runTransaction(fn, 'rollback', this.actor)
  }

  private runTransaction<T>(
    fn: () => T,
    finish: 'commit' | 'rollback',
    actor: Actor
  ): { result: T; journal: JournalEntry[] } {
    const outer = this.depth === 0
    const savepoint = `sp_${this.depth}`
    try {
      if (outer) {
        this.db.exec('BEGIN IMMEDIATE')
        this.journal = []
      } else {
        this.db.exec(`SAVEPOINT ${savepoint}`)
      }
      this.depth += 1
      const mark = this.journal?.length ?? 0
      let result: T
      try {
        result = fn()
      } catch (error) {
        this.depth -= 1
        if (outer) {
          this.db.exec('ROLLBACK')
          this.journal = null
        } else {
          this.db.exec(`ROLLBACK TO ${savepoint}`)
          this.db.exec(`RELEASE ${savepoint}`)
          this.journal?.splice(mark)
        }
        throw error
      }
      this.depth -= 1
      const journal = (this.journal ?? []).slice(mark)
      if (outer) {
        if (finish === 'commit') {
          this.recordChanges(journal, actor)
          this.db.exec('COMMIT')
        } else {
          this.db.exec('ROLLBACK')
        }
        this.journal = null
      } else if (finish === 'rollback') {
        this.db.exec(`ROLLBACK TO ${savepoint}`)
        this.db.exec(`RELEASE ${savepoint}`)
        this.journal?.splice(mark)
      } else {
        this.db.exec(`RELEASE ${savepoint}`)
      }
      return { result, journal }
    } catch (error) {
      throw toCoreError(error)
    }
  }

  private inTransaction<T>(fn: () => T): T {
    return this.depth > 0 ? fn() : this.transact(fn).result
  }

  private recordChanges(journal: JournalEntry[], actor: Actor): void {
    const at = this.now().toISOString()
    const insert = this.db.prepare(
      'INSERT INTO changes (at, actor, entity, entity_id, op, summary) VALUES (?, ?, ?, ?, ?, ?)'
    )
    for (const entry of journal) {
      insert.run(at, actor, entry.entity, entry.id, entry.op, entry.summary)
    }
  }

  // ---- low-level helpers ------------------------------------------------------------

  private get(sql: string, ...params: SqlParam[]): Row | undefined {
    return this.db.prepare(sql).get(...params) as Row | undefined
  }

  private all(sql: string, ...params: SqlParam[]): Row[] {
    return this.db.prepare(sql).all(...params) as Row[]
  }

  private exec(sql: string, ...params: SqlParam[]): void {
    this.db.prepare(sql).run(...params)
  }

  private ensureMeta(key: string, create: () => string): string {
    const row = this.get('SELECT value FROM meta WHERE key = ?', key)
    if (row) return String(row.value)
    const value = create()
    this.exec('INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)', key, value)
    return String((this.get('SELECT value FROM meta WHERE key = ?', key) as Row).value)
  }

  getMeta(key: string): string | undefined {
    const row = this.get('SELECT value FROM meta WHERE key = ?', key)
    return row ? String(row.value) : undefined
  }

  setMeta(key: string, value: string): void {
    this.exec(
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      key,
      value
    )
  }

  /** Current row version, or null when the row is absent. */
  versionOf(entity: keyof typeof TABLES, id: string): number | null {
    const row = this.get(`SELECT version FROM ${TABLES[entity]} WHERE id = ?`, id)
    return row ? Number(row.version) : null
  }

  private upsert(
    entity: keyof typeof TABLES,
    id: string,
    columns: Record<string, SqlParam>,
    data: Json,
    summary: string
  ): void {
    const table = TABLES[entity]
    const before = this.versionOf(entity, id)
    const names = Object.keys(columns)
    const values = Object.values(columns)
    const json = JSON.stringify(data)
    if (before === null) {
      this.exec(
        `INSERT INTO ${table} (id, ${names.join(', ')}, data) VALUES (?, ${names.map(() => '?').join(', ')}, ?)`,
        id,
        ...values,
        json
      )
    } else {
      this.exec(
        `UPDATE ${table} SET ${names.map((name) => `${name} = ?`).join(', ')}, data = ?, version = version + 1 WHERE id = ?`,
        ...values,
        json,
        id
      )
    }
    this.journal?.push({ entity, id, op: before === null ? 'create' : 'update', before, summary })
  }

  private remove(entity: keyof typeof TABLES, id: string, summary: string): boolean {
    const before = this.versionOf(entity, id)
    if (before === null) return false
    this.exec(`DELETE FROM ${TABLES[entity]} WHERE id = ?`, id)
    this.unindex(entity, id)
    this.journal?.push({ entity, id, op: 'delete', before, summary })
    return true
  }

  // ---- projects -----------------------------------------------------------------------

  listProjects(options: { includeArchived?: boolean } = {}): Project[] {
    const rows = this.all(
      `SELECT * FROM projects ${options.includeArchived === false ? "WHERE state = 'active'" : ''} ORDER BY position, updated_at DESC`
    )
    if (rows.length === 0) return []
    const milestones = this.groupByProject(this.all('SELECT * FROM milestones ORDER BY position'))
    const updates = this.groupByProject(
      this.all('SELECT * FROM project_updates ORDER BY created_at')
    )
    const links = new Map<string, string[]>()
    for (const row of this.all('SELECT resource_id, project_id FROM resource_links')) {
      const list = links.get(String(row.project_id)) ?? []
      list.push(String(row.resource_id))
      links.set(String(row.project_id), list)
    }
    const resources = new Map(this.listResources().map((resource) => [resource.id, resource]))
    return rows.map((row) => {
      const id = String(row.id)
      return this.hydrateProject(
        row,
        (milestones.get(id) ?? []).map((entry) => this.rowData<ProjectMilestone>(entry)),
        (updates.get(id) ?? []).map((entry) => this.rowData<ProjectUpdate>(entry)),
        (links.get(id) ?? [])
          .map((resourceId) => resources.get(resourceId))
          .filter((resource): resource is ResourceRef => Boolean(resource))
      )
    })
  }

  getProject(id: string): Project {
    const row = this.get('SELECT * FROM projects WHERE id = ?', id)
    if (!row) throw new CoreError('not-found', `Project not found: ${id}`)
    return this.hydrateProject(
      row,
      this.listMilestones(id),
      this.listUpdates(id),
      this.projectResources(id)
    )
  }

  findProject(id: string): Project | undefined {
    return this.get('SELECT 1 AS ok FROM projects WHERE id = ?', id)
      ? this.getProject(id)
      : undefined
  }

  /** Writes the project record; milestones, updates and resource links have their own writers. */
  putProject(project: Project): void {
    this.inTransaction(() => {
      const existing = this.get('SELECT position FROM projects WHERE id = ?', project.id)
      const position = existing
        ? Number(existing.position)
        : Number(
            (this.get('SELECT COALESCE(MIN(position), 0) - 1 AS next FROM projects') as Row).next
          )
      const data: Json = { ...project }
      for (const derived of PROJECT_DERIVED_FIELDS) delete data[derived]
      this.upsert(
        'project',
        project.id,
        {
          name: project.name,
          state: project.state,
          position,
          updated_at: project.updatedAt
        },
        data,
        project.name
      )
      this.index('project', project.id, project.name, [
        project.description,
        ...(project.tags ?? [])
      ])
    })
  }

  /**
   * Deleting a project removes its milestones, updates and resource links with it. Tasks are
   * not deleted here: the caller chooses between deleting them and unassigning them first.
   */
  deleteProject(id: string): boolean {
    return this.inTransaction(() => {
      const project = this.findProject(id)
      if (!project) return false
      for (const milestone of project.milestones ?? []) this.unindex('milestone', milestone.id)
      for (const update of project.updates ?? []) this.unindex('update', update.id)
      return this.remove('project', id, project.name)
    })
  }

  private hydrateProject(
    row: Row,
    milestones: ProjectMilestone[],
    updates: ProjectUpdate[],
    resourceRefs: ResourceRef[]
  ): Project {
    const data = this.rowData<Project>(row)
    return {
      ...data,
      id: String(row.id),
      name: String(row.name),
      icon: normalizeProjectIcon(data.icon, String(row.id)),
      state: String(row.state) as Project['state'],
      updatedAt: String(row.updated_at),
      milestones,
      updates,
      resourceRefs
    }
  }

  private groupByProject(rows: Row[]): Map<string, Row[]> {
    const grouped = new Map<string, Row[]>()
    for (const row of rows) {
      const key = String(row.project_id)
      const list = grouped.get(key) ?? []
      list.push(row)
      grouped.set(key, list)
    }
    return grouped
  }

  private rowData<T>(row: Row): T {
    return JSON.parse(String(row.data)) as T
  }

  // ---- milestones ---------------------------------------------------------------------

  listMilestones(projectId: string): ProjectMilestone[] {
    return this.all(
      'SELECT * FROM milestones WHERE project_id = ? ORDER BY position',
      projectId
    ).map((row) => this.rowData<ProjectMilestone>(row))
  }

  getMilestone(id: string): { milestone: ProjectMilestone; projectId: string } {
    const row = this.get('SELECT * FROM milestones WHERE id = ?', id)
    if (!row) throw new CoreError('not-found', `Milestone not found: ${id}`)
    return { milestone: this.rowData<ProjectMilestone>(row), projectId: String(row.project_id) }
  }

  putMilestone(projectId: string, milestone: ProjectMilestone, position?: number): void {
    this.inTransaction(() => {
      this.getProject(projectId)
      const existing = this.get('SELECT position FROM milestones WHERE id = ?', milestone.id)
      const next =
        position ??
        (existing
          ? Number(existing.position)
          : Number(
              (
                this.get(
                  'SELECT COALESCE(MAX(position), -1) + 1 AS next FROM milestones WHERE project_id = ?',
                  projectId
                ) as Row
              ).next
            ))
      this.upsert(
        'milestone',
        milestone.id,
        { project_id: projectId, position: next, updated_at: milestone.updatedAt },
        { ...milestone },
        milestone.title
      )
      this.index('milestone', milestone.id, milestone.title, [])
    })
  }

  /** Tasks in the milestone keep their project and lose the milestone (FK ON DELETE SET NULL). */
  deleteMilestone(id: string): boolean {
    return this.inTransaction(() => {
      const row = this.get('SELECT data FROM milestones WHERE id = ?', id)
      if (!row) return false
      this.touchTasks('SELECT id FROM tasks WHERE milestone_id = ?', id)
      return this.remove('milestone', id, this.rowData<ProjectMilestone>(row).title)
    })
  }

  reorderMilestones(projectId: string, orderedIds: string[]): void {
    this.inTransaction(() => {
      orderedIds.forEach((id, index) => {
        this.exec(
          'UPDATE milestones SET position = ?, version = version + 1 WHERE id = ? AND project_id = ?',
          index,
          id,
          projectId
        )
      })
    })
  }

  // ---- project updates ----------------------------------------------------------------

  listUpdates(projectId: string): ProjectUpdate[] {
    return this.all(
      'SELECT * FROM project_updates WHERE project_id = ? ORDER BY created_at',
      projectId
    ).map((row) => this.rowData<ProjectUpdate>(row))
  }

  getUpdate(id: string): ProjectUpdate {
    const row = this.get('SELECT * FROM project_updates WHERE id = ?', id)
    if (!row) throw new CoreError('not-found', `Project update not found: ${id}`)
    return this.rowData<ProjectUpdate>(row)
  }

  putUpdate(update: ProjectUpdate): void {
    this.inTransaction(() => {
      this.getProject(update.projectId)
      this.upsert(
        'update',
        update.id,
        {
          project_id: update.projectId,
          created_at: update.createdAt,
          updated_at: update.updatedAt
        },
        { ...update },
        `${update.status} update`
      )
      this.index('update', update.id, `${update.status} update`, [update.markdown])
    })
  }

  deleteUpdate(id: string): boolean {
    return this.remove('update', id, 'update')
  }

  // ---- tasks ----------------------------------------------------------------------------

  listTasks(
    filter: { projectId?: string; status?: string; milestoneId?: string } = {}
  ): CalendarTask[] {
    const where: string[] = []
    const params: SqlParam[] = []
    if (filter.projectId) {
      where.push('project_id = ?')
      params.push(filter.projectId)
    }
    if (filter.milestoneId) {
      where.push('milestone_id = ?')
      params.push(filter.milestoneId)
    }
    if (filter.status) {
      where.push('status = ?')
      params.push(filter.status)
    }
    return this.all(
      `SELECT * FROM tasks ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at, id`,
      ...params
    ).map((row) => this.hydrateTask(row))
  }

  getTask(id: string): CalendarTask {
    const row = this.get('SELECT * FROM tasks WHERE id = ?', id)
    if (!row) throw new CoreError('not-found', `Task not found: ${id}`)
    return this.hydrateTask(row)
  }

  findTask(id: string): CalendarTask | undefined {
    const row = this.get('SELECT * FROM tasks WHERE id = ?', id)
    return row ? this.hydrateTask(row) : undefined
  }

  putTask(task: CalendarTask): void {
    this.inTransaction(() => {
      const status = task.status ?? (task.completed ? 'completed' : 'pending')
      this.upsert(
        'task',
        task.id,
        {
          project_id: task.projectId ?? null,
          milestone_id: task.milestoneId ?? null,
          status,
          priority: task.priority,
          date: task.date ?? null,
          end_date: task.endDate ?? null,
          series_id: task.recurrence?.seriesId ?? null,
          created_at: task.createdAt,
          updated_at: task.updatedAt ?? task.createdAt
        },
        { ...task, status, completed: status === 'completed' || task.completed },
        task.title
      )
      this.index('task', task.id, task.title, [task.description, ...task.tags])
    })
  }

  deleteTask(id: string): boolean {
    return this.inTransaction(() => {
      const task = this.findTask(id)
      return task ? this.remove('task', id, task.title) : false
    })
  }

  /** Marks dependants of a removed row as written so plans that read them go stale. */
  private touchTasks(sql: string, ...params: SqlParam[]): void {
    for (const row of this.all(sql, ...params)) {
      const id = String(row.id)
      const before = this.versionOf('task', id)
      this.exec('UPDATE tasks SET version = version + 1 WHERE id = ?', id)
      this.journal?.push({
        entity: 'task',
        id,
        op: 'update',
        before,
        summary: this.getTask(id).title
      })
    }
  }

  /** Detaches every task from a project before the project is deleted. */
  unassignProjectTasks(projectId: string): string[] {
    return this.inTransaction(() => {
      const ids = this.all('SELECT id FROM tasks WHERE project_id = ?', projectId).map((row) =>
        String(row.id)
      )
      this.touchTasks('SELECT id FROM tasks WHERE project_id = ?', projectId)
      this.exec(
        'UPDATE tasks SET project_id = NULL, milestone_id = NULL WHERE project_id = ?',
        projectId
      )
      return ids
    })
  }

  private hydrateTask(row: Row): CalendarTask {
    const data = this.rowData<CalendarTask>(row)
    const status = String(row.status) as CalendarTask['status']
    return {
      ...data,
      projectId: row.project_id == null ? undefined : String(row.project_id),
      milestoneId: row.milestone_id == null ? undefined : String(row.milestone_id),
      status,
      completed: status === 'completed',
      priority: String(row.priority) as CalendarTask['priority'],
      date: row.date == null ? undefined : String(row.date),
      endDate: row.end_date == null ? undefined : String(row.end_date),
      updatedAt: String(row.updated_at)
    }
  }

  // ---- saved task views -----------------------------------------------------------------

  listViews(): TaskViewRecord[] {
    return this.all('SELECT * FROM task_views ORDER BY position, name').map((row) =>
      this.rowData<TaskViewRecord>(row)
    )
  }

  getView(id: string): TaskViewRecord {
    const row = this.get('SELECT * FROM task_views WHERE id = ?', id)
    if (!row) throw new CoreError('not-found', `View not found: ${id}`)
    return this.rowData<TaskViewRecord>(row)
  }

  putView(view: TaskViewRecord): void {
    this.inTransaction(() => {
      const existing = this.get('SELECT position FROM task_views WHERE id = ?', view.id)
      const position = existing
        ? Number(existing.position)
        : Number(
            (this.get('SELECT COALESCE(MAX(position), -1) + 1 AS next FROM task_views') as Row).next
          )
      this.upsert(
        'view',
        view.id,
        { name: view.name, kind: view.kind, position, updated_at: view.updatedAt },
        { ...view },
        view.name
      )
    })
  }

  deleteView(id: string): boolean {
    return this.remove('view', id, 'view')
  }

  // ---- resources --------------------------------------------------------------------------

  listResources(): ResourceRef[] {
    const links = new Map<string, string[]>()
    for (const row of this.all('SELECT resource_id, project_id FROM resource_links')) {
      const list = links.get(String(row.resource_id)) ?? []
      list.push(String(row.project_id))
      links.set(String(row.resource_id), list)
    }
    return this.all('SELECT * FROM resources ORDER BY title COLLATE NOCASE').map((row) =>
      this.hydrateResource(row, links.get(String(row.id)) ?? [])
    )
  }

  getResource(id: string): ResourceRef {
    const row = this.get('SELECT * FROM resources WHERE id = ?', id)
    if (!row) throw new CoreError('not-found', `Resource not found: ${id}`)
    return this.hydrateResource(row, this.linkedProjectIds(id))
  }

  findResourceByUri(canonicalUri: string): ResourceRef | undefined {
    const row = this.get('SELECT * FROM resources WHERE canonical_uri = ?', canonicalUri)
    return row ? this.hydrateResource(row, this.linkedProjectIds(String(row.id))) : undefined
  }

  /** projectIds, when present, replaces the resource's project links. */
  putResource(resource: ResourceRef): void {
    this.inTransaction(() => {
      const clash = this.findResourceByUri(resource.canonicalUri)
      if (clash && clash.id !== resource.id) {
        throw new CoreError('conflict', `A resource already exists for ${resource.canonicalUri}`, {
          resourceId: clash.id
        })
      }
      const { projectIds, ...data } = resource
      this.upsert(
        'resource',
        resource.id,
        {
          kind: resource.kind,
          provider: resource.provider,
          title: resource.title,
          canonical_uri: resource.canonicalUri,
          state: resource.state,
          updated_at: resource.updatedAt
        },
        data,
        resource.title
      )
      if (projectIds) this.setResourceLinks(resource.id, projectIds)
      this.index('resource', resource.id, resource.title, [
        resource.canonicalUri,
        ...(resource.labels ?? []).map((label) => `${label.key} ${label.value}`)
      ])
    })
  }

  deleteResource(id: string): boolean {
    return this.remove('resource', id, 'resource')
  }

  setResourceLinks(resourceId: string, projectIds: string[]): void {
    this.inTransaction(() => {
      for (const projectId of projectIds) this.getProject(projectId)
      this.exec('DELETE FROM resource_links WHERE resource_id = ?', resourceId)
      for (const projectId of new Set(projectIds)) {
        this.exec(
          'INSERT INTO resource_links (resource_id, project_id) VALUES (?, ?)',
          resourceId,
          projectId
        )
      }
      this.exec('UPDATE resources SET version = version + 1 WHERE id = ?', resourceId)
    })
  }

  private linkedProjectIds(resourceId: string): string[] {
    return this.all('SELECT project_id FROM resource_links WHERE resource_id = ?', resourceId).map(
      (row) => String(row.project_id)
    )
  }

  private projectResources(projectId: string): ResourceRef[] {
    return this.all(
      'SELECT r.* FROM resources r JOIN resource_links l ON l.resource_id = r.id WHERE l.project_id = ? ORDER BY r.title COLLATE NOCASE',
      projectId
    ).map((row) => this.hydrateResource(row, this.linkedProjectIds(String(row.id))))
  }

  private hydrateResource(row: Row, projectIds: string[]): ResourceRef {
    const data = this.rowData<ResourceRef>(row)
    return {
      ...data,
      id: String(row.id),
      title: String(row.title),
      canonicalUri: String(row.canonical_uri),
      state: String(row.state) as ResourceRef['state'],
      updatedAt: String(row.updated_at),
      projectIds
    }
  }

  listRelations(): ResourceRelation[] {
    return this.all('SELECT data FROM resource_relations').map((row) =>
      this.rowData<ResourceRelation>(row)
    )
  }

  putRelation(relation: ResourceRelation): void {
    this.inTransaction(() => {
      const existed = this.get('SELECT 1 AS ok FROM resource_relations WHERE id = ?', relation.id)
      this.exec(
        `INSERT INTO resource_relations (id, from_id, to_id, type, data) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET from_id = excluded.from_id, to_id = excluded.to_id,
           type = excluded.type, data = excluded.data`,
        relation.id,
        relation.fromId,
        relation.toId,
        relation.type,
        JSON.stringify(relation)
      )
      this.journal?.push({
        entity: 'relation',
        id: relation.id,
        op: existed ? 'update' : 'create',
        before: existed ? 1 : null,
        summary: `${relation.type}`
      })
    })
  }

  deleteRelation(id: string): boolean {
    const existed = this.get('SELECT 1 AS ok FROM resource_relations WHERE id = ?', id)
    if (!existed) return false
    this.exec('DELETE FROM resource_relations WHERE id = ?', id)
    this.journal?.push({ entity: 'relation', id, op: 'delete', before: 1, summary: 'relation' })
    return true
  }

  getLocator(resourceId: string, deviceId = this.deviceId): ResourceLocator | undefined {
    const row = this.get(
      'SELECT data FROM resource_locators WHERE resource_id = ? AND device_id = ?',
      resourceId,
      deviceId
    )
    return row ? this.rowData<ResourceLocator>(row) : undefined
  }

  listLocators(): ResourceLocator[] {
    return this.all('SELECT data FROM resource_locators').map((row) =>
      this.rowData<ResourceLocator>(row)
    )
  }

  putLocator(locator: ResourceLocator): void {
    this.exec(
      `INSERT INTO resource_locators (resource_id, device_id, data) VALUES (?, ?, ?)
       ON CONFLICT(resource_id, device_id) DO UPDATE SET data = excluded.data`,
      locator.resourceId,
      locator.deviceId,
      JSON.stringify(locator)
    )
  }

  deleteLocator(resourceId: string, deviceId = this.deviceId): void {
    this.exec(
      'DELETE FROM resource_locators WHERE resource_id = ? AND device_id = ?',
      resourceId,
      deviceId
    )
  }

  // ---- workspace folders ------------------------------------------------------------------

  listFolders(): Array<FolderRecord & { path: string | null }> {
    const paths = new Map<string, string>()
    for (const row of this.all(
      'SELECT folder_id, path FROM folder_locators WHERE device_id = ?',
      this.deviceId
    )) {
      paths.set(String(row.folder_id), String(row.path))
    }
    return this.all('SELECT * FROM workspace_folders ORDER BY position, name').map((row) => ({
      ...this.rowData<FolderRecord>(row),
      path: paths.get(String(row.id)) ?? null
    }))
  }

  getFolder(id: string): FolderRecord & { path: string | null } {
    const found = this.listFolders().find((folder) => folder.id === id)
    if (!found) throw new CoreError('not-found', `Folder not found: ${id}`)
    return found
  }

  putFolder(folder: FolderRecord): void {
    this.inTransaction(() => {
      const existing = this.get('SELECT position FROM workspace_folders WHERE id = ?', folder.id)
      const position = existing
        ? Number(existing.position)
        : Number(
            (
              this.get(
                'SELECT COALESCE(MAX(position), -1) + 1 AS next FROM workspace_folders'
              ) as Row
            ).next
          )
      this.upsert(
        'folder',
        folder.id,
        { name: folder.name, position, updated_at: folder.updatedAt },
        { ...folder },
        folder.name
      )
    })
  }

  setFolderPath(folderId: string, folderPath: string, deviceId = this.deviceId): void {
    this.exec(
      `INSERT INTO folder_locators (folder_id, device_id, path) VALUES (?, ?, ?)
       ON CONFLICT(folder_id, device_id) DO UPDATE SET path = excluded.path`,
      folderId,
      deviceId,
      folderPath
    )
  }

  deleteFolder(id: string): boolean {
    return this.remove('folder', id, 'folder')
  }

  reorderFolders(orderedIds: string[]): void {
    this.inTransaction(() => {
      orderedIds.forEach((id, position) => {
        const before = this.versionOf('folder', id)
        if (before === null) throw new CoreError('not-found', `Folder not found: ${id}`)
        this.exec(
          'UPDATE workspace_folders SET position = ?, version = version + 1 WHERE id = ?',
          position,
          id
        )
        this.journal?.push({ entity: 'folder', id, op: 'update', before, summary: 'reorder' })
      })
    })
  }

  // ---- note index (a cache of files on disk) ----------------------------------------------

  listNoteIndex(folderId?: string): NoteIndexEntry[] {
    const rows = folderId
      ? this.all('SELECT * FROM note_index WHERE folder_id = ? ORDER BY rel_path', folderId)
      : this.all('SELECT * FROM note_index ORDER BY folder_id, rel_path')
    return rows.map((row) => ({
      folderId: String(row.folder_id),
      relPath: String(row.rel_path),
      title: String(row.title),
      tags: JSON.parse(String(row.tags)) as string[],
      links: JSON.parse(String(row.links)) as string[],
      mtimeMs: Number(row.mtime_ms),
      size: Number(row.size),
      updatedAt: String(row.updated_at)
    }))
  }

  putNoteIndex(entry: NoteIndexEntry, body: string): void {
    this.exec(
      `INSERT INTO note_index (folder_id, rel_path, title, tags, links, mtime_ms, size, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(folder_id, rel_path) DO UPDATE SET title = excluded.title, tags = excluded.tags,
         links = excluded.links, mtime_ms = excluded.mtime_ms, size = excluded.size,
         updated_at = excluded.updated_at`,
      entry.folderId,
      entry.relPath,
      entry.title,
      JSON.stringify(entry.tags),
      JSON.stringify(entry.links),
      entry.mtimeMs,
      entry.size,
      entry.updatedAt
    )
    this.index('note', `${entry.folderId}:${entry.relPath}`, entry.title, [
      entry.relPath,
      entry.tags.join(' '),
      body
    ])
  }

  deleteNoteIndex(folderId: string, relPath: string): void {
    this.exec('DELETE FROM note_index WHERE folder_id = ? AND rel_path = ?', folderId, relPath)
    this.exec(
      "DELETE FROM search_index WHERE entity = 'note' AND entity_id = ?",
      `${folderId}:${relPath}`
    )
  }

  /**
   * Drops the index rows for a file and everything under it as a folder. Matches through the
   * primary key (`a/b/` <= path < `a/b0`, since `0` follows `/`), so a path that was never
   * indexed costs one index lookup instead of a read of the whole index.
   */
  deleteNoteIndexUnder(folderId: string, relPath: string): number {
    const rows = this.all(
      'SELECT rel_path FROM note_index WHERE folder_id = ? AND (rel_path = ? OR (rel_path >= ? AND rel_path < ?))',
      folderId,
      relPath,
      `${relPath}/`,
      `${relPath}0`
    )
    for (const row of rows) this.deleteNoteIndex(folderId, String(row.rel_path))
    return rows.length
  }

  /** Records a file write in the change log; files are not rows, so there is no version. */
  journalFile(entry: Omit<JournalEntry, 'before'>): void {
    this.journal?.push({ ...entry, before: null })
  }

  // ---- settings -------------------------------------------------------------------------

  getSetting<T>(key: string): T | undefined {
    const row = this.get('SELECT value FROM settings WHERE key = ?', key)
    return row ? (JSON.parse(String(row.value)) as T) : undefined
  }

  setSetting(key: string, value: unknown): void {
    if (value === undefined) {
      this.exec('DELETE FROM settings WHERE key = ?', key)
      return
    }
    this.exec(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      key,
      JSON.stringify(value)
    )
  }

  // ---- change log -------------------------------------------------------------------------

  recentChanges(limit = 50, actors?: Actor[]): ChangeRecord[] {
    const filter = actors?.length ? `WHERE actor IN (${actors.map(() => '?').join(', ')})` : ''
    return this.all(
      `SELECT * FROM changes ${filter} ORDER BY seq DESC LIMIT ?`,
      ...(actors ?? []),
      limit
    ).map((row) => ({
      seq: Number(row.seq),
      at: String(row.at),
      actor: String(row.actor) as Actor,
      entity: String(row.entity) as EntityKind,
      entityId: String(row.entity_id),
      op: String(row.op) as JournalEntry['op'],
      summary: String(row.summary)
    }))
  }

  // ---- approval plans ---------------------------------------------------------------------

  putPlan(tokenHash: string, plan: StoredPlan): void {
    this.exec(
      'INSERT INTO plans (token_hash, operation, input, actor, created_at, expires_at, touched) VALUES (?, ?, ?, ?, ?, ?, ?)',
      tokenHash,
      plan.operation,
      plan.input,
      plan.actor,
      this.now().toISOString(),
      plan.expiresAt,
      plan.touched
    )
  }

  /** Returns and deletes the plan in one step, so a token can be used once. */
  takePlan(tokenHash: string): StoredPlan | undefined {
    return this.transact(() => {
      const row = this.get('SELECT * FROM plans WHERE token_hash = ?', tokenHash)
      if (!row) return undefined
      this.exec('DELETE FROM plans WHERE token_hash = ?', tokenHash)
      return {
        operation: String(row.operation),
        input: String(row.input),
        actor: String(row.actor),
        expiresAt: String(row.expires_at),
        touched: String(row.touched)
      }
    }, 'system').result
  }

  pruneExpiredPlans(nowIso: string): void {
    this.exec('DELETE FROM plans WHERE expires_at <= ?', nowIso)
  }

  // ---- search ---------------------------------------------------------------------------

  private index(entity: SearchHit['entity'], id: string, title: string, body: unknown[]): void {
    this.exec('DELETE FROM search_index WHERE entity = ? AND entity_id = ?', entity, id)
    this.exec(
      'INSERT INTO search_index (entity, entity_id, title, body) VALUES (?, ?, ?, ?)',
      entity,
      id,
      title,
      body.filter((part): part is string => typeof part === 'string' && part.length > 0).join('\n')
    )
  }

  private unindex(entity: string, id: string): void {
    if (entity === 'view' || entity === 'relation') return
    if (entity === 'folder') {
      this.exec(
        "DELETE FROM search_index WHERE entity = 'note' AND substr(entity_id, 1, ?) = ?",
        id.length + 1,
        `${id}:`
      )
      return
    }
    this.exec('DELETE FROM search_index WHERE entity = ? AND entity_id = ?', entity, id)
  }

  search(query: string, limit = 20): SearchHit[] {
    const terms = query
      .split(/\s+/)
      .map((term) => term.replace(/["*]/g, '').trim())
      .filter(Boolean)
    if (terms.length === 0) return []
    const match = terms.map((term) => `"${term}"*`).join(' ')
    return this.all(
      `SELECT entity, entity_id, title, snippet(search_index, 3, '[', ']', '…', 12) AS snippet
       FROM search_index WHERE search_index MATCH ? ORDER BY rank LIMIT ?`,
      match,
      limit
    ).map((row) => ({
      entity: String(row.entity) as SearchHit['entity'],
      id: String(row.entity_id),
      title: String(row.title),
      snippet: String(row.snippet)
    }))
  }
}
