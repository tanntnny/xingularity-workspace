import { test } from 'vitest'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

// Resolve Builder from the sibling Workspace, not from Harness or a global install.
const workspace = process.cwd()
const workspaceRequire = createRequire(path.join(workspace, 'package.json'))
const { FileMatcher, getNodeModuleFileMatcher } = workspaceRequire('app-builder-lib/out/fileMatcher')
const { NodeModuleCopyHelper } = workspaceRequire('app-builder-lib/out/util/NodeModuleCopyHelper')
const files = workspaceRequire('./package.json').build.files
const moduleName = '@xingular/harness'
const destination = path.join('node_modules', moduleName)

async function withFixture(run: (fixture: { root: string; app: string; moduleDir: string }) => Promise<void>) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'workspace-packaging-'))
  try {
    const app = path.join(root, 'app')
    const moduleDir = path.join(root, 'linked-module')
    await fs.mkdir(path.join(app, 'node_modules', '@xingular'), { recursive: true })
    await fs.mkdir(path.join(moduleDir, 'dist'), { recursive: true })
    await fs.mkdir(path.join(moduleDir, 'builtin', 'skills'), { recursive: true })
    for (const dir of ['outputs', 'artifacts', 'external', 'future-debug-folder', 'docs/evidence']) {
      await fs.mkdir(path.join(moduleDir, dir, 'nested'), { recursive: true })
      await fs.writeFile(path.join(moduleDir, dir, 'nested', 'discard.txt'), 'discard')
      await fs.symlink('missing-target', path.join(moduleDir, dir, 'nested', 'broken'))
    }
    await fs.writeFile(path.join(moduleDir, 'package.json'), '{}')
    await fs.writeFile(path.join(moduleDir, 'dist', 'index.js'), 'module.exports = {}')
    await fs.writeFile(path.join(moduleDir, 'dist', 'index.js.map'), '{}')
    await fs.writeFile(path.join(moduleDir, 'builtin', 'skills', 'asset.md'), 'asset')
    await fs.symlink(moduleDir, path.join(app, 'node_modules', '@xingular', 'harness'), 'dir')
    await run({ root, app, moduleDir })
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
}

async function collect(fixture: { root: string; app: string; moduleDir: string }, patterns: string[]) {
  const packager = { config: { files: patterns }, appInfo: {}, debugLogger: { isEnabled: false } }
  const output = path.join(fixture.root, 'staging')
  const expand = (value: string) => value
  // Mirror getNodeModuleFileMatcher and computeNodeModuleFileSets in appFileCopier.
  const mainMatcher = getNodeModuleFileMatcher(fixture.app, output, expand, {}, packager)
  const moduleMatcher = new FileMatcher(fixture.moduleDir, path.join(output, destination), expand, mainMatcher.patterns)
  const helper = new NodeModuleCopyHelper(moduleMatcher, packager)
  const found = await helper.collectNodeModules({ name: moduleName, dir: fixture.moduleDir }, [], destination)
  return found.map((file: string) => path.relative(fixture.moduleDir, file).split(path.sep).join('/')).sort()
}

const expected = ['builtin/skills/asset.md', 'dist/index.js', 'package.json']

test('control: without exclusions the real walker reaches a broken symlink', async () => {
  await withFixture(async fixture => {
    await assert.rejects(collect(fixture, []), { code: 'ENOENT' })
  })
})

test('Workspace build configuration preserves published assets and prunes linked checkout files', async () => {
  await withFixture(async fixture => {
    assert.deepEqual(await collect(fixture, files), expected)
  })
})

// A linked checkout must ship the same top-level assets as the npm package.
test('linked Harness allowlist follows its package manifest', () => {
  const harness = workspaceRequire('@xingular/harness/package.json')
  const expected = [...harness.files.filter((file: string) => !file.startsWith('!')), 'package.json'].sort()
  const pattern = files.find((file: string) => file.startsWith('!node_modules/@xingular/harness/!('))
  assert.ok(pattern, 'missing linked Harness allowlist')
  const match = pattern.match(/\/!\(([^)]+)\)\{,\/\*\*\/\*\}$/)
  assert.ok(match, 'unexpected linked Harness allowlist syntax')
  assert.deepEqual(match[1].split('|').sort(), expected)
})
