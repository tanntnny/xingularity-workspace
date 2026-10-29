import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { initializeVault, validateVault } from '../src/main/vaultManager'
import { WorkspaceService } from '../src/main/workspaceService'
import { readVaultManifest } from '../src/main/vaultManifest'

const tempRoots: string[] = []

function trackTempRoot(root: string): string {
  tempRoots.push(root)
  return root
}

afterEach(async () => {
  await Promise.all(
    tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true }))
  )
})

describe('vaultManager', () => {
  it.each(['running', 'failed'])(
    'rejects a %s migration before initializing or opening its destination',
    async (status) => {
      const root = trackTempRoot(await fs.mkdtemp(path.join(os.tmpdir(), 'xingularity-vault-')))
      await fs.mkdir(path.join(root, '.xingularity'))
      const reportPath = path.join(root, '.xingularity/object-migration.json')
      const report = JSON.stringify({ version: 1, status, errors: [] })
      await fs.writeFile(reportPath, report)
      await expect(validateVault(root)).rejects.toThrow('migration is incomplete')
      await expect(initializeVault(root, true)).rejects.toThrow('migration is incomplete')
      expect(() => new WorkspaceService({ rootPath: root })).toThrow('migration is incomplete')
      expect(await fs.readdir(root)).toEqual(['.xingularity'])
      expect(await fs.readFile(reportPath, 'utf8')).toBe(report)
    }
  )

  it('rejects an unreadable migration report before creating vault metadata', async () => {
    const root = trackTempRoot(await fs.mkdtemp(path.join(os.tmpdir(), 'xingularity-vault-')))
    await fs.mkdir(path.join(root, '.xingularity'))
    await fs.writeFile(path.join(root, '.xingularity/object-migration.json'), '{partial')
    await expect(validateVault(root)).rejects.toThrow('report is unreadable')
    expect(await fs.readdir(root)).toEqual(['.xingularity'])
  })

  it('migrates legacy notes and app metadata into the canonical vault layout', async () => {
    const root = trackTempRoot(await fs.mkdtemp(path.join(os.tmpdir(), 'xingularity-vault-')))
    await fs.mkdir(path.join(root, 'notes'), { recursive: true })
    await fs.mkdir(path.join(root, '.appmeta'), { recursive: true })
    await fs.writeFile(path.join(root, 'notes', 'legacy.md'), '# Legacy', 'utf-8')
    await fs.writeFile(
      path.join(root, '.appmeta', 'vault.json'),
      JSON.stringify({ version: 1, createdAt: '2026-05-01T00:00:00.000Z' }, null, 2),
      'utf-8'
    )

    const paths = await validateVault(root)

    await expect(
      fs.readFile(path.join(root, 'notebooks', 'legacy.md'), 'utf-8')
    ).resolves.toContain('# Legacy')
    await expect(fs.readFile(path.join(root, 'vault.json'), 'utf-8')).resolves.toContain(
      '"version": 1'
    )

    const migrations = JSON.parse(
      await fs.readFile(path.join(root, 'migrations.json'), 'utf-8')
    ) as {
      copiedFromLegacyNotesAt?: string
      copiedFromLegacySystemAt?: string
    }

    expect(migrations.copiedFromLegacyNotesAt).toBeTruthy()
    expect(migrations.copiedFromLegacySystemAt).toBeTruthy()
    expect(paths.notebooksPath).toBe(path.join(root, 'notebooks'))
    expect(paths.notesPath).toBe(paths.notebooksPath)
    await expect(fs.access(path.join(root, '.appmeta', 'vault.json'))).rejects.toThrow()
  })

  it('rejects unresolved dual-root notebook conflicts', async () => {
    const root = trackTempRoot(await fs.mkdtemp(path.join(os.tmpdir(), 'xingularity-vault-')))
    await fs.mkdir(path.join(root, 'notes'), { recursive: true })
    await fs.mkdir(path.join(root, 'notebooks'), { recursive: true })

    await expect(validateVault(root)).rejects.toThrow(
      /both legacy notes\/ and canonical notebooks\//i
    )
  })

  it('persists a path-independent manifest identity across reopen and relocation', async () => {
    const root = trackTempRoot(await fs.mkdtemp(path.join(os.tmpdir(), 'xingularity-vault-')))
    const first = await validateVault(root)
    const reopened = await validateVault(root)

    expect(first.manifest.vaultId).toMatch(/^[0-9a-f-]{36}$/)
    expect(reopened.manifest.vaultId).toBe(first.manifest.vaultId)
    await expect(readVaultManifest(root)).resolves.toMatchObject({
      vaultId: first.manifest.vaultId
    })

    const relocated = trackTempRoot(path.join(path.dirname(root), `${path.basename(root)}-copy`))
    await fs.cp(root, relocated, { recursive: true })
    const copied = await validateVault(relocated)
    expect(copied.manifest.vaultId).toBe(first.manifest.vaultId)
  })
})
