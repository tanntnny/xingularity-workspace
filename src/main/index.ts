import './branding'
import path from 'node:path'
import { app, BrowserWindow, Menu, systemPreferences } from 'electron'
import { electronApp, optimizer } from '@electron-toolkit/utils'
import { seedSampleDataIfEmpty } from '../core/sampleData'
import { WORKSPACE_CHANNELS } from '../shared/workspaceApi'
import { isDevelopmentSession } from './appProfile'
import { broadcastMainProcessError } from './errorReporting'
import { ReminderService } from './reminderService'
import { createMainWindow } from './window'
import { WorkspaceHost } from './workspaceHost'
import { registerWorkspaceIpc } from './workspaceIpc'

let host: WorkspaceHost | null = null
const reminders = new ReminderService()

function broadcast(channel: string, payload?: unknown): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send(channel, payload)
  }
}

process.on('uncaughtException', (error) => {
  console.error('[main] uncaughtException', error)
  broadcastMainProcessError(error)
})

process.on('unhandledRejection', (reason) => {
  console.error('[main] unhandledRejection', reason)
  broadcastMainProcessError(reason)
})

app.whenReady().then(() => {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
      { role: 'fileMenu' },
      { role: 'editMenu' },
      { role: 'viewMenu' },
      { role: 'windowMenu' }
    ])
  )
  if (process.platform === 'darwin') {
    systemPreferences.setUserDefault('ApplePressAndHoldEnabled', 'boolean', false)
  }
  electronApp.setAppUserModelId('com.xingularity.app')
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  const workspace = new WorkspaceHost({
    userDataPath: app.getPath('userData'),
    launcherRoot: app.isPackaged
      ? path.join(process.resourcesPath, 'app.asar.unpacked')
      : app.getAppPath()
  })
  host = workspace
  // Only `npm run dev`, and only into an empty store, so real data is never mixed with samples.
  if (isDevelopmentSession(app.isPackaged)) seedSampleDataIfEmpty(workspace.core)
  workspace.start()

  reminders.setScope(workspace.core.store.storeId)
  reminders.setReminderClickHandler((target) =>
    broadcast(WORKSPACE_CHANNELS.reminderClicked, { taskId: target.taskId })
  )
  const syncReminders = (): void => reminders.updateTasks(workspace.core.store.listTasks())
  syncReminders()
  reminders.start()
  workspace.onChanged((origin) => {
    syncReminders()
    broadcast(WORKSPACE_CHANNELS.changed, origin)
  })

  registerWorkspaceIpc(workspace)
  createMainWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
  })
})

app.on('before-quit', () => {
  reminders.stop()
  host?.stop()
  host = null
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
