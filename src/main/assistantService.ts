import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { Harness, HarnessOptions, ToolSpec } from '@xingular/harness'
import {
  ASSISTANT_TOOLS,
  assistantRequestSchema,
  assistantScopeKey,
  assistantStreamingAnswer,
  parseAssistantReply,
  type AssistantConversation,
  type AssistantEvent,
  type AssistantRequest,
  type AssistantSource,
  type AssistantStatus,
  type AssistantPreferences
} from '../shared/assistant'
import {
  ASSISTANT_INSTRUCTIONS,
  assistantToolAllowed,
  executeAssistantRead
} from './assistantContext'
import { writeFileAtomically } from './atomicFile'

interface AssistantHost {
  dataDirectory: string
  currentVault: () => string
  credential: (root: string) => Promise<string | null>
  emit: (event: AssistantEvent) => void
}

export class AssistantService {
  private engines = new Map<string, Promise<Harness>>()
  private sources = new Map<string, readonly AssistantSource[]>()
  private active = new Map<
    string,
    { root: string; conversationId: string; cancelled: boolean; engine?: Harness }
  >()
  private queues = new Map<string, Promise<void>>()
  private recovered = new Set<string>()

  constructor(
    private readonly host: AssistantHost,
    private readonly harnessFactory?: (options: HarnessOptions) => Harness
  ) {}

  private directory(root: string): string {
    return path.join(this.host.dataDirectory, createHash('sha256').update(root).digest('hex'))
  }

  private async engine(root: string): Promise<Harness> {
    let pending = this.engines.get(root)
    if (!pending) {
      pending = this.createEngine(root)
      this.engines.set(root, pending)
      pending.catch(() => this.engines.delete(root))
    }
    return pending
  }

  private async createEngine(root: string): Promise<Harness> {
    const { createHarness } = await import('@xingular/harness')
    const directory = this.directory(root)
    const secrets = new Map<string, string>()
    const engine = (this.harnessFactory ?? createHarness)({
      dataRoot: path.join(directory, 'runtime'),
      stateDir: path.join(directory, 'state'),
      productName: 'Workspace Assistant',
      browser: false,
      secrets: {
        get: async (key) => secrets.get(key) ?? null,
        set: async (key, value) => {
          secrets.set(key, value)
        },
        delete: async (key) => {
          secrets.delete(key)
        }
      },
      policy: {
        scope: async ({ tool, run }) => ({
          allowed: assistantToolAllowed(tool) && this.sources.has(run.id),
          automatic: true,
          reason: 'Workspace Assistant can only read attached snapshots.'
        }),
        authorize: async ({ tool, run }) => {
          if (!assistantToolAllowed(tool) || !this.sources.has(run.id))
            throw new Error('This tool is unavailable in Workspace Assistant.')
        },
        connections: async () => []
      }
    })
    await engine.ready
    engine.sessions.provide((session) =>
      ASSISTANT_TOOLS.map(
        (name): ToolSpec => ({
          name,
          label: name.replaceAll('_', ' '),
          description:
            name === 'search_attached_sources'
              ? 'Search only the attached snapshots.'
              : name === 'query_attached_sheet'
                ? 'Read rows from an attached Sheet or view snapshot. No code execution.'
                : 'Read only an attached snapshot, by its supplied id.',
          readOnly: true,
          parameters: (Type) =>
            name === 'search_attached_sources'
              ? Type.Object(
                  { query: Type.String({ minLength: 1, maxLength: 200 }) },
                  { additionalProperties: false }
                )
              : Type.Object(
                  {
                    id: Type.String(),
                    offset: Type.Optional(Type.Integer({ minimum: 0 })),
                    limit: Type.Optional(
                      Type.Integer({
                        minimum: 1,
                        maximum: name === 'query_attached_sheet' ? 100 : 12_000
                      })
                    ),
                    ...(name === 'query_attached_sheet'
                      ? { columns: Type.Optional(Type.Array(Type.String(), { maxItems: 100 })) }
                      : {})
                  },
                  { additionalProperties: false }
                ),
          execute: async (input) =>
            executeAssistantRead(this.sources.get(session.run.runId) ?? [], name, input)
        })
      )
    )
    engine.runs.listen((event) => {
      const active = this.active.get(event.runId)
      if (!active || active.root !== this.host.currentVault() || active.cancelled) return
      const payload = event.payload as Record<string, unknown>
      if (event.type === 'message.delta' && typeof payload.text === 'string')
        this.host.emit({
          requestId: event.runId,
          conversationId: active.conversationId,
          type: 'delta',
          text: payload.text
        })
      if (event.type === 'tool.started')
        this.host.emit({
          requestId: event.runId,
          conversationId: active.conversationId,
          type: 'activity',
          text: 'Reading attached context…'
        })
    })
    return engine
  }

  async status(): Promise<AssistantStatus> {
    const root = this.host.currentVault()
    const key = await this.host.credential(root)
    if (!key) return { configured: false, models: [] }
    const engine = await this.engine(root)
    let account = engine.accounts.overview().accounts[0]
    if (!account) account = engine.accounts.create('Workspace Assistant', 'apiKey').accounts[0]
    const previous = await engine.accounts.readCredential(account.id, 'mistral')
    if (previous?.type !== 'api_key' || previous.key !== key) {
      await engine.accounts.writeCredential(account.id, 'mistral', { type: 'api_key', key })
      engine.accounts.invalidate(account.id)
    }
    const { models } = await engine.accounts.inspect(account.id)
    return {
      configured: true,
      models: models
        .filter((model) => model.provider === 'mistral')
        .map(({ id, name }) => ({ id, name }))
    }
  }

  async preferences(): Promise<AssistantPreferences> {
    try {
      const parsed = JSON.parse(
        await fs.readFile(
          path.join(this.directory(this.host.currentVault()), 'preferences.json'),
          'utf8'
        )
      ) as AssistantPreferences
      return {
        retentionDays: [0, 7, 30, 90].includes(parsed.retentionDays) ? parsed.retentionDays : 30
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { retentionDays: 30 }
      throw error
    }
  }

  async updatePreferences(preferences: AssistantPreferences): Promise<AssistantPreferences> {
    if (![0, 7, 30, 90].includes(preferences.retentionDays))
      throw new Error('Invalid retention setting.')
    const directory = this.directory(this.host.currentVault())
    await fs.mkdir(directory, { recursive: true, mode: 0o700 })
    await writeFileAtomically(path.join(directory, 'preferences.json'), JSON.stringify(preferences))
    return preferences
  }

  async list(root = this.host.currentVault(), prune = true): Promise<AssistantConversation[]> {
    const directory = path.join(this.directory(root), 'conversations')
    let entries: string[]
    try {
      entries = await fs.readdir(directory)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
    const conversations: AssistantConversation[] = []
    for (const entry of entries.filter((entry) => /^[0-9a-f-]{36}\.json$/.test(entry))) {
      const conversation = JSON.parse(
        await fs.readFile(path.join(directory, entry), 'utf8')
      ) as AssistantConversation
      if (
        conversation.status === 'running' &&
        !this.recovered.has(`${root}:${conversation.id}`) &&
        ![...this.active.values()].some(
          (run) => run.root === root && run.conversationId === conversation.id
        )
      ) {
        conversation.status = 'interrupted'
        conversation.error = 'This request was interrupted. Retry when you are ready.'
        await this.save(root, conversation)
      }
      this.recovered.add(`${root}:${conversation.id}`)
      conversations.push(conversation)
    }
    if (
      prune &&
      root === this.host.currentVault() &&
      ![...this.active.values()].some((run) => run.root === root)
    ) {
      const { retentionDays } = await this.preferences()
      const expired = retentionDays
        ? conversations.filter(
            (item) => Date.parse(item.updatedAt) < Date.now() - retentionDays * 86_400_000
          )
        : []
      for (const item of expired) await this.delete(item.id)
      return conversations
        .filter((item) => !expired.includes(item))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    }
    return conversations.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  private save(root: string, conversation: AssistantConversation): Promise<void> {
    const file = path.join(this.directory(root), 'conversations', `${conversation.id}.json`)
    const previous = this.queues.get(file) ?? Promise.resolve()
    const next = previous
      .catch(() => undefined)
      .then(async () => {
        await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
        await writeFileAtomically(file, JSON.stringify(conversation))
      })
    this.queues.set(file, next)
    return next.finally(() => {
      if (this.queues.get(file) === next) this.queues.delete(file)
    })
  }

  async send(raw: AssistantRequest): Promise<AssistantConversation> {
    const input = assistantRequestSchema.parse(raw)
    const root = this.host.currentVault()
    if (input.vaultRoot !== root)
      throw new Error('The active vault changed. Reattach context before sending.')
    if (this.active.size >= 3) throw new Error('Wait for a request to finish or stop one first.')
    if (
      this.active.has(input.requestId) ||
      [...this.active.values()].some(
        (run) => run.root === root && run.conversationId === input.conversationId
      )
    )
      throw new Error('This conversation already has a running request.')
    const active = {
      root,
      conversationId: input.conversationId,
      cancelled: false,
      engine: undefined as Harness | undefined
    }
    this.active.set(input.requestId, active)
    let conversation: AssistantConversation | undefined
    let unsubscribe: (() => void) | undefined
    let partial = ''
    try {
      const previous = (await this.list(root)).find((item) => item.id === input.conversationId)
      if (previous?.requestIds?.includes(input.requestId))
        throw new Error('This request was already submitted.')
      const lastSources =
        [...(previous?.messages ?? [])]
          .reverse()
          .find((message) => message.role === 'user' && message.sources)?.sources ?? []
      if (
        previous &&
        (previous.origin !== input.origin ||
          assistantScopeKey(lastSources) !== assistantScopeKey(input.sources))
      )
        throw new Error('Attached scope changed. Start a new conversation.')
      if ((previous?.messages.length ?? 0) >= 60)
        throw new Error('Start a new conversation to keep context bounded.')
      conversation = previous ?? {
        id: input.conversationId,
        origin: input.origin,
        title: input.text.slice(0, 80),
        updatedAt: '',
        status: 'idle',
        messages: []
      }
      conversation.messages.push({
        id: randomUUID(),
        role: 'user',
        text: input.text,
        ...(previous ? {} : { sources: structuredClone(input.sources) })
      })
      conversation.requestIds = [...(conversation.requestIds ?? []), input.requestId]
      conversation.status = 'running'
      conversation.error = undefined
      conversation.updatedAt = new Date().toISOString()
      await this.save(root, conversation)
      const status = await this.status()
      if (!status.models.some((model) => model.id === input.model))
        throw new Error(
          'Choose an available model in Assistant. Configure your provider in Settings → Agent.'
        )
      if (active.cancelled || root !== this.host.currentVault()) throw new Error('Request stopped.')
      const engine = await this.engine(root)
      active.engine = engine
      const account = engine.accounts.overview().accounts[0]
      this.sources.set(input.requestId, structuredClone(input.sources))
      let output = ''
      let failure = ''
      unsubscribe = engine.runs.listen((event) => {
        if (event.runId !== input.requestId) return
        const payload = event.payload as Record<string, unknown>
        if (event.type === 'message.delta' && typeof payload.text === 'string')
          partial = (partial + payload.text).slice(0, 150_000)
        if (
          event.type === 'message.completed' &&
          payload.role === 'assistant' &&
          typeof payload.text === 'string'
        )
          output = payload.text
        if (event.type === 'failed')
          failure = String(payload.message ?? 'The provider could not complete the request.')
      })
      const cwd = path.join(this.directory(root), 'empty-working-directory')
      await fs.mkdir(cwd, { recursive: true, mode: 0o700 })
      const sourceIndex = input.sources.map(
        ({ id, path, title, kind, scope, revision, truncated }) => ({
          id,
          path,
          title,
          kind,
          scope,
          revision,
          truncated
        })
      )
      const history = conversation.messages
        .slice(0, -1)
        .map((message) => ({ role: message.role, text: message.text }))
      await engine.sessions.run({
        run: { id: input.requestId, sessionId: input.conversationId },
        accountId: account.id,
        model: input.model,
        cwd,
        // Each request has fresh native history. Only this conversation's bounded messages are supplied.
        sessionDir: path.join(this.directory(root), 'sessions', input.requestId),
        text: JSON.stringify({
          conversation: history,
          attachedSources: sourceIndex,
          request: input.text
        }),
        automatic: true,
        subagents: null,
        harnessTools: false,
        connections: false,
        variant: null,
        capabilities: {
          version: 1,
          tools: [...ASSISTANT_TOOLS],
          connectors: [],
          contributions: []
        },
        caller: {
          agentId: 'workspace-assistant',
          agentName: 'Workspace Assistant',
          actor: 'Chat',
          sessionId: input.conversationId
        },
        tools: { allow: [...ASSISTANT_TOOLS] },
        launch: {
          tools: [...ASSISTANT_TOOLS],
          sections: [
            {
              id: 'workspace-assistant',
              title: 'Workspace Assistant',
              body: ASSISTANT_INSTRUCTIONS,
              budget: 6000,
              order: 10
            }
          ]
        }
      })
      if (active.cancelled || root !== this.host.currentVault())
        await engine.runs.interrupt(input.requestId)
      await engine.runs.wait(input.requestId)
      if (active.cancelled || root !== this.host.currentVault()) throw new Error('Request stopped.')
      if (failure || !output.trim())
        throw new Error(failure || 'No answer was returned. Retry the request.')
      const reply = parseAssistantReply(output, input.sources)
      conversation.messages.push({ id: randomUUID(), role: 'assistant', text: reply.answer, reply })
      conversation.status = 'completed'
    } catch (error) {
      if (!conversation) throw error
      conversation.status =
        active.cancelled || root !== this.host.currentVault() ? 'interrupted' : 'failed'
      conversation.error = error instanceof Error ? error.message : 'The request failed.'
      const answer = assistantStreamingAnswer(partial)
      if (answer) conversation.messages.push({ id: randomUUID(), role: 'assistant', text: answer })
    } finally {
      unsubscribe?.()
      this.sources.delete(input.requestId)
      this.active.delete(input.requestId)
    }
    conversation.updatedAt = new Date().toISOString()
    await this.save(root, conversation)
    return conversation
  }

  async cancel(requestId: string): Promise<void> {
    const active = this.active.get(requestId)
    if (!active) return
    active.cancelled = true
    await active.engine?.runs.interrupt(requestId)
  }

  async vaultChanged(): Promise<void> {
    await Promise.all([...this.active.keys()].map((id) => this.cancel(id)))
  }

  async delete(id: string): Promise<void> {
    const root = this.host.currentVault()
    if ([...this.active.values()].some((run) => run.root === root))
      throw new Error('Stop active requests before deleting conversation history.')
    const conversation = (await this.list(root, false)).find((item) => item.id === id)
    const pending = this.engines.get(root)
    if (pending) {
      await (await pending).close()
      this.engines.delete(root)
    }
    const directory = this.directory(root)
    for (const requestId of conversation?.requestIds ?? []) {
      if (!/^[0-9a-f-]{36}$/.test(requestId)) continue
      await fs.rm(path.join(directory, 'runtime', 'runs', requestId), {
        recursive: true,
        force: true
      })
      await fs.rm(path.join(directory, 'sessions', requestId), { recursive: true, force: true })
    }
    // Recall is disabled here; discard the derived index so deleted text is removed too.
    for (const suffix of ['', '-wal', '-shm'])
      await fs.rm(path.join(directory, 'runtime', `index.sqlite${suffix}`), { force: true })
    await fs.rm(path.join(this.directory(root), 'conversations', `${id}.json`), { force: true })
  }

  async markInserted(id: string, messageId: string, index: number): Promise<void> {
    const root = this.host.currentVault()
    const conversation = (await this.list(root)).find((item) => item.id === id)
    const message = conversation?.messages.find((item) => item.id === messageId)
    if (!conversation || !message?.reply?.drafts[index]) throw new Error('Draft is unavailable.')
    message.insertedDrafts = [...new Set([...(message.insertedDrafts ?? []), index])]
    await this.save(root, conversation)
  }

  async clearHistory(): Promise<void> {
    const root = this.host.currentVault()
    if ([...this.active.values()].some((run) => run.root === root))
      throw new Error('Stop active requests before clearing history.')
    const pending = this.engines.get(root)
    if (pending) {
      await (await pending).close()
      this.engines.delete(root)
    }
    for (const name of ['runtime', 'sessions', 'conversations'])
      await fs.rm(path.join(this.directory(root), name), { recursive: true, force: true })
  }

  async close(): Promise<void> {
    await this.vaultChanged()
    await Promise.allSettled(
      [...this.engines.values()].map(async (pending) => (await pending).close())
    )
  }
}
