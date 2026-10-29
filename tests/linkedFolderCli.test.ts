import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { runXWorkspace } from '../src/cli/xWorkspaceCli'
import { createVaultManifest, writeVaultManifest } from '../src/main/vaultManifest'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })))
})

interface Setup {
  options: { configDir: string }
  base: string
  vault: string
  folder: string
  projectId: string
}

async function setup(): Promise<Setup> {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'linked-cli-')))
  const configDir = await fs.mkdtemp(path.join(os.tmpdir(), 'linked-cli-config-'))
  roots.push(base, configDir)
  const vault = path.join(base, 'Vault')
  for (const dir of ['notebooks', 'projects', 'tasks', 'resources', '.xingularity']) {
    await fs.mkdir(path.join(vault, dir), { recursive: true })
  }
  await writeVaultManifest(vault, createVaultManifest({ vaultId: 'vault-linked-cli' }))
  const folder = path.join(base, 'Projects', 'Harness2')
  await fs.mkdir(path.join(folder, 'app', '.git'), { recursive: true })

  const options = { configDir }
  await runXWorkspace(['vault', 'set', vault, '--confirm'], options)
  const preview = await runXWorkspace(
    ['project', 'create', '--input', JSON.stringify({ name: 'Harness2' })],
    options
  )
  await runXWorkspace(['apply', (preview.data as { approvalToken: string }).approvalToken], options)
  const list = await runXWorkspace(['project', 'list'], options)
  const projectId = (list.data as { id: string }[])[0].id
  return { options, base, vault, folder, projectId }
}

async function applied(
  argv: string[],
  options: { configDir: string }
): Promise<{ ok: boolean; data?: unknown; error?: unknown }> {
  const preview = await runXWorkspace(argv, options)
  expect(preview).toMatchObject({ ok: true, data: { kind: 'preview' } })
  return runXWorkspace(
    ['apply', (preview.data as { approvalToken: string }).approvalToken],
    options
  )
}

describe('x-workspace linked folders', () => {
  it('discovers, links, lists, and unlinks a project folder through preview and apply', async () => {
    const s = await setup()

    const found = await runXWorkspace(
      ['project', 'discover-folders', '--scan-root', path.join(s.base, 'Projects')],
      s.options
    )
    expect(found).toMatchObject({
      ok: true,
      data: { proposals: [{ projectId: s.projectId, selectedFolderPath: s.folder }] }
    })
    await expect(fs.stat(path.join(s.folder, '.xingular'))).rejects.toThrow()

    const linked = await applied(
      ['project', 'link-folder', s.projectId, '--path', s.folder],
      s.options
    )
    expect(linked).toMatchObject({
      ok: true,
      data: { kind: 'commit', result: { linkState: 'ok', marker: 'created', created: true } }
    })
    expect(
      JSON.parse(await fs.readFile(path.join(s.folder, '.xingular', 'project.json'), 'utf8'))
    ).toMatchObject({ projectId: s.projectId, vaultId: 'vault-linked-cli', repos: ['app'] })

    const folders = await runXWorkspace(['project', 'folders', s.projectId], s.options)
    expect(folders).toMatchObject({
      ok: true,
      data: [{ projectId: s.projectId, path: s.folder, linkState: 'ok' }]
    })
    const resourceId = (folders.data as { resourceId: string }[])[0].resourceId

    // the device path is only available through `project folders`
    for (const argv of [['project', 'get', s.projectId], ['resource', 'list'], ['context']]) {
      const output = await runXWorkspace(argv, s.options)
      expect(output.ok).toBe(true)
      expect(JSON.stringify(output)).not.toContain(s.folder)
    }
    const context = await runXWorkspace(['context'], s.options)
    expect(JSON.stringify(context)).toContain('[linked folder]')
    expect(JSON.stringify(context)).not.toContain('xingular-folder://')
    const project = await runXWorkspace(['project', 'get', s.projectId], s.options)
    expect(project).toMatchObject({
      data: { resourceRefs: [{ kind: 'linked-folder', id: resourceId }] }
    })

    const unlinked = await applied(
      ['project', 'unlink-folder', resourceId, '--remove-marker'],
      s.options
    )
    expect(unlinked).toMatchObject({
      ok: true,
      data: { result: { unlinked: true, marker: 'removed' } }
    })
    await expect(fs.stat(path.join(s.folder, '.xingular'))).rejects.toThrow()
    expect(await runXWorkspace(['project', 'folders', s.projectId], s.options)).toMatchObject({
      data: []
    })
    expect(await runXWorkspace(['project', 'get', s.projectId], s.options)).toMatchObject({
      data: { resourceRefs: [] }
    })
  })

  it('rejects an unsafe folder at preview time and never writes it', async () => {
    const s = await setup()

    const inside = await runXWorkspace(
      ['project', 'link-folder', s.projectId, '--path', path.join(s.vault, 'notebooks')],
      s.options
    )
    expect(inside).toMatchObject({ ok: false, error: { code: 'invalid-input' } })

    const missing = await runXWorkspace(
      ['project', 'link-folder', s.projectId, '--path', path.join(s.base, 'nope')],
      s.options
    )
    expect(missing).toMatchObject({ ok: false, error: { code: 'invalid-input' } })

    const noPath = await runXWorkspace(['project', 'link-folder', s.projectId], s.options)
    expect(noPath).toMatchObject({ ok: false, error: { code: 'invalid-input' } })
  })
})
