import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FolderWatcher } from '../src/main/folderWatcher'
import type { WorkspaceFileChange } from '../src/shared/workspaceFiles'

let root: string
let watcher: FolderWatcher
let changes: WorkspaceFileChange[]

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-watch-')))
  for (const dir of ['notes', 'node_modules/pkg', 'dist/assets', 'release/app', '.git']) {
    fs.mkdirSync(path.join(root, dir), { recursive: true })
  }
  changes = []
  watcher = new FolderWatcher((change) => changes.push(change))
  watcher.sync([{ id: 'folder-1', path: root }])
})

afterEach(() => {
  watcher.close()
  fs.rmSync(root, { recursive: true, force: true })
})

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 600))
}

describe('FolderWatcher', () => {
  it('does not report changes inside dependency, build or hidden folders', async () => {
    // Let the watcher start before writing, so the note write below is seen.
    await new Promise((resolve) => setTimeout(resolve, 100))
    fs.writeFileSync(path.join(root, 'node_modules/pkg/readme.md'), 'x')
    fs.writeFileSync(path.join(root, 'dist/assets/chunk.js'), 'x')
    fs.writeFileSync(path.join(root, '.git/index'), 'x')
    fs.writeFileSync(path.join(root, 'notes/a.md'), 'x')
    await settle()
    const paths = changes.map((change) => change.relPath)
    expect(paths).toContain('notes/a.md')
    expect(paths.filter((relPath) => /node_modules|dist|\.git/.test(relPath))).toEqual([])
  })

  it('reports notes, drawings and folders, not other files or the inside of app bundles', async () => {
    await new Promise((resolve) => setTimeout(resolve, 100))
    // What packaging an Electron app writes next to a repository's notes.
    const bundle = path.join(root, 'release/app/Example.app/Contents/Resources')
    fs.mkdirSync(bundle, { recursive: true })
    fs.writeFileSync(path.join(bundle, 'app.asar'), 'x')
    fs.writeFileSync(path.join(bundle, 'README.md'), 'x')
    fs.writeFileSync(path.join(root, 'release/app/Example.dmg'), 'x')
    fs.writeFileSync(path.join(root, 'notes/build.log'), 'x')
    fs.writeFileSync(path.join(root, 'notes/b.md'), 'x')
    fs.writeFileSync(path.join(root, 'notes/sketch.excalidraw'), '{}')
    fs.mkdirSync(path.join(root, 'notes/v1.2'))
    await settle()
    const paths = changes.map((change) => change.relPath)
    expect(paths).toEqual(
      expect.arrayContaining(['notes/b.md', 'notes/sketch.excalidraw', 'notes/v1.2'])
    )
    expect(paths.filter((relPath) => /Example\.app\/|\.dmg$|\.log$/.test(relPath))).toEqual([])
  })
})
