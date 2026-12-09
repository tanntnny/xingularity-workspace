import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/client'
import type { JSONRPCMessage, Transport } from '@modelcontextprotocol/server'
import { WorkspaceCore } from '../src/core'
import { createWorkspaceMcp, safeMcpValue } from '../src/mcp/server'

class MemoryTransport implements Transport {
  onmessage?: (message: JSONRPCMessage) => void
  onclose?: () => void
  peer?: MemoryTransport
  async start(): Promise<void> {
    // nothing to open: messages are delivered in memory
  }
  async send(message: JSONRPCMessage): Promise<void> {
    queueMicrotask(() => this.peer?.onmessage?.(message))
  }
  async close(): Promise<void> {
    this.onclose?.()
  }
}

// Tool results are untyped JSON; tests assert on them structurally.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any

let home: string
let core: WorkspaceCore
const clients: Client[] = []

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'xworkspace-mcp-'))
  core = WorkspaceCore.open({ home, actor: 'mcp' })
})

afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()))
  core.close()
  fs.rmSync(home, { recursive: true, force: true })
})

async function connect(
  options: { allowWrites?: boolean; expectedStoreId?: string } = {}
): Promise<Client> {
  const server = createWorkspaceMcp({ core, ...options })
  const first = new MemoryTransport()
  const second = new MemoryTransport()
  first.peer = second
  second.peer = first
  const client = new Client({ name: 'fixture-client', version: '1' })
  clients.push(client)
  await server.connect(first)
  await client.connect(second)
  return client
}

async function call(
  client: Client,
  name: string,
  args: Record<string, unknown> = {}
): Promise<Record<string, Any>> {
  const result = await client.callTool({ name, arguments: args })
  return result.structuredContent as Record<string, Any>
}

async function change(
  client: Client,
  operation: string,
  input: Record<string, unknown>
): Promise<Record<string, Any>> {
  const preview = await call(client, 'x_workspace_mutation_preview', { operation, input })
  expect(preview.ok, JSON.stringify(preview)).toBe(true)
  return call(client, 'x_workspace_mutation_apply', { approvalToken: preview.data.approvalToken })
}

describe('read tools', () => {
  it('exposes the store id as vaultId so clients can pin the connection', async () => {
    const client = await connect()
    const status = await call(client, 'x_workspace_status')
    expect(status).toMatchObject({ ok: true, vaultId: core.store.storeId })
    expect(status.data.counts.projects).toBe(0)
  })

  it('lists tools without writes unless allowed, and never offers meeting tools', async () => {
    const readOnly = (await (await connect()).listTools()).tools.map((tool) => tool.name)
    expect(readOnly).toContain('x_workspace_task_list')
    expect(readOnly).not.toContain('x_workspace_mutation_apply')
    expect(readOnly).toContain('x_workspace_note_get')
    expect(readOnly.some((name) => /meeting/.test(name))).toBe(false)
    const writable = (await (await connect({ allowWrites: true })).listTools()).tools.map(
      (tool) => tool.name
    )
    expect(writable).toEqual(
      expect.arrayContaining(['x_workspace_mutation_preview', 'x_workspace_mutation_apply'])
    )
  })

  it('returns records with citable sources that use the x-workspace URI scheme', async () => {
    const project = core.execute('project.create', { name: 'Atlas' }).result as { id: string }
    core.execute('task.create', { title: 'Map the thing', projectId: project.id })
    const client = await connect()
    const tasks = await call(client, 'x_workspace_task_list', { projectId: project.id })
    expect(tasks.data.records).toHaveLength(1)
    expect(tasks.sources[0].uri).toBe(
      `x-workspace://${core.store.storeId}/task/${encodeURIComponent(tasks.data.records[0].id)}`
    )
    const found = await call(client, 'x_workspace_search', { query: 'atl' })
    expect(found.sources[0].uri).toContain('/project/')
    const context = await call(client, 'x_workspace_context', {})
    expect(context.data.projects[0]).toMatchObject({ name: 'Atlas', openTasks: 1 })
  })

  it('truncates oversized results instead of overflowing', async () => {
    for (let index = 0; index < 30; index += 1)
      core.execute('task.create', { title: `task ${'x'.repeat(150)} ${index}` })
    const client = await connect()
    const result = await call(client, 'x_workspace_task_list', { limit: 100, maxChars: 1000 })
    expect(result.truncated).toBe(true)
    expect(JSON.stringify(result).length).toBeLessThanOrEqual(1200)
  })

  it('hides local paths and credentials from agents', () => {
    expect(
      safeMcpValue({
        canonicalUri: 'file:///Users/me/secret',
        credentials: { token: 'x' },
        locator: { path: '/x' },
        url: 'https://u:p@example.com/a?token=1#h'
      })
    ).toEqual({ canonicalUri: '[private locator]', url: 'https://example.com/a' })
  })

  it('refuses to serve a different store than the one it was pinned to', async () => {
    const client = await connect({ expectedStoreId: 'some-other-store' })
    expect(await call(client, 'x_workspace_status')).toMatchObject({
      ok: false,
      error: { code: 'conflict' }
    })
  })
})

describe('preview and apply', () => {
  it('changes nothing at preview, applies once after the token is used', async () => {
    const client = await connect({ allowWrites: true })
    const preview = await call(client, 'x_workspace_mutation_preview', {
      operation: 'project.create',
      input: { name: 'Proposed' }
    })
    expect(preview.data).toMatchObject({
      operation: 'project.create',
      summary: 'create project',
      before: null
    })
    expect(core.store.listProjects()).toHaveLength(0)

    const applied = await call(client, 'x_workspace_mutation_apply', {
      approvalToken: preview.data.approvalToken
    })
    expect(applied).toMatchObject({
      ok: true,
      data: { kind: 'commit', operation: 'project.create' }
    })
    expect(core.store.listProjects().map((project) => project.name)).toEqual(['Proposed'])
    expect(core.store.recentChanges(5, ['mcp'])).toHaveLength(1)

    const again = await call(client, 'x_workspace_mutation_apply', {
      approvalToken: preview.data.approvalToken
    })
    expect(again).toMatchObject({ ok: false, error: { code: 'plan-invalid' } })
  })

  it('shows the current record in the preview and reports staleness', async () => {
    const task = core.execute('task.create', { title: 'before' }).result as { id: string }
    const client = await connect({ allowWrites: true })
    const preview = await call(client, 'x_workspace_mutation_preview', {
      operation: 'task.update',
      input: { taskId: task.id, title: 'after' }
    })
    expect(preview.data.before).toMatchObject({ title: 'before' })
    core.execute('task.update', { taskId: task.id, priority: 'high' })
    const applied = await call(client, 'x_workspace_mutation_apply', {
      approvalToken: preview.data.approvalToken
    })
    expect(applied).toMatchObject({ ok: false, error: { code: 'plan-stale' } })
    expect(core.store.getTask(task.id).title).toBe('before')
  })

  it('does not accept a token from another session', async () => {
    const first = await connect({ allowWrites: true })
    const second = await connect({ allowWrites: true })
    const preview = await call(first, 'x_workspace_mutation_preview', {
      operation: 'project.create',
      input: { name: 'Mine' }
    })
    expect(
      await call(second, 'x_workspace_mutation_apply', {
        approvalToken: preview.data.approvalToken
      })
    ).toMatchObject({
      ok: false,
      error: { code: 'plan-invalid' }
    })
  })

  it('rejects malformed proposals before issuing a token', async () => {
    const client = await connect({ allowWrites: true })
    expect(
      await call(client, 'x_workspace_mutation_preview', { operation: 'task.create', input: {} })
    ).toMatchObject({
      ok: false,
      error: { code: 'invalid-input' }
    })
  })

  it('still accepts the operation names used before the redesign', async () => {
    const project = core.execute('project.create', { name: 'A' }).result as { id: string }
    const client = await connect({ allowWrites: true })
    expect(
      await change(client, 'project.task.create', { title: 'legacy name', projectId: project.id })
    ).toMatchObject({ ok: true })
    expect(core.store.listTasks().map((task) => task.title)).toEqual(['legacy name'])
  })
})

describe('notes', () => {
  it('lists, reads and changes notes through preview and apply', async () => {
    const notes = fs.mkdtempSync(path.join(os.tmpdir(), 'xworkspace-mcp-notes-'))
    try {
      fs.writeFileSync(path.join(notes, 'hello.md'), '# Hello\nworld')
      const folderId = (core.execute('folder.add', { path: notes }).result as { id: string }).id
      const client = await connect({ allowWrites: true })

      const folders = await call(client, 'x_workspace_folder_list')
      expect(folders.data.records[0].id).toBe(folderId)
      const listed = await call(client, 'x_workspace_note_list', { folderId })
      expect(listed.data.records[0]).toMatchObject({ relPath: 'hello.md', title: 'Hello' })
      const read = await call(client, 'x_workspace_note_get', { folderId, relPath: 'hello.md' })
      expect(read.data.content).toBe('# Hello\nworld')
      expect(read.sources[0].uri).toContain(`/note/${encodeURIComponent(`${folderId}:hello.md`)}`)

      const preview = await call(client, 'x_workspace_mutation_preview', {
        operation: 'file.write',
        input: {
          folderId,
          relPath: 'hello.md',
          content: 'changed',
          expectedRevision: read.data.revision
        }
      })
      expect(preview.data.before.content).toBe('# Hello\nworld')
      expect(fs.readFileSync(path.join(notes, 'hello.md'), 'utf8')).toBe('# Hello\nworld')
      const applied = await call(client, 'x_workspace_mutation_apply', {
        approvalToken: preview.data.approvalToken
      })
      expect(applied.ok, JSON.stringify(applied)).toBe(true)
      expect(fs.readFileSync(path.join(notes, 'hello.md'), 'utf8')).toBe('changed')
    } finally {
      fs.rmSync(notes, { recursive: true, force: true })
    }
  })
})
