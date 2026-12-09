import { BrowserWindow, dialog, shell } from 'electron'
import { z } from 'zod'
import { CoreError } from '../core/errors'
import { IPC_CHANNELS } from '../shared/ipc'
import { WORKSPACE_CHANNELS, type AppPreferencesUpdate } from '../shared/workspaceApi'
import { installAgentSkill } from './agentSkill'
import { AgentSessionClient } from './agentSessionClient'
import { findAgentShare, listAgentShares } from './agentShares'
import { noteFileMoved, openDocumentRef } from './documentWindows'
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
  const session = new AgentSessionClient()
  const sessionRequest = async <T>(action: () => T | Promise<T>): Promise<T> => {
    try {
      return await action()
    } catch (error) {
      throw new CoreError(
        'operational-error',
        error instanceof z.ZodError
          ? 'Invalid Agent session request.'
          : error instanceof Error
            ? error.message
            : 'Agent session request failed.'
      )
    }
  }
  handleIpc(WORKSPACE_CHANNELS.agentShares, () => listAgentShares())
  handleIpc(WORKSPACE_CHANNELS.agentAttach, (_event, threadId: unknown) =>
    sessionRequest(() => {
      const share = findAgentShare(z.string().min(1).max(256).parse(threadId))
      if (!share)
        throw new Error('Agent is not sharing this conversation. Share it in Agent first.')
      session.connect(JSON.stringify(share.grant))
      return {
        threadId: share.threadId,
        title: share.title,
        sharedAt: share.sharedAt,
        live: share.live
      }
    })
  )
  handleIpc(WORKSPACE_CHANNELS.agentSessionDisconnect, () => session.disconnect())
  handleIpc(WORKSPACE_CHANNELS.agentSessionCall, (_event, method: unknown, params: unknown) =>
    sessionRequest(() =>
      session.call(
        z
          .enum([
            'snapshot',
            'events',
            'pending',
            'send',
            'interrupt',
            'approve',
            'answer',
            'answers'
          ])
          .parse(method),
        z.record(z.string(), z.unknown()).parse(params ?? {})
      )
    )
  )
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

  const folderIdSchema = idSchema
  const relPathSchema = z.string().min(1).max(2000)
  const kindSchema = z.enum(['note', 'drawing', 'folder'])
  handleIpc(WORKSPACE_CHANNELS.filesTree, (_event, folderId: unknown) =>
    host.fileTree(folderIdSchema.parse(folderId))
  )
  handleIpc(WORKSPACE_CHANNELS.filesRead, (_event, folderId: unknown, relPath: unknown) =>
    host.readFile(folderIdSchema.parse(folderId), relPathSchema.parse(relPath))
  )
  handleIpc(WORKSPACE_CHANNELS.filesWrite, (_event, input: unknown) =>
    host.writeFile(
      z
        .object({
          folderId: folderIdSchema,
          relPath: relPathSchema,
          content: z.string().max(5 * 1024 * 1024),
          expectedRevision: z.string().max(200).optional()
        })
        .strict()
        .parse(input)
    )
  )
  handleIpc(WORKSPACE_CHANNELS.filesCreate, (_event, input: unknown) =>
    host.createFile(
      z
        .object({
          folderId: folderIdSchema,
          relPath: relPathSchema,
          kind: kindSchema,
          content: z
            .string()
            .max(5 * 1024 * 1024)
            .optional()
        })
        .strict()
        .parse(input)
    )
  )
  handleIpc(WORKSPACE_CHANNELS.filesCreateUntitled, (_event, input: unknown) =>
    host.createUntitled(
      z
        .object({
          folderId: folderIdSchema,
          dir: z.string().max(2000),
          kind: kindSchema,
          baseName: z.string().max(200).optional()
        })
        .strict()
        .parse(input)
    )
  )
  handleIpc(WORKSPACE_CHANNELS.filesMove, (_event, input: unknown) => {
    const parsed = z
      .object({
        folderId: folderIdSchema,
        relPath: relPathSchema,
        toFolderId: folderIdSchema.optional(),
        toRelPath: relPathSchema
      })
      .strict()
      .parse(input)
    const result = host.moveFile(parsed)
    noteFileMoved(
      { folderId: parsed.folderId, relPath: parsed.relPath },
      { folderId: parsed.toFolderId ?? parsed.folderId, relPath: parsed.toRelPath }
    )
    return result
  })
  handleIpc(WORKSPACE_CHANNELS.filesDelete, (_event, ref: unknown) =>
    host.deleteFile(
      z.object({ folderId: folderIdSchema, relPath: relPathSchema }).strict().parse(ref)
    )
  )
  handleIpc(WORKSPACE_CHANNELS.filesAttach, (_event, input: unknown) =>
    host.saveAttachment(
      z
        .object({
          folderId: folderIdSchema,
          noteRelPath: relPathSchema,
          data: z.instanceof(Uint8Array).optional(),
          sourcePath: z.string().min(1).max(4096).optional(),
          extension: z.string().max(20).optional()
        })
        .strict()
        .parse(input)
    )
  )
  handleIpc(WORKSPACE_CHANNELS.filesNotes, (_event, folderId: unknown) =>
    host.notes(folderIdSchema.optional().parse(folderId ?? undefined))
  )
  handleIpc(WORKSPACE_CHANNELS.filesBacklinks, (_event, folderId: unknown, relPath: unknown) =>
    host.backlinks(folderIdSchema.parse(folderId), relPathSchema.parse(relPath))
  )
  handleIpc(WORKSPACE_CHANNELS.filesReveal, (_event, folderId: unknown, relPath: unknown) =>
    host.revealFile(
      folderIdSchema.parse(folderId),
      relPathSchema.optional().parse(relPath ?? undefined)
    )
  )
  handleIpc(WORKSPACE_CHANNELS.filesOpenExternal, (_event, folderId: unknown, relPath: unknown) =>
    host.openFileExternally(folderIdSchema.parse(folderId), relPathSchema.parse(relPath))
  )
  handleIpc(WORKSPACE_CHANNELS.filesOpenDocument, (_event, ref: unknown) =>
    openDocumentRef(
      z.object({ folderId: folderIdSchema, relPath: relPathSchema }).strict().parse(ref)
    )
  )
  handleIpc(WORKSPACE_CHANNELS.filesChooseFolder, (event) =>
    chooseFolder(windowOf(event), 'Add a folder to the Workspace')
  )

  handleIpc(WORKSPACE_CHANNELS.syncStatus, () => host.syncStatus())
  handleIpc(WORKSPACE_CHANNELS.syncConfigure, (_event, input: unknown) => {
    const parsed = z
      .object({
        mode: z.enum(['none', 'folder', 'server']).optional(),
        folderPath: z.string().min(1).max(4096).nullable().optional(),
        serverUrl: z.string().url().max(2048).nullable().optional(),
        authToken: z.string().min(1).max(512).optional(),
        vaultKeyHex: z
          .string()
          .regex(/^[a-f0-9]{64}$/i)
          .optional()
      })
      .strict()
      .parse(input)
    return host.syncConfigure(parsed)
  })
  handleIpc(WORKSPACE_CHANNELS.syncSetFolderMode, (_event, folderId: unknown, mode: unknown) =>
    host.syncSetFolderMode(
      folderIdSchema.parse(folderId),
      z.enum(['managed', 'external']).parse(mode)
    )
  )
  handleIpc(WORKSPACE_CHANNELS.syncNow, () => host.syncNow())
  handleIpc(WORKSPACE_CHANNELS.syncChooseFolder, (event) =>
    chooseFolder(windowOf(event), 'Choose an encrypted sync folder for Workspace')
  )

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
