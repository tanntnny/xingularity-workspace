import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { WorkspaceCore } from '../src/core'
import { hasSampleData, seedSampleData, seedSampleDataIfEmpty } from '../src/core/sampleData'

let home: string
let core: WorkspaceCore

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'sample-data-'))
  core = WorkspaceCore.open({ home, now: () => new Date('2026-10-29T09:00:00.000Z') })
})

afterEach(() => {
  core.close()
  fs.rmSync(home, { recursive: true, force: true })
})

describe('sample data', () => {
  it('fills every area with believable content', () => {
    const result = seedSampleData(core)
    expect(result).toMatchObject({ projects: 4, resources: 6, views: 3 })
    expect(result.tasks).toBeGreaterThan(20)

    const projects = core.store.listProjects()
    expect(projects.filter((p) => p.state === 'archived')).toHaveLength(1)
    expect(projects.every((p) => p.name && p.icon)).toBe(true)
    expect(
      projects.some((p) => (p.milestones?.length ?? 0) > 0 && (p.updates?.length ?? 0) > 0)
    ).toBe(true)
    expect(
      core.store
        .listViews()
        .map((v) => v.kind)
        .sort()
    ).toEqual(['board', 'calendar', 'table'])
  })

  it('covers every task status and a spread of dates, including overdue and unscheduled', () => {
    seedSampleData(core)
    const tasks = core.store.listTasks()
    const statuses = new Set(tasks.map((task) => task.status))
    for (const status of [
      'backlog',
      'pending',
      'in-progress',
      'blocked',
      'completed',
      'canceled'
    ]) {
      expect(statuses.has(status as never)).toBe(true)
    }
    expect(tasks.some((task) => !task.date)).toBe(true)
    expect(
      tasks.some((task) => task.date && task.date < '2026-10-29' && task.status !== 'completed')
    ).toBe(true)
    expect(tasks.some((task) => task.date && task.date > '2026-10-29')).toBe(true)
  })

  it('includes a repeating meeting with its upcoming occurrences', () => {
    seedSampleData(core)
    const series = core.store
      .listTasks()
      .filter((task) => task.recurrence?.rrule.includes('WEEKLY'))
    expect(series.length).toBeGreaterThan(1)
  })

  it('links resources to projects and keeps a shared one in two', () => {
    seedSampleData(core)
    const shared = core.store.listResources().find((r) => r.title === 'Brand guidelines')
    expect(shared?.projectIds).toHaveLength(2)
    expect(core.store.listResources().some((r) => r.projectIds?.length === 0)).toBe(true)
  })

  it('attributes the writes to the system, not to a person', () => {
    seedSampleData(core)
    const actors = new Set(core.store.recentChanges(500).map((change) => change.actor))
    expect(actors).toEqual(new Set(['system']))
  })

  it('seeds an empty store once and never into a store with real data', () => {
    expect(seedSampleDataIfEmpty(core)).not.toBeNull()
    expect(hasSampleData(core)).toBe(true)
    expect(seedSampleDataIfEmpty(core)).toBeNull()

    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'sample-data-real-'))
    const real = WorkspaceCore.open({ home: other })
    try {
      real.execute('project.create', { name: 'My real project' })
      expect(seedSampleDataIfEmpty(real)).toBeNull()
      expect(real.store.listProjects().map((p) => p.name)).toEqual(['My real project'])
    } finally {
      real.close()
      fs.rmSync(other, { recursive: true, force: true })
    }
  })
})
