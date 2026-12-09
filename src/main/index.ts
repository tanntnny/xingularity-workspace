import './branding'
import path from 'node:path'
import { app, BrowserWindow, dialog, Menu, systemPreferences } from 'electron'
import { electronApp, optimizer } from '@electron-toolkit/utils'
import { seedSampleDataIfEmpty } from '../core/sampleData'
import { WORKSPACE_CHANNELS } from '../shared/workspaceApi'
import { isDevelopmentSession } from './appProfile'
import { attachDocumentHost, markdownPathsFromArgv, openMarkdownFile } from './documentWindows'
import { broadcastMainProcessError, setIpcObserver } from './errorReporting'
import {
  collectWindowWebContentsMeta,
  PerfRecorder,
  shouldEnablePerfRecorder
} from './perfRecorder'
import { ReminderService } from './reminderService'
import { startupMark } from './startupDiagnostics'
import { createMainWindow, showMainWindow } from './window'
import { WorkspaceHost } from './workspaceHost'
import { registerWorkspaceIpc } from './workspaceIpc'
import { handleWorkspaceFileProtocol, registerWorkspaceFileScheme } from './workspaceFileProtocol'

startupMark('main-entry')
registerWorkspaceFileScheme()

// One app instance: a second launch (double-clicking another file) hands its files to this one.
if (!app.requestSingleInstanceLock()) {
  app.quit()
}

app.on('second-instance', (_event, argv, workingDirectory) => {
  const files = markdownPathsFromArgv(argv, workingDirectory)
  if (files.length === 0) {
    if (app.isReady()) showMainWindow()
    return
  }
  for (const file of files) openMarkdownFile(file)
})

// macOS sends this for files opened from Finder, also before the app is ready.
app.on('open-file', (event, filePath) => {
  event.preventDefault()
  openMarkdownFile(filePath)
})

for (const file of markdownPathsFromArgv(process.argv)) openMarkdownFile(file)

async function chooseMarkdownFile(): Promise<void> {
  const window = BrowserWindow.getFocusedWindow()
  const options: Electron.OpenDialogOptions = {
    title: 'Open a markdown file',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Markdown', extensions: ['md'] }]
  }
  const result = window
    ? await dialog.showOpenDialog(window, options)
    : await dialog.showOpenDialog(options)
  if (!result.canceled) for (const file of result.filePaths) openMarkdownFile(file)
}

let host: WorkspaceHost | null = null
let perfRecorder: PerfRecorder | null = null
const reminders = new ReminderService()

function broadcast(channel: string, payload?: unknown): void {
  perfRecorder?.recordEvent(channel)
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
  startupMark('app-ready')
  perfRecorder = new PerfRecorder({
    appName: app.getName() || 'Xingular Workspace',
    appVersion: app.getVersion(),
    packaged: app.isPackaged,
    diagnosticsDir: path.join(app.getPath('userData'), 'diagnostics'),
    getContext: () => ({
      webContentsMeta: collectWindowWebContentsMeta(),
      details: {
        openWindows: BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).length,
        windowFocused: BrowserWindow.getAllWindows().some((w) => !w.isDestroyed() && w.isFocused())
      }
    })
  })
  setIpcObserver((channel) => perfRecorder?.recordIpc(channel))
  if (shouldEnablePerfRecorder()) perfRecorder.start()

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
      {
        label: 'File',
        submenu: [
          {
            label: 'Open Markdown File…',
            accelerator: 'CmdOrCtrl+O',
            click: () => void chooseMarkdownFile()
          },
          {
            label: 'Open Workspace Window',
            accelerator: 'CmdOrCtrl+0',
            click: () => showMainWindow()
          },
          { type: 'separator' },
          process.platform === 'darwin' ? { role: 'close' } : { role: 'quit' }
        ]
      },
      { role: 'editMenu' },
      {
        label: 'View',
        submenu: [
          { role: 'reload' },
          { role: 'forceReload' },
          { role: 'toggleDevTools' },
          { type: 'separator' },
          { role: 'resetZoom' },
          { role: 'zoomIn' },
          { role: 'zoomOut' },
          { type: 'separator' },
          {
            label: 'Capture Performance Snapshot',
            accelerator: 'CmdOrCtrl+Alt+Shift+P',
            click: () => void perfRecorder?.capture('manual', { manual: true })
          },
          {
            label: 'Open Performance Diagnostics Folder',
            click: () => perfRecorder?.openDiagnosticsFolder()
          },
          { type: 'separator' },
          { role: 'togglefullscreen' }
        ]
      },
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

  startupMark('host-open-start')
  const workspace = new WorkspaceHost({
    userDataPath: app.getPath('userData'),
    launcherRoot: app.isPackaged
      ? path.join(process.resourcesPath, 'app.asar.unpacked')
      : app.getAppPath()
  })
  startupMark('host-open-end')
  host = workspace
  // Only `npm run dev`, and only into an empty store, so real data is never mixed with samples.
  if (isDevelopmentSession(app.isPackaged)) seedSampleDataIfEmpty(workspace.core)
  startupMark('host-start-start')
  workspace.start()
  startupMark('host-start-end')

  startupMark('reminders-start')
  reminders.setScope(workspace.core.store.storeId)
  reminders.setReminderClickHandler((target) =>
    broadcast(WORKSPACE_CHANNELS.reminderClicked, { taskId: target.taskId })
  )
  const syncReminders = (): void => reminders.updateTasks(workspace.core.store.listTasks())
  syncReminders()
  reminders.start()
  startupMark('reminders-end')
  workspace.onChanged((origin) => {
    syncReminders()
    broadcast(WORKSPACE_CHANNELS.changed, origin)
  })
  workspace.onFilesChanged((event) => broadcast(WORKSPACE_CHANNELS.filesChanged, event))
  handleWorkspaceFileProtocol(workspace.core.files)

  registerWorkspaceIpc(workspace)
  startupMark('ipc-ready')
  // Opened from Finder with a markdown file: show just that file, not the whole app.
  const openedFiles = attachDocumentHost(workspace)
  if (openedFiles === 0) createMainWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
  })
})

app.on('before-quit', () => {
  perfRecorder?.stop()
  perfRecorder = null
  setIpcObserver(null)
  reminders.stop()
  host?.stop()
  host = null
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
