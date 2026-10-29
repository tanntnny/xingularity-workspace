import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { LinkedFolderService } from '../src/main/linkedFolderService'
import { readLinkedFolderMarker } from '../src/main/linkedFolderMarker'
import { ResourceService } from '../src/main/resourceService'

const tempRoots: string[] = []

const projects = [
  { id: 'p-awa', name: 'Awarehouse' },
  { id: 'p-easy', name: 'EASY A' },
  { id: 'p-kibo', name: 'KIBO7' },
  { id: 'p-ws', name: 'Xingular Workspace' },
  { id: 'p-agent', name: 'Xingular Agent' },
  { id: 'p-eval', name: 'Xingular Harness Evaluator' },
  { id: 'p-peat', name: 'Peat Fundus AI' }
]

interface Fixture {
  root: string
  vault: string
  home: string
  projectsDir: string
  resources: ResourceService
  service: LinkedFolderService
  serviceFor: (deviceId: string) => { resources: ResourceService; service: LinkedFolderService }
}

async function mkdir(...segments: string[]): Promise<string> {
  const target = path.join(...segments)
  await fs.mkdir(target, { recursive: true })
  return target
}

async function fixture(): Promise<Fixture> {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'linked-scan-')))
  tempRoots.push(root)
  const home = path.join(root, 'home')
  const vault = await mkdir(home, 'Areas', 'Vault')
  const projectsDir = await mkdir(home, 'Projects')

  await mkdir(projectsDir, 'Awarehouse')
  await mkdir(projectsDir, 'EasyA Tutor')
  await mkdir(projectsDir, 'Kibo7', 'Kibo', '.git')
  await mkdir(projectsDir, 'Xingular', 'Xingular Workspace', '.git')
  await mkdir(projectsDir, 'Xingular', 'Xingular Agent', 'Harness', '.git')
  await mkdir(projectsDir, 'Xingular', 'Xingular Agent', 'App', '.git')
  await mkdir(projectsDir, 'Xingular', 'Xingular Pilot', '.git')
  await mkdir(projectsDir, 'node_modules', 'Awarehouse')
  await mkdir(projectsDir, '.hidden', 'Awarehouse')

  let counter = 0
  const serviceFor = (
    deviceId: string
  ): { resources: ResourceService; service: LinkedFolderService } => {
    const resources = new ResourceService(vault, { deviceId })
    const service = new LinkedFolderService({
      vaultRoot: vault,
      resources,
      homeDir: home,
      newLinkId: () => `link-${String(++counter).padStart(4, '0')}-abcd`
    })
    return { resources, service }
  }
  return { root, vault, home, projectsDir, ...serviceFor('mac-a'), serviceFor }
}

async function listTree(directory: string): Promise<string[]> {
  const entries = await fs.readdir(directory, { withFileTypes: true, recursive: true })
  return entries.map((entry) => path.join(entry.parentPath, entry.name)).sort()
}

describe('linked folder scan', () => {
  afterEach(async () => {
    await Promise.all(
      tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true }))
    )
  })

  it('proposes folders by name, selects only confident matches, and writes nothing', async () => {
    const f = await fixture()
    const before = await listTree(f.projectsDir)

    const report = await f.service.scan({ root: f.projectsDir, projects })

    expect(await listTree(f.projectsDir)).toEqual(before)
    const byProject = new Map(report.proposals.map((proposal) => [proposal.projectId, proposal]))

    expect(byProject.get('p-awa')).toMatchObject({
      selectedFolderPath: path.join(f.projectsDir, 'Awarehouse'),
      candidates: [{ relativePath: 'Awarehouse', match: 'name' }]
    })
    expect(byProject.get('p-kibo')?.selectedFolderPath).toBe(path.join(f.projectsDir, 'Kibo7'))
    expect(byProject.get('p-kibo')?.candidates[0]).toMatchObject({ match: 'name', repos: ['Kibo'] })
    expect(byProject.get('p-ws')).toMatchObject({
      selectedFolderPath: path.join(f.projectsDir, 'Xingular', 'Xingular Workspace')
    })
    expect(byProject.get('p-agent')?.candidates[0]).toMatchObject({
      relativePath: 'Xingular/Xingular Agent',
      repos: ['App', 'Harness']
    })

    // a close but not exact name is offered, never pre-selected
    expect(byProject.get('p-easy')).toMatchObject({
      selectedFolderPath: null,
      candidates: [{ relativePath: 'EasyA Tutor', match: 'similar-name' }]
    })
    expect(byProject.get('p-eval')?.selectedFolderPath).toBeNull()
    expect(byProject.has('p-peat')).toBe(false)

    const everything = JSON.stringify(report)
    expect(everything).not.toContain('node_modules')
    expect(everything).not.toContain('.hidden')
  })

  it('does not scan into the vault when it sits under the scan root', async () => {
    const f = await fixture()

    const report = await f.service.scan({ root: f.home, projects })

    expect(JSON.stringify(report)).not.toContain(f.vault)
    expect(report.proposals.find((proposal) => proposal.projectId === 'p-awa')).toBeDefined()
  })

  it('skips projects that already have a folder on this device', async () => {
    const f = await fixture()
    await f.service.link({
      projectId: 'p-awa',
      folderPath: path.join(f.projectsDir, 'Awarehouse')
    })

    const report = await f.service.scan({ root: f.projectsDir, projects })

    expect(report.linkedProjectIds).toEqual(['p-awa'])
    expect(report.proposals.some((proposal) => proposal.projectId === 'p-awa')).toBe(false)
  })

  it('leaves a folder unselected when two projects would both take it', async () => {
    const f = await fixture()

    const report = await f.service.scan({
      root: f.projectsDir,
      projects: [
        { id: 'p-1', name: 'Kibo7' },
        { id: 'p-2', name: 'KIBO 7' }
      ]
    })

    expect(report.proposals.map((proposal) => proposal.selectedFolderPath)).toEqual([null, null])
  })

  it('recognises its own marker after the device id changed and relinks instead of duplicating', async () => {
    const f = await fixture()
    const target = path.join(f.projectsDir, 'Xingular', 'Xingular Agent')
    const { resource } = await f.service.link({ projectId: 'p-agent', folderPath: target })
    const renamed = f.serviceFor('mac-b')

    const report = await renamed.service.scan({ root: f.projectsDir, projects })
    const proposal = report.proposals.find((item) => item.projectId === 'p-agent')

    expect(proposal?.selectedFolderPath).toBe(target)
    expect(proposal?.candidates[0]).toMatchObject({
      match: 'marker',
      relinkResourceId: resource.id
    })
    // the parent folder is offered too, but ranked below the marker
    expect(proposal?.candidates[1]).toMatchObject({
      match: 'similar-name',
      relativePath: 'Xingular'
    })

    const outcomes = await renamed.service.applyScan({ root: f.projectsDir, projects }, [
      { projectId: 'p-agent', folderPath: target }
    ])

    expect(outcomes).toMatchObject([{ result: 'relinked', resourceId: resource.id }])
    expect((await renamed.service.list('p-agent')).length).toBe(1)
    expect((await renamed.service.list('p-agent'))[0]).toMatchObject({
      path: target,
      linkState: 'ok'
    })
  })

  it('applies only approved pairs that the scan still proposes', async () => {
    const f = await fixture()
    const awa = path.join(f.projectsDir, 'Awarehouse')
    const ws = path.join(f.projectsDir, 'Xingular', 'Xingular Workspace')
    const pilot = path.join(f.projectsDir, 'Xingular', 'Xingular Pilot')

    const outcomes = await f.service.applyScan({ root: f.projectsDir, projects }, [
      { projectId: 'p-awa', folderPath: awa },
      { projectId: 'p-ws', folderPath: ws },
      { projectId: 'p-peat', folderPath: pilot },
      { projectId: 'p-awa', folderPath: path.join(f.projectsDir, 'EasyA Tutor') }
    ])

    expect(outcomes.map((outcome) => outcome.result)).toEqual([
      'linked',
      'linked',
      'failed',
      'failed'
    ])
    expect(await readLinkedFolderMarker(awa)).toMatchObject({
      status: 'present',
      marker: { projectId: 'p-awa' }
    })
    expect(await readLinkedFolderMarker(pilot)).toEqual({ status: 'absent' })
    expect(await readLinkedFolderMarker(path.join(f.projectsDir, 'EasyA Tutor'))).toEqual({
      status: 'absent'
    })

    const again = await f.service.applyScan({ root: f.projectsDir, projects }, [
      { projectId: 'p-awa', folderPath: awa }
    ])
    expect(again[0]).toMatchObject({ result: 'failed' })
    expect((await f.service.list()).length).toBe(2)
  })

  it('offers to replace a plain local-folder resource and reports what it replaced', async () => {
    const f = await fixture()
    const awa = path.join(f.projectsDir, 'Awarehouse')
    const legacy = await f.resources.add({
      type: 'external',
      provider: 'filesystem',
      canonicalUri: awa,
      title: 'Awarehouse folder',
      projectId: 'p-awa'
    })
    expect(legacy.kind).toBe('local-folder')

    const report = await f.service.scan({ root: f.projectsDir, projects })
    expect(report.proposals.find((item) => item.projectId === 'p-awa')).toMatchObject({
      selectedFolderPath: awa,
      candidates: [{ match: 'legacy', replacesResourceId: legacy.id }]
    })

    const outcomes = await f.service.applyScan({ root: f.projectsDir, projects }, [
      { projectId: 'p-awa', folderPath: awa }
    ])
    expect(outcomes).toMatchObject([{ result: 'linked', replacedResourceId: legacy.id }])
  })
})
