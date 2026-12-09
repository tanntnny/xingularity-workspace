import { BrowserWindow, ipcMain, IpcMainInvokeEvent } from 'electron'
import { IPC_CHANNELS } from '../shared/ipc'
import type { AppErrorEvent } from '../shared/types'
import { createAppErrorEvent } from '../shared/appErrors'
import { isCoreError } from '../core/errors'

export function broadcastAppError(event: AppErrorEvent): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send(IPC_CHANNELS.appErrorEvent, event)
    }
  }
}

let ipcObserver: ((channel: string) => void) | null = null

export function setIpcObserver(observer: ((channel: string) => void) | null): void {
  ipcObserver = observer
}

export function handleIpc(
  channel: string,
  handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown | Promise<unknown>
): void {
  ipcMain.handle(channel, async (event, ...args) => {
    ipcObserver?.(channel)
    try {
      return await handler(event, ...args)
    } catch (error) {
      // A CoreError is a known condition the caller already reports (an unavailable folder, a
      // rejected input); escalating it would replace the whole window with the error page.
      if (!isCoreError(error)) {
        broadcastAppError(createAppErrorEvent('ipc', error, { channel }))
      }
      throw error
    }
  })
}

export function broadcastMainProcessError(error: unknown): void {
  broadcastAppError(createAppErrorEvent('main', error))
}
