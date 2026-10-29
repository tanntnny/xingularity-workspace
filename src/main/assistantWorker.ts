import { AssistantService } from './assistantService'
import type { AssistantRequest, AssistantPreferences } from '../shared/assistant'

const port = process.parentPort
if (!port) throw new Error('Assistant worker requires its parent message port.')
let currentRoot = ''
let service: AssistantService | undefined
const credentials = new Map<string, string>()

port.on('message', (event) => {
  const message = event.data as {
    id: string
    method: string
    args: unknown[]
    root: string
    credential?: string | null
    dataDirectory: string
  }
  void (async () => {
    try {
      if (!service)
        service = new AssistantService({
          dataDirectory: message.dataDirectory,
          currentVault: () => currentRoot,
          credential: async (root) => credentials.get(root) ?? null,
          emit: (event) => port.postMessage({ type: 'event', event })
        })
      if (message.root !== currentRoot) {
        currentRoot = message.root
        await service.vaultChanged()
      }
      if (message.credential !== undefined) {
        if (message.credential) credentials.set(message.root, message.credential)
        else credentials.delete(message.root)
      }
      let result: unknown
      switch (message.method) {
        case 'preferences':
          result = await service.preferences()
          break
        case 'updatePreferences':
          result = await service.updatePreferences(message.args[0] as AssistantPreferences)
          break
        case 'clearHistory':
          result = await service.clearHistory()
          break
        case 'status':
          result = await service.status()
          break
        case 'list':
          result = await service.list()
          break
        case 'send':
          result = await service.send(message.args[0] as AssistantRequest)
          break
        case 'cancel':
          result = await service.cancel(String(message.args[0]))
          break
        case 'delete':
          result = await service.delete(String(message.args[0]))
          break
        case 'markInserted':
          result = await service.markInserted(
            String(message.args[0]),
            String(message.args[1]),
            Number(message.args[2])
          )
          break
        case 'vaultChanged':
          result = await service.vaultChanged()
          credentials.clear()
          break
        case 'close':
          result = await service.close()
          break
        default:
          throw new Error('Unknown Assistant operation.')
      }
      port.postMessage({ type: 'result', id: message.id, result })
    } catch (error) {
      port.postMessage({
        type: 'result',
        id: message.id,
        error: error instanceof Error ? error.message : 'Assistant worker failed.'
      })
    }
  })()
})
