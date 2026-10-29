import { z } from 'zod'

export const ASSISTANT_MAX_SOURCE_CHARS = 48_000
export const ASSISTANT_MAX_CONTEXT_CHARS = 120_000
export const ASSISTANT_TOOLS = [
  'read_attached_source',
  'search_attached_sources',
  'query_attached_sheet',
  'inspect_attached_drawing'
] as const

export const assistantSourceSchema = z
  .object({
    vaultRoot: z.string().min(1).max(4096),
    id: z.string().min(1).max(512),
    path: z.string().max(512),
    title: z.string().min(1).max(300),
    kind: z.enum(['doc', 'sheet', 'drawing', 'view']),
    scope: z.string().min(1).max(300),
    content: z.string().max(ASSISTANT_MAX_SOURCE_CHARS),
    revision: z.string().max(200),
    truncated: z.boolean().default(false)
  })
  .strict()
export type AssistantSource = z.infer<typeof assistantSourceSchema>

const scalar = z.union([z.string().max(10_000), z.number().finite(), z.boolean(), z.null()])
export const assistantDraftSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('text'),
      title: z.string().max(200),
      content: z.string().max(48_000)
    })
    .strict(),
  z
    .object({
      kind: z.literal('grid'),
      title: z.string().max(200),
      columns: z.array(z.string().max(200)).min(1).max(100),
      rows: z.array(z.array(scalar).max(100)).max(500)
    })
    .strict(),
  z
    .object({
      kind: z.literal('drawing'),
      title: z.string().max(200),
      elements: z
        .array(
          z
            .object({
              type: z.enum(['text', 'rectangle', 'ellipse', 'arrow']),
              text: z.string().max(2000).optional(),
              x: z.number().finite(),
              y: z.number().finite(),
              width: z.number().min(1).max(10_000),
              height: z.number().min(1).max(10_000)
            })
            .strict()
        )
        .max(100)
    })
    .strict(),
  z
    .object({
      kind: z.literal('view'),
      title: z.string().max(200),
      description: z.string().max(4000),
      source: z.enum(['tasks', 'resources']).default('tasks'),
      searchQuery: z.string().max(200).default(''),
      statuses: z
        .array(z.enum(['pending', 'backlog', 'in-progress', 'blocked', 'canceled', 'completed']))
        .max(6)
        .default([]),
      priorities: z
        .array(z.enum(['low', 'medium', 'high']))
        .max(3)
        .default([]),
      groupBy: z
        .enum(['none', 'project', 'milestone', 'type', 'status', 'priority'])
        .default('none')
    })
    .strict()
])
export type AssistantDraft = z.infer<typeof assistantDraftSchema>
export const assistantReplySchema = z
  .object({
    answer: z.string().max(100_000),
    sources: z
      .array(
        z.object({
          id: z.string(),
          label: z.string().max(300),
          locator: z.string().max(300).optional()
        })
      )
      .max(50)
      .default([]),
    drafts: z.array(assistantDraftSchema).max(10).default([])
  })
  .strict()
export type AssistantReply = z.infer<typeof assistantReplySchema>

export interface AssistantMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  reply?: AssistantReply
  sources?: AssistantSource[]
  insertedDrafts?: number[]
}
export interface AssistantConversation {
  id: string
  origin: string
  title: string
  updatedAt: string
  status: 'idle' | 'running' | 'completed' | 'interrupted' | 'failed'
  messages: AssistantMessage[]
  requestIds?: string[]
  error?: string
}
export const assistantRequestSchema = z
  .object({
    requestId: z.string().uuid(),
    conversationId: z.string().uuid(),
    vaultRoot: z.string().min(1).max(4096),
    origin: z.string().min(1).max(600),
    text: z.string().trim().min(1).max(12_000),
    model: z.string().min(1).max(200),
    sources: z.array(assistantSourceSchema).max(20)
  })
  .strict()
  .superRefine((input, ctx) => {
    if (input.sources.some((source) => source.vaultRoot !== input.vaultRoot))
      ctx.addIssue({
        code: 'custom',
        message: 'Attached context belongs to another vault. Reattach it in the current vault.'
      })
    if (new Set(input.sources.map((source) => source.id)).size !== input.sources.length)
      ctx.addIssue({ code: 'custom', message: 'Duplicate attached source' })
    if (
      input.sources.reduce((sum, source) => sum + source.content.length, 0) >
      ASSISTANT_MAX_CONTEXT_CHARS
    )
      ctx.addIssue({
        code: 'custom',
        message: 'Attached context exceeds 120,000 characters. Attach a smaller selection.'
      })
  })
export type AssistantRequest = z.infer<typeof assistantRequestSchema>
export type AssistantEvent = {
  requestId: string
  conversationId: string
  type: 'delta' | 'activity'
  text: string
}
export interface AssistantStatus {
  configured: boolean
  models: { id: string; name: string }[]
}
export interface AssistantPreferences {
  retentionDays: 0 | 7 | 30 | 90
}
export interface AssistantApi {
  preferences: () => Promise<AssistantPreferences>
  updatePreferences: (preferences: AssistantPreferences) => Promise<AssistantPreferences>
  clearHistory: () => Promise<void>
  status: () => Promise<AssistantStatus>
  list: () => Promise<AssistantConversation[]>
  send: (input: AssistantRequest) => Promise<AssistantConversation>
  cancel: (requestId: string) => Promise<void>
  delete: (conversationId: string) => Promise<void>
  markInserted: (conversationId: string, messageId: string, draftIndex: number) => Promise<void>
  onEvent: (listener: (event: AssistantEvent) => void) => () => void
}

export function parseAssistantReply(
  text: string,
  sources: readonly AssistantSource[]
): AssistantReply {
  const clean = text
    .trim()
    .replace(/^```(?:json)?\s*\n?/, '')
    .replace(/\n?```$/, '')
  try {
    const reply = assistantReplySchema.parse(JSON.parse(clean))
    const ids = new Set(sources.map((source) => source.id))
    return { ...reply, sources: reply.sources.filter((source) => ids.has(source.id)) }
  } catch {
    return { answer: assistantStreamingAnswer(text) || text, sources: [], drafts: [] }
  }
}

export function assistantStreamingAnswer(text: string): string {
  const match = /"answer"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(text)
  if (!match)
    return text.trimStart().startsWith('{') || text.trimStart().startsWith('```') ? '' : text
  let partial = match[1]
  if (partial.endsWith('\\')) partial = partial.slice(0, -1)
  try {
    return JSON.parse(`"${partial}"`) as string
  } catch {
    return ''
  }
}

export function assistantScopeKey(sources: readonly AssistantSource[]): string {
  return JSON.stringify(
    sources
      .map(({ id, scope, revision }) => [id, scope, revision])
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
  )
}

export function assistantDraftText(draft: AssistantDraft): string {
  if (draft.kind === 'text') return draft.content
  if (draft.kind === 'grid')
    return [draft.columns, ...draft.rows]
      .map((row) => row.map((cell) => String(cell ?? '').replace(/[\t\r\n]/g, ' ')).join('\t'))
      .join('\n')
  if (draft.kind === 'view') return draft.description
  return JSON.stringify(draft.elements, null, 2)
}
