import { describe, expect, it, vi } from 'vitest'
import { AgentSessionClient } from '../src/main/agentSessionClient'

const grant = { id: 'a'.repeat(32), token: 'b'.repeat(64), url: 'http://127.0.0.1:4000/session' }

describe('Agent session client', () => {
  it('keeps the grant out of requests to non-loopback or redirected endpoints', async () => {
    const fetcher = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            result: { cursor: 0, events: [], pending: [], state: { active: false } }
          })
        )
    )
    const client = new AgentSessionClient(fetcher as typeof fetch)
    for (const url of [
      'http://localhost:4000/session',
      'http://example.com:4000/session',
      'http://127.0.0.1:4000/other',
      'http://127.0.0.1:4000/session?q=1'
    ]) {
      expect(() => client.connect(JSON.stringify({ ...grant, url }))).toThrow()
    }
    expect(fetcher).not.toHaveBeenCalled()
    client.connect(JSON.stringify(grant))
    expect(await client.call('snapshot')).toMatchObject({ cursor: 0, events: [], pending: [] })
    expect(fetcher.mock.calls[0][1]).toMatchObject({
      redirect: 'error',
      method: 'POST',
      headers: { authorization: `Bearer ${grant.token}`, 'x-session-grant': grant.id }
    })
  })

  it('clears an expired grant and does not retry an uncertain send', async () => {
    const fetcher = vi
      .fn()
      .mockRejectedValueOnce(new Error('connection reset'))
      .mockResolvedValueOnce(new Response('', { status: 401 }))
    const client = new AgentSessionClient(fetcher as typeof fetch)
    client.connect(JSON.stringify(grant))
    await expect(client.call('send', { text: 'hello' })).rejects.toThrow('may have completed')
    expect(fetcher).toHaveBeenCalledTimes(1)
    await expect(client.call('snapshot')).rejects.toThrow('access ended')
    await expect(client.call('snapshot')).rejects.toThrow('Connect an Agent session first')
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
})
