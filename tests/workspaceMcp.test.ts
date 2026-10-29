import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, it, expect, afterEach } from 'vitest'
import { Client } from '@modelcontextprotocol/client'
import type { JSONRPCMessage, Transport } from '@modelcontextprotocol/server'
import { createWorkspaceMcp, safeMcpValue } from '../src/mcp/server'
import { runXWorkspace } from '../src/cli/xWorkspaceCli'

class MemoryTransport implements Transport {
  onmessage?: (message: JSONRPCMessage) => void
  onclose?: () => void
  peer?: MemoryTransport
  async start() {}
  async send(message: JSONRPCMessage) { queueMicrotask(() => this.peer?.onmessage?.(message)) }
  async close() { this.onclose?.() }
}
const roots: string[] = []
const clients: Client[] = []
afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()))
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })))
})
async function fixture(allowWrites = true, now?: () => Date, objectFormat = false) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'workspace-mcp-')); roots.push(temp)
  const configDir = path.join(temp, 'config'), vault = path.join(temp, 'vault')
  if (!objectFormat) await fs.mkdir(path.join(vault, 'notebooks'), { recursive: true })
  const initialized = await runXWorkspace(['vault', 'init', vault, '--confirm'], { configDir })
  expect(initialized.ok).toBe(true)
  const client = await connect(configDir, allowWrites, now)
  return { client, configDir, vault, temp }
}
async function connect(configDir: string, allowWrites = true, now?: () => Date) {
  const server = createWorkspaceMcp({ configDir, allowWrites, now })
  const first = new MemoryTransport(), second = new MemoryTransport(); first.peer = second; second.peer = first
  const client = new Client({ name: 'fixture-client', version: '1' }); clients.push(client)
  await server.connect(first); await client.connect(second)
  return client
}
async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const result = await client.callTool({ name, arguments: args })
  return result.structuredContent as Record<string, unknown>
}
async function change(client: Client, operation: string, input: Record<string, unknown>) {
  const preview = await call(client, 'x_workspace_mutation_preview', { operation, input })
  expect(preview.ok).toBe(true)
  return call(client, 'x_workspace_mutation_apply', { approvalToken: (preview.data as { approvalToken: string }).approvalToken })
}
describe('Xingular Workspace MCP', () => {
  it('reads and writes Workspace object vaults through the same preview/apply contract', async () => {
    const { client, vault } = await fixture(true, undefined, true)
    expect(await change(client, 'note.create', { path: 'native.md', markdown: '# Native Doc' })).toMatchObject({ ok: true })
    expect(await change(client, 'project.task.create', { title: 'Native Sheet task' })).toMatchObject({ ok: true })
    expect((await call(client, 'x_workspace_task_list')).ok).toBe(true)
    expect(await fs.readFile(path.join(vault, 'workspace/native.md'), 'utf8')).toContain('# Native Doc')
    expect(await fs.readFile(path.join(vault, 'workspace/Tasks.sheet.json'), 'utf8')).toContain('Native Sheet task')
  })
  it('rejects malformed mutation proposals before creating a plan', async () => {
    const { client } = await fixture()
    expect(await call(client, 'x_workspace_mutation_preview', { operation: 'project.task.create', input: {} })).toMatchObject({ ok: false, error: { code: 'invalid-input' } })
    expect(await call(client, 'x_workspace_mutation_preview', { operation: 'note.create', input: { path: 'bad.md', markdown: 42 } })).toMatchObject({ ok: false, error: { code: 'invalid-input' } })
  })
  it('retrieves personal tasks with sources independently of a repository or Electron', async () => {
    const { client, vault } = await fixture()
    await change(client, 'project.task.create', { title: 'Prepare launch', date: '2026-10-01' })
    const tasks = await call(client, 'x_workspace_task_list')
    expect(tasks.ok).toBe(true)
    expect((tasks.data as { records: unknown[] }).records).toEqual([expect.objectContaining({ title: 'Prepare launch' })])
    expect(tasks.sources).toEqual([expect.objectContaining({ title: 'Prepare launch', uri: expect.stringContaining('x-workspace://'), revision: expect.any(String) })])
    const context = await call(client, 'x_workspace_context')
    expect(JSON.stringify(context)).toContain('Prepare launch')
    expect(await fs.readdir(path.join(vault, 'tasks'))).toHaveLength(1)
    const bounded = await call(client, 'x_workspace_context', { maxChars: 1000 })
    expect(JSON.stringify(bounded).length).toBeLessThanOrEqual(1000)
  })
  it('defaults to read-only tools and reports an unbound vault', async () => {
    const { configDir, client } = await fixture(false)
    expect((await client.listTools()).tools.some((tool) => tool.name.includes('mutation'))).toBe(false)
    await runXWorkspace(['vault', 'reset', '--confirm'], { configDir })
    expect(await call(client, 'x_workspace_status')).toMatchObject({ ok: false, error: { code: 'vault-unbound' } })
  })
  it('previews without changing canonical data, then applies once in its own MCP session', async () => {
    const { client, configDir, vault } = await fixture()
    const proposal = await call(client, 'x_workspace_mutation_preview', { operation: 'note.create', input: { path: 'plan.md', markdown: '# Plan' } })
    expect(proposal.data).toMatchObject({ before: null, proposedInput: { path: 'plan.md', markdown: '# Plan' } })
    await expect(fs.access(path.join(vault, 'notebooks/plan.md'))).rejects.toThrow()
    const approvalToken = (proposal.data as { approvalToken: string }).approvalToken
    const other = await connect(configDir)
    expect(await call(other, 'x_workspace_mutation_apply', { approvalToken })).toMatchObject({ ok: false, error: { code: 'plan-invalid' } })
    expect(await call(client, 'x_workspace_mutation_apply', { approvalToken })).toMatchObject({ ok: true, data: { kind: 'commit' } })
    expect(await call(client, 'x_workspace_mutation_apply', { approvalToken })).toMatchObject({ ok: false, error: { code: 'plan-invalid' } })
  })
  it('rejects expired and stale previews without writing', async () => {
    let time = new Date('2026-10-01T00:00:00.000Z')
    const { client, vault } = await fixture(true, () => time)
    const preview = await call(client, 'x_workspace_mutation_preview', { operation: 'note.create', input: { path: 'expired.md', markdown: 'planned' } })
    time = new Date('2026-10-01T00:06:00.000Z')
    expect(await call(client, 'x_workspace_mutation_apply', { approvalToken: (preview.data as { approvalToken: string }).approvalToken })).toMatchObject({ ok: false, error: { code: 'plan-expired' } })
    const stale = await call(client, 'x_workspace_mutation_preview', { operation: 'note.create', input: { path: 'stale.md', markdown: 'planned' } })
    await fs.writeFile(path.join(vault, 'notebooks/other.md'), 'changed')
    expect(await call(client, 'x_workspace_mutation_apply', { approvalToken: (stale.data as { approvalToken: string }).approvalToken })).toMatchObject({ ok: false, error: { code: 'plan-stale' } })
    await expect(fs.access(path.join(vault, 'notebooks/stale.md'))).rejects.toThrow()
  })
  it('pins the vault identity and rejects path traversal', async () => {
    const { client, configDir, temp } = await fixture()
    await call(client, 'x_workspace_status')
    await fs.writeFile(path.join(temp, 'private.md'), 'must not leak')
    expect((await call(client, 'x_workspace_note_read', { path: '../../private.md' })).ok).toBe(false)
    await runXWorkspace(['vault', 'reset', '--confirm'], { configDir })
    await runXWorkspace(['vault', 'init', path.join(temp, 'other-vault'), '--confirm'], { configDir })
    expect(await call(client, 'x_workspace_status')).toMatchObject({ ok: false, error: { code: 'vault-binding-changed' } })
  })
  it('follows folders linked into the vault from outside', async () => {
    const { client, vault, temp } = await fixture()
    await fs.mkdir(path.join(temp, 'external-docs'))
    await fs.writeFile(path.join(temp, 'external-docs/linked.md'), '# Outside')
    await fs.symlink(path.join(temp, 'external-docs'), path.join(vault, 'notebooks/Docs'))
    expect((await call(client, 'x_workspace_status')).ok).toBe(true)
    const list = await call(client, 'x_workspace_note_list')
    expect(list.ok).toBe(true)
    expect(JSON.stringify(list.data)).toContain('Docs/linked.md')
    expect((await call(client, 'x_workspace_note_read', { path: 'Docs/linked.md' })).ok).toBe(true)
  })
  it('pages results and reports bounded output and redaction', async () => {
    const { client } = await fixture()
    await change(client, 'project.task.create', { title: 'First' })
    await change(client, 'project.task.create', { title: 'Second' })
    const first = await call(client, 'x_workspace_task_list', { limit: 1 })
    expect(first.data).toMatchObject({ total: 2, nextOffset: 1, records: [expect.any(Object)] })
    const second = await call(client, 'x_workspace_task_list', { limit: 1, offset: 1 })
    expect(second.data).toMatchObject({ nextOffset: null, records: [expect.any(Object)] })
    expect(safeMcpValue({ canonicalUri: 'https://user:secret@example.com/path?token=secret#private', credentials: 'secret', locators: ['secret'], attendees: ['private'] })).toEqual({ canonicalUri: 'https://example.com/path' })
  })
})
