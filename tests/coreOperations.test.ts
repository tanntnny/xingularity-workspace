import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CoreError, WorkspaceCore } from '../src/core'

let home: string
let core: WorkspaceCore
let clock = new Date('2026-03-02T09:00:00.000Z')

function open(): WorkspaceCore {
  return WorkspaceCore.open({ home, now: () => clock })
}

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'core-ops-'))
  clock = new Date('2026-03-02T09:00:00.000Z')
  core = open()
})

afterEach(() => {
  core.close()
  fs.rmSync(home, { recursive: true, force: true })
})

function expectCode(fn: () => unknown, code: string): void {
  try {
    fn()
  } catch (error) {
    expect(error).toBeInstanceOf(CoreError)
    expect((error as CoreError).code).toBe(code)
    return
  }
  throw new Error(`Expected CoreError ${code}`)
}

describe('projects', () => {
  it('creates a project with defaults and de-duplicates names', () => {
    const first = core.execute('project.create', { name: 'Launch' }).result as {
      id: string
      name: string
    }
    const second = core.execute('project.create', { name: 'launch' }).result as { name: string }
    expect(first.name).toBe('Launch')
    expect(second.name).toBe('launch 2')
    const stored = core.store.getProject(first.id)
    expect(stored.state).toBe('active')
    expect(stored.startDate).toBe('2026-03-02')
    expect(stored.icon).toBeDefined()
  })

  it('reads older persisted project icons and writes Solar on the next edit', () => {
    const { id } = core.execute('project.create', { name: 'Legacy' }).result as { id: string }
    const db = new DatabaseSync(path.join(home, 'workspace.db'))
    try {
      db.prepare("UPDATE projects SET data = json_set(data, '$.icon', json(?)) WHERE id = ?")
        .run(JSON.stringify({ set: 'tabler', glyph: 'bulb-filled', color: '#38bdf8' }), id)
      expect(core.store.getProject(id).icon).toMatchObject({ set: 'solar', glyph: 'lightbulb', color: '#38bdf8' })
      expect(core.store.listProjects().find(project => project.id === id)?.icon.set).toBe('solar')
      core.execute('project.update', { projectId: id, description: 'updated' })
      const row = db.prepare('SELECT data FROM projects WHERE id = ?').get(id) as { data: string }
      expect(JSON.parse(row.data).icon).toMatchObject({ set: 'solar', glyph: 'lightbulb' })
    } finally {
      db.close()
    }
  })

  it('rejects misspelled fields instead of ignoring them', () => {
    expectCode(() => core.execute('project.create', { nmae: 'x' }), 'invalid-input')
  })

  it('archives, restores and updates a project', () => {
    const { id } = core.execute('project.create', { name: 'A' }).result as { id: string }
    core.execute('project.archive', { projectId: id })
    expect(core.store.getProject(id).state).toBe('archived')
    core.execute('project.archive', { projectId: id, state: 'active' })
    core.execute('project.update', { projectId: id, description: ' hello ', endDate: '2026-04-01' })
    const project = core.store.getProject(id)
    expect(project.state).toBe('active')
    expect(project.description).toBe('hello')
    expect(project.endDate).toBe('2026-04-01')
  })

  it('requires an explicit choice for linked tasks on delete', () => {
    const { id } = core.execute('project.create', { name: 'A' }).result as { id: string }
    expectCode(() => core.execute('project.delete', { projectId: id }), 'invalid-input')
  })

  it('unassigns or deletes linked tasks when a project is deleted', () => {
    const a = core.execute('project.create', { name: 'A' }).result as { id: string }
    const b = core.execute('project.create', { name: 'B' }).result as { id: string }
    const ms = core.execute('milestone.create', { projectId: a.id, title: 'M1' }).result as {
      id: string
    }
    const keep = core.execute('task.create', { title: 'keep', projectId: a.id, milestoneId: ms.id })
      .result as { id: string }
    const drop = core.execute('task.create', { title: 'drop', projectId: b.id }).result as {
      id: string
    }

    const unassigned = core.execute('project.delete', { projectId: a.id, linkedTasks: 'unassign' })
      .result as { unassignedTaskIds: string[] }
    expect(unassigned.unassignedTaskIds).toEqual([keep.id])
    expect(core.store.getTask(keep.id).projectId).toBeUndefined()
    expect(core.store.getTask(keep.id).milestoneId).toBeUndefined()

    core.execute('project.delete', { projectId: b.id, linkedTasks: 'delete' })
    expectCode(() => core.store.getTask(drop.id), 'not-found')
    expect(core.store.listProjects()).toHaveLength(0)
  })
})

describe('milestones and updates', () => {
  it('keeps milestones ordered and detaches tasks when one is deleted', () => {
    const { id } = core.execute('project.create', { name: 'A' }).result as { id: string }
    const m1 = core.execute('milestone.create', { projectId: id, title: 'one' }).result as {
      id: string
    }
    const m2 = core.execute('milestone.create', { projectId: id, title: 'two' }).result as {
      id: string
    }
    core.execute('milestone.reorder', { projectId: id, milestoneIds: [m2.id, m1.id] })
    expect(core.store.getProject(id).milestones?.map((m) => m.title)).toEqual(['two', 'one'])
    expectCode(
      () => core.execute('milestone.reorder', { projectId: id, milestoneIds: [m1.id] }),
      'invalid-input'
    )

    const task = core.execute('task.create', { title: 't', projectId: id, milestoneId: m1.id })
      .result as { id: string }
    const deleted = core.execute('milestone.delete', { projectId: id, milestoneId: m1.id })
      .result as {
      movedTaskIds: string[]
    }
    expect(deleted.movedTaskIds).toEqual([task.id])
    expect(core.store.getTask(task.id).milestoneId).toBeUndefined()
    expect(core.store.getTask(task.id).projectId).toBe(id)
  })

  it('records project updates and rejects empty ones', () => {
    const { id } = core.execute('project.create', { name: 'A' }).result as { id: string }
    expectCode(
      () => core.execute('update.create', { projectId: id, markdown: '  ', status: 'on-track' }),
      'invalid-input'
    )
    const update = core.execute('update.create', {
      projectId: id,
      markdown: 'Shipped',
      status: 'at-risk'
    }).result as { id: string }
    expect(core.store.getProject(id).updates?.[0]).toMatchObject({
      markdown: 'Shipped',
      status: 'at-risk'
    })
    core.execute('update.delete', { projectId: id, updateId: update.id })
    expect(core.store.getProject(id).updates).toEqual([])
  })

  it('accepts operation names from before the redesign', () => {
    const { id } = core.execute('project.create', { name: 'A' }).result as { id: string }
    core.execute('project.milestone.create', { projectId: id, title: 'legacy name' })
    expect(core.store.listMilestones(id)).toHaveLength(1)
  })
})

describe('tasks', () => {
  it('creates tasks with defaults and validates milestone membership', () => {
    const a = core.execute('project.create', { name: 'A' }).result as { id: string }
    const b = core.execute('project.create', { name: 'B' }).result as { id: string }
    const ms = core.execute('milestone.create', { projectId: b.id, title: 'M' }).result as {
      id: string
    }
    const task = core.execute('task.create', { title: ' Write spec ', projectId: a.id }).result as {
      id: string
      status: string
      priority: string
      title: string
    }
    expect(task).toMatchObject({ title: 'Write spec', status: 'pending', priority: 'medium' })
    expectCode(
      () => core.execute('task.create', { title: 'x', projectId: a.id, milestoneId: ms.id }),
      'invalid-input'
    )
    expectCode(
      () => core.execute('task.create', { title: 'x', milestoneId: ms.id }),
      'invalid-input'
    )
    expectCode(() => core.execute('task.create', { title: 'x', projectId: 'nope' }), 'not-found')
  })

  it('keeps status and completed in step and clears the milestone when the project changes', () => {
    const a = core.execute('project.create', { name: 'A' }).result as { id: string }
    const b = core.execute('project.create', { name: 'B' }).result as { id: string }
    const ms = core.execute('milestone.create', { projectId: a.id, title: 'M' }).result as {
      id: string
    }
    const { id } = core.execute('task.create', { title: 't', projectId: a.id, milestoneId: ms.id })
      .result as { id: string }

    core.execute('task.update', { taskId: id, status: 'completed' })
    expect(core.store.getTask(id)).toMatchObject({ status: 'completed', completed: true })
    core.execute('task.update', { taskId: id, status: 'in-progress' })
    expect(core.store.getTask(id)).toMatchObject({ status: 'in-progress', completed: false })

    core.execute('task.update', { taskId: id, projectId: b.id })
    expect(core.store.getTask(id)).toMatchObject({ projectId: b.id, milestoneId: undefined })

    core.execute('task.update', { taskId: id, projectId: null, date: '2026-03-10' })
    expect(core.store.getTask(id)).toMatchObject({ projectId: undefined, date: '2026-03-10' })
  })

  it('rejects invalid dates and dependency cycles', () => {
    expectCode(
      () => core.execute('task.create', { title: 'x', date: '2026-13-40' }),
      'invalid-input'
    )
    const a = core.execute('task.create', { title: 'a' }).result as { id: string }
    const b = core.execute('task.create', { title: 'b', dependencyIds: [a.id] }).result as {
      id: string
    }
    expectCode(
      () => core.execute('task.update', { taskId: a.id, dependencyIds: [b.id] }),
      'invalid-input'
    )
  })

  it('removes a deleted task from dependants', () => {
    const a = core.execute('task.create', { title: 'a' }).result as { id: string }
    const b = core.execute('task.create', { title: 'b', dependencyIds: [a.id] }).result as {
      id: string
    }
    core.execute('task.delete', { taskId: a.id })
    expect(core.store.getTask(b.id).dependencyIds).toEqual([])
  })

  it('duplicates a task as a pending copy', () => {
    const { id } = core.execute('task.create', {
      title: 'ship',
      date: '2026-03-05',
      status: 'completed'
    }).result as { id: string }
    const copy = core.execute('task.duplicate', { taskId: id, schedule: { date: '2026-03-06' } })
      .result as {
      id: string
      title: string
      status: string
      date: string
    }
    expect(copy).toMatchObject({ title: 'ship (copy)', status: 'pending', date: '2026-03-06' })
    expect(copy.id).not.toBe(id)
  })

  it('generates occurrences of a repeating task and detaches them when recurrence is turned off', () => {
    const anchor = core.execute('task.create', {
      title: 'standup',
      date: '2026-03-02',
      recurrence: { rrule: 'FREQ=WEEKLY', horizon: 4, timezone: 'UTC' }
    }).result as { id: string }
    const series = core.store.listTasks()
    expect(series.length).toBeGreaterThan(1)
    expect(series.every((task) => task.recurrence?.seriesId === `series-${anchor.id}`)).toBe(true)

    core.execute('task.recurrence', { taskId: anchor.id, recurrence: null })
    // Turning a series off keeps the generated occurrences as ordinary tasks.
    const remaining = core.store.listTasks()
    expect(remaining).toHaveLength(series.length)
    expect(remaining.every((task) => task.recurrence === undefined)).toBe(true)
  })

  it('refuses a repeating task without a date', () => {
    expectCode(
      () => core.execute('task.create', { title: 'x', recurrence: { rrule: 'FREQ=DAILY' } }),
      'invalid-input'
    )
  })

  it('leaves nothing behind when an operation fails part-way', () => {
    const a = core.execute('task.create', { title: 'a' }).result as { id: string }
    const before = core.store.recentChanges(100).length
    expectCode(
      () => core.execute('task.update', { taskId: a.id, title: 'ok', projectId: 'missing' }),
      'not-found'
    )
    expect(core.store.getTask(a.id).title).toBe('a')
    expect(core.store.recentChanges(100)).toHaveLength(before)
  })
})

describe('resources', () => {
  it('creates, links and lists resources per project', () => {
    const p = core.execute('project.create', { name: 'A' }).result as { id: string }
    const resource = core.execute('resource.create', {
      canonicalUri: 'https://example.com/spec',
      title: 'Spec',
      projectIds: [p.id]
    }).result as { id: string; projectIds: string[]; kind: string }
    expect(resource.projectIds).toEqual([p.id])
    expect(core.store.getProject(p.id).resourceRefs?.map((r) => r.id)).toEqual([resource.id])

    core.execute('resource.link', { resourceId: resource.id, projectIds: [] })
    expect(core.store.getProject(p.id).resourceRefs).toEqual([])
    expect(core.store.listResources()).toHaveLength(1)
  })

  it('rejects duplicate URIs and notebook resources', () => {
    core.execute('resource.create', { canonicalUri: 'https://example.com/a' })
    expectCode(
      () => core.execute('resource.create', { canonicalUri: 'https://example.com/a' }),
      'conflict'
    )
    expectCode(
      () => core.execute('resource.create', { canonicalUri: 'xingularity://notebook/x' }),
      'invalid-input'
    )
  })

  it('deletes a resource together with its relations and links', () => {
    const p = core.execute('project.create', { name: 'A' }).result as { id: string }
    const r = core.execute('resource.create', {
      canonicalUri: 'https://example.com/b',
      projectIds: [p.id]
    }).result as { id: string }
    core.execute('resource.relate', {
      type: 'project_contains_resource',
      fromId: p.id,
      fromKind: 'project',
      toId: r.id,
      toKind: 'resource'
    })
    expect(core.store.listRelations()).toHaveLength(1)
    core.execute('resource.delete', { resourceId: r.id })
    expect(core.store.listRelations()).toHaveLength(0)
    expect(core.store.getProject(p.id).resourceRefs).toEqual([])
  })
})

describe('saved task views', () => {
  it('stores table, board and calendar views in order', () => {
    core.execute('view.create', { name: 'Board', kind: 'board', config: { groupBy: 'status' } })
    const cal = core.execute('view.create', { name: 'Cal', kind: 'calendar' }).result as {
      id: string
    }
    core.execute('view.update', { viewId: cal.id, config: { mode: 'week' } })
    const views = core.store.listViews()
    expect(views.map((view) => view.name)).toEqual(['Board', 'Cal'])
    expect(views[1].config).toEqual({ mode: 'week' })
    core.execute('view.delete', { viewId: cal.id })
    expect(core.store.listViews()).toHaveLength(1)
  })
})

describe('search and change log', () => {
  it('finds projects, tasks and resources by prefix and drops deleted rows', () => {
    const p = core.execute('project.create', { name: 'Quarterly roadmap', description: 'planning' })
      .result as { id: string }
    core.execute('task.create', { title: 'Draft roadmap review', projectId: p.id })
    core.execute('resource.create', {
      canonicalUri: 'https://example.com/road',
      title: 'Roadmap deck'
    })
    const hits = core.store.search('road')
    expect(hits.map((hit) => hit.entity).sort()).toEqual(['project', 'resource', 'task'])
    expect(core.store.search('"; DROP TABLE tasks; --')).toEqual([])
    core.execute('project.delete', { projectId: p.id, linkedTasks: 'delete' })
    expect(core.store.search('road').map((hit) => hit.entity)).toEqual(['resource'])
  })

  it('attributes writes to the acting caller', () => {
    core.execute('project.create', { name: 'App made' }, 'app')
    core.execute('project.create', { name: 'CLI made' }, 'cli')
    const changes = core.store.recentChanges(10)
    expect(changes.find((c) => c.summary === 'CLI made')?.actor).toBe('cli')
    expect(core.store.recentChanges(10, ['cli']).every((c) => c.actor === 'cli')).toBe(true)
  })

  it('does not log a dry run', () => {
    const before = core.store.recentChanges(100).length
    const outcome = core.dryRun('project.create', { name: 'Ghost' })
    expect(outcome.changes).toHaveLength(1)
    expect(core.store.listProjects()).toHaveLength(0)
    expect(core.store.recentChanges(100)).toHaveLength(before)
  })
})

describe('store', () => {
  it('persists across reopen and keeps a stable store id', () => {
    const storeId = core.store.storeId
    core.execute('project.create', { name: 'Persisted' })
    core.close()
    core = open()
    expect(core.store.storeId).toBe(storeId)
    expect(core.store.listProjects().map((p) => p.name)).toEqual(['Persisted'])
  })

  it('backs up to a copy that opens with the same data', () => {
    core.execute('project.create', { name: 'Backed up' })
    const backupHome = path.join(home, 'backup')
    fs.mkdirSync(backupHome)
    core.store.backupTo(path.join(backupHome, 'workspace.db'))
    const copy = WorkspaceCore.open({ home: backupHome })
    try {
      expect(copy.store.listProjects().map((p) => p.name)).toEqual(['Backed up'])
      expect(copy.store.storeId).toBe(core.store.storeId)
    } finally {
      copy.close()
    }
  })
})
