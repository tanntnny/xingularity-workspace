import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CoreError, WorkspaceCore } from '../src/core'
import { importLegacyVault } from '../src/import/legacyVault'
import { ProjectStore } from '../src/import/legacy/projectStore'
import { ResourceStore } from '../src/import/legacy/resourceStore'
import { TaskStore } from '../src/import/legacy/taskStore'
import { WorkspaceObjectStore } from '../src/import/legacy/workspaceObjectStore'
import { WORKSPACE_FORMAT_VERSION } from '../src/shared/workspaceObjects'
import { normalizeProjectIcon } from '../src/shared/projectIcons'
import { notebookResourceUri } from '../src/shared/resourceDomain'
import type { CalendarTask, Project, ResourceRef } from '../src/shared/types'

const STAMP = '2026-02-01T10:00:00.000Z'
const dirs: string[] = []

async function tempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

function resource(
  partial: Partial<ResourceRef> & Pick<ResourceRef, 'id' | 'title' | 'canonicalUri'>
): ResourceRef {
  return {
    type: 'external',
    provider: 'web',
    kind: 'url',
    sourceOfTruth: 'external',
    access: 'read-only',
    state: 'available',
    createdAt: STAMP,
    updatedAt: STAMP,
    ...partial
  }
}

function task(id: string, partial: Partial<CalendarTask> = {}): CalendarTask {
  return {
    id,
    title: id,
    completed: false,
    status: 'pending',
    priority: 'medium',
    tags: [],
    reminders: [],
    createdAt: STAMP,
    ...partial
  }
}

const alpha: Project = {
  id: 'project-alpha',
  name: 'Alpha',
  summary: '',
  description: 'The first one',
  state: 'active',
  icon: normalizeProjectIcon(undefined, 'project-alpha'),
  updatedAt: STAMP,
  milestones: [
    { id: 'milestone-a1', title: 'Design', createdAt: STAMP, updatedAt: STAMP },
    { id: 'milestone-a2', title: 'Build', createdAt: STAMP, updatedAt: STAMP }
  ],
  updates: [
    {
      id: 'update-1',
      projectId: 'project-alpha',
      markdown: 'Kicked off',
      status: 'on-track',
      createdAt: STAMP,
      updatedAt: STAMP
    }
  ],
  meetings: [
    {
      id: 'meeting-1',
      projectId: 'project-alpha',
      markdown: 'Sync',
      type: 'stand-up',
      outcome: 'informational',
      createdAt: STAMP,
      updatedAt: STAMP
    }
  ]
}
const beta: Project = {
  id: 'project-beta',
  name: 'Beta',
  summary: '',
  state: 'archived',
  icon: normalizeProjectIcon(undefined, 'project-beta'),
  updatedAt: STAMP
}

async function buildVault(layout: 'workspace-format-2' | 'per-record-files'): Promise<string> {
  const root = await tempDir('legacy-vault-')
  if (layout === 'workspace-format-2') await initializeObjectWorkspace(root)

  const notebookBase = layout === 'workspace-format-2' ? 'workspace' : 'notebooks'
  await fs.mkdir(path.join(root, notebookBase, '10 Projects', 'Alpha'), { recursive: true })
  await fs.writeFile(path.join(root, notebookBase, '10 Projects', 'Alpha', 'plan.md'), '# plan')

  const projects: Project[] = [
    {
      ...alpha,
      resourceRefs: [
        resource({ id: 'resource-spec', title: 'Spec', canonicalUri: 'https://example.com/spec' })
      ]
    },
    beta
  ]
  await new ProjectStore(root).writeAll(projects)
  await new TaskStore(root).writeAll([
    task('task-1', {
      projectId: 'project-alpha',
      milestoneId: 'milestone-a1',
      date: '2026-02-10',
      dependencyIds: ['task-2']
    }),
    task('task-2', {
      projectId: 'project-alpha',
      status: 'completed',
      completed: true,
      automationSource: 'job-7',
      automationSourceKey: 'k'
    }),
    task('task-3', { projectId: 'project-gone', milestoneId: 'milestone-a1' }),
    task('task-4', { milestoneId: 'milestone-zzz', dependencyIds: ['task-missing'] })
  ])
  await new ResourceStore(root).write({
    resources: [
      resource({
        id: 'resource-spec',
        title: 'Spec',
        canonicalUri: 'https://example.com/spec',
        projectIds: ['project-alpha']
      }),
      resource({
        id: 'resource-notebook',
        title: 'Alpha notes',
        type: 'notebook',
        provider: 'xingularity',
        kind: 'notebook',
        sourceOfTruth: 'xingularity',
        canonicalUri: notebookResourceUri('10 Projects/Alpha'),
        projectIds: ['project-alpha']
      }),
      resource({
        id: 'resource-lost-notebook',
        title: 'Lost notes',
        type: 'notebook',
        provider: 'xingularity',
        kind: 'notebook',
        sourceOfTruth: 'xingularity',
        canonicalUri: notebookResourceUri('90 Archives/Nope')
      }),
      resource({
        id: 'resource-drive',
        title: 'Budget',
        provider: 'google-drive',
        kind: 'google-sheet',
        canonicalUri: 'https://docs.google.com/spreadsheets/d/abc'
      }),
      resource({
        id: 'resource-note',
        title: 'A note',
        kind: 'note',
        provider: 'xingularity',
        canonicalUri: 'xingularity://note/x'
      })
    ],
    relations: [],
    locators: []
  })
  return root
}

async function listFiles(root: string): Promise<string[]> {
  const out: string[] = []
  async function walk(dir: string): Promise<void> {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) await walk(full)
      else out.push(`${path.relative(root, full)}:${(await fs.stat(full)).size}`)
    }
  }
  await walk(root)
  return out.sort()
}

/** Marks a folder as a format-2 vault the way the previous app did on first launch. */
async function initializeObjectWorkspace(root: string): Promise<void> {
  await fs.mkdir(path.join(root, '.xingularity'), { recursive: true })
  await fs.writeFile(
    path.join(root, '.xingularity', 'workspace-format.json'),
    JSON.stringify({ version: WORKSPACE_FORMAT_VERSION })
  )
  for (const dir of ['workspace', 'attachments', 'views']) {
    await fs.mkdir(path.join(root, dir), { recursive: true })
  }
  await new WorkspaceObjectStore(root).writeViews([])
}

let core: WorkspaceCore

beforeEach(async () => {
  core = WorkspaceCore.open({ home: await tempDir('import-home-') })
})

afterEach(async () => {
  core.close()
  await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })))
})

describe.each(['per-record-files', 'workspace-format-2'] as const)('%s vault', (layout) => {
  it('imports projects, milestones, updates, tasks and resources', async () => {
    const root = await buildVault(layout)
    const report = await importLegacyVault(core, root)

    expect(report.format).toBe(layout)
    expect(report.imported).toMatchObject({ projects: 2, milestones: 2, updates: 1, tasks: 4 })
    expect(report.skipped.meetings).toBe(1)

    const projects = core.store.listProjects()
    expect(projects.map((p) => p.name).sort()).toEqual(['Alpha', 'Beta'])
    const imported = core.store.getProject('project-alpha')
    expect(imported.milestones?.map((m) => m.title)).toEqual(['Design', 'Build'])
    // Format 2 keeps updates as Markdown files, which end with a newline.
    expect(imported.updates?.[0].markdown.trim()).toBe('Kicked off')
    expect(core.store.getProject('project-beta').state).toBe('archived')
  })

  it('repairs task references and drops automation fields', async () => {
    const root = await buildVault(layout)
    const report = await importLegacyVault(core, root)

    expect(core.store.getTask('task-1')).toMatchObject({
      projectId: 'project-alpha',
      milestoneId: 'milestone-a1',
      dependencyIds: ['task-2']
    })
    const completed = core.store.getTask('task-2')
    expect(completed).toMatchObject({ status: 'completed', completed: true })
    expect(completed.automationSource).toBeUndefined()
    // Missing project: unassigned, and its milestone no longer applies.
    expect(core.store.getTask('task-3')).toMatchObject({
      projectId: undefined,
      milestoneId: undefined
    })
    expect(core.store.getTask('task-4')).toMatchObject({
      milestoneId: undefined,
      dependencyIds: []
    })
    expect(report.warnings.some((w) => w.includes('missing project'))).toBe(true)
  })

  it('keeps web resources, re-points existing notebook folders, and reports what it drops', async () => {
    const root = await buildVault(layout)
    const report = await importLegacyVault(core, root)

    const resources = core.store.listResources()
    const byTitle = new Map(resources.map((r) => [r.title, r]))
    expect(byTitle.get('Spec')?.projectIds).toEqual(['project-alpha'])
    expect(byTitle.get('Budget')).toMatchObject({ provider: 'web', kind: 'url' })

    const notes = byTitle.get('Alpha notes')
    expect(notes).toMatchObject({ provider: 'filesystem', kind: 'local-folder', type: 'external' })
    expect(notes?.projectIds).toEqual(['project-alpha'])
    const locator = core.store.getLocator(notes!.id)
    expect(locator?.path).toContain(path.join('10 Projects', 'Alpha'))
    await expect(fs.stat(locator!.path!)).resolves.toBeTruthy()

    expect(byTitle.has('Lost notes')).toBe(false)
    expect(byTitle.has('A note')).toBe(false)
    expect(report.convertedNotebookResources).toBe(1)
    expect(report.skipped).toMatchObject({ notebookResources: 1, internalResources: 1 })
    expect(
      core.store
        .getProject('project-alpha')
        .resourceRefs?.map((r) => r.title)
        .sort()
    ).toEqual(['Alpha notes', 'Spec'])
  })

  it('never writes to the source vault', async () => {
    const root = await buildVault(layout)
    const before = await listFiles(root)
    await importLegacyVault(core, root)
    expect(await listFiles(root)).toEqual(before)
  })

  it('dry run reports the same counts and writes nothing', async () => {
    const root = await buildVault(layout)
    const dry = await importLegacyVault(core, root, { dryRun: true })
    expect(core.store.listProjects()).toHaveLength(0)
    expect(core.store.listTasks()).toHaveLength(0)

    const real = await importLegacyVault(core, root)
    expect(dry.imported).toEqual(real.imported)
    expect(dry.dryRun).toBe(true)
  })

  it('refuses a second import unless forced, and a forced one does not duplicate', async () => {
    const root = await buildVault(layout)
    await importLegacyVault(core, root)
    await expect(importLegacyVault(core, root)).rejects.toMatchObject({ code: 'conflict' })

    await importLegacyVault(core, root, { force: true })
    expect(core.store.listProjects()).toHaveLength(2)
    expect(core.store.listTasks()).toHaveLength(4)
    expect(core.store.listResources()).toHaveLength(3)
  })
})

describe('input checks', () => {
  it('rejects a path that is not a folder', async () => {
    const dir = await tempDir('not-a-vault-')
    const file = path.join(dir, 'file.txt')
    await fs.writeFile(file, 'x')
    await expect(importLegacyVault(core, file)).rejects.toBeInstanceOf(CoreError)
  })

  it('explains an empty vault instead of silently importing nothing', async () => {
    const dir = await tempDir('empty-vault-')
    const report = await importLegacyVault(core, dir)
    expect(report.imported.projects).toBe(0)
    expect(report.warnings[0]).toMatch(/No projects or tasks were found/)
  })
})
