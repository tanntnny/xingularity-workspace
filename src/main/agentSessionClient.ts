import { z } from 'zod'

const grantSchema = z
  .object({
    id: z.string().regex(/^[a-f0-9]{32}$/),
    token: z.string().regex(/^[a-f0-9]{64}$/),
    url: z.string().url()
  })
  .strict()
  .refine(({ url }) => {
    const parsed = new URL(url)
    return (
      parsed.protocol === 'http:' &&
      parsed.hostname === '127.0.0.1' &&
      parsed.port !== '' &&
      parsed.pathname === '/session' &&
      !parsed.search &&
      !parsed.hash &&
      !parsed.username &&
      !parsed.password
    )
  }, 'The session must use the local Agent endpoint.')

const eventSchema = z
  .object({
    kind: z.string(),
    runId: z.string(),
    messageId: z.string().optional(),
    role: z.string().optional(),
    text: z.string().optional(),
    status: z.string().optional()
  })
  .passthrough()
const decisionSchema = z
  .object({
    requestId: z.string(),
    type: z.string(),
    reviewable: z.boolean(),
    target: z.string().optional(),
    action: z.string().optional(),
    question: z.string().optional(),
    options: z.array(z.object({ label: z.string() }).passthrough()).optional()
  })
  .passthrough()
const resultSchemas = {
  snapshot: z
    .object({
      events: z.array(eventSchema),
      pending: z.array(decisionSchema),
      cursor: z.number().int().nonnegative(),
      state: z.object({ active: z.boolean() })
    })
    .passthrough(),
  events: z.object({
    events: z.array(z.object({ event: eventSchema })),
    cursor: z.number().int().nonnegative(),
    truncated: z.boolean()
  }),
  pending: z.object({ requests: z.array(decisionSchema) }).passthrough()
}

export type AgentSessionMethod =
  | 'snapshot'
  | 'events'
  | 'pending'
  | 'send'
  | 'interrupt'
  | 'approve'
  | 'answer'
  | 'answers'

/** Keeps session credentials in the main process; no daemon or account access is exposed. */
export class AgentSessionClient {
  private grant: z.infer<typeof grantSchema> | null = null

  constructor(private readonly request: typeof fetch = fetch) {}

  connect(serialized: string): void {
    if (serialized.length > 4096) throw new Error('Invalid Agent session grant.')
    let parsed: unknown
    try {
      parsed = JSON.parse(serialized)
    } catch {
      throw new Error('Invalid Agent session grant.')
    }
    this.grant = grantSchema.parse(parsed)
  }

  isConnected(): boolean {
    return this.grant !== null
  }

  disconnect(): void {
    this.grant = null
  }

  async call(method: AgentSessionMethod, params: Record<string, unknown> = {}): Promise<unknown> {
    const grant = this.grant
    if (!grant) throw new Error('Connect an Agent session first.')
    let response: Response
    try {
      response = await this.request(grant.url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
        headers: {
          'content-type': 'application/json',
          'x-session-grant': grant.id,
          authorization: `Bearer ${grant.token}`
        },
        body: JSON.stringify({ method, params })
      })
    } catch {
      throw new Error(
        'Agent session is unavailable. A sent action may have completed; check Agent before retrying.'
      )
    }
    if (response.status === 401) {
      this.disconnect()
      throw new Error('Agent session access ended. Connect again.')
    }
    if (!response.ok)
      throw new Error(`Agent session refused the request (HTTP ${response.status}).`)
    if (Number(response.headers.get('content-length')) > 8_000_000 || !response.body)
      throw new Error('Agent session response is too large or empty.')
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    for (;;) {
      const part = await reader.read()
      if (part.done) break
      size += part.value.byteLength
      if (size > 8_000_000) {
        await reader.cancel()
        throw new Error('Agent session response is too large.')
      }
      chunks.push(part.value)
    }
    const envelope: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (!envelope || typeof envelope !== 'object' || !('result' in envelope))
      throw new Error('Invalid Agent session response.')
    if (method === 'snapshot' || method === 'events' || method === 'pending') {
      return resultSchemas[method].parse(envelope.result)
    }
    return envelope.result
  }
}
