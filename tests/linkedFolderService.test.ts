import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LinkedFolderService } from '../src/main/linkedFolderService'
import { ResourceService } from '../src/main/resourceService'
import { readLinkedFolderMarker } from '../src/main/linkedFolderMarker'
import { inferResourceKind, normalizeResourceRef } from '../src/shared/resourceDomain'
import { linkedFolderUri } from '../src/shared/linkedFolders'

const tempRoots: string[] = []

interface ServiceBundle {
  resources: ResourceService
  service: LinkedFolderService
}

interface Fixture {
  root: string
  vault: string
  home: string
  projects: string
  resources: ResourceService
  service: LinkedFolderService
  serviceFor: (deviceId: string) => ServiceBundle
}

async function fixture(): Promise<Fixture> {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'linked-service-')))
  tempRoots.push(root)
  const home = path.join(root, 'home')
  const vault = path.join(home, 'Areas', 'Vault')
  const projects = path.join(home, 'Projects')
  await fs.mkdir(vault, { recursive: true })
  await fs.mkdir(projects, { recursive: true })

  let counter = 0
  const serviceFor = (deviceId: string): ServiceBundle => {
    const resources = new ResourceService(vault, { deviceId })
    const service = new LinkedFolderService({
      vaultRoot: vault,
      resources,
      homeDir: home,
      newLinkId: () => `link-${String(++counter).padStart(4, '0')}-abcd`
    })
    return { resources, service }
  }
  const primary = serviceFor('mac-a')
  return { root, vault, home, projects, ...primary, serviceFor }
}

async function folder(parent: string, name: string): Promise<string> {
  const target = path.join(parent, name)
  await fs.mkdir(target, { recursive: true })
  return target
}

describe('LinkedFolderService', () => {
  afterEach(async () => {
    vi.restoreAllMocks()
    await Promise.all(
      tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true }))
    )
  })

  it('links a folder with an opaque vault record, a device path, and a marker', async () => {
    const f = await fixture()
    const target = await folder(f.projects, 'Harness2')
    await fs.mkdir(path.join(target, 'app', '.git'), { recursive: true })

    const result = await f.service.link({ projectId: 'project-1', folderPath: target })

    expect(result.created).toBe(true)
    expect(result.status).toMatchObject({
      projectId: 'project-1',
      linkState: 'ok',
      state: 'available'
    })
    expect(result.resource).toMatchObject({
      kind: 'linked-folder',
      provider: 'filesystem',
      canonicalUri: linkedFolderUri('link-0001-abcd'),
      projectIds: ['project-1']
    })

    const marker = await readLinkedFolderMarker(target)
    expect(marker).toMatchObject({
      status: 'present',
      marker: { projectId: 'project-1', linkId: 'link-0001-abcd', repos: ['app'] }
    })

    const snapshot = await f.resources.list()
    expect(snapshot.relations).toMatchObject([
      { type: 'project_contains_resource', fromId: 'project-1', toId: result.resource.id }
    ])
    expect(snapshot.locators).toMatchObject([{ deviceId: 'mac-a', path: target }])
  })

  it('keeps the absolute path out of every portable vault file', async () => {
    const f = await fixture()
    const target = await folder(f.projects, 'Harness2')
    await f.service.link({ projectId: 'project-1', folderPath: target })

    const resourcesDir = path.join(f.vault, 'resources')
    const portable = await Promise.all(
      ['resources.json', 'relations.json'].map((name) =>
        fs.readFile(path.join(resourcesDir, name), 'utf8')
      )
    )
    for (const text of portable) {
      expect(text).not.toContain(target)
      expect(text).not.toContain('linkState')
    }
    const locators = await fs.readFile(path.join(resourcesDir, 'locators.json'), 'utf8')
    expect(locators).toContain(target)
    expect(locators).toContain('"linkState": "ok"')
  })

  it('is idempotent for the same project and folder', async () => {
    const f = await fixture()
    const target = await folder(f.projects, 'Harness2')
    const first = await f.service.link({ projectId: 'project-1', folderPath: target })

    const second = await f.service.link({ projectId: 'project-1', folderPath: target })

    expect(second.created).toBe(false)
    expect(second.resource.id).toBe(first.resource.id)
    expect(second.marker.status).toBe('unchanged')
    expect((await f.service.list()).length).toBe(1)
  })

  it('refuses a folder another project already holds, including a copied marker', async () => {
    const f = await fixture()
    const target = await folder(f.projects, 'Harness2')
    await f.service.link({ projectId: 'project-1', folderPath: target })

    await expect(
      f.service.link({ projectId: 'project-2', folderPath: target })
    ).rejects.toMatchObject({ code: 'claimed-by-another-project' })

    const copy = path.join(f.projects, 'Harness2 copy')
    await fs.cp(target, copy, { recursive: true })
    await expect(
      f.service.link({ projectId: 'project-2', folderPath: copy })
    ).rejects.toMatchObject({ code: 'claimed-by-another-project' })
    expect((await f.service.list()).length).toBe(1)
  })

  it('reports what is wrong when the handshake breaks', async () => {
    const f = await fixture()
    const target = await folder(f.projects, 'Harness2')
    const { resource } = await f.service.link({ projectId: 'project-1', folderPath: target })
    const markerDir = path.join(target, '.xingular')
    const markerFile = path.join(markerDir, 'project.json')
    const original = await fs.readFile(markerFile, 'utf8')

    await fs.rm(markerDir, { recursive: true })
    expect(await f.service.verify(resource.id)).toMatchObject({
      linkState: 'no-marker',
      state: 'stale'
    })

    await fs.mkdir(markerDir)
    await fs.writeFile(markerFile, original.replace('project-1', 'project-9'))
    expect(await f.service.verify(resource.id)).toMatchObject({
      linkState: 'mismatch',
      state: 'conflict'
    })

    await fs.writeFile(markerFile, original)
    expect(await f.service.verify(resource.id)).toMatchObject({
      linkState: 'ok',
      state: 'available'
    })

    await fs.rm(target, { recursive: true })
    expect(await f.service.verify(resource.id)).toMatchObject({
      linkState: 'missing',
      state: 'missing'
    })
  })

  it('flags a marker that belongs to a different link in the same vault', async () => {
    const f = await fixture()
    const one = await folder(f.projects, 'One')
    const two = await folder(f.projects, 'Two')
    const first = await f.service.link({ projectId: 'project-1', folderPath: one })
    const second = await f.service.link({ projectId: 'project-2', folderPath: two })

    await fs.cp(path.join(one, '.xingular'), path.join(two, '.xingular'), {
      recursive: true,
      force: true
    })

    expect(await f.service.verify(second.resource.id)).toMatchObject({
      linkState: 'duplicate-claim',
      state: 'conflict'
    })
    expect(await f.service.verify(first.resource.id)).toMatchObject({ linkState: 'ok' })
  })

  it('treats a link from another device as unbound until it is relinked here', async () => {
    const f = await fixture()
    const target = await folder(f.projects, 'Harness2')
    const { resource } = await f.service.link({ projectId: 'project-1', folderPath: target })

    const renamed = f.serviceFor('mac-b')
    expect(await renamed.service.list('project-1')).toMatchObject([
      { path: null, linkState: 'unbound' }
    ])
    expect(await renamed.service.verify(resource.id)).toMatchObject({
      linkState: 'unbound',
      state: 'offline'
    })

    const relinked = await renamed.service.relink(resource.id, target)
    expect(relinked).toMatchObject({ path: target, linkState: 'ok', state: 'available' })
    expect(await f.service.verify(resource.id)).toMatchObject({ path: target, linkState: 'ok' })
    expect((await f.resources.list()).locators.map((locator) => locator.deviceId).sort()).toEqual([
      'mac-a',
      'mac-b'
    ])
  })

  it('relinks to a moved folder and refreshes the marker there', async () => {
    const f = await fixture()
    const target = await folder(f.projects, 'Harness2')
    const { resource } = await f.service.link({ projectId: 'project-1', folderPath: target })
    const moved = path.join(f.projects, 'Harness2 moved')
    await fs.rename(target, moved)
    expect(await f.service.verify(resource.id)).toMatchObject({ linkState: 'missing' })

    const status = await f.service.relink(resource.id, moved)

    expect(status).toMatchObject({ path: moved, linkState: 'ok' })
  })

  it('unlinks, and only removes a marker it still owns when asked', async () => {
    const f = await fixture()
    const keep = await folder(f.projects, 'Keep')
    const drop = await folder(f.projects, 'Drop')
    const kept = await f.service.link({ projectId: 'project-1', folderPath: keep })
    const dropped = await f.service.link({ projectId: 'project-2', folderPath: drop })

    expect(await f.service.unlink(kept.resource.id)).toEqual({ marker: 'skipped' })
    expect(await readLinkedFolderMarker(keep)).toMatchObject({ status: 'present' })

    expect(await f.service.unlink(dropped.resource.id, { removeMarker: true })).toEqual({
      marker: 'removed'
    })
    expect(await readLinkedFolderMarker(drop)).toEqual({ status: 'absent' })

    const snapshot = await f.resources.list()
    expect(snapshot.resources).toEqual([])
    expect(snapshot.relations).toEqual([])
    expect(snapshot.locators).toEqual([])
  })

  it('removes a marker it created when the vault record cannot be saved', async () => {
    const f = await fixture()
    const target = await folder(f.projects, 'Harness2')
    vi.spyOn(f.resources, 'addLinkedFolder').mockRejectedValueOnce(new Error('disk full'))

    await expect(f.service.link({ projectId: 'project-1', folderPath: target })).rejects.toThrow(
      'disk full'
    )

    expect(await readLinkedFolderMarker(target)).toEqual({ status: 'absent' })
  })

  it('keeps generic resource operations away from the opaque URI', async () => {
    const f = await fixture()
    const target = await folder(f.projects, 'Harness2')
    const { resource } = await f.service.link({ projectId: 'project-1', folderPath: target })

    const renamed = await f.resources.update(resource.id, {
      title: 'Renamed',
      canonicalUri: 'https://example.com/elsewhere'
    })
    expect(renamed).toMatchObject({
      title: 'Renamed',
      kind: 'linked-folder',
      provider: 'filesystem',
      canonicalUri: resource.canonicalUri
    })

    expect(await f.resources.preview(resource.id, true)).toMatchObject({
      kind: 'linked-folder',
      truncated: false
    })
    expect(await f.resources.refresh(resource.id)).toMatchObject({ state: 'available' })
    expect(await f.resources.linkedFolderPath(resource.id)).toBe(target)

    await fs.rm(target, { recursive: true })
    expect(await f.resources.refresh(resource.id)).toMatchObject({ state: 'missing' })
  })

  it('reads the new kind safely and infers it from the URI', () => {
    const uri = linkedFolderUri('link-0001-abcd')

    expect(inferResourceKind('filesystem', uri)).toBe('linked-folder')
    const ref = normalizeResourceRef({
      id: 'resource-1',
      type: 'external',
      provider: 'filesystem',
      kind: 'kind-from-a-newer-build',
      canonicalUri: uri,
      title: 'Harness2'
    })
    expect(ref).toMatchObject({ kind: 'linked-folder', provider: 'filesystem', canonicalUri: uri })
  })
})
