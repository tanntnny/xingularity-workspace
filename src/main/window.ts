import { app, BrowserWindow, ipcMain, shell, type IpcMainEvent } from 'electron'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { is } from '@electron-toolkit/utils'
import { createAppErrorEvent } from '../shared/appErrors'
import { IPC_CHANNELS } from '../shared/ipc'
import type { AppPrepareToCloseRequest, AppPrepareToCloseResponse } from '../shared/types'
import icon from '../../assets/logo.png?asset'
import { createWindowErrorPageHtml } from './windowErrorPage'
import { isDevelopmentSession } from './appProfile'
import { rendererStartupMark, startupDiagnosticsEnabled, startupMark } from './startupDiagnostics'

const windowQueries = new WeakMap<BrowserWindow, Record<string, string>>()

/** Loads the renderer; `query` picks what the window shows and is kept for reloads. */
export async function loadMainWindowApp(
  window: BrowserWindow,
  query?: Record<string, string>
): Promise<void> {
  if (query) windowQueries.set(window, query)
  const search = windowQueries.get(window) ?? {}
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    const url = new URL(process.env['ELECTRON_RENDERER_URL'])
    for (const [key, value] of Object.entries(search)) url.searchParams.set(key, value)
    await window.loadURL(url.toString())
    return
  }

  await window.loadFile(join(__dirname, '../renderer/index.html'), { query: search })
}

async function showWindowErrorPage(
  window: BrowserWindow,
  error: ReturnType<typeof createAppErrorEvent>
): Promise<void> {
  if (window.isDestroyed()) {
    return
  }

  const markup = createWindowErrorPageHtml(error)
  await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(markup)}`)
}

function isAppPrepareToCloseResponse(value: unknown): value is AppPrepareToCloseResponse {
  if (!value || typeof value !== 'object') {
    return false
  }

  const candidate = value as Record<string, unknown>
  return (
    typeof candidate.requestId === 'string' &&
    candidate.requestId.length > 0 &&
    typeof candidate.ok === 'boolean' &&
    (candidate.error === undefined || typeof candidate.error === 'string')
  )
}

export function requestRendererPrepareToClose(
  window: BrowserWindow
): Promise<AppPrepareToCloseResponse> {
  const request: AppPrepareToCloseRequest = { requestId: randomUUID() }

  return new Promise((resolve, reject) => {
    const cleanup = (): void => {
      ipcMain.removeListener(IPC_CHANNELS.appPrepareToCloseResponse, handleResponse)
      window.webContents.removeListener('destroyed', handleDestroyed)
    }

    const handleResponse = (event: IpcMainEvent, payload: unknown): void => {
      if (
        event.sender !== window.webContents ||
        !isAppPrepareToCloseResponse(payload) ||
        payload.requestId !== request.requestId
      ) {
        return
      }

      cleanup()
      resolve(payload)
    }

    const handleDestroyed = (): void => {
      cleanup()
      reject(new Error('The renderer closed before it could save pending changes'))
    }

    ipcMain.on(IPC_CHANNELS.appPrepareToCloseResponse, handleResponse)
    window.webContents.once('destroyed', handleDestroyed)

    try {
      window.webContents.send(IPC_CHANNELS.appPrepareToClose, request)
    } catch (error) {
      cleanup()
      reject(error)
    }
  })
}

let mainWindowRef: BrowserWindow | null = null

export function createMainWindow(): BrowserWindow {
  mainWindowRef = createMainWindowInstance()
  mainWindowRef.on('closed', () => {
    mainWindowRef = null
  })
  return mainWindowRef
}

/** Focuses the projects/tasks window, opening it if it is closed. */
export function showMainWindow(): BrowserWindow {
  if (mainWindowRef && !mainWindowRef.isDestroyed()) {
    if (mainWindowRef.isMinimized()) mainWindowRef.restore()
    mainWindowRef.show()
    mainWindowRef.focus()
    return mainWindowRef
  }
  return createMainWindow()
}

function createMainWindowInstance(): BrowserWindow {
  const isMac = process.platform === 'darwin'

  startupMark('window-create-start')
  const mainWindow = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 980,
    minHeight: 640,
    show: true,
    autoHideMenuBar: true,
    title: app.getName(),
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    ...(isMac ? { trafficLightPosition: { x: 16, y: 14 } } : {}),
    backgroundColor: isMac ? '#00000000' : '#f6f7f9',
    ...(isMac
      ? {
          transparent: true,
          vibrancy: 'sidebar' as const,
          visualEffectState: 'followWindow' as const
        }
      : {}),
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false
    }
  })

  startupMark('window-created')
  if (startupDiagnosticsEnabled) {
    mainWindow.webContents.on('console-message', (event) => rendererStartupMark(event.message))
  }

  let rendererReady = false
  let closeAllowed = false
  let pendingClose: Promise<void> | null = null

  if (isDevelopmentSession(app.isPackaged)) {
    mainWindow.on('page-title-updated', (event, title) => {
      event.preventDefault()
      mainWindow.setTitle(title.endsWith(' (Dev)') ? title : `${title} (Dev)`)
    })
  }

  const handleRendererReady = (event: IpcMainEvent): void => {
    if (event.sender === mainWindow.webContents) {
      rendererReady = true
      startupMark('renderer-ready')
    }
  }
  ipcMain.on(IPC_CHANNELS.appRendererReady, handleRendererReady)

  mainWindow.webContents.on('did-start-loading', () => {
    rendererReady = false
  })

  mainWindow.on('close', (event) => {
    if (closeAllowed || !rendererReady || mainWindow.webContents.isDestroyed()) {
      return
    }

    event.preventDefault()
    if (pendingClose) {
      return
    }

    pendingClose = requestRendererPrepareToClose(mainWindow)
      .then((response) => {
        if (!response.ok) {
          console.error(
            '[window] renderer rejected close request',
            response.error ?? 'unknown error'
          )
          return
        }

        closeAllowed = true
        mainWindow.close()
        // Markdown files opened from Finder keep their own windows open.
        const others = BrowserWindow.getAllWindows().filter(
          (window) => window !== mainWindow && !window.isDestroyed()
        )
        if (others.length === 0) app.quit()
      })
      .catch((error) => {
        console.error('[window] renderer close handshake failed', error)
      })
      .finally(() => {
        pendingClose = null
      })
  })

  mainWindow.on('closed', () => {
    ipcMain.removeListener(IPC_CHANNELS.appRendererReady, handleRendererReady)
    rendererReady = false
  })

  mainWindow.on('ready-to-show', () => {
    startupMark('window-ready-to-show')
    mainWindow.center()
    if (!mainWindow.isVisible()) {
      mainWindow.show()
    }
    mainWindow.focus()
  })

  mainWindow.webContents.on('did-finish-load', () => {
    startupMark('window-finished-load')
    mainWindow.center()
    if (!mainWindow.isVisible()) {
      mainWindow.show()
    }
    mainWindow.focus()
  })

  mainWindow.webContents.on(
    'did-fail-load',
    (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame) {
        return
      }

      console.error('Renderer failed to load', {
        errorCode,
        errorDescription,
        validatedURL
      })
      void showWindowErrorPage(
        mainWindow,
        createAppErrorEvent(
          'main',
          new Error(`Renderer failed to load: ${errorDescription} (${errorCode})`)
        )
      )
      mainWindow.center()
      if (!mainWindow.isVisible()) {
        mainWindow.show()
      }
      mainWindow.focus()
    }
  )

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    rendererReady = false
    console.error('[window] render-process-gone', details)
    void showWindowErrorPage(
      mainWindow,
      createAppErrorEvent(
        'main',
        new Error(
          `Renderer process exited: ${details.reason}${details.exitCode !== undefined ? ` (${details.exitCode})` : ''}`
        )
      )
    )
  })

  setTimeout(() => {
    if (!mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      mainWindow.center()
      mainWindow.show()
      mainWindow.focus()
    }
  }, 2000)

  mainWindow.webContents.on('before-input-event', (event, input) => {
    const isReloadKey = input.type === 'keyDown' && input.key.toLowerCase() === 'r'
    const isReloadShortcut = isReloadKey && (input.meta || input.control)
    const isF5 = input.type === 'keyDown' && input.key === 'F5'
    if (isReloadShortcut || isF5) {
      event.preventDefault()
    }
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    void shell.openExternal(details.url)
    return { action: 'deny' }
  })

  void loadMainWindowApp(
    mainWindow,
    startupDiagnosticsEnabled ? { startupDiagnostics: '1' } : undefined
  )

  return mainWindow
}
