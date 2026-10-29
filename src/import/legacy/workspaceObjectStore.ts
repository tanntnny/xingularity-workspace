import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import matter from 'gray-matter'
import { joinSafe, assertSafeRelativePath } from '../../shared/pathSafety'
import {
  createSheetDocument,
  isSheetPath,
  recordsToSheetTab,
  sheetDocumentSchema,
  sheetRowRecord,
  WORKSPACE_CONTENT_ROOT,
  type SheetDocument,
  type SheetReadResult,
  type SheetRole,
  type SheetTab,
  type WorkspaceObject
} from '../../shared/workspaceObjects'
import type {
  Project,
  ProjectMeeting,
  ProjectUpdate,
  WorkspaceView,
  StickyNoteBoardState
} from '../../shared/types'
import { normalizeProjectIcon } from '../../shared/projectIcons'
import { rebaseSheetFormulas } from '../../shared/sheetEditing'
import {
  commitObjectFiles,
  contentRevision,
  readOptionalFile,
  recoverObjectTransactions,
  withObjectOperation
} from './workspaceObjectTransaction'
import { withWorkspaceMutationLock } from './workspaceMutationLock'
import { calculateSheet } from './sheetCalculation'
import { validateSheetDomains } from './sheetDomainValidation'

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`

export class WorkspaceObjectStore {
  readonly contentPath: string

  constructor(
    readonly root: string,
    contentRoot = WORKSPACE_CONTENT_ROOT
  ) {
    this.contentPath = path.join(root, contentRoot)
  }

  async files(onDirectory?: (directory: string) => void): Promise<string[]> {
    const files: string[] = []
    const visited = new Set<string>()
    const walk = async (directory: string): Promise<void> => {
      const absolute = directory ? joinSafe(this.contentPath, directory) : this.contentPath
      let real: string
      try {
        real = await fs.realpath(absolute)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
        throw error
      }
      if (visited.has(real)) return
      visited.add(real)
      for (const entry of await fs.readdir(absolute, { withFileTypes: true })) {
        if (entry.name.startsWith('.')) continue
        const relative = directory ? `${directory}/${entry.name}` : entry.name
        const stat = entry.isSymbolicLink()
          ? await fs.stat(joinSafe(this.contentPath, relative))
          : entry
        if (stat.isDirectory()) {
          onDirectory?.(relative)
          await walk(relative)
        } else if (stat.isFile()) files.push(relative)
      }
    }
    await walk('')
    return files.sort()
  }

  private locked<T>(action: () => Promise<T>): Promise<T> {
    return withWorkspaceMutationLock(this.root, async () => {
      await recoverObjectTransactions(this.root)
      return action()
    })
  }

  async list(): Promise<WorkspaceObject[]> {
    return this.locked(async () => {
      const items: WorkspaceObject[] = []
      const folders = new Set<string>()
      for (const relative of await this.files((directory) => folders.add(directory))) {
        const segments = relative.split('/')
        for (let end = 1; end < segments.length; end++)
          folders.add(segments.slice(0, end).join('/'))
        const stat = await fs.stat(joinSafe(this.contentPath, relative))
        const base = {
          path: relative,
          name: path.posix.basename(relative),
          updatedAt: stat.mtime.toISOString()
        }
        if (isSheetPath(relative)) {
          const { document } = await this.readSheetUnlocked(relative)
          items.push({
            ...base,
            id: document.id,
            name: document.title,
            kind: 'sheet',
            role: document.tabs[0]?.role
          })
        } else if (relative.endsWith('.md')) {
          const parsed = matter(await fs.readFile(joinSafe(this.contentPath, relative), 'utf8'))
          const project =
            path.posix.basename(relative) === 'project.md' && parsed.data.type === 'project'
          items.push({
            ...base,
            id: String(parsed.data.id ?? `unregistered:${relative}`),
            name: String(parsed.data.title ?? path.posix.basename(relative, '.md')),
            kind: 'doc',
            role: project ? 'project' : parsed.data.type,
            ...(project ? { projectId: String(parsed.data.id) } : {})
          })
        } else if (relative.endsWith('.excalidraw')) {
          const drawing = JSON.parse(
            await fs.readFile(joinSafe(this.contentPath, relative), 'utf8')
          ) as { id?: string; metadata?: { id?: string; title?: string; subtype?: string } }
          items.push({
            ...base,
            id: drawing.id ?? drawing.metadata?.id ?? `unregistered:${relative}`,
            name: drawing.metadata?.title ?? path.posix.basename(relative, '.excalidraw'),
            kind: 'drawing',
            role: drawing.metadata?.subtype
          })
        }
      }
      const projects = await this.readProjectsUnlocked()
      for (const folder of folders) {
        const project = projects.find((project) => project.folderPath === folder)
        items.push({
          id: project?.id ?? `folder:${folder}`,
          path: folder,
          name: project?.name ?? path.posix.basename(folder),
          kind: project ? 'project' : 'folder',
          updatedAt: project?.updatedAt ?? '',
          ...(project ? { projectId: project.id, projectIcon: project.icon } : {})
        })
      }
      return items
    })
  }

  async readSheet(relative: string): Promise<SheetReadResult> {
    return this.locked(() => this.readSheetUnlocked(relative))
  }

  private async readSheetUnlocked(relative: string): Promise<SheetReadResult> {
    if (!isSheetPath(relative)) throw new Error('Expected a .sheet.json file')
    const raw = await fs.readFile(joinSafe(this.contentPath, relative), 'utf8')
    return { document: sheetDocumentSchema.parse(JSON.parse(raw)), revision: contentRevision(raw) }
  }

  async writeSheet(
    relative: string,
    input: SheetDocument,
    expectedRevision: string | null
  ): Promise<SheetReadResult> {
    return this.locked(() =>
      withObjectOperation(this.root, async () => {
        const document = sheetDocumentSchema.parse(input)
        if (!isSheetPath(relative)) throw new Error('Expected a .sheet.json file')
        const current = await readOptionalFile(joinSafe(this.contentPath, relative))
        if ((current === null ? null : contentRevision(current)) !== expectedRevision)
          throw new Error(
            'Sheet changed on disk. Your draft was not written; reload or save a copy.'
          )
        if (current && JSON.parse(current).id !== document.id)
          throw new Error('Sheet identity cannot change')
        const oldDocument = current ? sheetDocumentSchema.parse(JSON.parse(current)) : null
        const otherSheets = (await this.sheetsUnlocked()).filter((sheet) => sheet.path !== relative)
        if (otherSheets.some((sheet) => sheet.document.id === document.id))
          throw new Error(`Sheet identity already exists: ${document.id}`)
        for (const tab of document.tabs.filter((tab) => tab.role !== 'table')) {
          const otherIds = new Set(
            otherSheets.flatMap((sheet) =>
              sheet.document.tabs
                .filter((candidate) => candidate.role === tab.role)
                .flatMap((candidate) => candidate.rows.map((row) => row.id))
            )
          )
          for (const row of tab.rows)
            if (otherIds.has(row.id))
              throw new Error(`${tab.role} row identity already exists: ${row.id}`)
        }
        const projects = await this.readProjectsUnlocked()
        for (const tab of document.tabs.filter((tab) => tab.role === 'tasks')) {
          const owningProject = projects.find((project) => project.tasksSheetId === document.id)
          const prior = oldDocument?.tabs.find((candidate) => candidate.id === tab.id)
          for (const row of tab.rows) {
            const oldRow = prior?.rows.find((candidate) => candidate.id === row.id)
            const field = (key: string): string | undefined =>
              tab.columns.find((column) => column.key === key)?.id
            const projectField = field('projectId')
            if (owningProject && !oldRow && projectField && !row.cells[projectField]?.value)
              row.cells[projectField] = { value: owningProject.id }
            const status = field('status'),
              completed = field('completed')
            if (status && completed && row.cells[status]?.value !== oldRow?.cells[status]?.value)
              row.cells[completed] = {
                value:
                  row.cells[status]?.value === 'completed' ||
                  row.cells[status]?.value === 'canceled'
              }
            else if (
              status &&
              completed &&
              row.cells[completed]?.value !== oldRow?.cells[completed]?.value
            )
              row.cells[status] = { value: row.cells[completed]?.value ? 'completed' : 'pending' }
          }
        }
        const allTasks = await this.readRecords<import('../../shared/types').CalendarTask>('tasks')
        const previousIds = new Set(
          oldDocument?.tabs
            .filter((tab) => tab.role === 'tasks')
            .flatMap((tab) => tab.rows.map((row) => row.id)) ?? []
        )
        for (const tab of document.tabs.filter((tab) => tab.role === 'tasks'))
          for (const row of tab.rows) {
            if (!previousIds.has(row.id) && allTasks.some((task) => task.id === row.id))
              throw new Error(`Task identity already exists: ${row.id}`)
          }
        validateSheetDomains(
          document,
          await calculateSheet(document),
          projects,
          allTasks.filter((task) => !previousIds.has(task.id))
        )
        if (oldDocument) {
          for (const tab of oldDocument.tabs.filter((tab) => tab.role !== 'table')) {
            const next = document.tabs.find((candidate) => candidate.id === tab.id)
            if (!next || next.role !== tab.role)
              throw new Error('A connected table cannot be removed or change its role')
            for (const column of tab.columns) {
              if (
                !next.columns.some(
                  (candidate) =>
                    candidate.id === column.id &&
                    candidate.key === column.key &&
                    candidate.type === column.type
                )
              )
                throw new Error(`Connected field ${column.name} must be preserved`)
            }
            if (tab.role !== 'events') continue
            for (const row of tab.rows) {
              const record = sheetRowRecord(tab, row)
              if (record.source !== 'google' && record.access !== 'read-only') continue
              const replacement = next.rows.find((candidate) => candidate.id === row.id)
              if (!replacement || json(replacement) !== json(row))
                throw new Error('Imported calendar events are read-only')
            }
          }
        }
        document.updatedAt = new Date().toISOString()
        await commitObjectFiles(this.root, { [`workspace/${relative}`]: json(document) })
        if (document.tabs.some((tab) => tab.role === 'tasks'))
          await this.writeRecords(
            'tasks',
            await this.readRecords<import('../../shared/types').CalendarTask>('tasks')
          )
        return this.readSheetUnlocked(relative)
      })
    )
  }

  async createSheet(relative: string, title: string): Promise<SheetReadResult> {
    return this.writeSheet(relative, createSheetDocument(randomUUID(), title), null)
  }

  async assertCanDelete(relative: string): Promise<void> {
    await this.locked(async () => {
      const matches = (file: string): boolean =>
        file === relative || file.startsWith(`${relative}/`)
      const sheets = await this.sheetsUnlocked()
      const removed = sheets.filter((sheet) => matches(sheet.path))
      const ids = new Set(removed.map((sheet) => sheet.document.id))
      for (const project of await this.readProjectsUnlocked()) {
        if (matches(`${project.folderPath}/project.md`))
          throw new Error('Remove the Project designation before deleting its folder or marker')
        if (ids.has(project.tasksSheetId ?? '') || ids.has(project.milestonesSheetId ?? ''))
          throw new Error(
            `This Sheet is used by Project ${project.name}; move it or remove the Project designation first`
          )
      }
      for (const view of (await this.readViews()) ?? [])
        if ('sourceIds' in view.config && view.config.sourceIds.some((id) => ids.has(id)))
          throw new Error(`Remove this source from view ${view.name} before deleting it`)
      const removedRows = new Set(
        removed.flatMap((sheet) =>
          sheet.document.tabs.flatMap((tab) => tab.rows.map((row) => row.id))
        )
      )
      for (const task of await this.readRecords<import('../../shared/types').CalendarTask>(
        'tasks'
      )) {
        if (
          !removedRows.has(task.id) &&
          (task.dependencyIds?.some((id) => removedRows.has(id)) ||
            (task.parentTaskId && removedRows.has(task.parentTaskId)))
        )
          throw new Error(`Task ${task.title} references a row in this Sheet`)
      }
    })
  }

  private async sheetsUnlocked(): Promise<Array<{ path: string; document: SheetDocument }>> {
    const sheets: Array<{ path: string; document: SheetDocument }> = []
    const ids = new Set<string>()
    for (const relative of (await this.files()).filter(isSheetPath)) {
      const { document } = await this.readSheetUnlocked(relative)
      if (ids.has(document.id)) throw new Error(`Duplicate Sheet identity: ${document.id}`)
      ids.add(document.id)
      sheets.push({ path: relative, document })
    }
    return sheets
  }

  async readRecords<T extends { id: string }>(role: SheetRole): Promise<T[]> {
    return this.locked(async () => {
      const records: T[] = []
      const ids = new Set<string>()
      for (const sheet of await this.sheetsUnlocked()) {
        const calculated = await calculateSheet(sheet.document)
        for (const tab of sheet.document.tabs.filter((tab) => tab.role === role))
          for (const row of tab.rows) {
            if (ids.has(row.id)) throw new Error(`Duplicate ${role} row identity: ${row.id}`)
            ids.add(row.id)
            const record = sheetRowRecord(tab, row, calculated[tab.id]?.[row.id])
            records.push(record as T)
          }
      }
      return records
    })
  }

  async recordSources(role: SheetRole): Promise<Record<string, string>> {
    return this.locked(async () =>
      Object.fromEntries(
        (await this.sheetsUnlocked()).flatMap((sheet) =>
          sheet.document.tabs
            .filter((tab) => tab.role === role)
            .flatMap((tab) =>
              tab.rows.map((row) => [row.id, `workspace/${sheet.path}#${tab.id}/${row.id}`])
            )
        )
      )
    )
  }

  async writeRecords<T extends { id: string }>(
    role: SheetRole,
    records: readonly T[]
  ): Promise<void> {
    await this.locked(async () => {
      const sheets = await this.sheetsUnlocked()
      const projects = role === 'tasks' ? await this.readProjectsUnlocked() : []
      const desired = new Map<string, Map<string, T[]>>()
      const oldOwners = new Map<string, { path: string; tab: SheetTab }>()
      const recordIds = new Set<string>()
      for (const record of records) {
        if (recordIds.has(record.id))
          throw new Error(`Duplicate ${role} row identity: ${record.id}`)
        recordIds.add(record.id)
      }
      const previouslyAssignedTasks = new Set<string>()
      for (const sheet of sheets)
        for (const tab of sheet.document.tabs.filter((tab) => tab.role === role)) {
          if (!desired.has(sheet.path)) desired.set(sheet.path, new Map())
          desired.get(sheet.path)!.set(tab.id, [])
          for (const row of tab.rows) {
            if (oldOwners.has(row.id)) throw new Error(`Duplicate ${role} row identity: ${row.id}`)
            oldOwners.set(row.id, { path: sheet.path, tab })
            if (role === 'tasks' && sheetRowRecord(tab, row).projectId)
              previouslyAssignedTasks.add(row.id)
          }
        }
      for (const record of records) {
        const projectId = (record as { projectId?: string }).projectId
        const project = projects.find((project) => project.id === projectId)
        const previous = oldOwners.get(record.id)
        const owner =
          role === 'tasks'
            ? project
              ? (sheets.find((sheet) => sheet.document.id === project.tasksSheetId)?.path ??
                `${project.folderPath}/Tasks.sheet.json`)
              : previouslyAssignedTasks.has(record.id)
                ? 'Tasks.sheet.json'
                : (previous?.path ?? 'Tasks.sheet.json')
            : (previous?.path ?? `${role}.sheet.json`)
        const tabId =
          (previous?.path === owner ? previous.tab.id : undefined) ??
          sheets
            .find((sheet) => sheet.path === owner)
            ?.document.tabs.find((tab) => tab.role === role)?.id ??
          `tab:${role}`
        if (!desired.has(owner)) desired.set(owner, new Map())
        const tabs = desired.get(owner)!
        tabs.set(tabId, [...(tabs.get(tabId) ?? []), record])
      }
      const changes: Record<string, string> = {}
      for (const [relative, tabs] of desired) {
        const existing = structuredClone(sheets.find((sheet) => sheet.path === relative)?.document)
        let document =
          existing ??
          createSheetDocument(randomUUID(), path.posix.basename(relative, '.sheet.json'), [])
        for (const [tabId, rows] of tabs) {
          const priorTab = document.tabs.find((tab) => tab.id === tabId)
          const tab = recordsToSheetTab(role, rows, priorTab)
          document.tabs = priorTab
            ? document.tabs.map((candidate) => (candidate.id === priorTab.id ? tab : candidate))
            : [...document.tabs, tab]
        }
        const original = sheets.find((sheet) => sheet.path === relative)?.document
        if (original) document = rebaseSheetFormulas(original, document)
        if (
          original &&
          json({ ...document, updatedAt: '' }) === json({ ...original, updatedAt: '' })
        )
          continue
        document.updatedAt = new Date().toISOString()
        sheetDocumentSchema.parse(document)
        changes[`workspace/${relative}`] = json(document)
      }
      await commitObjectFiles(this.root, changes)
    })
  }

  async readProjects(): Promise<Project[]> {
    return this.locked(() => this.readProjectsUnlocked())
  }

  private async readProjectsUnlocked(): Promise<Project[]> {
    const files = await this.files()
    const sheets = await this.sheetsUnlocked()
    const projects: Project[] = []
    for (const relative of files.filter((file) => path.posix.basename(file) === 'project.md')) {
      const parsed = matter(await fs.readFile(joinSafe(this.contentPath, relative), 'utf8'))
      if (parsed.data.type !== 'project') continue
      if (typeof parsed.data.id !== 'string' || typeof parsed.data.name !== 'string')
        throw new Error(`Invalid Project marker: ${relative}`)
      if (projects.some((project) => project.id === parsed.data.id))
        throw new Error(`Duplicate Project identity: ${parsed.data.id}`)
      const folderPath = path.posix.dirname(relative)
      const metadata = parsed.data as Partial<Project>
      const children = async <T extends ProjectUpdate | ProjectMeeting>(
        type: 'update' | 'meeting'
      ): Promise<T[]> => {
        const records: T[] = []
        for (const file of files.filter(
          (file) => file.endsWith('.md') && path.posix.basename(file) !== 'project.md'
        )) {
          const doc = matter(await fs.readFile(joinSafe(this.contentPath, file), 'utf8'))
          if (doc.data.type === type && doc.data.projectId === metadata.id)
            records.push({ ...doc.data, markdown: doc.content.replace(/^\n/, '') } as T)
        }
        return records.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      }
      const milestoneSheet = sheets.find(
        (sheet) => sheet.document.id === metadata.milestonesSheetId
      )?.document
      const calculated = milestoneSheet ? await calculateSheet(milestoneSheet) : {}
      const milestones = milestoneSheet
        ? milestoneSheet.tabs
            .filter((tab) => tab.role === 'milestones')
            .flatMap((tab) =>
              tab.rows.map((row) => sheetRowRecord(tab, row, calculated[tab.id]?.[row.id]))
            )
        : []
      projects.push({
        ...metadata,
        id: metadata.id!,
        name: metadata.name!,
        state: metadata.state ?? 'active',
        folderPath,
        description: parsed.content.replace(/^\n/, ''),
        summary: parsed.content.replace(/^\n/, ''),
        updatedAt: metadata.updatedAt ?? '',
        icon: normalizeProjectIcon(metadata.icon, metadata.id!),
        milestones: milestones as unknown as Project['milestones'],
        updates: await children<ProjectUpdate>('update'),
        meetings: await children<ProjectMeeting>('meeting')
      })
    }
    return projects
  }

  async writeProjects(projects: Project[]): Promise<void> {
    await this.locked(async () => {
      const current = await this.readProjectsUnlocked()
      const changes: Record<string, string | null> = {}
      const folders = new Set(current.map((project) => project.folderPath))
      for (const project of projects) {
        const previous = current.find((candidate) => candidate.id === project.id)
        let folder =
          previous?.folderPath ??
          project.folderPath ??
          `Projects/${project.name.replace(/[<>:"/\\|?*\p{Cc}]/gu, ' ').trim() || 'Untitled Project'}`
        assertSafeRelativePath(folder)
        if (
          !previous &&
          !project.folderPath &&
          (await fs.stat(joinSafe(this.contentPath, folder)).catch(() => null))
        )
          folder += `-${project.id.slice(-8)}`
        if (!previous && folders.has(folder)) folder += `-${project.id.slice(-8)}`
        folders.add(folder)
        for (const directory of ['Updates', 'Meetings', 'Files'])
          await fs.mkdir(joinSafe(this.contentPath, `${folder}/${directory}`), { recursive: true })
        const { milestones, updates, meetings, description, summary } = project
        const metadata: Partial<Project> = { ...project }
        delete metadata.tasks
        delete metadata.milestones
        delete metadata.updates
        delete metadata.meetings
        delete metadata.description
        delete metadata.summary
        delete metadata.folderPath
        const markerPath = `workspace/${folder}/project.md`
        const old = await readOptionalFile(joinSafe(this.root, markerPath))
        const previousData = old ? matter(old).data : {}
        changes[markerPath] = matter.stringify(description ?? summary ?? '', {
          ...previousData,
          ...JSON.parse(json(metadata)),
          type: 'project',
          tasksSheetId: metadata.tasksSheetId ?? previousData.tasksSheetId ?? randomUUID(),
          milestonesSheetId:
            metadata.milestonesSheetId ?? previousData.milestonesSheetId ?? randomUUID()
        })
        const marker = matter(changes[markerPath]!).data
        const allSheets = await this.sheetsUnlocked()
        const taskPath = `workspace/${allSheets.find((sheet) => sheet.document.id === marker.tasksSheetId)?.path ?? `${folder}/Tasks.sheet.json`}`
        if (!(await readOptionalFile(joinSafe(this.root, taskPath))))
          changes[taskPath] = json(
            createSheetDocument(marker.tasksSheetId, 'Tasks', [recordsToSheetTab('tasks', [])])
          )
        const milestonePath = `workspace/${allSheets.find((sheet) => sheet.document.id === marker.milestonesSheetId)?.path ?? `${folder}/Milestones.sheet.json`}`
        const oldMilestones = await readOptionalFile(joinSafe(this.root, milestonePath))
        const milestoneDocument = oldMilestones
          ? sheetDocumentSchema.parse(JSON.parse(oldMilestones))
          : createSheetDocument(marker.milestonesSheetId, 'Milestones', [])
        const milestoneTabs = milestoneDocument.tabs.filter((tab) => tab.role === 'milestones')
        if (!milestoneTabs.length) milestoneTabs.push(recordsToSheetTab('milestones', []))
        const owners = new Map(
          milestoneTabs.flatMap((tab) => tab.rows.map((row) => [row.id, tab.id] as const))
        )
        const nextMilestoneTabs = milestoneTabs.map((tab) =>
          recordsToSheetTab(
            'milestones',
            (milestones ?? []).filter(
              (milestone) => (owners.get(milestone.id) ?? milestoneTabs[0].id) === tab.id
            ),
            tab
          )
        )
        const previousMilestones = structuredClone(milestoneDocument)
        milestoneDocument.tabs = [
          ...milestoneDocument.tabs.map(
            (tab) => nextMilestoneTabs.find((next) => next.id === tab.id) ?? tab
          ),
          ...nextMilestoneTabs.filter(
            (tab) => !milestoneDocument.tabs.some((previous) => previous.id === tab.id)
          )
        ]
        milestoneDocument.tabs = rebaseSheetFormulas(previousMilestones, milestoneDocument).tabs
        sheetDocumentSchema.parse(milestoneDocument)
        changes[milestonePath] = json(milestoneDocument)
        for (const [type, directory, records] of [
          ['update', 'Updates', updates ?? []],
          ['meeting', 'Meetings', meetings ?? []]
        ] as const) {
          const retained = new Set<string>()
          for (const record of records) {
            const { markdown, ...fields } = record
            const file = `workspace/${folder}/${directory}/${encodeURIComponent(record.id)}.md`
            retained.add(file)
            changes[file] = matter.stringify(markdown, { ...JSON.parse(json(fields)), type })
          }
          for (const file of (await this.files()).filter(
            (file) => file.startsWith(`${folder}/${directory}/`) && file.endsWith('.md')
          )) {
            const parsed = matter(await fs.readFile(joinSafe(this.contentPath, file), 'utf8'))
            if (
              parsed.data.type === type &&
              parsed.data.projectId === project.id &&
              !retained.has(`workspace/${file}`)
            )
              changes[`workspace/${file}`] = null
          }
        }
      }
      for (const previous of current.filter(
        (previous) => !projects.some((project) => project.id === previous.id)
      ))
        changes[`workspace/${previous.folderPath}/project.md`] = null
      await commitObjectFiles(this.root, changes)
    })
  }

  async readViews(): Promise<WorkspaceView[] | null> {
    const raw = await readOptionalFile(path.join(this.root, 'views', 'views.json'))
    return raw === null ? null : (JSON.parse(raw) as WorkspaceView[])
  }

  async writeViews(views: WorkspaceView[]): Promise<void> {
    await commitObjectFiles(this.root, { 'views/views.json': json(views) })
  }

  async readStickyNotes(): Promise<StickyNoteBoardState | null> {
    const raw = await readOptionalFile(path.join(this.contentPath, 'Sticky Notes.excalidraw'))
    return raw
      ? ((JSON.parse(raw) as { stickyNoteBoard?: StickyNoteBoardState }).stickyNoteBoard ?? null)
      : null
  }

  async writeStickyNotes(board: StickyNoteBoardState): Promise<void> {
    const file = 'workspace/Sticky Notes.excalidraw'
    const raw = await readOptionalFile(joinSafe(this.root, file))
    const previous = raw
      ? (JSON.parse(raw) as Record<string, unknown>)
      : {
          version: 1,
          id: randomUUID(),
          scene: {
            type: 'excalidraw',
            version: 2,
            source: 'xingular-workspace',
            elements: [],
            appState: {},
            files: {}
          },
          metadata: { title: 'Sticky Notes', subtype: 'sticky-notes' }
        }
    await commitObjectFiles(this.root, { [file]: json({ ...previous, stickyNoteBoard: board }) })
  }
}
