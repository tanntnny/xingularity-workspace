import { describe, expect, it } from 'vitest'
import { mergeEvents } from '../src/renderer/src/lib/agentChatEvents'

describe('Agent chat event rendering', () => {
  it('replaces streaming fragments with the completed message without duplicating text', () => {
    const fragments = mergeEvents(
      [],
      [
        { kind: 'delta', runId: 'r', messageId: 'm', text: 'Hel' },
        { kind: 'delta', runId: 'r', messageId: 'm', text: 'lo' }
      ]
    )
    expect(fragments[0].text).toBe('Hello')
    expect(
      mergeEvents(fragments, [
        { kind: 'message', runId: 'r', messageId: 'm', role: 'assistant', text: 'Hello!' }
      ])
    ).toEqual([{ key: 'r:m', role: 'assistant', text: 'Hello!' }])
  })
})
