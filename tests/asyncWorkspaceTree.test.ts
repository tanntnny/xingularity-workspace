import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { WorkspaceCore } from '../src/core'
import { asyncWorkspaceTree } from '../src/core/files/asyncTree'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

describe('asynchronous workspace tree', () => {
  it('matches the existing tree, including sorting, skips and symlinks', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-tree-'))
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-tree-home-'))
    roots.push(root, home)
    for (const name of [
      'z.md',
      'note10.md',
      'note2.md',
      'nested/x.excalidraw',
      'node_modules/x.md',
      '.hidden/x.md'
    ]) {
      const file = path.join(root, name)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, '')
    }
    fs.symlinkSync(path.join(root, 'nested'), path.join(root, 'linked'), 'dir')
    const core = WorkspaceCore.open({ home })
    try {
      const { id } = core.execute('folder.add', { path: root }).result as { id: string }
      expect(await asyncWorkspaceTree(root)).toEqual(core.files.tree(id))
    } finally {
      core.close()
    }
  })

  it('lets the event loop run while scanning a large directory', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-tree-'))
    roots.push(root)
    for (let index = 0; index < 300; index++) fs.writeFileSync(path.join(root, `${index}.md`), '')
    let yielded = false
    const result = asyncWorkspaceTree(root)
    setImmediate(() => {
      yielded = true
    })
    expect(await result).toHaveLength(300)
    expect(yielded).toBe(true)
  })
})
