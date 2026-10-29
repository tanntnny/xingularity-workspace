import { describe, expect, it } from 'vitest'
import {
  assistantRequestSchema,
  assistantScopeKey,
  assistantStreamingAnswer,
  parseAssistantReply,
  type AssistantSource
} from '../src/shared/assistant'
import { assistantToolAllowed, executeAssistantRead } from '../src/main/assistantContext'

const doc: AssistantSource = {
  vaultRoot: '/vault',
  id: 'brief',
  title: 'Brief',
  path: 'brief.md',
  kind: 'doc',
  scope: 'Selected text · 0–25',
  content: 'Launch in June\nOwner: Amy',
  revision: 'v1',
  truncated: false
}
const sheet: AssistantSource = {
  vaultRoot: '/vault',
  id: 'costs',
  title: 'Costs',
  path: 'costs.sheet.json',
  kind: 'sheet',
  scope: 'Costs · selected range',
  content: JSON.stringify([
    { Item: 'Hosting', Cost: 12 },
    { Item: 'Domain', Cost: 20 }
  ]),
  revision: 'v2',
  truncated: false
}

describe('Assistant context boundary', () => {
  it('reads only attached snapshot content, without following paths or references', () => {
    const result = JSON.parse(
      executeAssistantRead([doc], 'read_attached_source', { id: 'brief', offset: 7, limit: 7 })
    )
    expect(result.content).toBe('in June')
    expect(() => executeAssistantRead([doc], 'read_attached_source', { id: '../secret' })).toThrow(
      'outside the attached context'
    )
    expect(() =>
      executeAssistantRead([doc], 'read_attached_source', { id: 'brief', path: '/etc/passwd' })
    ).toThrow()
    expect(() =>
      executeAssistantRead([doc], 'read_attached_source', { id: 'brief', offset: -1 })
    ).toThrow()
  })

  it('searches only attached sources and returns bounded excerpts', () => {
    const result = JSON.parse(
      executeAssistantRead([doc], 'search_attached_sources', { query: 'owner' })
    )
    expect(result.hits).toEqual([{ id: 'brief', line: 2, text: 'Owner: Amy' }])
    const many = { ...doc, content: Array.from({ length: 30 }, () => 'matching').join('\n') }
    expect(
      JSON.parse(executeAssistantRead([many], 'search_attached_sources', { query: 'matching' }))
        .hits
    ).toHaveLength(20)
  })

  it('queries only rows and columns present in a Sheet snapshot', () => {
    const result = JSON.parse(
      executeAssistantRead([sheet], 'query_attached_sheet', {
        id: 'costs',
        offset: 1,
        limit: 1,
        columns: ['Cost', 'Private notes']
      })
    )
    expect(result.rows).toEqual([{ Cost: 20 }])
    expect(() => executeAssistantRead([doc], 'query_attached_sheet', { id: 'brief' })).toThrow(
      'Attach a Sheet'
    )
    expect(() =>
      executeAssistantRead([sheet], 'query_attached_sheet', {
        id: 'costs',
        expression: 'process.env'
      })
    ).toThrow()
  })

  it('refuses mutation, shell, connected-app, memory and helper tools', () => {
    for (const tool of [
      'bash',
      'read',
      'edit',
      'write',
      'wiki_read',
      'wiki_write',
      'trajectory_search',
      'spawn_subagent',
      'mcp_call_tool',
      'mutation_apply'
    ]) {
      expect(assistantToolAllowed(tool)).toBe(false)
      expect(() => executeAssistantRead([doc], tool, {})).toThrow('unavailable')
    }
    expect(() => executeAssistantRead([doc], 'inspect_attached_drawing', { id: 'brief' })).toThrow(
      'outside the attached context'
    )
  })

  it('treats scope removal, changed selection and changed snapshots as new context', () => {
    expect(assistantScopeKey([doc, sheet])).toBe(assistantScopeKey([sheet, doc]))
    expect(assistantScopeKey([doc, sheet])).not.toBe(assistantScopeKey([doc]))
    expect(assistantScopeKey([doc])).not.toBe(assistantScopeKey([{ ...doc, scope: 'Entire Doc' }]))
    expect(assistantScopeKey([doc])).not.toBe(assistantScopeKey([{ ...doc, revision: 'v3' }]))
  })

  it('rejects duplicate sources and excessive attached context', () => {
    const input = {
      requestId: crypto.randomUUID(),
      conversationId: crypto.randomUUID(),
      vaultRoot: '/vault',
      origin: 'brief',
      text: 'Summarize',
      model: 'mistral/model',
      sources: [doc, doc]
    }
    expect(assistantRequestSchema.safeParse(input).success).toBe(false)
    expect(
      assistantRequestSchema.safeParse({
        ...input,
        sources: [0, 1, 2].map((index) => ({
          ...doc,
          id: String(index),
          content: 'a'.repeat(48_000)
        }))
      }).success
    ).toBe(false)
  })
})

describe('Assistant result validation', () => {
  it('keeps only citations to attached sources and validates inert drafts', () => {
    const reply = parseAssistantReply(
      JSON.stringify({
        answer: 'Summary',
        sources: [
          { id: 'brief', label: 'Brief' },
          { id: 'secret', label: 'Secret' }
        ],
        drafts: [{ kind: 'text', title: 'Summary', content: 'Launch in June' }]
      }),
      [doc]
    )
    expect(reply.sources).toEqual([{ id: 'brief', label: 'Brief' }])
    expect(reply.drafts[0].kind).toBe('text')
    const invalid = parseAssistantReply(
      JSON.stringify({
        answer: 'Result',
        drafts: [{ kind: 'text', title: 'x', content: 'x', execute: 'bash' }]
      }),
      [doc]
    )
    expect(invalid.drafts).toEqual([])
  })

  it('streams readable answers without exposing partial draft JSON', () => {
    expect(assistantStreamingAnswer('{"answer":"First line\\nSecond')).toBe('First line\nSecond')
    expect(assistantStreamingAnswer('{"answer":"Done","drafts":[')).toBe('Done')
    expect(assistantStreamingAnswer('{"ans')).toBe('')
    expect(assistantStreamingAnswer('Plain answer')).toBe('Plain answer')
  })
})
