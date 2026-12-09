// Runs under Vitest against the real Harness sharing endpoint. It is excluded from tsc because it
// compiles Harness sources under this project's stricter options; Harness type-checks its own tree.
import { describe, expect, it, vi } from 'vitest'
import { SessionSharing } from '../../Harness/src/server/sessionSharing'
import type { RemoteSessionPort } from '../../Harness/src/remote/service'
import { AgentSessionClient } from '../src/main/agentSessionClient'

describe('Workspace session client and Harness', () => {
  it('connects a scoped grant, sends to the live port and loses access on revocation', async () => {
    const send = vi.fn(async () => ({ runId: 'run' }))
    const port: RemoteSessionPort = {
      sessionId: 'session',
      title: () => 'Agent',
      state: () => ({ ready: true, active: false }),
      history: () => [],
      listen: () => () => {},
      send,
      control: async () => ({ revision: 1, requests: [] })
    }
    const sharing = new SessionSharing({
      live: (id) => id === 'session',
      makePort: () => port,
      onEnd: () => () => {}
    })
    try {
      const grant = await sharing.grant('session')
      const client = new AgentSessionClient()
      client.connect(JSON.stringify(grant))
      expect(await client.call('snapshot')).toMatchObject({ title: 'Agent' })
      expect(await client.call('send', { text: 'Hello' })).toEqual({ runId: 'run' })
      expect(send).toHaveBeenCalledWith('Hello')
      sharing.stop(grant.id)
      await expect(client.call('snapshot')).rejects.toThrow('access ended')
      expect(client.isConnected()).toBe(false)
    } finally {
      await sharing.close()
    }
  })
})
