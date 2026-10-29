import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CoreError, WorkspaceCore } from '../src/core'

let home: string
let core: WorkspaceCore
let clock: Date

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'core-plans-'))
  clock = new Date('2026-03-02T09:00:00.000Z')
  core = WorkspaceCore.open({ home, now: () => clock })
})

afterEach(() => {
  core.close()
  fs.rmSync(home, { recursive: true, force: true })
})

function codeOf(fn: () => unknown): string {
  try {
    fn()
  } catch (error) {
    expect(error).toBeInstanceOf(CoreError)
    return (error as CoreError).code
  }
  return 'no-error'
}

function createProject(name: string): string {
  return (core.execute('project.create', { name }).result as { id: string }).id
}

describe('preview and apply', () => {
  it('previews without writing and applies once', () => {
    const plan = core.plan('project.create', { name: 'Planned' }, 'mcp')
    expect(plan.summary).toBe('create project')
    expect(plan.changes).toHaveLength(1)
    expect(core.store.listProjects()).toHaveLength(0)

    const outcome = core.applyPlan(plan.approvalToken, 'mcp')
    expect(outcome.operation).toBe('project.create')
    expect(core.store.listProjects().map((p) => p.name)).toEqual(['Planned'])
    expect(core.store.recentChanges(5, ['mcp'])).toHaveLength(1)

    expect(codeOf(() => core.applyPlan(plan.approvalToken, 'mcp'))).toBe('plan-invalid')
  })

  it('rejects unknown tokens and stores only a hash of the token', () => {
    expect(codeOf(() => core.applyPlan('not-a-token', 'mcp'))).toBe('plan-invalid')
    const plan = core.plan('project.create', { name: 'x' }, 'mcp')
    const raw = fs.readFileSync(path.join(home, 'workspace.db'))
    const wal = fs.existsSync(path.join(home, 'workspace.db-wal'))
      ? fs.readFileSync(path.join(home, 'workspace.db-wal'))
      : Buffer.alloc(0)
    expect(raw.includes(plan.approvalToken)).toBe(false)
    expect(wal.includes(plan.approvalToken)).toBe(false)
  })

  it('expires after five minutes and spends the token', () => {
    const plan = core.plan('project.create', { name: 'Late' }, 'mcp')
    clock = new Date(clock.getTime() + 5 * 60 * 1000 + 1)
    expect(codeOf(() => core.applyPlan(plan.approvalToken, 'mcp'))).toBe('plan-expired')
    expect(codeOf(() => core.applyPlan(plan.approvalToken, 'mcp'))).toBe('plan-invalid')
    expect(core.store.listProjects()).toHaveLength(0)
  })

  it('goes stale when a row it modifies changed after the preview', () => {
    const id = createProject('Before')
    const plan = core.plan('project.update', { projectId: id, name: 'From plan' }, 'mcp')
    core.execute('project.update', { projectId: id, description: 'edited meanwhile' })
    expect(codeOf(() => core.applyPlan(plan.approvalToken, 'mcp'))).toBe('plan-stale')
    expect(core.store.getProject(id).name).toBe('Before')
    expect(codeOf(() => core.applyPlan(plan.approvalToken, 'mcp'))).toBe('plan-invalid')
  })

  it('stays valid across edits to unrelated rows', () => {
    const a = createProject('A')
    const b = createProject('B')
    const plan = core.plan('project.update', { projectId: a, description: 'planned' }, 'mcp')
    core.execute('project.update', { projectId: b, description: 'someone else' })
    core.execute('task.create', { title: 'unrelated' })
    core.applyPlan(plan.approvalToken, 'mcp')
    expect(core.store.getProject(a).description).toBe('planned')
  })

  it('fails validation at preview time, before any token exists', () => {
    expect(codeOf(() => core.plan('task.update', { taskId: 'missing', title: 'x' }, 'mcp'))).toBe(
      'not-found'
    )
    expect(codeOf(() => core.plan('task.create', { title: '' }, 'mcp'))).toBe('invalid-input')
    expect(codeOf(() => core.plan('nope.nothing', {}, 'mcp'))).toBe('invalid-input')
  })

  it('goes stale when a deleted dependency disappears before apply', () => {
    const id = createProject('A')
    const task = (
      core.execute('task.create', { title: 't', projectId: id }).result as { id: string }
    ).id
    const plan = core.plan('task.delete', { taskId: task }, 'mcp')
    core.execute('task.delete', { taskId: task })
    expect(codeOf(() => core.applyPlan(plan.approvalToken, 'mcp'))).toBe('plan-stale')
  })

  it('prunes expired plans when a new one is created', () => {
    const old = core.plan('project.create', { name: 'old' }, 'mcp')
    clock = new Date(clock.getTime() + 10 * 60 * 1000)
    core.plan('project.create', { name: 'new' }, 'mcp')
    // The expired one was pruned, so it now reads as unknown rather than expired.
    expect(codeOf(() => core.applyPlan(old.approvalToken, 'mcp'))).toBe('plan-invalid')
  })
})
