import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runXWorkspace, EXIT_CODES, type CliEnvelope } from '../src/cli/xworkspace/run'

let home: string
let scratch: string

beforeEach(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'xworkspace-cli-'))
  home = path.join(scratch, 'store')
})

afterEach(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

async function run(...argv: string[]): Promise<CliEnvelope> {
  return runXWorkspace([...argv, '--home', home], { readStdin: async () => '' })
}

async function data<T = Record<string, unknown>>(...argv: string[]): Promise<T> {
  const envelope = await run(...argv)
  expect(envelope, JSON.stringify(envelope)).toMatchObject({ ok: true, exitCode: 0 })
  return envelope.data as T
}

describe('envelope and exit codes', () => {
  it('prints help without touching the store', async () => {
    const envelope = await runXWorkspace(['help'], { env: { XWORKSPACE_HOME: home } })
    expect(envelope.ok).toBe(true)
    expect(Object.keys((envelope.data as { commands: object }).commands)).toContain('task create')
    expect(fs.existsSync(home)).toBe(false)
  })

  it('reports unknown commands with exit code 2', async () => {
    const envelope = await run('frobnicate')
    expect(envelope).toMatchObject({
      ok: false,
      exitCode: EXIT_CODES.usage,
      error: { code: 'invalid-command' }
    })
  })

  it('maps validation, not-found and conflict errors to their exit codes', async () => {
    expect(await run('task', 'create')).toMatchObject({
      exitCode: EXIT_CODES.invalid,
      error: { code: 'invalid-input' }
    })
    expect(await run('task', 'get', 'nope')).toMatchObject({
      exitCode: EXIT_CODES.invalid,
      error: { code: 'not-found' }
    })
    await run('resource', 'create', '--canonical-uri', 'https://example.com/x')
    expect(
      await run('resource', 'create', '--canonical-uri', 'https://example.com/x')
    ).toMatchObject({
      exitCode: EXIT_CODES.conflict,
      error: { code: 'conflict' }
    })
  })

  it('rejects a flag that has no value', async () => {
    expect(await run('task', 'create', '--title')).toMatchObject({
      ok: false,
      error: { code: 'invalid-input' }
    })
  })
})

describe('projects and tasks from flags', () => {
  it('creates, lists, edits and completes work end to end', async () => {
    const project = await data<{ id: string; name: string }>(
      'project',
      'create',
      '--name',
      'Launch',
      '--tags',
      'work,q1'
    )
    expect(project.name).toBe('Launch')

    const milestone = await data<{ id: string }>(
      'milestone',
      'create',
      '--project',
      project.id,
      '--title',
      'Beta',
      '--end-date',
      '2026-06-01'
    )
    const task = await data<{ id: string; status: string }>(
      'task',
      'create',
      '--title',
      'Write docs',
      '--project',
      project.id,
      '--milestone',
      milestone.id,
      '--date',
      '2026-05-20',
      '--priority',
      'high',
      '--tags',
      'docs'
    )
    expect(task.status).toBe('pending')

    await data('task', 'edit', task.id, '--estimate-minutes', '90', '--date', 'null')
    expect(await data('task', 'get', task.id)).toMatchObject({
      estimateMinutes: 90,
      date: undefined,
      priority: 'high',
      tags: ['docs']
    })

    await data('task', 'done', task.id)
    const open = await data<{ records: unknown[]; total: number }>('task', 'list', '--open')
    expect(open.total).toBe(0)
    await data('task', 'reopen', task.id)
    expect(
      (await data<{ total: number }>('task', 'list', '--project', project.id, '--open')).total
    ).toBe(1)
  })

  it('takes full input from --input JSON and lets flags override it', async () => {
    const created = await data<{ title: string; priority: string }>(
      'task',
      'create',
      '--input',
      JSON.stringify({ title: 'from json', priority: 'low' }),
      '--priority',
      'high'
    )
    expect(created).toMatchObject({ title: 'from json', priority: 'high' })
  })

  it('reads --input from stdin', async () => {
    const envelope = await runXWorkspace(['task', 'create', '--input', '-', '--home', home], {
      readStdin: async () => JSON.stringify({ title: 'piped' })
    })
    expect(envelope).toMatchObject({ ok: true, data: { title: 'piped' } })
  })

  it('does not write on --dry-run and says what it would do', async () => {
    const envelope = await run('project', 'create', '--name', 'Ghost', '--dry-run')
    expect(envelope).toMatchObject({
      ok: true,
      data: { dryRun: true, operation: 'project.create' }
    })
    expect((await data<{ total: number }>('project', 'list')).total).toBe(0)
  })

  it('asks for an explicit choice when deleting a project with tasks', async () => {
    const project = await data<{ id: string }>('project', 'create', '--name', 'A')
    await data('task', 'create', '--title', 't', '--project', project.id)
    expect(await run('project', 'delete', project.id)).toMatchObject({
      ok: false,
      error: { code: 'invalid-input' }
    })
    expect(await data('project', 'delete', project.id, '--tasks', 'unassign')).toMatchObject({
      unassignedTaskIds: expect.any(Array)
    })
    expect((await data<{ total: number }>('task', 'list')).total).toBe(1)
  })

  it('archives and restores, and repeats tasks', async () => {
    const project = await data<{ id: string }>('project', 'create', '--name', 'A')
    await data('project', 'archive', project.id)
    expect((await data<{ total: number }>('project', 'list')).total).toBe(0)
    expect((await data<{ total: number }>('project', 'list', '--all')).total).toBe(1)
    await data('project', 'archive', project.id, '--restore')
    expect((await data<{ total: number }>('project', 'list')).total).toBe(1)

    const task = await data<{ id: string }>(
      'task',
      'create',
      '--title',
      'standup',
      '--date',
      '2026-03-02'
    )
    await data(
      'task',
      'repeat',
      task.id,
      '--rrule',
      'FREQ=WEEKLY',
      '--horizon',
      '3',
      '--timezone',
      'UTC'
    )
    expect((await data<{ total: number }>('task', 'list')).total).toBeGreaterThan(1)
    expect(await run('task', 'repeat', task.id)).toMatchObject({
      ok: false,
      error: { code: 'invalid-input' }
    })
  })
})

describe('resources, views, search and store management', () => {
  it('manages resources and saved views', async () => {
    const project = await data<{ id: string }>('project', 'create', '--name', 'A')
    const resource = await data<{ id: string }>(
      'resource',
      'create',
      '--canonical-uri',
      'https://example.com/spec',
      '--title',
      'Spec',
      '--projects',
      project.id
    )
    expect((await data<{ total: number }>('resource', 'list', '--project', project.id)).total).toBe(
      1
    )
    await data('resource', 'link', resource.id, '--projects', '')
    expect((await data<{ total: number }>('resource', 'list', '--project', project.id)).total).toBe(
      0
    )

    const view = await data<{ id: string }>('view', 'create', '--name', 'Board', '--kind', 'board')
    expect(await data<unknown[]>('view', 'list')).toHaveLength(1)
    await data('view', 'delete', view.id)
    expect(await data<unknown[]>('view', 'list')).toHaveLength(0)
  })

  it('searches and records who made each change', async () => {
    await data('project', 'create', '--name', 'Quarterly roadmap')
    const hits = await data<Array<{ entity: string; title: string }>>('search', 'road')
    expect(hits).toMatchObject([{ entity: 'project', title: 'Quarterly roadmap' }])
    const changes = await data<Array<{ actor: string }>>('changes', '--actor', 'cli')
    expect(changes.length).toBeGreaterThan(0)
    expect(changes.every((change) => change.actor === 'cli')).toBe(true)
  })

  it('exports plain files and backs up the database', async () => {
    const project = await data<{ id: string }>('project', 'create', '--name', 'Export me')
    await data('milestone', 'create', '--project', project.id, '--title', 'M1')
    await data('task', 'create', '--title', 'do it', '--project', project.id)
    const out = path.join(scratch, 'export')
    const result = await data<{ files: string[] }>('export', '--out', out)
    expect(result.files).toContain('workspace.json')
    const markdown = fs.readFileSync(path.join(out, 'projects', 'export-me.md'), 'utf8')
    expect(markdown).toContain('# Export me')
    expect(markdown).toContain('### M1')
    expect(
      JSON.parse(fs.readFileSync(path.join(out, 'workspace.json'), 'utf8')).tasks
    ).toHaveLength(1)

    const backup = path.join(scratch, 'backup', 'copy.db')
    await data('backup', '--out', backup)
    expect(fs.statSync(backup).size).toBeGreaterThan(0)
  })

  it('reports status with a stable store id', async () => {
    const first = await data<{ storeId: string }>('status')
    const second = await data<{ storeId: string; counts: { projects: number } }>('status')
    expect(second.storeId).toBe(first.storeId)
    expect(second.counts.projects).toBe(0)
  })
})

describe('folders and notes', () => {
  it('adds a folder, writes notes, and finds them', async () => {
    const notes = path.join(scratch, 'notes')
    fs.mkdirSync(notes)
    const folder = await data<{ id: string; name: string }>('folder', 'add', notes)
    expect(folder.name).toBe('notes')

    await data('note', 'create', 'notes:Plans/Trip', '--content', '# Trip\n#packing list')
    expect(fs.readFileSync(path.join(notes, 'Plans/Trip.md'), 'utf8')).toBe('# Trip\n#packing list')

    const read = await data<{ content: string; revision: string }>('note', 'read', 'Plans/Trip.md')
    expect(read.content).toContain('Trip')
    await data(
      'note',
      'write',
      `${folder.id}:Plans/Trip.md`,
      '--content',
      'v2',
      '--revision',
      read.revision
    )
    expect(
      await run('note', 'write', 'Plans/Trip.md', '--content', 'v3', '--revision', read.revision)
    ).toMatchObject({
      exitCode: EXIT_CODES.conflict
    })

    const dry = await data<{ dryRun: boolean }>('note', 'delete', 'Plans/Trip.md', '--dry-run')
    expect(dry.dryRun).toBe(true)
    expect(fs.existsSync(path.join(notes, 'Plans/Trip.md'))).toBe(true)

    const listed = await data<{ records: Array<{ relPath: string }> }>('note', 'list')
    expect(listed.records.map((note) => note.relPath)).toEqual(['Plans/Trip.md'])
    const hits = await data<Array<{ entity: string }>>('search', 'v2')
    expect(hits[0]).toMatchObject({ entity: 'note' })

    await data('note', 'move', 'Plans/Trip.md', 'Trip.md')
    await data('note', 'delete', 'Trip.md')
    expect(fs.existsSync(path.join(notes, 'Trip.md'))).toBe(false)
    await data('folder', 'remove', 'notes')
    expect(await data('folder', 'list')).toEqual([])
  })
})
