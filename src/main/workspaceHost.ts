import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { shell } from 'electron'
import { WorkspaceCore, type Actor } from '../core'
import { schemaVersion } from '../core/db'
import { exportWorkspace } from '../core/export'
import { storeHomeForUserData } from '../core/home'
import { importLegacyVault } from '../import/legacyVault'
import type { ResourcePreview, ResourceRef } from '../shared/types'
import type {
  AgentConnectionInfo,
  AppPreferences,
  AppPreferencesUpdate,
  ImportSummary,
  SearchHit,
  StoreInfo,
  WorkspaceChangeOrigin,
  WorkspaceSnapshot
} from '../shared/workspaceApi'

const PREFERENCES_KEY = 'preferences'
const LEGACY_DECISION_KEY = 'legacyImportDecision'
const POLL_INTERVAL_MS = 1000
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

/**
 * Owns the single connection to the store inside Electron main. Every UI write goes through
 * here; writes from other processes (the CLI, an agent over MCP) are noticed by polling the
 * database's data_version, so no file watchers are involved.
 */
export class WorkspaceHost {
  readonly core: WorkspaceCore
  readonly home: string
  private readonly listeners = new Set<ChangeListener>()
  private lastDataVersion: number
  private revision = 0
  private timer: NodeJS.Timeout | null = null

  constructor(private readonly options: WorkspaceHostOptions) {
    this.home = storeHomeForUserData(options.userDataPath)
    this.core = WorkspaceCore.open({ home: this.home, actor: 'app' })
    this.lastDataVersion = this.core.store.dataVersion()
  }

  start(): void {
    this.timer = setInterval(() => this.pollExternalChanges(), POLL_INTERVAL_MS)
    this.timer.unref()
    this.core.reconcileRecurrences()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.core.close()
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
      views: store.listViews()
    }
  }

  execute(operation: string, input: unknown, actor: Actor = 'app'): unknown {
    const outcome = this.core.execute(operation, input, actor)
    if (outcome.changes.length) this.emit('app')
    return outcome.result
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
}
