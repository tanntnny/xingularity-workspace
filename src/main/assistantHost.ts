import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { app, utilityProcess, type UtilityProcess } from 'electron'
import type {
  AssistantConversation,
  AssistantEvent,
  AssistantRequest,
  AssistantStatus,
  AssistantPreferences
} from '../shared/assistant'
import { CredentialStore } from './credentialStore'

export class AssistantHost {
  private worker?: UtilityProcess
  private pending = new Map<
    string,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >()
  private credentials = new CredentialStore()
  private closing = false

  constructor(
    private readonly currentVault: () => string,
    private readonly emit: (event: AssistantEvent) => void
  ) {}

  private start(): UtilityProcess {
    if (this.worker) return this.worker
    const worker = utilityProcess.fork(path.join(__dirname, 'assistantWorker.js'), [], {
      serviceName: 'Workspace Assistant',
      stdio: 'pipe'
    })
    this.worker = worker
    worker.on(
      'message',
      (message: {
        type: string
        id?: string
        result?: unknown
        error?: string
        event?: AssistantEvent
      }) => {
        if (message.type === 'event' && message.event) {
          this.emit(message.event)
          return
        }
        if (message.type !== 'result' || !message.id) return
        const pending = this.pending.get(message.id)
        if (!pending) return
        this.pending.delete(message.id)
        if (message.error) pending.reject(new Error(message.error))
        else pending.resolve(message.result)
      }
    )
    worker.on('exit', () => {
      if (this.worker !== worker) return
      this.worker = undefined
      for (const pending of this.pending.values())
        pending.reject(new Error('Assistant stopped unexpectedly. Retry the request.'))
      this.pending.clear()
    })
    // Drain diagnostics without forwarding provider output or credentials to the renderer.
    worker.stderr?.on('data', () => undefined)
    worker.stdout?.on('data', () => undefined)
    return worker
  }

  private async call<T>(method: string, args: unknown[] = []): Promise<T> {
    if (this.closing) throw new Error('Assistant is shutting down.')
    const root = this.currentVault()
    const credential =
      method === 'send' || method === 'status'
        ? await this.credentials.get('mistral', root)
        : undefined
    if (root !== this.currentVault())
      throw new Error('The vault changed. Try again in the active vault.')
    const worker = this.start()
    const id = randomUUID()
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: (value) => resolve(value as T), reject })
      worker.postMessage({
        id,
        method,
        args,
        root,
        credential,
        dataDirectory: path.join(app.getPath('userData'), 'assistant')
      })
    })
  }

  status(): Promise<AssistantStatus> {
    return this.call('status')
  }
  preferences(): Promise<AssistantPreferences> {
    return this.call('preferences')
  }
  updatePreferences(preferences: AssistantPreferences): Promise<AssistantPreferences> {
    return this.call('updatePreferences', [preferences])
  }
  clearHistory(): Promise<void> {
    return this.call('clearHistory')
  }
  list(): Promise<AssistantConversation[]> {
    return this.call('list')
  }
  send(input: AssistantRequest): Promise<AssistantConversation> {
    return this.call('send', [input])
  }
  cancel(id: string): Promise<void> {
    return this.call('cancel', [id])
  }
  delete(id: string): Promise<void> {
    return this.call('delete', [id])
  }
  markInserted(id: string, messageId: string, index: number): Promise<void> {
    return this.call('markInserted', [id, messageId, index])
  }
  async vaultChanged(): Promise<void> {
    if (this.worker) await this.call('vaultChanged')
  }

  async close(): Promise<void> {
    if (!this.worker || this.closing) return
    try {
      await Promise.race([this.call('close'), new Promise((resolve) => setTimeout(resolve, 3000))])
    } finally {
      this.closing = true
      this.worker?.kill()
    }
  }
}
