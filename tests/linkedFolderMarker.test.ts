import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  LinkedFolderError,
  findRepositories,
  readLinkedFolderMarker,
  removeLinkedFolderMarker,
  writeLinkedFolderMarker
} from '../src/main/linkedFolderMarker'

const linkId = 'a1b2c3d4-e5f6-4789-8abc-0123456789ab'
const otherLinkId = 'ffffffff-e5f6-4789-8abc-0123456789ab'
const tempRoots: string[] = []

interface Fixture {
  root: string
  vault: string
  home: string
  projects: string
  context: { vaultRoot: string; homeDir: string }
}

async function fixture(): Promise<Fixture> {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'linked-folder-')))
  tempRoots.push(root)
  const home = path.join(root, 'home')
  const vault = path.join(home, 'Areas', 'Vault')
  const projects = path.join(home, 'Projects')
  await fs.mkdir(vault, { recursive: true })
  await fs.mkdir(projects, { recursive: true })
  return { root, vault, home, projects, context: { vaultRoot: vault, homeDir: home } }
}

async function folder(parent: string, name: string): Promise<string> {
  const target = path.join(parent, name)
  await fs.mkdir(target, { recursive: true })
  return target
}

const input = { projectId: 'project-1', linkId, vaultId: 'vault-1', repos: ['repo-a'] }

async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught
  )
  expect(error).toBeInstanceOf(LinkedFolderError)
  expect((error as LinkedFolderError).code).toBe(code)
}

describe('linked folder marker', () => {
  afterEach(async () => {
    await Promise.all(
      tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true }))
    )
  })

  it('writes project.json and a self-ignoring .gitignore', async () => {
    const f = await fixture()
    const target = await folder(f.projects, 'Harness')

    const result = await writeLinkedFolderMarker(target, input, f.context)

    expect(result.status).toBe('created')
    expect(result.gitignore).toBe('created')
    expect(await fs.readFile(path.join(target, '.xingular', '.gitignore'), 'utf8')).toBe('*\n')
    expect(await readLinkedFolderMarker(target)).toEqual({
      status: 'present',
      marker: { schema: 1, ...input }
    })
  })

  it('does not touch the file when nothing changed', async () => {
    const f = await fixture()
    const target = await folder(f.projects, 'Harness')
    await writeLinkedFolderMarker(target, input, f.context)
    const markerPath = path.join(target, '.xingular', 'project.json')
    const before = await fs.stat(markerPath)

    const again = await writeLinkedFolderMarker(target, input, f.context)

    expect(again.status).toBe('unchanged')
    expect(again.gitignore).toBe('kept')
    const after = await fs.stat(markerPath)
    expect(after.mtimeMs).toBe(before.mtimeMs)
    expect(after.ino).toBe(before.ino)
  })

  it('refreshes repos and accepts a new link id for the same project', async () => {
    const f = await fixture()
    const target = await folder(f.projects, 'Harness')
    await writeLinkedFolderMarker(target, input, f.context)

    const result = await writeLinkedFolderMarker(
      target,
      { ...input, linkId: otherLinkId, repos: ['repo-a', 'repo-b'] },
      f.context
    )

    expect(result.status).toBe('updated')
    expect(result.marker.repos).toEqual(['repo-a', 'repo-b'])
    expect(result.marker.linkId).toBe(otherLinkId)
  })

  it('never overwrites a .gitignore the user already has in .xingular', async () => {
    const f = await fixture()
    const target = await folder(f.projects, 'Harness')
    await fs.mkdir(path.join(target, '.xingular'))
    await fs.writeFile(path.join(target, '.xingular', '.gitignore'), 'custom\n')

    const result = await writeLinkedFolderMarker(target, input, f.context)

    expect(result.gitignore).toBe('kept')
    expect(await fs.readFile(path.join(target, '.xingular', '.gitignore'), 'utf8')).toBe('custom\n')
  })

  it('refuses a folder claimed by another project or vault and leaves it unchanged', async () => {
    const f = await fixture()
    const target = await folder(f.projects, 'Harness')
    await writeLinkedFolderMarker(target, input, f.context)
    const markerPath = path.join(target, '.xingular', 'project.json')
    const before = await fs.readFile(markerPath, 'utf8')

    await expectCode(
      writeLinkedFolderMarker(target, { ...input, projectId: 'project-2' }, f.context),
      'claimed-by-another-project'
    )
    await expectCode(
      writeLinkedFolderMarker(target, { ...input, vaultId: 'vault-2' }, f.context),
      'claimed-by-another-project'
    )
    expect(await fs.readFile(markerPath, 'utf8')).toBe(before)
  })

  it('refuses to replace a marker it cannot read', async () => {
    const f = await fixture()
    const target = await folder(f.projects, 'Harness')
    await fs.mkdir(path.join(target, '.xingular'))
    const markerPath = path.join(target, '.xingular', 'project.json')
    const newer = JSON.stringify({ schema: 2, anything: true })
    await fs.writeFile(markerPath, newer)

    await expectCode(writeLinkedFolderMarker(target, input, f.context), 'foreign-marker')
    expect(await fs.readFile(markerPath, 'utf8')).toBe(newer)
    expect(await readLinkedFolderMarker(target)).toEqual({ status: 'invalid' })
  })

  it('rejects unsafe targets', async () => {
    const f = await fixture()
    const file = path.join(f.projects, 'file.txt')
    await fs.writeFile(file, 'x')

    await expectCode(writeLinkedFolderMarker(file, input, f.context), 'not-a-directory')
    await expectCode(
      writeLinkedFolderMarker(path.join(f.projects, 'missing'), input, f.context),
      'not-a-directory'
    )
    await expectCode(writeLinkedFolderMarker(f.home, input, f.context), 'unsafe-folder')
    await expectCode(writeLinkedFolderMarker(f.root, input, f.context), 'unsafe-folder')
    await expectCode(
      writeLinkedFolderMarker(await folder(f.vault, 'Projects'), input, f.context),
      'inside-vault'
    )
    await expectCode(
      writeLinkedFolderMarker(path.join(f.home, 'Areas'), input, f.context),
      'contains-vault'
    )
  })

  it('resolves symlinks before checking and writes into the real folder', async () => {
    const f = await fixture()
    const real = await folder(f.projects, 'Real')
    const link = path.join(f.projects, 'Alias')
    await fs.symlink(real, link)
    const toVault = path.join(f.projects, 'ToVault')
    await fs.symlink(f.vault, toVault)

    const result = await writeLinkedFolderMarker(link, input, f.context)

    expect(result.folder).toBe(real)
    expect(await readLinkedFolderMarker(real)).toMatchObject({ status: 'present' })
    await expectCode(writeLinkedFolderMarker(toVault, input, f.context), 'inside-vault')
  })

  it('does not write through a symlinked .xingular', async () => {
    const f = await fixture()
    const target = await folder(f.projects, 'Harness')
    const elsewhere = await folder(f.root, 'elsewhere')
    await fs.symlink(elsewhere, path.join(target, '.xingular'))

    await expectCode(writeLinkedFolderMarker(target, input, f.context), 'unsafe-marker-dir')
    expect(await fs.readdir(elsewhere)).toEqual([])
  })

  it('removes only its own marker and keeps files the user edited', async () => {
    const f = await fixture()
    const target = await folder(f.projects, 'Harness')
    await writeLinkedFolderMarker(target, input, f.context)

    expect(await removeLinkedFolderMarker(target, { projectId: 'other', vaultId: 'vault-1' })).toBe(
      'kept'
    )
    expect(
      await removeLinkedFolderMarker(target, { projectId: 'project-1', vaultId: 'vault-1' })
    ).toBe('removed')
    await expect(fs.stat(path.join(target, '.xingular'))).rejects.toThrow()
    expect(
      await removeLinkedFolderMarker(target, { projectId: 'project-1', vaultId: 'vault-1' })
    ).toBe('absent')

    await writeLinkedFolderMarker(target, input, f.context)
    await fs.writeFile(path.join(target, '.xingular', '.gitignore'), 'edited\n')
    await removeLinkedFolderMarker(target, { projectId: 'project-1', vaultId: 'vault-1' })
    expect(await fs.readFile(path.join(target, '.xingular', '.gitignore'), 'utf8')).toBe('edited\n')
  })
})

describe('linked folder marker and git', () => {
  afterEach(async () => {
    await Promise.all(
      tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true }))
    )
  })

  it('is invisible to git: nothing is untracked and the marker is ignored', async () => {
    const f = await fixture()
    const repo = await folder(f.projects, 'Harness')
    const git = (...args: string[]): string =>
      execFileSync('git', args, { cwd: repo, encoding: 'utf8' })
    try {
      git('init', '--quiet')
    } catch {
      return // git is not installed in this environment
    }
    await fs.writeFile(path.join(repo, 'README.md'), 'hello\n')
    git('add', 'README.md')
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'init')

    await writeLinkedFolderMarker(repo, input, f.context)

    expect(git('status', '--porcelain', '--untracked-files=all')).toBe('')
    expect(() => git('check-ignore', '-q', '.xingular/project.json')).not.toThrow()
    expect(git('ls-files', '--others', '--exclude-standard')).toBe('')
  })
})

describe('findRepositories', () => {
  afterEach(async () => {
    await Promise.all(
      tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true }))
    )
  })

  it('finds git roots within three levels and skips noise', async () => {
    const f = await fixture()
    const target = await folder(f.projects, 'Xingular')
    for (const repo of ['Workspace', 'Agent/Harness', 'Agent/App', 'a/b/c', 'a/b/c/d/too-deep']) {
      await fs.mkdir(path.join(target, repo, '.git'), { recursive: true })
    }
    await fs.mkdir(path.join(target, 'node_modules', 'pkg', '.git'), { recursive: true })
    await fs.mkdir(path.join(target, '.claude', 'worktree', '.git'), { recursive: true })

    expect(await findRepositories(target)).toEqual([
      'Agent/App',
      'Agent/Harness',
      'Workspace',
      'a/b/c'
    ])
  })

  it('reports the folder itself, accepts a .git file, and does not follow symlinks', async () => {
    const f = await fixture()
    const repo = await folder(f.projects, 'Solo')
    await fs.writeFile(path.join(repo, '.git'), 'gitdir: ../elsewhere')
    expect(await findRepositories(repo)).toEqual(['.'])

    const parent = await folder(f.projects, 'Parent')
    const outside = await folder(f.root, 'outside')
    await fs.mkdir(path.join(outside, '.git'))
    await fs.symlink(outside, path.join(parent, 'link'))
    expect(await findRepositories(parent)).toEqual([])
  })
})
