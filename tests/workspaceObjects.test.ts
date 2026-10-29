import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  initializeObjectWorkspace,
  migrateWorkspaceCopy,
  previewWorkspaceMigration
} from '../src/main/workspaceMigration'
import { WorkspaceObjectStore } from '../src/main/workspaceObjectStore'
import { TaskStore } from '../src/main/taskStore'
import { ProjectStore } from '../src/main/projectStore'
import { CalendarStore } from '../src/main/calendarStore'
import { ResourceStore } from '../src/main/resourceStore'
import { SubscriptionsStore } from '../src/main/subscriptionsStore'
import { WorkspaceService } from '../src/main/workspaceService'
import { calculateSheet } from '../src/main/sheetCalculation'
import {
  createSheetDocument,
  recordsToSheetTab,
  sheetDocumentSchema
} from '../src/shared/workspaceObjects'
import { parseCsv, rebaseSheetFormulas } from '../src/shared/sheetEditing'
import { normalizeProjectIcon } from '../src/shared/projectIcons'
import { createProjectFromTemplate, saveProjectTemplate } from '../src/main/projectTemplates'
import type { CalendarTask, Project } from '../src/shared/types'
import { commitObjectFiles, withObjectOperation } from '../src/main/workspaceObjectTransaction'
import { workspaceContentFingerprint } from '../src/cli/xWorkspaceBinding'
import { calendarEventFromTask, normalizeCalendarEvent } from '../src/shared/calendarDomain'
import { buildSubscriptionRecord } from '../src/shared/subscriptions'

const roots: string[] = []
const root = async (): Promise<string> => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'workspace-objects-'))
  roots.push(directory)
  return directory
}
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((directory) => fs.rm(directory, { recursive: true, force: true }))
  )
})
const task = (id = 'task-one'): CalendarTask => ({
  id,
  title: 'Ship',
  completed: false,
  status: 'pending',
  priority: 'medium',
  tags: [],
  reminders: [],
  createdAt: '2026-10-23T00:00:00.000Z',
  date: '2026-10-23'
})
const project = (): Project => ({
  id: 'project-one',
  name: 'Launch',
  state: 'active',
  summary: '',
  description: 'Launch notes',
  icon: normalizeProjectIcon(undefined, 'project-one'),
  updatedAt: '2026-10-23T00:00:00.000Z',
  milestones: [
    {
      id: 'milestone-one',
      title: 'Release',
      createdAt: '2026-10-23T00:00:00.000Z',
      updatedAt: '2026-10-23T00:00:00.000Z'
    }
  ],
  updates: [],
  meetings: []
})

describe('Workspace object foundation', { timeout: 30000 }, () => {
  it('rolls back every object file when a multi-file operation fails', async () => {
    const directory = await root()
    await initializeObjectWorkspace(directory)
    await commitObjectFiles(directory, { 'workspace/a.md': 'old a', 'workspace/b.md': 'old b' })
    await expect(
      withObjectOperation(directory, async () => {
        await commitObjectFiles(directory, { 'workspace/a.md': 'new a' })
        await commitObjectFiles(directory, { 'workspace/b.md': 'new b' })
        throw new Error('Interrupted operation')
      })
    ).rejects.toThrow('Interrupted operation')
    expect(await fs.readFile(path.join(directory, 'workspace/a.md'), 'utf8')).toBe('old a')
    expect(await fs.readFile(path.join(directory, 'workspace/b.md'), 'utf8')).toBe('old b')
  })

  it('recovers an interrupted operation on the next read and fingerprints object edits', async () => {
    const directory = await root()
    await initializeObjectWorkspace(directory)
    const first = await workspaceContentFingerprint(directory)
    await fs.mkdir(path.join(directory, '.xingularity/object-transactions'), { recursive: true })
    await fs.writeFile(
      path.join(directory, '.xingularity/object-transactions/interrupted.json'),
      JSON.stringify({
        version: 1,
        id: 'interrupted',
        state: 'open',
        changes: [{ path: 'workspace/a.md', before: null, after: 'partial draft' }]
      })
    )
    await fs.writeFile(path.join(directory, 'workspace/a.md'), 'partial draft')
    await new WorkspaceObjectStore(directory).list()
    expect(await fs.stat(path.join(directory, 'workspace/a.md')).catch(() => null)).toBeNull()
    await new TaskStore(directory).writeAll([task()])
    expect(await workspaceContentFingerprint(directory)).not.toBe(first)
  })
  it('reads and edits the same task through Sheet, domain store, and headless service', async () => {
    const directory = await root()
    await initializeObjectWorkspace(directory)
    const tasks = new TaskStore(directory)
    await tasks.writeAll([task()])
    const objects = new WorkspaceObjectStore(directory)
    const sheet = await objects.readSheet('Tasks.sheet.json')
    const title = sheet.document.tabs[0].columns.find((column) => column.key === 'title')!
    sheet.document.tabs[0].rows[0].cells[title.id] = { value: 'Changed in Sheet' }
    await objects.writeSheet('Tasks.sheet.json', sheet.document, sheet.revision)
    expect((await new WorkspaceService({ rootPath: directory }).getTask('task-one')).title).toBe(
      'Changed in Sheet'
    )
    expect(
      await fs.stat(path.join(directory, 'tasks', 'task-one.json')).catch(() => null)
    ).toBeNull()
    await tasks.writeAll([{ ...(await tasks.read())[0], title: 'Changed in domain' }])
    expect((await objects.readRecords<CalendarTask>('tasks'))[0].title).toBe('Changed in domain')
  })

  it('moves a task into and out of a Project folder while preserving its identity', async () => {
    const directory = await root()
    await initializeObjectWorkspace(directory)
    await new ProjectStore(directory).writeAll([project()])
    const tasks = new TaskStore(directory)
    await tasks.writeAll([{ ...task(), projectId: 'project-one', milestoneId: 'milestone-one' }])
    const objects = new WorkspaceObjectStore(directory)
    expect(
      (await objects.readSheet('Projects/Launch/Tasks.sheet.json')).document.tabs[0].rows[0].id
    ).toBe('task-one')
    await tasks.writeAll([task()])
    expect(
      (await objects.readSheet('Projects/Launch/Tasks.sheet.json')).document.tabs[0].rows
    ).toHaveLength(0)
    expect((await objects.readSheet('Tasks.sheet.json')).document.tabs[0].rows[0].id).toBe(
      'task-one'
    )
  })

  it('shares canonical rows with Calendar, Resource, and Subscription adapters', async () => {
    const directory = await root()
    await initializeObjectWorkspace(directory)
    const objects = new WorkspaceObjectStore(directory)
    const calendar = new CalendarStore(directory)
    const event = normalizeCalendarEvent({ title: 'Release', allDay: true, start: '2026-10-23' })
    await calendar.upsertEvent(event)
    const resources = new ResourceStore(directory)
    const resource = await resources.upsert({
      provider: 'filesystem',
      canonicalUri: '/tmp/brief.md',
      title: 'Brief'
    })
    expect(resource.access).toBe('read-only')
    const subscriptions = new SubscriptionsStore(directory)
    const subscription = buildSubscriptionRecord(
      'subscription-one',
      {
        name: 'Hosting',
        category: 'Tools',
        amount: 20,
        currency: 'USD',
        billingCycle: 'monthly',
        status: 'active',
        reviewFlag: 'none'
      },
      '2026-10-23T00:00:00Z'
    )
    await subscriptions.write([subscription])
    for (const [role, key, value] of [
      ['events', 'title', 'Edited release'],
      ['resources', 'title', 'Edited brief'],
      ['subscriptions', 'amount', 25]
    ] as const) {
      const sheet = await objects.readSheet(`${role}.sheet.json`)
      const column = sheet.document.tabs[0].columns.find((column) => column.key === key)!
      sheet.document.tabs[0].rows[0].cells[column.id] = { value }
      await objects.writeSheet(`${role}.sheet.json`, sheet.document, sheet.revision)
    }
    expect((await calendar.readEvents())[0]).toMatchObject({
      id: event.id,
      title: 'Edited release'
    })
    expect((await resources.read()).resources[0]).toMatchObject({
      id: resource.id,
      title: 'Edited brief'
    })
    expect(
      (await new WorkspaceService({ rootPath: directory }).getResource(resource.id)).title
    ).toBe('Edited brief')
    expect((await subscriptions.read()).records[0]).toMatchObject({
      id: subscription.id,
      amount: 25
    })
    await new TaskStore(directory).writeAll([
      {
        ...task(),
        time: '10:00',
        reminders: [{ id: 'reminder-one', type: 'minutes', value: 30, enabled: true }]
      }
    ])
    const canonicalTask = await new WorkspaceService({ rootPath: directory }).getTask('task-one')
    expect(calendarEventFromTask(canonicalTask, { defaultTimezone: 'UTC' })).toMatchObject({
      id: 'local-task:task-one',
      taskId: 'task-one',
      title: canonicalTask.title
    })
    expect(canonicalTask.reminders).toEqual([
      { id: 'reminder-one', type: 'minutes', value: 30, enabled: true }
    ])
    await calendar.upsertEvent({ ...event, id: 'read-only-event', access: 'read-only' })
    const savedEvents = await objects.readSheet('events.sheet.json')
    const titleColumn = savedEvents.document.tabs[0].columns.find(
      (column) => column.key === 'title'
    )!
    const readOnlyRow = savedEvents.document.tabs[0].rows.find(
      (row) => row.id === 'read-only-event'
    )!
    readOnlyRow.cells[titleColumn.id] = { value: 'Forbidden edit' }
    await expect(
      objects.writeSheet('events.sheet.json', savedEvents.document, savedEvents.revision)
    ).rejects.toThrow('Imported calendar events are read-only')
  })

  it('rejects stale saves and preserves the canonical Sheet', async () => {
    const directory = await root()
    await initializeObjectWorkspace(directory)
    const objects = new WorkspaceObjectStore(directory)
    const first = await objects.createSheet('Budget.sheet.json', 'Budget')
    await objects.writeSheet(
      'Budget.sheet.json',
      { ...first.document, title: 'New title' },
      first.revision
    )
    await expect(
      objects.writeSheet('Budget.sheet.json', first.document, first.revision)
    ).rejects.toThrow('changed on disk')
    expect((await objects.readSheet('Budget.sheet.json')).document.title).toBe('New title')
  })

  it('preserves task tab ownership across Sheet and domain saves, edits, and deletions', async () => {
    const directory = await root()
    await initializeObjectWorkspace(directory)
    const objects = new WorkspaceObjectStore(directory)
    const first = recordsToSheetTab('tasks', [task('first')])
    const second = {
      ...recordsToSheetTab('tasks', [task('second')]),
      id: 'tab:second',
      name: 'Second'
    }
    await objects.writeSheet(
      'Team.sheet.json',
      createSheetDocument('team', 'Team', [first, second]),
      null
    )
    const tasks = new TaskStore(directory)
    expect((await tasks.read()).map((row) => row.id)).toEqual(['first', 'second'])
    await tasks.writeAll((await tasks.read()).map((row) => ({ ...row, title: `Edited ${row.id}` })))
    const saved = (await objects.readSheet('Team.sheet.json')).document
    expect(saved.tabs.map((tab) => tab.rows.map((row) => row.id))).toEqual([['first'], ['second']])
    expect((await new WorkspaceService({ rootPath: directory }).getTask('second')).title).toBe(
      'Edited second'
    )
    await tasks.writeAll((await tasks.read()).filter((row) => row.id === 'second'))
    expect(
      (await objects.readSheet('Team.sheet.json')).document.tabs.map((tab) => tab.rows.length)
    ).toEqual([0, 1])
  })

  it('rejects duplicate Sheet and connected row identities before writing', async () => {
    const directory = await root()
    await initializeObjectWorkspace(directory)
    const objects = new WorkspaceObjectStore(directory)
    const original = await objects.createSheet('Original.sheet.json', 'Original')
    await expect(objects.writeSheet('Copy.sheet.json', original.document, null)).rejects.toThrow(
      'Sheet identity already exists'
    )
    expect(
      await fs.stat(path.join(directory, 'workspace/Copy.sheet.json')).catch(() => null)
    ).toBeNull()
    const event = {
      id: 'event-one',
      title: 'Meeting',
      allDay: true,
      start: '2026-10-23',
      end: '2026-10-24',
      source: 'local',
      access: 'read-write',
      updatedAt: '2026-10-23T00:00:00Z'
    }
    await objects.writeSheet(
      'Events.sheet.json',
      createSheetDocument('events', 'Events', [recordsToSheetTab('events', [event])]),
      null
    )
    await expect(
      objects.writeSheet(
        'Other.sheet.json',
        createSheetDocument('other', 'Other', [recordsToSheetTab('events', [event])]),
        null
      )
    ).rejects.toThrow('events row identity already exists')
    await expect(objects.writeRecords('tasks', [task(), task()])).rejects.toThrow(
      'Duplicate tasks row identity'
    )
    expect(await new TaskStore(directory).read()).toEqual([])
  })

  it('rejects impossible dates and malformed formulas in the shared contract', () => {
    const document = createSheetDocument('tasks', 'Tasks', [recordsToSheetTab('tasks', [task()])])
    document.tabs[0].rows[0].cells['field:date'] = { value: '2026-02-30' }
    expect(sheetDocumentSchema.safeParse(document).success).toBe(false)
    document.tabs[0].rows[0].cells['field:date'] = { value: '2028-02-29' }
    expect(sheetDocumentSchema.safeParse(document).success).toBe(true)
    for (const formula of ['', '=', '=   ', 'SUM(A1)']) {
      document.tabs[0].rows[0].cells['field:title'] = { formula }
      expect(sheetDocumentSchema.safeParse(document).success).toBe(false)
    }
  })

  it('validates calculated values against connected column types without changing the saved Sheet', async () => {
    const directory = await root()
    await initializeObjectWorkspace(directory)
    const objects = new WorkspaceObjectStore(directory)
    await new TaskStore(directory).writeAll([{ ...task(), estimateMinutes: 30 }])
    const previous = await objects.readSheet('Tasks.sheet.json')
    previous.document.tabs[0].rows[0].cells['field:estimateMinutes'] = { formula: '="wrong type"' }
    await expect(
      objects.writeSheet('Tasks.sheet.json', previous.document, previous.revision)
    ).rejects.toThrow('Invalid number')
    expect((await new TaskStore(directory).read())[0].estimateMinutes).toBe(30)
    expect((await objects.readSheet('Tasks.sheet.json')).revision).toBe(previous.revision)
  })

  it('projects calculated milestone values consistently and preserves additional tabs on Project saves', async () => {
    const directory = await root()
    await initializeObjectWorkspace(directory)
    const projects = new ProjectStore(directory)
    await projects.writeAll([project()])
    const objects = new WorkspaceObjectStore(directory)
    const previous = await objects.readSheet('Projects/Launch/Milestones.sheet.json')
    previous.document.tabs[0].rows[0].cells['field:title'] = { formula: '="Calculated release"' }
    previous.document.tabs.push({
      ...recordsToSheetTab('table', [{ id: 'budget-row', name: 'Budget', value: 100 }]),
      id: 'tab:budget',
      name: 'Budget'
    })
    previous.document.tabs.push({
      ...recordsToSheetTab('milestones', [
        {
          ...project().milestones![0],
          id: 'milestone-two',
          title: 'Follow-up'
        }
      ]),
      id: 'tab:follow-up',
      name: 'Follow-up'
    })
    await objects.writeSheet(
      'Projects/Launch/Milestones.sheet.json',
      previous.document,
      previous.revision
    )
    const snapshot = await projects.read()
    expect(snapshot.projects[0].milestones![0].title).toBe('Calculated release')
    expect((await objects.readRecords<{ id: string; title: string }>('milestones'))[0].title).toBe(
      snapshot.projects[0].milestones![0].title
    )
    await projects.writeAll(snapshot.projects)
    const saved = await objects.readSheet('Projects/Launch/Milestones.sheet.json')
    expect(saved.document.tabs[1]).toEqual(previous.document.tabs[1])
    expect(saved.document.tabs[2]).toEqual(previous.document.tabs[2])
    expect(saved.document.tabs[0].rows.map((row) => row.id)).toEqual(['milestone-one'])
    expect(saved.document.tabs[0].rows[0].cells['field:title'].formula).toBe(
      '="Calculated release"'
    )
  })

  it('rebases formulas when a domain save removes a row', async () => {
    const directory = await root()
    await initializeObjectWorkspace(directory)
    const objects = new WorkspaceObjectStore(directory)
    const tab = recordsToSheetTab('tasks', [
      { ...task('first'), estimateMinutes: 10 },
      { ...task('second'), estimateMinutes: 20 },
      { ...task('third'), estimateMinutes: 30 }
    ])
    const estimate = tab.columns.find((column) => column.key === 'estimateMinutes')!
    const title = tab.columns.find((column) => column.key === 'title')!
    tab.rows[2].cells[title.id] = { formula: '=A2' }
    await objects.writeSheet('Tasks.sheet.json', createSheetDocument('tasks', 'Tasks', [tab]), null)
    const tasks = new TaskStore(directory)
    await tasks.writeAll((await tasks.read()).filter((row) => row.id !== 'first'))
    const saved = (await objects.readSheet('Tasks.sheet.json')).document.tabs[0]
    expect(saved.rows[1].cells[title.id].formula).toBe('=A1')
    expect(saved.rows[0].cells[estimate.id].value).toBe(20)
    expect((await tasks.read())[1].title).toBe('Ship')
  })

  it('calculates formulas without Electron and detects cycles', async () => {
    const document = createSheetDocument('book', 'Budget', [
      recordsToSheetTab('table', [
        { id: 'a', name: 'One', value: 4 },
        { id: 'b', name: 'Two', value: 8 }
      ])
    ])
    document.tabs[0].rows[1].cells['field:value'] = { formula: '=SUM(B1,2)' }
    expect((await calculateSheet(document))['tab:table'].b['field:value']).toBe(6)
    document.tabs[0].rows[0].cells['field:value'] = { formula: '=B2' }
    document.tabs[0].rows[1].cells['field:value'] = { formula: '=B1' }
    expect(String((await calculateSheet(document))['tab:table'].a['field:value'])).toMatch(
      /CYCLE|CIRC|REF|VALUE/
    )
  })

  it('keeps formula references attached to row identities when rows are removed', () => {
    const previous = createSheetDocument('book', 'Budget', [
      recordsToSheetTab('table', [
        { id: 'a', name: 'One', value: 4 },
        { id: 'b', name: 'Two', value: 8 },
        { id: 'c', name: 'Three', value: 12 }
      ])
    ])
    previous.tabs[0].rows[2].cells['field:value'] = { formula: '=B2+"B2"' }
    const next = structuredClone(previous)
    next.tabs[0].rows.shift()
    expect(rebaseSheetFormulas(previous, next).tabs[0].rows[1].cells['field:value'].formula).toBe(
      '=B1+"B2"'
    )
    expect(parseCsv('Name,Note\r\n"A","one, two\nthree"')).toEqual([
      ['Name', 'Note'],
      ['A', 'one, two\nthree']
    ])
  })

  it('creates an empty project from a template with fresh identities', async () => {
    const directory = await root()
    await initializeObjectWorkspace(directory)
    await new ProjectStore(directory).writeAll([project()])
    await new TaskStore(directory).writeAll([{ ...task(), projectId: 'project-one' }])
    const template = await saveProjectTemplate(directory, 'project-one', 'Launch template')
    const selectedIcon = normalizeProjectIcon(
      { glyph: 'rocket', color: '#22d3ee' },
      'Second Launch'
    )
    const created = await createProjectFromTemplate(
      directory,
      template.id,
      'Second Launch',
      'Projects',
      selectedIcon
    )
    expect(created.projectId).not.toBe('project-one')
    const savedProject = (await new ProjectStore(directory).read()).projects.find(
      (entry) => entry.id === created.projectId
    )
    expect(savedProject?.icon).toEqual(selectedIcon)
    const objects = new WorkspaceObjectStore(directory)
    expect(
      (await objects.list()).find(
        (entry) => entry.kind === 'project' && entry.projectId === created.projectId
      )?.projectIcon
    ).toEqual(selectedIcon)
    expect(
      (await objects.readSheet(`${created.folderPath}/Tasks.sheet.json`)).document.tabs[0].rows
    ).toEqual([])
    expect(
      (await objects.readSheet(`${created.folderPath}/Milestones.sheet.json`)).document.tabs[0].rows
    ).toEqual([])
  })

  it('migrates a separate vault copy and leaves the source unchanged', async () => {
    const source = await root(),
      destination = await root()
    await fs.mkdir(path.join(source, 'notebooks'))
    await fs.mkdir(path.join(source, 'projects'))
    await fs.mkdir(path.join(source, 'tasks'))
    await fs.writeFile(
      path.join(source, 'settings.json'),
      JSON.stringify({
        workspaceViews: [],
        stickyNoteBoard: { notes: [], viewport: { x: 0, y: 0, zoom: 1 } }
      })
    )
    await fs.writeFile(path.join(source, 'notebooks', 'Welcome.md'), '# Welcome\n')
    await fs.writeFile(path.join(source, 'projects', 'project-one.json'), JSON.stringify(project()))
    await fs.writeFile(
      path.join(source, 'tasks', 'task-one.json'),
      JSON.stringify({ ...task(), projectId: 'project-one' })
    )
    const preview = await previewWorkspaceMigration(source, destination)
    const result = await migrateWorkspaceCopy(source, destination, preview.sourceFingerprint)
    expect(result.errors).toEqual([])
    expect(result.status).toBe('ready')
    expect(await fs.readFile(path.join(source, 'notebooks', 'Welcome.md'), 'utf8')).toBe(
      '# Welcome\n'
    )
    expect((await new TaskStore(destination).read())[0].id).toBe('task-one')
    expect(
      (await new WorkspaceObjectStore(destination).list()).some((item) => item.kind === 'project')
    ).toBe(true)
  })
})
