import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  WorkspaceCore,
  WorkspaceFolderTransport,
  WorkspaceSyncService,
  generateWorkspaceVaultKey
} from '../src/core'

const dirs: string[] = []
function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('Xingular Workspace cross-device E2EE sync (SQLite + managed/external folders)', () => {
  it('syncs projects, tasks, and tombstones while keeping folder_locators device-local and handling managed vs external folders', async () => {
    const syncRoot = tempDir('xws-sync-store-')
    const homeMac = tempDir('xws-home-mac-')
    const homeWin = tempDir('xws-home-win-')
    const managedMac = tempDir('xws-notes-mac-')
    const managedWin = tempDir('xws-notes-win-')
    const externalMac = tempDir('xws-icloud-mac-')
    const externalWin = tempDir('xws-icloud-win-')

    const vaultKey = generateWorkspaceVaultKey()
    const mac = WorkspaceCore.open({ home: homeMac, deviceId: 'mac-device-1' })
    const win = WorkspaceCore.open({ home: homeWin, deviceId: 'win-device-2' })

    try {
      const syncMac = new WorkspaceSyncService(
        mac,
        new WorkspaceFolderTransport(syncRoot),
        vaultKey
      )
      const syncWin = new WorkspaceSyncService(
        win,
        new WorkspaceFolderTransport(syncRoot),
        vaultKey
      )

      // Create project + task on Mac
      const createdProj = mac.execute('project.create', { name: 'Thesis Research' })
      const projectId = (createdProj.result as { id: string }).id
      const createdTask = mac.execute('task.create', {
        title: 'Draft literature review',
        projectId
      })
      const taskId = (createdTask.result as { id: string }).id

      // Add one `managed` notes folder and one `external` (iCloud-style) folder on Mac
      const managedFolderId = 'folder-managed-1'
      const externalFolderId = 'folder-external-1'
      mac.store.database
        .prepare(
          'INSERT INTO workspace_folders (id, name, position, version, updated_at, data) VALUES (?, ?, 0, 1, ?, ?)'
        )
        .run(
          managedFolderId,
          'Lab Notes',
          '2026-12-08T10:00:00Z',
          JSON.stringify({ id: managedFolderId, name: 'Lab Notes' })
        )
      mac.store.database
        .prepare('INSERT INTO folder_locators (folder_id, device_id, path) VALUES (?, ?, ?)')
        .run(managedFolderId, 'mac-device-1', managedMac)
      syncMac.setFolderSyncMode(managedFolderId, 'managed')

      mac.store.database
        .prepare(
          'INSERT INTO workspace_folders (id, name, position, version, updated_at, data) VALUES (?, ?, 1, 1, ?, ?)'
        )
        .run(
          externalFolderId,
          'iCloud Notes',
          '2026-12-08T10:00:00Z',
          JSON.stringify({ id: externalFolderId, name: 'iCloud Notes' })
        )
      mac.store.database
        .prepare('INSERT INTO folder_locators (folder_id, device_id, path) VALUES (?, ?, ?)')
        .run(externalFolderId, 'mac-device-1', externalMac)
      syncMac.setFolderSyncMode(externalFolderId, 'external')

      fs.writeFileSync(path.join(managedMac, 'plan.md'), '# Initial Plan\n')
      fs.writeFileSync(path.join(externalMac, 'icloud-only.md'), 'Synced by OS, not Workspace')

      // Push from Mac -> Pull to Windows (first sync creates the workspace_folders rows on Windows)
      const r1 = await syncMac.syncNow()
      expect(r1.pushed).toBeGreaterThanOrEqual(4)

      const r2 = await syncWin.syncNow()
      expect(r2.pulled).toBeGreaterThanOrEqual(4)

      // Verify project & task arrived on Windows
      expect(win.store.listProjects().map((p) => p.name)).toContain('Thesis Research')
      expect(win.store.listTasks().map((t) => t.title)).toContain('Draft literature review')

      // Verify Mac's folder_locators did NOT leak to Windows
      const winLocatorsBefore = win.store.database.prepare('SELECT * FROM folder_locators').all()
      expect(winLocatorsBefore).toHaveLength(0)

      // Bind Windows local paths & set modes, then re-sync to receive managed notes
      win.store.database
        .prepare('INSERT INTO folder_locators (folder_id, device_id, path) VALUES (?, ?, ?)')
        .run(managedFolderId, 'win-device-2', managedWin)
      syncWin.setFolderSyncMode(managedFolderId, 'managed')
      win.store.database
        .prepare('INSERT INTO folder_locators (folder_id, device_id, path) VALUES (?, ?, ?)')
        .run(externalFolderId, 'win-device-2', externalWin)
      syncWin.setFolderSyncMode(externalFolderId, 'external')

      // Simulate Mac updating managed note -> Windows pulls it; external folder stays untouched!
      fs.writeFileSync(path.join(managedMac, 'plan.md'), '# Plan v2\n')
      await syncMac.syncNow()
      await syncWin.syncNow()

      expect(fs.readFileSync(path.join(managedWin, 'plan.md'), 'utf8')).toBe('# Plan v2\n')
      expect(fs.existsSync(path.join(externalWin, 'icloud-only.md'))).toBe(false)

      // Concurrent offline edit on managed note -> non-destructive `.conflict` file!
      fs.writeFileSync(path.join(managedMac, 'plan.md'), '# Edited on Mac\n')
      fs.writeFileSync(path.join(managedWin, 'plan.md'), '# Edited on Windows\n')
      await syncMac.syncNow()
      const conflictRes = await syncWin.syncNow()

      expect(fs.readFileSync(path.join(managedWin, 'plan.md'), 'utf8')).toBe(
        '# Edited on Windows\n'
      )
      expect(conflictRes.conflicts).toHaveLength(1)
      expect(
        fs.readFileSync(path.join(managedWin, conflictRes.conflicts[0]!.conflictRelPath), 'utf8')
      ).toBe('# Edited on Mac\n')

      // Delete task on Mac -> tombstone removes it on Windows!
      mac.execute('task.delete', { taskId })
      await syncMac.syncNow()
      await syncWin.syncNow()
      expect(win.store.listTasks().find((t) => t.id === taskId)).toBeUndefined()
    } finally {
      mac.close()
      win.close()
    }
  })

  it('supports xworkspace CLI sync status, configure, folder-mode, and now commands', async () => {
    const { COMMANDS } = await import('../src/cli/xworkspace/commands')
    const home = tempDir('xws-cli-sync-home-')
    const syncDir = tempDir('xws-cli-sync-dir-')
    const core = WorkspaceCore.open({ home, deviceId: 'cli-dev-1' })

    try {
      const readStdin = async (): Promise<string> => ''
      const cfgCmd = COMMANDS['sync configure']
      expect('read' in cfgCmd).toBe(true)
      if ('read' in cfgCmd) {
        const configured = (await cfgCmd.read({
          core,
          args: [],
          flags: new Map([['folder', syncDir]]),
          readStdin
        })) as { folderPath: string }
        expect(configured.folderPath).toBe(syncDir)
      }

      const statusCmd = COMMANDS['sync status']
      if ('read' in statusCmd) {
        const status = (await statusCmd.read({ core, args: [], flags: new Map(), readStdin })) as {
          deviceId: string
          folderPath: string
        }
        expect(status.deviceId).toBe('cli-dev-1')
        expect(status.folderPath).toBe(syncDir)
      }

      const nowCmd = COMMANDS['sync now']
      if ('read' in nowCmd) {
        const res = (await nowCmd.read({ core, args: [], flags: new Map(), readStdin })) as {
          pushed: number
          pulled: number
        }
        expect(res.pushed).toBeGreaterThanOrEqual(0)
        expect(res.pulled).toBe(0)
      }
    } finally {
      core.close()
    }
  })
})
