import path from 'node:path'
import { app, BrowserWindow, dialog, shell } from 'electron'
import { isNotePath, isOpenedFolderId, type WorkspaceFileRef } from '../shared/workspaceFiles'
import { isDevelopmentSession } from './appProfile'
import { loadMainWindowApp, requestRendererPrepareToClose } from './window'
import type { WorkspaceHost } from './workspaceHost'

/** Renderer query keys that make a window show one markdown file. */
const DOCUMENT_QUERY = { folderId: 'document', relPath: 'path' } as const

const windows = new Map<BrowserWindow, WorkspaceFileRef>()
const pending: string[] = []
let host: WorkspaceHost | null = null

/** Markdown file paths in a command line (Windows, Linux, `second-instance`, dev runs). */
export function markdownPathsFromArgv(argv: readonly string[], cwd = process.cwd()): string[] {
  return argv
    .slice(1)
    .filter((arg) => !arg.startsWith('-') && isNotePath(arg))
    .map((arg) => path.resolve(cwd, arg))
}

export function hasDocumentWindows(): boolean {
  return windows.size > 0
}

/** Opens files queued before the store was ready. Returns how many windows were opened. */
export function attachDocumentHost(workspace: WorkspaceHost): number {
  host = workspace
  const queued = pending.splice(0)
  for (const file of queued) openMarkdownFile(file)
  return queued.length
}

/** Opens a markdown file from anywhere on disk in its own editor window. */
export function openMarkdownFile(absolutePath: string): void {
  if (!host) {
    pending.push(absolutePath)
    return
  }
  let ref: WorkspaceFileRef
  try {
    ref = host.openFile(absolutePath)
  } catch (error) {
    dialog.showErrorBox(
      'The file could not be opened',
      error instanceof Error ? error.message : String(error)
    )
    return
  }
  openDocumentRef(ref)
}

/** Opens (or focuses) the editor window for a file the store already knows. */
export function openDocumentRef(ref: WorkspaceFileRef): void {
  const workspace = host
  if (!workspace) return
  if (!isNotePath(ref.relPath))
    throw new Error(`Only .md notes open in their own window: ${ref.relPath}`)
  const absolute = workspace.core.files.resolve(ref.folderId, ref.relPath)
  for (const [window, current] of windows) {
    if (window.isDestroyed()) continue
    if (workspace.core.files.resolve(current.folderId, current.relPath) === absolute) {
      if (window.isMinimized()) window.restore()
      window.show()
      window.focus()
      return
    }
  }
  createDocumentWindow(workspace, ref, absolute)
  app.addRecentDocument(absolute)
}

/** Keeps document windows pointed at a file after it is renamed or moved. */
export function noteFileMoved(from: WorkspaceFileRef, to: WorkspaceFileRef): void {
  for (const [window, current] of windows) {
    if (current.folderId !== from.folderId || current.relPath !== from.relPath) continue
    windows.set(window, to)
    if (host && process.platform === 'darwin') {
      window.setRepresentedFilename(host.core.files.resolve(to.folderId, to.relPath))
    }
  }
}

function createDocumentWindow(
  workspace: WorkspaceHost,
  ref: WorkspaceFileRef,
  absolute: string
): BrowserWindow {
  const isMac = process.platform === 'darwin'
  const window = new BrowserWindow({
    width: 820,
    height: 900,
    minWidth: 480,
    minHeight: 400,
    show: false,
    autoHideMenuBar: true,
    title: path.basename(absolute),
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    ...(isMac ? { trafficLightPosition: { x: 16, y: 24 } } : {}),
    backgroundColor: '#f6f7f9',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false
    }
  })
  windows.set(window, ref)
  if (isMac) window.setRepresentedFilename(absolute)
  if (isDevelopmentSession(app.isPackaged)) {
    window.on('page-title-updated', (event, title) => {
      event.preventDefault()
      window.setTitle(title.endsWith(' (Dev)') ? title : `${title} (Dev)`)
    })
  }

  // Let the editor save what is pending before the window goes away.
  let closeAllowed = false
  let pendingClose = false
  window.on('close', (event) => {
    if (closeAllowed || window.webContents.isDestroyed()) return
    event.preventDefault()
    if (pendingClose) return
    pendingClose = true
    const timeout = new Promise<void>((resolve) => setTimeout(resolve, 3000))
    void Promise.race([requestRendererPrepareToClose(window).then(() => undefined), timeout])
      .catch((error) => console.error('[document] close handshake failed', error))
      .finally(() => {
        closeAllowed = true
        if (!window.isDestroyed()) window.close()
      })
  })

  window.on('closed', () => {
    const closed = windows.get(window)
    windows.delete(window)
    if (!closed || !isOpenedFolderId(closed.folderId)) return
    const stillOpen = [...windows.values()].some((other) => other.folderId === closed.folderId)
    if (!stillOpen) workspace.releaseOpenedFolder(closed.folderId)
  })

  window.once('ready-to-show', () => {
    window.show()
    window.focus()
  })

  window.webContents.setWindowOpenHandler((details) => {
    void shell.openExternal(details.url)
    return { action: 'deny' }
  })

  void loadMainWindowApp(window, {
    [DOCUMENT_QUERY.folderId]: ref.folderId,
    [DOCUMENT_QUERY.relPath]: ref.relPath
  })
  return window
}
