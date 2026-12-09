// Cross-device E2EE sync for Xingular Workspace:
// 1. Structured SQLite store (`projects`, `milestones`, `project_updates`, `tasks`, `task_views`,
//    `resources`, `resource_links`, `resource_relations`, `workspace_folders`, `tombstones`) via
//    HLC LWW delta batches inside single transactions (single-writer invariant preserved).
//    Device-local `folder_locators`, `resource_locators`, `plans`, `note_index`, and `search_index`
//    are strictly excluded from sync.
// 2. Dual-mode Workspace Folders:
//    - `managed`: content-addressed E2EE sync for `.md`, `.excalidraw`, and `attachments/`,
//      respecting `SKIPPED_DIRS` and creating non-destructive `.conflict-<device>-<ts>` files.
//    - `external`: OS/Git-synced folders (iCloud Drive, OneDrive, Syncthing, Git) where each device
//      binds its own path in `folder_locators` and Workspace never double-syncs raw files.
import fs from 'node:fs'
import path from 'node:path'
import type { WorkspaceCore } from '../index'
import {
  blindBlobId,
  openWorkspaceBytes,
  sealWorkspaceBytes,
  sha256Hex,
  WorkspaceHlcClock,
  type WorkspaceSyncTransport
} from './envelope'

export type FolderSyncMode = 'managed' | 'external'

const SKIPPED_DIRS = new Set([
  'node_modules',
  'bower_components',
  'jspm_packages',
  'venv',
  '__pycache__',
  'dist',
  'build',
  'out',
  'target',
  'coverage',
  'Pods'
])

const SYNCED_ENTITY_TABLES = [
  { entity: 'project', table: 'projects', pk: 'id' },
  { entity: 'milestone', table: 'milestones', pk: 'id' },
  { entity: 'update', table: 'project_updates', pk: 'id' },
  { entity: 'task', table: 'tasks', pk: 'id' },
  { entity: 'view', table: 'task_views', pk: 'id' },
  { entity: 'resource', table: 'resources', pk: 'id' },
  { entity: 'relation', table: 'resource_relations', pk: 'id' },
  { entity: 'folder', table: 'workspace_folders', pk: 'id' }
] as const

interface DbMutationEntry {
  kind: 'db-upsert' | 'db-delete' | 'db-links' | 'file-put'
  hlc: string
  deviceId: string
  entity?: string
  entityId?: string
  row?: Record<string, unknown>
  links?: Array<{ resource_id: string; project_id: string }>
  folderId?: string
  relPath?: string
  blobId?: string
  sha256?: string
  baseHash?: string | null
}

export interface WorkspaceFileConflict {
  folderId: string
  relPath: string
  conflictRelPath: string
  remoteDeviceId: string
  detectedAt: string
}

export interface WorkspaceSyncResult {
  pushed: number
  pulled: number
  conflicts: WorkspaceFileConflict[]
}

function walkManagedFiles(rootDir: string, current = rootDir): string[] {
  if (!fs.existsSync(current)) return []
  const out: string[] = []
  for (const name of fs.readdirSync(current).sort()) {
    if (name.startsWith('.') || SKIPPED_DIRS.has(name) || name.includes('.conflict-')) continue
    const full = path.join(current, name)
    const stat = fs.lstatSync(full)
    if (stat.isSymbolicLink()) continue
    if (stat.isDirectory()) out.push(...walkManagedFiles(rootDir, full))
    else if (stat.isFile()) out.push(path.relative(rootDir, full).replace(/\\/g, '/'))
  }
  return out
}

function conflictName(relPath: string, remoteDeviceId: string): string {
  const ext = path.extname(relPath)
  const dir = path.dirname(relPath)
  const stem = path.basename(relPath, ext)
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const name = `${stem}.conflict-${remoteDeviceId.slice(0, 8)}-${stamp}${ext}`
  return dir === '.' ? name : `${dir}/${name}`
}

export class WorkspaceSyncService {
  private readonly clock: WorkspaceHlcClock
  private readonly fileHashes = new Map<string, string>()

  constructor(
    private readonly core: WorkspaceCore,
    private readonly transport: WorkspaceSyncTransport,
    private readonly vaultKey: Uint8Array
  ) {
    this.clock = new WorkspaceHlcClock(core.store.deviceId)
  }

  private getMeta(key: string): string | null {
    const row = this.core.store.database
      .prepare('SELECT value FROM sync_meta WHERE key = ?')
      .get(key) as { value: string } | undefined
    return row?.value ?? null
  }

  private setMeta(key: string, value: string): void {
    this.core.store.database
      .prepare(
        'INSERT INTO sync_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
      )
      .run(key, value)
  }

  setFolderSyncMode(folderId: string, mode: FolderSyncMode): void {
    this.core.store.database
      .prepare(
        'INSERT INTO folder_sync (folder_id, mode) VALUES (?, ?) ON CONFLICT(folder_id) DO UPDATE SET mode = excluded.mode'
      )
      .run(folderId, mode)
  }

  getFolderSyncMode(folderId: string): FolderSyncMode {
    const row = this.core.store.database
      .prepare('SELECT mode FROM folder_sync WHERE folder_id = ?')
      .get(folderId) as { mode: string } | undefined
    return row?.mode === 'managed' ? 'managed' : 'external'
  }

  private folderLocalPath(folderId: string): string | null {
    const row = this.core.store.database
      .prepare('SELECT path FROM folder_locators WHERE folder_id = ? AND device_id = ?')
      .get(folderId, this.core.store.deviceId) as { path: string } | undefined
    return row?.path ?? null
  }

  async syncNow(): Promise<WorkspaceSyncResult> {
    const db = this.core.store.database
    const deviceId = this.core.store.deviceId
    const outgoing: DbMutationEntry[] = []
    const conflicts: WorkspaceFileConflict[] = []

    // ---- 1. Collect local SQLite mutations & deletions ---------------------------------------------
    const trackedRows = new Map<string, { hlc: string; hash: string }>()
    for (const row of db
      .prepare('SELECT entity, entity_id, hlc, hash FROM entity_sync')
      .all() as Array<{ entity: string; entity_id: string; hlc: string; hash: string }>) {
      trackedRows.set(`${row.entity}:${row.entity_id}`, { hlc: row.hlc, hash: row.hash })
    }

    const presentKeys = new Set<string>()
    for (const def of SYNCED_ENTITY_TABLES) {
      const rows = db.prepare(`SELECT * FROM ${def.table}`).all() as Array<Record<string, unknown>>
      for (const row of rows) {
        const entityId = String(row[def.pk])
        const key = `${def.entity}:${entityId}`
        presentKeys.add(key)
        const hash = sha256Hex(Buffer.from(JSON.stringify(row), 'utf8'))
        const prev = trackedRows.get(key)
        if (prev?.hash === hash) continue
        const hlc = this.clock.tick()
        db.prepare(
          'INSERT INTO entity_sync (entity, entity_id, hlc, device_id, hash) VALUES (?, ?, ?, ?, ?) ON CONFLICT(entity, entity_id) DO UPDATE SET hlc = excluded.hlc, device_id = excluded.device_id, hash = excluded.hash'
        ).run(def.entity, entityId, hlc, deviceId, hash)
        outgoing.push({ kind: 'db-upsert', hlc, deviceId, entity: def.entity, entityId, row })
      }
    }

    // Detect deletions compared to previously synced rows -> emit tombstones.
    for (const [key] of trackedRows) {
      if (presentKeys.has(key)) continue
      const [entity, ...rest] = key.split(':')
      const entityId = rest.join(':')
      const hlc = this.clock.tick()
      const deletedAt = new Date().toISOString()
      db.prepare(
        'INSERT OR REPLACE INTO tombstones (entity, entity_id, deleted_at, hlc, device_id) VALUES (?, ?, ?, ?, ?)'
      ).run(entity, entityId, deletedAt, hlc, deviceId)
      db.prepare('DELETE FROM entity_sync WHERE entity = ? AND entity_id = ?').run(entity, entityId)
      outgoing.push({ kind: 'db-delete', hlc, deviceId, entity, entityId })
    }

    // Sync resource_links snapshot when changed.
    const links = db
      .prepare(
        'SELECT resource_id, project_id FROM resource_links ORDER BY resource_id, project_id'
      )
      .all() as Array<{ resource_id: string; project_id: string }>
    const linksHash = sha256Hex(Buffer.from(JSON.stringify(links), 'utf8'))
    if (this.getMeta('links_hash') !== linksHash) {
      this.setMeta('links_hash', linksHash)
      outgoing.push({ kind: 'db-links', hlc: this.clock.tick(), deviceId, links })
    }

    // ---- 2. Collect managed folder file changes (`external` folders are intentionally skipped!) ----
    const folders = db.prepare('SELECT id FROM workspace_folders').all() as Array<{ id: string }>
    for (const folder of folders) {
      if (this.getFolderSyncMode(folder.id) !== 'managed') continue
      const localPath = this.folderLocalPath(folder.id)
      if (!localPath || !fs.existsSync(localPath)) continue
      for (const relPath of walkManagedFiles(localPath)) {
        const full = path.join(localPath, ...relPath.split('/'))
        const bytes = new Uint8Array(fs.readFileSync(full))
        const hash = sha256Hex(bytes)
        const key = `${folder.id}:${relPath}`
        const baseHash = this.fileHashes.get(key) ?? null
        if (baseHash === hash) continue
        this.fileHashes.set(key, hash)
        const blobId = blindBlobId(this.vaultKey, hash)
        if (!(await this.transport.hasBlob(blobId))) {
          await this.transport.putBlob(blobId, sealWorkspaceBytes(this.vaultKey, bytes))
        }
        outgoing.push({
          kind: 'file-put',
          hlc: this.clock.tick(),
          deviceId,
          folderId: folder.id,
          relPath,
          blobId,
          sha256: hash,
          baseHash
        })
      }
    }

    const cursors = JSON.parse(this.getMeta('cursors') ?? '{}') as Record<string, string>
    if (outgoing.length > 0) {
      const sealed = sealWorkspaceBytes(
        this.vaultKey,
        Buffer.from(JSON.stringify({ version: 1, entries: outgoing }), 'utf8')
      )
      cursors[deviceId] = await this.transport.appendLog(deviceId, sealed)
    }

    // ---- 3. Pull and apply remote encrypted batches ------------------------------------------------
    const batches = await this.transport.listLogs(cursors)
    const incoming: DbMutationEntry[] = []
    for (const batch of batches) {
      cursors[batch.deviceId] = batch.cursor
      if (batch.deviceId === deviceId) continue
      const plain = openWorkspaceBytes(this.vaultKey, batch.payload)
      const parsed = JSON.parse(Buffer.from(plain).toString('utf8')) as {
        version: number
        entries: DbMutationEntry[]
      }
      if (parsed?.version === 1 && Array.isArray(parsed.entries)) {
        for (const entry of parsed.entries) {
          this.clock.receive(entry.hlc)
          incoming.push(entry)
        }
      }
    }
    incoming.sort((a, b) => (a.hlc < b.hlc ? -1 : a.hlc > b.hlc ? 1 : 0))

    let pulled = 0
    const dbEntries = incoming.filter((e) => e.kind !== 'file-put')
    if (dbEntries.length > 0) {
      this.core.store.transact(() => {
        for (const entry of dbEntries) {
          if (entry.kind === 'db-links' && Array.isArray(entry.links)) {
            for (const link of entry.links) {
              db.prepare(
                'INSERT OR IGNORE INTO resource_links (resource_id, project_id) VALUES (?, ?)'
              ).run(link.resource_id, link.project_id)
            }
            pulled += 1
            continue
          }
          const def = SYNCED_ENTITY_TABLES.find((t) => t.entity === entry.entity)
          if (!def || !entry.entityId) continue
          const existingSync = db
            .prepare('SELECT hlc FROM entity_sync WHERE entity = ? AND entity_id = ?')
            .get(def.entity, entry.entityId) as { hlc: string } | undefined
          if (existingSync && existingSync.hlc > entry.hlc) continue

          if (entry.kind === 'db-delete') {
            db.prepare(`DELETE FROM ${def.table} WHERE ${def.pk} = ?`).run(entry.entityId)
            db.prepare('DELETE FROM entity_sync WHERE entity = ? AND entity_id = ?').run(
              def.entity,
              entry.entityId
            )
            db.prepare(
              'INSERT OR REPLACE INTO tombstones (entity, entity_id, deleted_at, hlc, device_id) VALUES (?, ?, ?, ?, ?)'
            ).run(def.entity, entry.entityId, new Date().toISOString(), entry.hlc, entry.deviceId)
            pulled += 1
            continue
          }

          if (entry.kind === 'db-upsert' && entry.row) {
            const cols = Object.keys(entry.row)
            const placeholders = cols.map(() => '?').join(', ')
            const updates = cols
              .filter((c) => c !== def.pk)
              .map((c) => `${c} = excluded.${c}`)
              .join(', ')
            const values = cols.map((c) => entry.row![c] as string | number | null)
            db.prepare(
              `INSERT INTO ${def.table} (${cols.join(', ')}) VALUES (${placeholders}) ON CONFLICT(${def.pk}) DO UPDATE SET ${updates}`
            ).run(...values)
            const hash = sha256Hex(Buffer.from(JSON.stringify(entry.row), 'utf8'))
            db.prepare(
              'INSERT INTO entity_sync (entity, entity_id, hlc, device_id, hash) VALUES (?, ?, ?, ?, ?) ON CONFLICT(entity, entity_id) DO UPDATE SET hlc = excluded.hlc, device_id = excluded.device_id, hash = excluded.hash'
            ).run(def.entity, entry.entityId, entry.hlc, entry.deviceId, hash)
            pulled += 1
          }
        }
      }, 'system')
    }

    // Apply managed folder file updates (respecting `managed` mode & preserving conflicts).
    for (const entry of incoming) {
      if (
        entry.kind !== 'file-put' ||
        !entry.folderId ||
        !entry.relPath ||
        !entry.blobId ||
        !entry.sha256
      )
        continue
      if (this.getFolderSyncMode(entry.folderId) !== 'managed') continue
      const localRoot = this.folderLocalPath(entry.folderId)
      if (!localRoot) continue
      if (entry.relPath.includes('..') || entry.relPath.startsWith('/')) continue
      const ct = await this.transport.getBlob(entry.blobId)
      if (!ct) continue
      const remoteBytes = openWorkspaceBytes(this.vaultKey, ct)
      if (sha256Hex(remoteBytes) !== entry.sha256)
        throw new Error('Workspace sync file hash mismatch.')
      const target = path.join(localRoot, ...entry.relPath.split('/'))
      fs.mkdirSync(path.dirname(target), { recursive: true })
      const key = `${entry.folderId}:${entry.relPath}`

      if (fs.existsSync(target)) {
        const localBytes = new Uint8Array(fs.readFileSync(target))
        const localHash = sha256Hex(localBytes)
        if (localHash === entry.sha256) {
          this.fileHashes.set(key, entry.sha256)
          pulled += 1
          continue
        }
        if (entry.baseHash !== localHash) {
          const conflictRel = conflictName(entry.relPath, entry.deviceId)
          const conflictFull = path.join(localRoot, ...conflictRel.split('/'))
          fs.mkdirSync(path.dirname(conflictFull), { recursive: true })
          fs.writeFileSync(conflictFull, remoteBytes)
          conflicts.push({
            folderId: entry.folderId,
            relPath: entry.relPath,
            conflictRelPath: conflictRel,
            remoteDeviceId: entry.deviceId,
            detectedAt: new Date().toISOString()
          })
          pulled += 1
          continue
        }
      }

      fs.writeFileSync(target, remoteBytes)
      this.fileHashes.set(key, entry.sha256)
      pulled += 1
    }

    this.setMeta('cursors', JSON.stringify(cursors))
    return { pushed: outgoing.length, pulled, conflicts }
  }
}
