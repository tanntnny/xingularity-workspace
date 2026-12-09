import { chmodSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { findAgentShare, listAgentShares, shareFilePaths } from '../src/main/agentShares'

const grant = { id: 'a'.repeat(32), token: 'b'.repeat(64), url: 'http://127.0.0.1:4517/session' }
const share = (
  threadId: string,
  overrides: Record<string, unknown> = {}
): Record<string, unknown> => ({
  threadId,
  sessionId: threadId,
  title: `Conversation ${threadId}`,
  sharedAt: '2026-11-24T10:00:00.000Z',
  live: true,
  grant,
  ...overrides
})

function write(path: string, shares: unknown[], mode = 0o600): void {
  writeFileSync(path, JSON.stringify({ version: 1, shares }), { mode })
  chmodSync(path, mode)
}

describe('Agent shares', () => {
  it('lists private shares without credentials, newest first', () => {
    const dir = mkdtempSync(join(tmpdir(), 'workspace-shares-'))
    const path = join(dir, 'workspace-shares.json')
    write(path, [
      share('one', { sharedAt: '2026-11-20T10:00:00.000Z' }),
      share('two', { sharedAt: '2026-11-24T10:00:00.000Z' })
    ])
    const listed = listAgentShares([path])
    expect(listed.map((entry) => entry.threadId)).toEqual(['two', 'one'])
    expect(Object.keys(listed[0])).toEqual(['threadId', 'title', 'sharedAt', 'live'])
    expect(findAgentShare('one', [path])?.grant.token).toBe(grant.token)
  })

  it('refuses a readable-by-others file, a link, a remote grant and a mismatched share', () => {
    const dir = mkdtempSync(join(tmpdir(), 'workspace-shares-'))
    const open = join(dir, 'open.json')
    write(open, [share('one')], 0o644)
    expect(listAgentShares([open])).toEqual([])

    const real = join(dir, 'real.json')
    write(real, [share('one')])
    const link = join(dir, 'link.json')
    symlinkSync(real, link)
    expect(listAgentShares([link])).toEqual([])

    const remote = join(dir, 'remote.json')
    write(remote, [share('one', { grant: { ...grant, url: 'http://10.0.0.4:4517/session' } })])
    expect(listAgentShares([remote])).toEqual([])

    const mismatched = join(dir, 'mismatched.json')
    write(mismatched, [share('one', { sessionId: 'two' })])
    expect(listAgentShares([mismatched])).toEqual([])
  })

  it('keeps a live share over a stale duplicate and honours the environment override', () => {
    const dir = mkdtempSync(join(tmpdir(), 'workspace-shares-'))
    const older = join(dir, 'older.json')
    const newer = join(dir, 'newer.json')
    write(older, [share('one', { live: false, sharedAt: '2026-11-24T09:00:00.000Z' })])
    write(newer, [share('one', { live: true, sharedAt: '2026-11-20T09:00:00.000Z' })])
    expect(listAgentShares([newer, older])).toEqual([
      expect.objectContaining({ threadId: 'one', live: true })
    ])
    process.env.XAGENT_WORKSPACE_SHARES = newer
    expect(shareFilePaths()).toEqual([newer])
    delete process.env.XAGENT_WORKSPACE_SHARES
  })
})
