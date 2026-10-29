import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHarness, type Harness } from '@xingular/harness'
import type { PiEvent, SessionFactory } from '@xingular/harness/sessions/runner'
import { AssistantService } from '../src/main/assistantService'
import {
  ASSISTANT_TOOLS,
  type AssistantEvent,
  type AssistantRequest
} from '../src/shared/assistant'

describe('Workspace Assistant with the real Harness session and tool gate', () => {
  let directory: string
  let root: string
  let service: AssistantService
  let engine: Harness
  let factoryInput: Parameters<SessionFactory>[0]
  let events: AssistantEvent[]
  let release: (() => void) | undefined
  let hold = false
  let invalidReply = false
  const savedEnvironment = { ...process.env }

  beforeEach(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'workspace-assistant-'))
    root = '/vault'
    events = []
    hold = false
    release = undefined
    invalidReply = false
    service = new AssistantService(
      {
        dataDirectory: directory,
        currentVault: () => root,
        credential: async () => 'test-key',
        emit: (event) => events.push(event)
      },
      (options) => {
        engine = createHarness({
          ...options,
          sessionFactory: async (input) => {
            factoryInput = input
            let listener: ((event: PiEvent) => void) | undefined
            return {
              sessionId: crypto.randomUUID(),
              getActiveToolNames: () => input.allow,
              getAllTools: () =>
                input.tools
                  .filter((tool) => input.allow.includes(tool.name))
                  .map((tool) => ({ name: tool.name, description: tool.description })),
              subscribe: (next) => {
                listener = next
                return () => {
                  listener = undefined
                }
              },
              sendCustomMessage: async () => undefined,
              prompt: async () => {
                listener?.({
                  type: 'message_update',
                  message: { role: 'assistant' },
                  assistantMessageEvent: { type: 'text_delta', delta: '{"answer":"Working' }
                })
                if (hold)
                  await new Promise<void>((resolve) => {
                    release = resolve
                  })
                const reply = JSON.stringify({
                  answer: 'Launch in June',
                  sources: [
                    { id: 'brief', label: 'Brief' },
                    { id: 'unattached', label: 'Private' }
                  ],
                  drafts: invalidReply
                    ? [{ kind: 'execute', command: 'delete' }]
                    : [{ kind: 'text', title: 'Summary', content: 'Launch in June' }]
                })
                listener?.({
                  type: 'message_end',
                  message: { role: 'assistant', content: [{ type: 'text', text: reply }] }
                })
              },
              abort: async () => {
                release?.()
              },
              dispose: () => undefined
            }
          }
        })
        vi.spyOn(engine.accounts, 'inspect').mockResolvedValue({
          credentials: 1,
          models: [
            {
              id: 'mistral/test-model',
              name: 'Test model',
              provider: 'mistral',
              supportsImages: false,
              reasoning: false
            }
          ]
        })
        return engine
      }
    )
  })

  afterEach(async () => {
    release?.()
    await service.close()
    for (const key of Object.keys(process.env))
      if (!(key in savedEnvironment)) delete process.env[key]
    Object.assign(process.env, savedEnvironment)
    await fs.rm(directory, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  const request = (): AssistantRequest => ({
    requestId: crypto.randomUUID(),
    conversationId: crypto.randomUUID(),
    vaultRoot: '/vault',
    origin: 'doc:brief',
    text: 'Summarize this',
    model: 'mistral/test-model',
    sources: [
      {
        vaultRoot: '/vault',
        id: 'brief',
        title: 'Brief',
        kind: 'doc',
        path: 'brief.md',
        scope: 'Entire Doc',
        content: 'Launch in June',
        revision: 'v1',
        truncated: false
      }
    ]
  })

  it('waits for settlement, streams events, and gives the session exactly four read tools', async () => {
    hold = true
    const input = request()
    let settled = false
    const response = service.send(input).then((value) => {
      settled = true
      return value
    })
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    expect(settled).toBe(false)
    expect(factoryInput.allow).toEqual([...ASSISTANT_TOOLS])
    expect(factoryInput.params.automatic).toBe(true)
    expect(factoryInput.params.variantExtensions).toEqual([])
    expect(factoryInput.params.resources?.skillPaths).toEqual([])
    expect(factoryInput.extensions).toBeUndefined()
    expect(factoryInput.params.cwd).not.toBe(root)
    expect(factoryInput.params.system).not.toContain('unattached private data')
    for (const tool of [
      'bash',
      'read',
      'edit',
      'write',
      'wiki_read',
      'spawn_subagent',
      'mcp_call_tool'
    ])
      expect(await factoryInput.gate.check(tool, {})).toBeTruthy()
    const read = factoryInput.tools.find((tool) => tool.name === 'read_attached_source')!
    expect(await factoryInput.gate.check(read.name, { id: 'brief' })).toBeNull()
    expect(JSON.parse(String(await read.execute({ id: 'brief' }))).content).toBe('Launch in June')
    await expect(read.execute({ id: 'unattached' })).rejects.toThrow('outside the attached context')
    release?.()
    const result = await response
    expect(result.status).toBe('completed')
    expect(result.messages.at(-1)?.reply?.sources).toEqual([{ id: 'brief', label: 'Brief' }])
    expect(result.messages.at(-1)?.reply?.drafts).toHaveLength(1)
    expect(events.some((event) => event.type === 'delta')).toBe(true)
    expect((await service.list())[0].messages.at(-1)?.text).toBe('Launch in June')
  })

  it('cannot expand or narrow a conversation scope, replay a request, or switch its vault', async () => {
    const first = request()
    await service.send(first)
    await expect(service.send(first)).rejects.toThrow('already submitted')
    await expect(
      service.send({ ...first, requestId: crypto.randomUUID(), sources: [] })
    ).rejects.toThrow('scope changed')
    await expect(
      service.send({
        ...first,
        requestId: crypto.randomUUID(),
        sources: [{ ...first.sources[0], scope: 'Selected text' }]
      })
    ).rejects.toThrow('scope changed')
    root = '/another-vault'
    await expect(service.send(request())).rejects.toThrow('active vault changed')
  })

  it('stops a running request and preserves readable partial output', async () => {
    hold = true
    const input = request()
    const response = service.send(input)
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    await service.cancel(input.requestId)
    const result = await response
    expect(result.status).toBe('interrupted')
    expect(result.messages.at(-1)?.text).toBe('Working')
    const read = factoryInput.tools.find((tool) => tool.name === 'read_attached_source')!
    await expect(read.execute({ id: 'brief' })).rejects.toThrow('outside the attached context')
  })

  it('never turns malformed model output into an executable draft', async () => {
    invalidReply = true
    const result = await service.send(request())
    expect(result.status, result.error).toBe('completed')
    expect(result.messages.at(-1)?.reply?.drafts).toEqual([])
  })

  it('keeps provenance local, expires history, and clears native records with it', async () => {
    const input = request()
    const result = await service.send(input)
    expect(result.requestIds).toEqual([input.requestId])
    const child = (await fs.readdir(directory))[0]
    const conversationPath = path.join(
      directory,
      child,
      'conversations',
      `${input.conversationId}.json`
    )
    const old = { ...result, updatedAt: '2000-01-01T00:00:00.000Z' }
    await fs.writeFile(conversationPath, JSON.stringify(old))
    await service.updatePreferences({ retentionDays: 7 })
    expect(await service.list()).toEqual([])
    await expect(
      fs.access(path.join(directory, child, 'runtime', 'runs', input.requestId))
    ).rejects.toThrow()
    await service.send(request())
    await service.clearHistory()
    expect(await service.list()).toEqual([])
    expect(await service.preferences()).toEqual({ retentionDays: 7 })
  })
})
