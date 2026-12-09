import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { safeStorage, shell } from 'electron'
import {
  WorkspaceCore,
  WorkspaceFolderTransport,
  WorkspaceServerTransport,
  WorkspaceSyncService,
  generateWorkspaceVaultKey,
  type Actor,
  type FileOutcome,
  type FolderSyncMode
} from '../core'
import { asyncWorkspaceTree } from '../core/files/asyncTree'
import { schemaVersion } from '../core/db'
import { exportWorkspace } from '../core/export'
import { storeHomeForUserData } from '../core/home'
import { importLegacyVault } from '../import/legacyVault'
import type { ResourcePreview, ResourceRef } from '../shared/types'
import type {
  WorkspaceFileChange,
  WorkspaceFileContent,
  WorkspaceFileNode,
  WorkspaceFileRef,
  WorkspaceNoteSummary
} from '../shared/workspaceFiles'
import { isOpenedFolderId } from '../shared/workspaceFiles'
import { FolderWatcher } from './folderWatcher'
import { startupDiagnosticsEnabled, startupScan } from './startupDiagnostics'
import type {
  AgentConnectionInfo,
  AppPreferences,
  AppPreferencesUpdate,
  ImportSummary,
  SearchHit,
  StoreInfo,
  WorkspaceChangeOrigin,
  WorkspaceFilesEvent,
  WorkspaceSnapshot,
  WorkspaceSyncOutcome,
  WorkspaceSyncStatus
} from '../shared/workspaceApi'

const PREFERENCES_KEY = 'preferences'
const LEGACY_DECISION_KEY = 'legacyImportDecision'
const POLL_INTERVAL_MS = 1000
/** Quiet time before a re-index that was asked for during a run, so a build does not chain walks. */
const REINDEX_FOLLOW_UP_MS = 1000
const PREVIEW_LIMIT_BYTES = 64 * 1024

const DEFAULT_PREFERENCES: AppPreferences = {
  isSidebarCollapsed: false,
  favoriteProjectIds: [],
  lastOpenedProjectId: null,
  profile: { name: '' },
  fontFamily: '',
  codeFontFamily: '',
  calendarWeeklyHourHeightPx: 48,
  keyboardShortcuts: {}
}

export interface WorkspaceHostOptions {
  userDataPath: string
  /** Folder that contains bin/ (app path in development, app.asar.unpacked when packaged). */
  launcherRoot: string
}

type ChangeListener = (origin: WorkspaceChangeOrigin) => void
type FilesListener = (event: WorkspaceFilesEvent) => void

/**
 * Owns the single connection to the store inside Electron main. Every UI write goes through
 * here; writes from other processes (the CLI, an agent over MCP) are noticed by polling the
 * database's data_version, so no file watchers are involved.
 */
export class WorkspaceHost {
  readonly core: WorkspaceCore
  readonly home: string
  private readonly listeners = new Set<ChangeListener>()
  private readonly fileListeners = new Set<FilesListener>()
  private readonly watcher = new FolderWatcher((change) => this.handleExternalFileChange(change))
  /** Session-only folders of files opened from outside the Workspace folders. */
  private readonly openedFolderIds = new Set<string>()
  private lastDataVersion: number
  private revision = 0
  private timer: NodeJS.Timeout | null = null
  /** Folders with a background index run in progress. */
  private readonly indexing = new Set<string>()
  private readonly reindexRequested = new Set<string>()
  private readonly reindexTimers = new Map<string, NodeJS.Timeout>()
  private readonly pendingTrees = new Map<string, Promise<WorkspaceFileNode[]>>()
  private stopped = false

  constructor(private readonly options: WorkspaceHostOptions) {
    this.home = storeHomeForUserData(options.userDataPath)
    this.core = WorkspaceCore.open({
      home: this.home,
      actor: 'app',
      files: { onWrite: (absolutePath) => this.watcher.expectWrite(absolutePath) }
    })
    this.lastDataVersion = this.core.store.dataVersion()
  }

  start(): void {
    this.timer = setInterval(() => this.pollExternalChanges(), POLL_INTERVAL_MS)
    this.timer.unref()
    this.core.reconcileRecurrences()
    this.syncFolderWatchers()
    // Catch up with edits made while the app was closed, after the window has had a chance to open.
    setTimeout(() => this.reindexInBackground(), 500).unref()
  }

  stop(): void {
    this.stopped = true
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    for (const timer of this.reindexTimers.values()) clearTimeout(timer)
    this.reindexTimers.clear()
    this.watcher.close()
    this.core.close()
  }

  onFilesChanged(listener: FilesListener): () => void {
    this.fileListeners.add(listener)
    return () => this.fileListeners.delete(listener)
  }

  private emitFiles(event: WorkspaceFilesEvent): void {
    for (const listener of this.fileListeners) listener(event)
  }

  private syncFolderWatchers(): void {
    const opened = [...this.openedFolderIds].flatMap((id) => {
      const root = this.core.files.openedRoot(id)
      return root ? [{ id, path: root, recursive: false }] : []
    })
    this.watcher.sync([
      ...this.core.files
        .listFolders()
        .filter((folder) => folder.available && folder.path)
        .map((folder) => ({ id: folder.id, path: folder.path as string })),
      ...opened
    ])
  }

  /** Opens a markdown file anywhere on disk and watches it for outside edits. */
  openFile(absolutePath: string): WorkspaceFileRef {
    const ref = this.core.files.openFile(absolutePath)
    if (isOpenedFolderId(ref.folderId) && !this.openedFolderIds.has(ref.folderId)) {
      this.openedFolderIds.add(ref.folderId)
      this.syncFolderWatchers()
    }
    return ref
  }

  /** Stops watching and forgets a session-only folder once no window uses it. */
  releaseOpenedFolder(folderId: string): void {
    if (!this.openedFolderIds.delete(folderId)) return
    this.core.files.closeOpened(folderId)
    this.syncFolderWatchers()
  }

  /**
   * Catches the note index up with disk in the background. A folder of thousands of notes takes
   * long enough to freeze the window when indexed in one go, so it runs in batches and the open
   * page reloads its tree and notes once the index settles.
   */
  private reindexInBackground(folderId?: string): void {
    const folders = folderId
      ? [folderId]
      : this.core.files
          .listFolders()
          .filter((folder) => folder.available)
          .map((folder) => folder.id)
    for (const id of folders) void this.indexFolderInBackground(id)
  }

  private async indexFolderInBackground(folderId: string): Promise<void> {
    // A follow-up run is already waiting; it covers this request too.
    if (this.reindexTimers.has(folderId)) return
    if (this.indexing.has(folderId)) {
      this.reindexRequested.add(folderId)
      return
    }
    this.indexing.add(folderId)
    const started = performance.now()
    try {
      const { indexed, removed } = await this.core.files.indexFolderInBatches(folderId, {
        shouldStop: () => this.stopped
      })
      startupScan('index', performance.now() - started, indexed + removed)
      if (indexed || removed)
        this.emitFiles({ folderId, relPath: '', type: 'addDir', origin: 'app' })
    } catch (error) {
      if (!(error instanceof Error && /not found|unavailable/i.test(error.message))) {
        console.error('[workspace] note index failed', error)
      }
    } finally {
      this.indexing.delete(folderId)
      if (this.reindexRequested.delete(folderId) && !this.stopped) {
        const timer = setTimeout(() => {
          this.reindexTimers.delete(folderId)
          void this.indexFolderInBackground(folderId)
        }, REINDEX_FOLLOW_UP_MS)
        timer.unref()
        this.reindexTimers.set(folderId, timer)
      }
    }
  }

  private handleExternalFileChange(change: WorkspaceFileChange): void {
    try {
      if (change.type === 'addDir') this.reindexInBackground(change.folderId)
      else this.core.files.indexPath(change.folderId, change.relPath)
    } catch (error) {
      if (!(error instanceof Error && /not found|unavailable/i.test(error.message))) {
        console.error('[workspace] note index update failed', error)
      }
    }
    this.emitFiles({ ...change, origin: 'external' })
  }

  onChanged(listener: ChangeListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private emit(origin: WorkspaceChangeOrigin): void {
    this.revision += 1
    for (const listener of this.listeners) listener(origin)
  }

  private pollExternalChanges(): void {
    try {
      const version = this.core.store.dataVersion()
      if (version === this.lastDataVersion) return
      this.lastDataVersion = version
      this.syncFolderWatchers()
      this.emit('external')
    } catch (error) {
      console.error('[workspace] change poll failed', error)
    }
  }

  // ---- reads and writes ------------------------------------------------------------------

  snapshot(): WorkspaceSnapshot {
    const { store } = this.core
    return {
      storeId: store.storeId,
      revision: this.revision,
      projects: store.listProjects(),
      tasks: store.listTasks(),
      resources: store.listResources(),
      relations: store.listRelations(),
      views: store.listViews(),
      folders: this.core.files.listFolders()
    }
  }

  execute(operation: string, input: unknown, actor: Actor = 'app'): unknown {
    const outcome = this.core.execute(operation, input, actor)
    if (operation.startsWith('folder.')) {
      this.syncFolderWatchers()
      const folderId = (outcome.result as { id?: string } | null)?.id
      if (folderId && (operation === 'folder.add' || operation === 'folder.relocate')) {
        this.reindexInBackground(folderId)
      }
    }
    if (outcome.changes.length) this.emit('app')
    return outcome.result
  }

  // ---- workspace folders and files ---------------------------------------------------------

  fileTree(folderId: string): Promise<WorkspaceFileNode[]> {
    const pending = this.pendingTrees.get(folderId)
    if (pending) return pending
    const root = this.core.files.root(folderId)
    const started = performance.now()
    const request = asyncWorkspaceTree(root)
      .then((tree) => {
        if (this.stopped || this.core.files.root(folderId) !== root) {
          throw new Error('Folder is no longer available')
        }
        if (startupDiagnosticsEnabled) {
          const countNodes = (nodes: WorkspaceFileNode[]): number =>
            nodes.reduce((total, node) => total + 1 + countNodes(node.children ?? []), 0)
          startupScan('tree', performance.now() - started, countNodes(tree))
        }
        return tree
      })
      .finally(() => this.pendingTrees.delete(folderId))
    this.pendingTrees.set(folderId, request)
    return request
  }

  readFile(folderId: string, relPath: string): WorkspaceFileContent {
    return this.core.files.read(folderId, relPath)
  }

  notes(folderId?: string): WorkspaceNoteSummary[] {
    return this.core.files.notes(folderId)
  }

  backlinks(folderId: string, relPath: string): WorkspaceNoteSummary[] {
    return this.core.files.backlinks(folderId, relPath)
  }

  private announce(outcome: FileOutcome, events: WorkspaceFileChange[]): unknown {
    for (const event of events) this.emitFiles({ ...event, origin: 'app' })
    return outcome.result
  }

  writeFile(input: {
    folderId: string
    relPath: string
    content: string
    expectedRevision?: string
  }): unknown {
    const outcome = this.core.files.write(input, 'app')
    return this.announce(outcome, [
      { folderId: input.folderId, relPath: input.relPath, type: 'change' }
    ])
  }

  createFile(input: {
    folderId: string
    relPath: string
    kind: 'note' | 'drawing' | 'folder'
    content?: string
  }): unknown {
    const outcome = this.core.files.create(input, 'app')
    const created = outcome.result as WorkspaceFileRef
    return this.announce(outcome, [
      { ...created, type: input.kind === 'folder' ? 'addDir' : 'add' }
    ])
  }

  /** Creates `<dir>/<baseName>` or the next free `<baseName> N`. */
  createUntitled(input: {
    folderId: string
    dir: string
    kind: 'note' | 'drawing' | 'folder'
    baseName?: string
  }): unknown {
    const fallback = input.kind === 'folder' ? 'New Folder' : 'Untitled'
    const relPath = this.core.files.availablePath(
      input.folderId,
      input.dir,
      input.baseName?.trim() || fallback,
      input.kind
    )
    return this.createFile({ folderId: input.folderId, relPath, kind: input.kind })
  }

  moveFile(input: {
    folderId: string
    relPath: string
    toFolderId?: string
    toRelPath: string
  }): unknown {
    const outcome = this.core.files.move(input, 'app')
    return this.announce(outcome, [
      { folderId: input.folderId, relPath: input.relPath, type: 'unlink' },
      { folderId: input.toFolderId ?? input.folderId, relPath: input.toRelPath, type: 'add' }
    ])
  }

  /** Moves a file or folder to the system trash. */
  async deleteFile(input: WorkspaceFileRef): Promise<unknown> {
    const absolute = this.core.files.resolve(input.folderId, input.relPath)
    this.watcher.expectWrite(absolute)
    await shell.trashItem(absolute)
    const outcome = this.core.files.markDeleted(input.folderId, input.relPath, 'app')
    return this.announce(outcome, [{ ...input, type: 'unlink' }])
  }

  saveAttachment(input: {
    folderId: string
    noteRelPath: string
    data?: Uint8Array
    sourcePath?: string
    extension?: string
  }): { relPath: string; markdownPath: string } {
    const saved = this.core.files.saveAttachment(input)
    return { relPath: saved.relPath, markdownPath: saved.markdownPath }
  }

  revealFile(folderId: string, relPath?: string): void {
    const target = relPath
      ? this.core.files.resolve(folderId, relPath)
      : this.core.files.root(folderId)
    shell.showItemInFolder(target)
  }

  async openFileExternally(folderId: string, relPath: string): Promise<void> {
    const error = await shell.openPath(this.core.files.resolve(folderId, relPath))
    if (error) throw new Error(error)
  }

  search(query: string): SearchHit[] {
    return this.core.store.search(query, 30)
  }

  // ---- preferences -------------------------------------------------------------------------

  getPreferences(): AppPreferences {
    const stored = this.core.store.getSetting<Partial<AppPreferences>>(PREFERENCES_KEY) ?? {}
    return {
      ...DEFAULT_PREFERENCES,
      ...stored,
      profile: { ...DEFAULT_PREFERENCES.profile, ...stored.profile }
    }
  }

  updatePreferences(patch: AppPreferencesUpdate): AppPreferences {
    const current = this.getPreferences()
    const next: AppPreferences = {
      ...current,
      ...patch,
      profile: { ...current.profile, ...patch.profile }
    }
    this.core.store.setSetting(PREFERENCES_KEY, next)
    return next
  }

  // ---- resources that live outside the store ------------------------------------------------

  private localPath(resource: ResourceRef): string | null {
    const locator = this.core.store.getLocator(resource.id)
    if (locator?.path) return locator.path
    if (resource.canonicalUri.startsWith('file:')) {
      try {
        return fileURLToPath(resource.canonicalUri)
      } catch {
        return null
      }
    }
    return null
  }

  async openResource(resourceId: string): Promise<void> {
    const resource = this.core.store.getResource(resourceId)
    const local = this.localPath(resource)
    if (local) {
      const error = await shell.openPath(local)
      if (error) throw new Error(error)
      return
    }
    if (/^https?:\/\//i.test(resource.canonicalUri)) {
      await shell.openExternal(resource.canonicalUri)
      return
    }
    throw new Error('This resource has nothing to open.')
  }

  revealResource(resourceId: string): void {
    const local = this.localPath(this.core.store.getResource(resourceId))
    if (!local) throw new Error('Only local files and folders can be shown in the file manager.')
    shell.showItemInFolder(local)
  }

  async previewResource(resourceId: string): Promise<ResourcePreview> {
    const resource = this.core.store.getResource(resourceId)
    const base: ResourcePreview = { resourceId, kind: resource.kind, truncated: false }
    const local = this.localPath(resource)
    if (!local) return base
    try {
      const stats = await fs.promises.stat(local)
      const preview: ResourcePreview = {
        ...base,
        sizeBytes: stats.size,
        modifiedAt: stats.mtime.toISOString()
      }
      if (!stats.isFile() || stats.size > 5 * 1024 * 1024) return preview
      const handle = await fs.promises.open(local, 'r')
      try {
        const buffer = Buffer.alloc(Math.min(stats.size, PREVIEW_LIMIT_BYTES))
        await handle.read(buffer, 0, buffer.length, 0)
        if (buffer.includes(0)) return preview // binary
        return {
          ...preview,
          text: buffer.toString('utf8'),
          truncated: stats.size > PREVIEW_LIMIT_BYTES
        }
      } finally {
        await handle.close()
      }
    } catch (error) {
      return { ...base, error: error instanceof Error ? error.message : String(error) }
    }
  }

  /** Re-checks a local resource on disk and records its current state and location. */
  async refreshResource(resourceId: string): Promise<ResourceRef> {
    const { store } = this.core
    const resource = store.getResource(resourceId)
    const local = this.localPath(resource)
    if (!local) return resource
    const now = new Date().toISOString()
    let next: ResourceRef
    try {
      const stats = await fs.promises.stat(local)
      next = {
        ...resource,
        kind: stats.isDirectory() ? 'local-folder' : 'local-file',
        state: 'available',
        lastSeenAt: now,
        sourceModifiedAt: stats.mtime.toISOString(),
        metadata: { ...resource.metadata, sizeBytes: stats.size, isDirectory: stats.isDirectory() },
        updatedAt: now
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      next = {
        ...resource,
        state: code === 'EACCES' || code === 'EPERM' ? 'permission-denied' : 'missing',
        lastSeenAt: now,
        updatedAt: now
      }
    }
    store.transact(() => {
      store.putResource(next)
      store.putLocator({
        resourceId,
        deviceId: store.deviceId,
        provider: 'filesystem',
        path: local,
        observedName: path.basename(local),
        observedParent: path.dirname(local),
        updatedAt: now
      })
    }, 'app')
    this.emit('app')
    return store.getResource(resourceId)
  }

  fileUrl(absolutePath: string): string {
    return pathToFileURL(absolutePath).href
  }

  // ---- store management -----------------------------------------------------------------------

  /** A vault chosen in an earlier version, remembered in the old global settings file. */
  private findLegacyVaultCandidate(): string | null {
    try {
      const raw = fs.readFileSync(path.join(this.options.userDataPath, 'settings.json'), 'utf8')
      const candidate = (JSON.parse(raw) as { lastVaultPath?: unknown }).lastVaultPath
      if (typeof candidate === 'string' && fs.statSync(candidate).isDirectory()) return candidate
    } catch {
      // No earlier settings: nothing to offer.
    }
    return null
  }

  info(): StoreInfo {
    const decision = this.core.store.getMeta(LEGACY_DECISION_KEY)
    return {
      storeId: this.core.store.storeId,
      home: this.home,
      databasePath: path.join(this.home, 'workspace.db'),
      schemaVersion: schemaVersion(this.core.store.database),
      legacyVaultCandidate: decision ? null : this.findLegacyVaultCandidate(),
      importedLegacyVault: decision === 'imported'
    }
  }

  dismissLegacyVault(): void {
    this.core.store.setMeta(LEGACY_DECISION_KEY, 'dismissed')
  }

  async importVault(
    source: string,
    options: { dryRun?: boolean; force?: boolean } = {}
  ): Promise<ImportSummary> {
    const report = await importLegacyVault(this.core, source, options)
    if (!options.dryRun) {
      this.core.store.setMeta(LEGACY_DECISION_KEY, 'imported')
      this.core.reconcileRecurrences()
      this.emit('app')
    }
    return {
      source: report.source,
      dryRun: report.dryRun,
      imported: report.imported,
      skipped: report.skipped,
      convertedNotebookResources: report.convertedNotebookResources,
      warnings: report.warnings
    }
  }

  exportTo(directory: string): { directory: string; files: string[] } {
    return exportWorkspace(this.core, directory)
  }

  backupTo(file: string): void {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    this.core.store.backupTo(file)
  }

  agentConnection(): AgentConnectionInfo {
    const launcherPath = path.join(this.options.launcherRoot, 'bin', 'xworkspace')
    const storeArgs = ['--expected-store-id', this.core.store.storeId]
    return {
      storeId: this.core.store.storeId,
      launcherPath,
      cliName: 'xworkspace',
      mcp: { command: launcherPath, args: ['mcp', ...storeArgs] },
      mcpWithWrites: { command: launcherPath, args: ['mcp', '--allow-writes', ...storeArgs] },
      recentActivity: this.core.store.recentChanges(30, ['cli', 'mcp', 'import'])
    }
  }

  // ---- cross-device E2EE sync --------------------------------------------------------------

  private syncKeyPath(): string {
    return path.join(this.home, 'sync-vault.key')
  }

  private loadOrCreateSyncKey(): Uint8Array {
    const keyFile = this.syncKeyPath()
    if (fs.existsSync(keyFile)) {
      const raw = fs.readFileSync(keyFile)
      if (raw.subarray(0, 4).toString('ascii') === 'ENC:' && safeStorage.isEncryptionAvailable()) {
        const hex = safeStorage.decryptString(raw.subarray(4))
        return new Uint8Array(Buffer.from(hex, 'hex'))
      }
      if (raw.byteLength === 32) return new Uint8Array(raw)
    }
    const key = generateWorkspaceVaultKey()
    this.saveSyncKey(key)
    return key
  }

  private saveSyncKey(key: Uint8Array): void {
    const keyFile = this.syncKeyPath()
    fs.mkdirSync(path.dirname(keyFile), { recursive: true })
    const payload = safeStorage.isEncryptionAvailable()
      ? Buffer.concat([
          Buffer.from('ENC:', 'ascii'),
          safeStorage.encryptString(Buffer.from(key).toString('hex'))
        ])
      : Buffer.from(key)
    fs.writeFileSync(keyFile, payload, { mode: 0o600 })
  }

  private getSyncMeta(key: string): string | null {
    const row = this.core.store.database
      .prepare('SELECT value FROM sync_meta WHERE key = ?')
      .get(key) as { value: string } | undefined
    return row?.value ?? null
  }

  private setSyncMeta(key: string, value: string | null): void {
    if (value === null) {
      this.core.store.database.prepare('DELETE FROM sync_meta WHERE key = ?').run(key)
      return
    }
    this.core.store.database
      .prepare(
        'INSERT INTO sync_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
      )
      .run(key, value)
  }

  private syncTokenPath(): string {
    return path.join(this.home, 'sync-hub.token')
  }

  private loadSyncToken(): string | undefined {
    const tokenFile = this.syncTokenPath()
    if (!fs.existsSync(tokenFile)) return undefined
    const raw = fs.readFileSync(tokenFile)
    if (raw.subarray(0, 4).toString('ascii') === 'ENC:' && safeStorage.isEncryptionAvailable()) {
      return safeStorage.decryptString(raw.subarray(4))
    }
    return raw.toString('utf8').trim() || undefined
  }

  private saveSyncToken(token: string): void {
    const tokenFile = this.syncTokenPath()
    fs.mkdirSync(path.dirname(tokenFile), { recursive: true })
    const payload = safeStorage.isEncryptionAvailable()
      ? Buffer.concat([Buffer.from('ENC:', 'ascii'), safeStorage.encryptString(token)])
      : Buffer.from(token, 'utf8')
    fs.writeFileSync(tokenFile, payload, { mode: 0o600 })
  }

  syncStatus(): WorkspaceSyncStatus {
    const key = this.loadOrCreateSyncKey()
    const vaultFingerprint = createHash('sha256').update(key).digest('hex').slice(0, 16)
    const folderPath = this.getSyncMeta('folder_path')
    const serverUrl = this.getSyncMeta('server_url')
    const storedMode = this.getSyncMeta('sync_mode')
    const mode: WorkspaceSyncStatus['mode'] =
      storedMode === 'server' && serverUrl
        ? 'server'
        : storedMode === 'folder' && folderPath
          ? 'folder'
          : serverUrl
            ? 'server'
            : folderPath
              ? 'folder'
              : 'none'
    const lastSyncedAt = this.getSyncMeta('last_synced_at')
    const modes = new Map<string, FolderSyncMode>()
    for (const row of this.core.store.database
      .prepare('SELECT folder_id, mode FROM folder_sync')
      .all() as Array<{ folder_id: string; mode: string }>) {
      modes.set(row.folder_id, row.mode === 'managed' ? 'managed' : 'external')
    }
    const folders = this.core.files.listFolders().map((f) => ({
      folderId: f.id,
      name: f.name,
      mode: modes.get(f.id) ?? ('external' as const)
    }))
    return {
      deviceId: this.core.store.deviceId,
      mode,
      folderPath,
      serverUrl,
      vaultFingerprint,
      lastSyncedAt,
      folders
    }
  }

  syncConfigure(input: {
    mode?: 'none' | 'folder' | 'server'
    folderPath?: string | null
    serverUrl?: string | null
    authToken?: string
    vaultKeyHex?: string
  }): WorkspaceSyncStatus {
    if (input.vaultKeyHex) {
      this.saveSyncKey(new Uint8Array(Buffer.from(input.vaultKeyHex, 'hex')))
    }
    if (input.authToken) {
      this.saveSyncToken(input.authToken)
    }
    if (input.folderPath !== undefined) {
      this.setSyncMeta('folder_path', input.folderPath)
    }
    if (input.serverUrl !== undefined) {
      this.setSyncMeta('server_url', input.serverUrl)
    }
    if (input.mode) {
      this.setSyncMeta('sync_mode', input.mode)
    }
    return this.syncStatus()
  }

  syncSetFolderMode(folderId: string, mode: FolderSyncMode): WorkspaceSyncStatus {
    this.core.store.database
      .prepare(
        'INSERT INTO folder_sync (folder_id, mode) VALUES (?, ?) ON CONFLICT(folder_id) DO UPDATE SET mode = excluded.mode'
      )
      .run(folderId, mode)
    return this.syncStatus()
  }

  async syncNow(): Promise<WorkspaceSyncOutcome> {
    const status = this.syncStatus()
    const key = this.loadOrCreateSyncKey()
    let transport
    if (status.mode === 'server' && status.serverUrl) {
      transport = new WorkspaceServerTransport({
        url: status.serverUrl,
        token: this.loadSyncToken(),
        vault: 'workspace'
      })
    } else if (status.mode === 'folder' && status.folderPath) {
      transport = new WorkspaceFolderTransport(status.folderPath)
    } else {
      throw new Error('Configure a Sync Hub URL or sync folder in Settings → Data first.')
    }
    const service = new WorkspaceSyncService(this.core, transport, key)
    const result = await service.syncNow()
    this.setSyncMeta('last_synced_at', new Date().toISOString())
    if (result.pulled > 0) this.emit('external')
    return result
  }
}
