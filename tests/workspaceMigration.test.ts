import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { migrateWorkspaceCopy, previewWorkspaceMigration } from '../src/main/workspaceMigration'
import { ResourceStore } from '../src/main/resourceStore'
import { SubscriptionsStore } from '../src/main/subscriptionsStore'
import { TaskStore } from '../src/main/taskStore'
import { CalendarStore } from '../src/main/calendarStore'
import matter from 'gray-matter'
import type { CalendarTask } from '../src/shared/types'

const roots: string[] = []
async function fixture(): Promise<{ source: string; destination: string }> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'workspace-migration-'))
  roots.push(root)
  const source = path.join(root, 'source')
  await fs.mkdir(path.join(source, 'notebooks'), { recursive: true })
  await fs.writeFile(path.join(source, 'notebooks/Welcome.md'), '# Welcome\n')
  return { source, destination: path.join(root, 'destination') }
}
async function write(root: string, relative: string, value: unknown): Promise<void> {
  const file = path.join(root, relative)
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, JSON.stringify(value))
}
afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })))
})

describe('Workspace copy migration safety', () => {
  it('rejects aliases of the source and nested destinations before writing', async () => {
    const { source, destination } = await fixture()
    await fs.symlink(source, destination)
    await expect(previewWorkspaceMigration(source, destination)).rejects.toThrow('separate')
    await expect(previewWorkspaceMigration(source, path.join(source, 'copy'))).rejects.toThrow(
      'separate'
    )
    expect(await fs.readdir(source)).toEqual(['notebooks'])
  })

  it('preserves a completed destination when migration is requested again', async () => {
    const { source, destination } = await fixture()
    const preview = await previewWorkspaceMigration(source, destination)
    expect(
      (await migrateWorkspaceCopy(source, destination, preview.sourceFingerprint)).status
    ).toBe('ready')
    const note = path.join(destination, 'workspace/Welcome.md')
    await fs.writeFile(note, 'Edited after migration')
    const retry = await migrateWorkspaceCopy(source, destination, preview.sourceFingerprint)
    expect(retry.status).toBe('failed')
    expect(retry.errors.join(' ')).toContain('not an unfinished migration')
    expect(await fs.readFile(note, 'utf8')).toBe('Edited after migration')
  })

  it('detects changed source data before creating the destination', async () => {
    const { source, destination } = await fixture()
    await write(source, '.xingularity/subscriptions.json', [])
    const preview = await previewWorkspaceMigration(source, destination)
    await write(source, '.xingularity/subscriptions.json', [{ id: 'new' }])
    await expect(
      migrateWorkspaceCopy(source, destination, preview.sourceFingerprint)
    ).rejects.toThrow('changed since the preview')
    expect(await fs.stat(destination).catch(() => null)).toBeNull()
  })

  it('retries an interrupted copy without changing the source', async () => {
    const { source, destination } = await fixture()
    const preview = await previewWorkspaceMigration(source, destination)
    vi.spyOn(fs, 'copyFile').mockRejectedValueOnce(new Error('Interrupted copy'))
    const failed = await migrateWorkspaceCopy(source, destination, preview.sourceFingerprint)
    expect(failed.status).toBe('failed')
    expect(failed.errors).toContain('Interrupted copy')
    vi.restoreAllMocks()
    const recovered = await migrateWorkspaceCopy(source, destination, preview.sourceFingerprint)
    expect(recovered.errors).toEqual([])
    expect(recovered.status).toBe('ready')
    expect(await fs.readFile(path.join(source, 'notebooks/Welcome.md'), 'utf8')).toBe('# Welcome\n')
  })

  it('keeps imported document identities stable across a partial-copy retry', async () => {
    const { source, destination } = await fixture()
    await fs.writeFile(path.join(source, 'notebooks/Z.md'), '# Second\n')
    const preview = await previewWorkspaceMigration(source, destination)
    const copyFile = fs.copyFile.bind(fs)
    vi.spyOn(fs, 'copyFile').mockImplementation(async (from, to, mode) => {
      if (String(from).endsWith('/Z.md')) throw new Error('Interrupted after first document')
      await copyFile(from, to, mode)
    })
    expect(
      (await migrateWorkspaceCopy(source, destination, preview.sourceFingerprint)).status
    ).toBe('failed')
    const note = path.join(destination, 'workspace/Welcome.md')
    const firstId = matter(await fs.readFile(note, 'utf8')).data.id
    vi.restoreAllMocks()
    expect(
      (await migrateWorkspaceCopy(source, destination, preview.sourceFingerprint)).status
    ).toBe('ready')
    expect(matter(await fs.readFile(note, 'utf8')).data.id).toBe(firstId)
  })

  it('blocks invalid canonical records instead of silently skipping them', async () => {
    const { source, destination } = await fixture()
    await write(source, 'tasks/invalid.json', { id: 'invalid' })
    const preview = await previewWorkspaceMigration(source, destination)
    expect(preview.errors).toContain('Invalid tasks record: tasks/invalid.json')
    expect(
      (await migrateWorkspaceCopy(source, destination, preview.sourceFingerprint)).status
    ).toBe('failed')
    expect(await fs.stat(destination).catch(() => null)).toBeNull()
    expect(await fs.readdir(source)).toEqual(['notebooks', 'tasks'])
  })

  it('refuses a ready result if source content changes during copying', async () => {
    const { source, destination } = await fixture()
    const preview = await previewWorkspaceMigration(source, destination)
    const copyFile = fs.copyFile.bind(fs)
    vi.spyOn(fs, 'copyFile').mockImplementation(async (from, to, mode) => {
      await copyFile(from, to, mode)
      await fs.writeFile(path.join(source, 'notebooks/Welcome.md'), 'External edit')
    })
    const result = await migrateWorkspaceCopy(source, destination, preview.sourceFingerprint)
    expect(result.status).toBe('failed')
    expect(result.errors.join(' ')).toContain('changed during migration')
    expect(await fs.readFile(path.join(source, 'notebooks/Welcome.md'), 'utf8')).toBe(
      'External edit'
    )
  })

  it('rejects source links and links inserted in an unfinished destination', async () => {
    const { source, destination } = await fixture()
    await fs.symlink('Welcome.md', path.join(source, 'notebooks/Linked.md'))
    expect((await previewWorkspaceMigration(source, destination)).errors.join(' ')).toContain(
      'Resolve linked path'
    )
    await fs.unlink(path.join(source, 'notebooks/Linked.md'))
    const preview = await previewWorkspaceMigration(source, destination)
    vi.spyOn(fs, 'copyFile').mockRejectedValueOnce(new Error('Interrupted'))
    await migrateWorkspaceCopy(source, destination, preview.sourceFingerprint)
    vi.restoreAllMocks()
    await fs.symlink(path.join(source, 'notebooks'), path.join(destination, 'workspace/escape'))
    const retry = await migrateWorkspaceCopy(source, destination, preview.sourceFingerprint)
    expect(retry.status).toBe('failed')
    expect(retry.errors.join(' ')).toContain('linked destination path')
  })

  it('rejects colliding legacy note roots', async () => {
    const { source, destination } = await fixture()
    await fs.mkdir(path.join(source, 'notes'))
    await fs.writeFile(path.join(source, 'notes/Welcome.md'), 'Other note')
    const preview = await previewWorkspaceMigration(source, destination)
    expect(preview.errors.join(' ')).toContain('same destination')
    expect(
      (await migrateWorkspaceCopy(source, destination, preview.sourceFingerprint)).status
    ).toBe('failed')
    expect(await fs.stat(destination).catch(() => null)).toBeNull()
  })

  it('preserves binary and hidden attachments without parsing their contents', async () => {
    const { source, destination } = await fixture()
    await fs.mkdir(path.join(source, 'attachments'))
    const bytes = Buffer.from([0, 255, 16, 128])
    await fs.writeFile(path.join(source, 'attachments/.payload.json'), bytes)
    const preview = await previewWorkspaceMigration(source, destination)
    expect(preview.errors).toEqual([])
    const result = await migrateWorkspaceCopy(source, destination, preview.sourceFingerprint)
    expect(result.errors).toEqual([])
    expect(await fs.readFile(path.join(destination, 'attachments/.payload.json'))).toEqual(bytes)
  })

  it('preserves resource relationships and local locators in the same-device copy', async () => {
    const { source, destination } = await fixture()
    const resources = new ResourceStore(source)
    const resource = await resources.upsert({
      provider: 'filesystem',
      canonicalUri: '/tmp/brief.md',
      title: 'Brief'
    })
    await resources.setLocator({
      resourceId: resource.id,
      deviceId: 'mac-test',
      provider: 'filesystem',
      path: '/tmp/brief.md',
      updatedAt: '2026-10-23T00:00:00.000Z'
    })
    await resources.relate({
      id: 'relation-one',
      type: 'project_contains_resource',
      fromId: 'project-one',
      fromKind: 'project',
      toId: resource.id,
      toKind: 'resource',
      createdAt: '2026-10-23T00:00:00.000Z',
      createdBy: 'user',
      confidence: 'confirmed'
    })
    const original = await resources.read()
    const preview = await previewWorkspaceMigration(source, destination)
    expect(
      (await migrateWorkspaceCopy(source, destination, preview.sourceFingerprint)).errors
    ).toEqual([])
    expect(await new ResourceStore(destination).read()).toEqual(original)
    expect(await resources.read()).toEqual(original)
  })

  it('imports legacy subscriptions and tasks without invoking source cleanup', async () => {
    const { source, destination } = await fixture()
    const subscription = {
      id: 'subscription-one',
      name: 'Service',
      category: 'tools',
      amount: 12,
      currency: 'USD',
      billingCycle: 'monthly',
      billingIntervalMonths: 1,
      normalizedMonthlyAmount: 12,
      status: 'active',
      createdAt: '2026-10-23T00:00:00.000Z',
      updatedAt: '2026-10-23T00:00:00.000Z'
    }
    const task: CalendarTask = {
      id: 'task-one',
      title: 'Ship',
      completed: false,
      priority: 'medium',
      tags: [],
      reminders: [{ id: 'reminder-one', type: 'minutes', value: 15, enabled: true }],
      recurrence: {
        seriesId: 'series-one',
        anchorTaskId: 'task-one',
        occurrenceKey: '2026-10-23',
        rrule: 'FREQ=DAILY',
        horizon: 3,
        timezone: 'Asia/Bangkok',
        generated: false
      },
      createdAt: '2026-10-23T00:00:00.000Z',
      date: '2026-10-23'
    }
    await write(source, '.xingularity/subscriptions.json', [subscription])
    await write(source, '.xingularity/tasks.json', [task])
    await write(source, '.xingularity/settings.json', { ai: { secret: 'do-not-copy' } })
    const preview = await previewWorkspaceMigration(source, destination)
    expect(
      (await migrateWorkspaceCopy(source, destination, preview.sourceFingerprint)).errors
    ).toEqual([])
    expect((await new SubscriptionsStore(destination).read()).records).toEqual([subscription])
    expect(await new TaskStore(destination).read()).toEqual([task])
    expect((await new CalendarStore(destination).readState()).events).toHaveLength(1)
    expect(
      JSON.parse(await fs.readFile(path.join(source, '.xingularity/subscriptions.json'), 'utf8'))
    ).toEqual([subscription])
    expect(
      await fs
        .stat(path.join(destination, '.xingularity/migration-source/.xingularity/settings.json'))
        .catch(() => null)
    ).toBeNull()
    expect(await fs.readFile(path.join(destination, 'settings.json'), 'utf8')).not.toContain(
      'do-not-copy'
    )
  })
})
