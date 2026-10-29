import { app } from 'electron'
import { z } from 'zod'
import { IPC_CHANNELS } from '../shared/ipc'
import { assistantRequestSchema } from '../shared/assistant'
import { handleIpc } from './errorReporting'
import { AssistantHost } from './assistantHost'
import type { VaultRuntime } from './runtime'

export function registerAssistantIpc(runtime: VaultRuntime): AssistantHost {
  const senders = new Map<string, Electron.WebContents>()
  const service = new AssistantHost(
    () => {
      try {
        return runtime.getCurrentVaultRoot()
      } catch {
        return ''
      }
    },
    (event) => {
      const sender = senders.get(event.requestId)
      if (sender && !sender.isDestroyed()) sender.send(IPC_CHANNELS.assistantEvent, event)
    }
  )
  runtime.onVaultChange(() => {
    void service.vaultChanged()
  })
  handleIpc(IPC_CHANNELS.assistantStatus, () => service.status())
  handleIpc(IPC_CHANNELS.assistantPreferences, () => service.preferences())
  handleIpc(IPC_CHANNELS.assistantUpdatePreferences, (_event, input: unknown) =>
    service.updatePreferences(
      z
        .object({
          retentionDays: z.union([z.literal(0), z.literal(7), z.literal(30), z.literal(90)])
        })
        .strict()
        .parse(input)
    )
  )
  handleIpc(IPC_CHANNELS.assistantClearHistory, () => service.clearHistory())
  handleIpc(IPC_CHANNELS.assistantList, () => service.list())
  handleIpc(IPC_CHANNELS.assistantSend, async (event, raw: unknown) => {
    const input = assistantRequestSchema.parse(raw)
    if (senders.has(input.requestId)) throw new Error('Request already exists.')
    senders.set(input.requestId, event.sender)
    try {
      return await service.send(input)
    } finally {
      senders.delete(input.requestId)
    }
  })
  handleIpc(IPC_CHANNELS.assistantCancel, async (event, id: unknown) => {
    const requestId = z.string().uuid().parse(id)
    if (senders.get(requestId)?.id !== event.sender.id) return
    await service.cancel(requestId)
  })
  handleIpc(IPC_CHANNELS.assistantDelete, (_event, id: unknown) =>
    service.delete(z.string().uuid().parse(id))
  )
  handleIpc(IPC_CHANNELS.assistantMarkInserted, (_event, raw: unknown) => {
    const input = z
      .object({
        conversationId: z.string().uuid(),
        messageId: z.string().uuid(),
        draftIndex: z.number().int().min(0).max(9)
      })
      .strict()
      .parse(raw)
    return service.markInserted(input.conversationId, input.messageId, input.draftIndex)
  })
  app.on('before-quit', () => {
    void service.close()
  })
  return service
}
