import { BrowserWindow, dialog, shell } from 'electron'
import { z } from 'zod'
import { IPC_CHANNELS } from '../shared/ipc'
import { WORKSPACE_CHANNELS, type AppPreferencesUpdate } from '../shared/workspaceApi'
import { installAgentSkill } from './agentSkill'
import { handleIpc } from './errorReporting'
import { nativeMenuRequestSchema, popupNativeMenu } from './nativeMenu'
import { loadMainWindowApp } from './window'
import type { WorkspaceHost } from './workspaceHost'

const idSchema = z.string().min(1).max(512)
const preferencesSchema = z
  .object({
    isSidebarCollapsed: z.boolean(),
    favoriteProjectIds: z.array(z.string().max(200)).max(500),
    lastOpenedProjectId: z.string().max(200).nullable(),
    profile: z.object({ name: z.string().max(200) }).partial(),
    fontFamily: z.string().max(200),
    codeFontFamily: z.string().max(200),
    calendarWeeklyHourHeightPx: z.number().min(24).max(160),
    keyboardShortcuts: z.record(z.string(), z.unknown())
  })
  .partial()
  .strict()

function windowOf(event: Electron.IpcMainInvokeEvent): BrowserWindow | undefined {
  return BrowserWindow.fromWebContents(event.sender) ?? undefined
}

async function chooseFolder(
  window: BrowserWindow | undefined,
  title: string
): Promise<string | null> {
  const options: Electron.OpenDialogOptions = {
    title,
    properties: ['openDirectory', 'createDirectory']
  }
  const result = window
    ? await dialog.showOpenDialog(window, options)
    : await dialog.showOpenDialog(options)
  return result.canceled ? null : (result.filePaths[0] ?? null)
}

export function registerWorkspaceIpc(host: WorkspaceHost): void {
  handleIpc(WORKSPACE_CHANNELS.snapshot, () => host.snapshot())
  handleIpc(WORKSPACE_CHANNELS.execute, (_event, operation: unknown, input: unknown) =>
    host.execute(idSchema.parse(operation), input)
  )
  handleIpc(WORKSPACE_CHANNELS.search, (_event, query: unknown) =>
    host.search(z.string().min(1).max(200).parse(query))
  )

  handleIpc(WORKSPACE_CHANNELS.preferencesGet, () => host.getPreferences())
  handleIpc(WORKSPACE_CHANNELS.preferencesUpdate, (_event, patch: unknown) =>
    host.updatePreferences(preferencesSchema.parse(patch) as AppPreferencesUpdate)
  )

  handleIpc(WORKSPACE_CHANNELS.resourceOpen, (_event, id: unknown) =>
    host.openResource(idSchema.parse(id))
  )
  handleIpc(WORKSPACE_CHANNELS.resourceReveal, (_event, id: unknown) =>
    host.revealResource(idSchema.parse(id))
  )
  handleIpc(WORKSPACE_CHANNELS.resourcePreview, (_event, id: unknown) =>
    host.previewResource(idSchema.parse(id))
  )
  handleIpc(WORKSPACE_CHANNELS.resourceRefresh, (_event, id: unknown) =>
    host.refreshResource(idSchema.parse(id))
  )
  handleIpc(WORKSPACE_CHANNELS.resourceChoose, async (event, target: unknown) => {
    const kind = z.enum(['file', 'folder']).parse(target)
    const window = windowOf(event)
    if (kind === 'folder') return chooseFolder(window, 'Choose a folder')
    const options: Electron.OpenDialogOptions = { title: 'Choose a file', properties: ['openFile'] }
    const result = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options)
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })

  handleIpc(WORKSPACE_CHANNELS.storeInfo, () => host.info())
  handleIpc(WORKSPACE_CHANNELS.storeExport, async (event) => {
    const directory = await chooseFolder(windowOf(event), 'Export projects and tasks to a folder')
    return directory ? host.exportTo(directory) : null
  })
  handleIpc(WORKSPACE_CHANNELS.storeBackup, async (event) => {
    const window = windowOf(event)
    const options: Electron.SaveDialogOptions = {
      title: 'Back up the workspace database',
      defaultPath: `workspace-${new Date().toISOString().slice(0, 10)}.db`,
      filters: [{ name: 'Workspace database', extensions: ['db'] }]
    }
    const result = window
      ? await dialog.showSaveDialog(window, options)
      : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return null
    host.backupTo(result.filePath)
    return { path: result.filePath }
  })
  handleIpc(WORKSPACE_CHANNELS.storeImportVault, async (event, options: unknown) => {
    const parsed = z
      .object({ dryRun: z.boolean(), force: z.boolean(), source: z.string().min(1).max(4096) })
      .partial()
      .parse(options ?? {})
    const source =
      parsed.source ?? (await chooseFolder(windowOf(event), 'Choose the previous vault folder'))
    return source ? host.importVault(source, { dryRun: parsed.dryRun, force: parsed.force }) : null
  })

  handleIpc(WORKSPACE_CHANNELS.agentConnection, () => host.agentConnection())
  handleIpc(WORKSPACE_CHANNELS.agentInstallSkill, async (event) => {
    const destination = await chooseFolder(windowOf(event), 'Choose the agent skills folder')
    return destination ? installAgentSkill(destination) : null
  })

  // Window chrome and OS hand-offs shared with every screen.
  handleIpc(IPC_CHANNELS.uiShowNativeMenu, async (event, request: unknown) => {
    const window = windowOf(event)
    return window ? popupNativeMenu(window, nativeMenuRequestSchema.parse(request)) : null
  })
  handleIpc(IPC_CHANNELS.uiReloadApp, async (event) => {
    const window = windowOf(event)
    if (window) await loadMainWindowApp(window)
  })
  handleIpc(IPC_CHANNELS.desktopOpenExternal, async (_event, url: unknown) => {
    const parsed = new URL(z.string().url().parse(url))
    if (!['http:', 'https:', 'mailto:'].includes(parsed.protocol)) {
      throw new Error(`Refusing to open a ${parsed.protocol} link`)
    }
    await shell.openExternal(parsed.href)
  })
}
