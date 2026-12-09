import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CoreError, WorkspaceCore } from '../src/core'
import {
  isOpenedFolderId,
  resolveNoteImageSource,
  relativeFromNote
} from '../src/shared/workspaceFiles'

let home: string
let notesDir: string
let core: WorkspaceCore
let folderId: string

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-files-'))
  notesDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-notes-')))
  core = WorkspaceCore.open({ home, now: () => new Date('2026-03-02T09:00:00.000Z') })
  folderId = (core.execute('folder.add', { path: notesDir }).result as { id: string }).id
})

afterEach(() => {
  core.close()
  fs.rmSync(home, { recursive: true, force: true })
  fs.rmSync(notesDir, { recursive: true, force: true })
})

function codeOf(fn: () => unknown): string {
  try {
    fn()
  } catch (error) {
    expect(error).toBeInstanceOf(CoreError)
    return (error as CoreError).code
  }
  return 'no-error'
}

function writeDisk(relPath: string, content: string): void {
  const target = path.join(notesDir, relPath)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, content)
}

describe('folders', () => {
  it('adds, renames and removes a folder without touching its files', () => {
    writeDisk('keep.md', 'hello')
    const [folder] = core.files.listFolders()
    expect(folder).toMatchObject({ id: folderId, path: notesDir, available: true })
    expect(folder.name).toBe(path.basename(notesDir))
    core.execute('folder.rename', { folderId, name: 'Notes' })
    expect(core.files.listFolders()[0].name).toBe('Notes')
    expect(codeOf(() => core.execute('folder.add', { path: notesDir }))).toBe('conflict')
    core.execute('folder.remove', { folderId })
    expect(core.files.listFolders()).toEqual([])
    expect(fs.existsSync(path.join(notesDir, 'keep.md'))).toBe(true)
  })

  it('rejects relative and missing paths', () => {
    expect(codeOf(() => core.execute('folder.add', { path: 'relative/dir' }))).toBe('invalid-input')
    expect(codeOf(() => core.execute('folder.add', { path: path.join(notesDir, 'nope') }))).toBe(
      'not-found'
    )
  })
})

describe('files', () => {
  it('lists notes, drawings and folders, skipping hidden entries and other files', () => {
    writeDisk('b.md', '')
    writeDisk('a/inner.md', '')
    writeDisk('sketch.excalidraw', '{}')
    writeDisk('image.png', '')
    writeDisk('.hidden/secret.md', '')
    const tree = core.files.tree(folderId)
    expect(tree.map((node) => [node.kind, node.relPath])).toEqual([
      ['folder', 'a'],
      ['note', 'b.md'],
      ['drawing', 'sketch.excalidraw']
    ])
    expect(tree[0].children?.map((node) => node.relPath)).toEqual(['a/inner.md'])
  })

  it('skips dependency, cache and build folders in the tree and the note index', () => {
    writeDisk('notes/today.md', 'real note')
    writeDisk('node_modules/pkg/readme.md', 'package docs')
    writeDisk('dist/chunk.md', 'build output')
    writeDisk('venv/vendor.md', 'dependency docs')
    const tree = core.files.tree(folderId)
    expect(tree.map((node) => node.relPath)).toEqual(['notes'])

    expect(core.files.indexFolder(folderId)).toEqual({ indexed: 1, removed: 0 })
    expect(core.files.notes(folderId).map((note) => note.relPath)).toEqual(['notes/today.md'])

    core.files.indexPath(folderId, 'node_modules')
    core.files.indexPath(folderId, 'node_modules/pkg/readme.md')
    expect(core.files.notes(folderId).map((note) => note.relPath)).toEqual(['notes/today.md'])
  })

  it('skips symbolic links instead of following them into the tree or the index', () => {
    writeDisk('real/note.md', 'real')
    fs.symlinkSync(path.join(notesDir, 'real'), path.join(notesDir, 'linked'), 'dir')
    fs.symlinkSync(
      path.join(notesDir, 'real/note.md'),
      path.join(notesDir, 'linked-note.md'),
      'file'
    )
    expect(core.files.tree(folderId).map((node) => node.relPath)).toEqual(['real'])
    expect(core.files.indexFolder(folderId)).toEqual({ indexed: 1, removed: 0 })
    core.files.indexPath(folderId, 'linked')
    core.files.indexPath(folderId, 'linked-note.md')
    expect(core.files.notes(folderId).map((note) => note.relPath)).toEqual(['real/note.md'])
  })

  it('adds a folder that is itself a symbolic link', () => {
    writeDisk('note.md', '# Through the link')
    const linkParent = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-link-'))
    const link = path.join(linkParent, 'notes-link')
    fs.symlinkSync(notesDir, link, 'dir')
    try {
      const added = core.execute('folder.add', { path: link }).result as { id: string }
      expect(core.files.listFolders().find((folder) => folder.id === added.id)).toMatchObject({
        path: link,
        available: true
      })
      expect(core.files.tree(added.id).map((node) => node.relPath)).toEqual(['note.md'])
      expect(core.files.indexFolder(added.id)).toEqual({ indexed: 1, removed: 0 })
    } finally {
      fs.rmSync(linkParent, { recursive: true, force: true })
    }
  })

  it('creates, writes with a revision check, moves and deletes', () => {
    const created = core.files.create({ folderId, relPath: 'Ideas/First', kind: 'note' }, 'app')
    expect(created.result).toMatchObject({ relPath: 'Ideas/First.md' })
    expect(
      codeOf(() => core.files.create({ folderId, relPath: 'Ideas/First.md', kind: 'note' }, 'app'))
    ).toBe('conflict')

    const read = core.files.read(folderId, 'Ideas/First.md')
    core.files.write(
      {
        folderId,
        relPath: 'Ideas/First.md',
        content: '# First\n',
        expectedRevision: read.revision
      },
      'app'
    )
    expect(fs.readFileSync(path.join(notesDir, 'Ideas/First.md'), 'utf8')).toBe('# First\n')
    expect(
      codeOf(() =>
        core.files.write(
          {
            folderId,
            relPath: 'Ideas/First.md',
            content: 'stale',
            expectedRevision: read.revision
          },
          'app'
        )
      )
    ).toBe('conflict')

    core.files.move({ folderId, relPath: 'Ideas', toRelPath: 'Archive/Ideas' }, 'app')
    expect(fs.existsSync(path.join(notesDir, 'Archive/Ideas/First.md'))).toBe(true)
    expect(core.files.notes(folderId).map((note) => note.relPath)).toEqual([
      'Archive/Ideas/First.md'
    ])

    core.files.delete({ folderId, relPath: 'Archive' }, 'cli')
    expect(fs.existsSync(path.join(notesDir, 'Archive'))).toBe(false)
    expect(fs.readdirSync(path.join(notesDir, '.trash'))).toHaveLength(1)
    expect(core.files.notes(folderId)).toEqual([])
    const actors = core.store
      .recentChanges(10)
      .map((change) => [change.actor, change.entity, change.op])
    expect(actors[0]).toEqual(['cli', 'note', 'delete'])
  })

  it('refuses paths that leave the folder', () => {
    expect(codeOf(() => core.files.read(folderId, '../outside.md'))).toBe('invalid-input')
    expect(codeOf(() => core.files.read(folderId, '/etc/passwd.md'))).toBe('invalid-input')
    expect(codeOf(() => core.files.read(folderId, '.trash/x.md'))).toBe('invalid-input')
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-outside-'))
    try {
      fs.writeFileSync(path.join(outside, 'secret.md'), 'secret')
      fs.symlinkSync(outside, path.join(notesDir, 'link'))
      expect(codeOf(() => core.files.read(folderId, 'link/secret.md'))).toBe('invalid-input')
    } finally {
      fs.rmSync(outside, { recursive: true, force: true })
    }
  })

  it('only edits notes and drawings', () => {
    writeDisk('data.json', '{}')
    expect(codeOf(() => core.files.read(folderId, 'data.json'))).toBe('invalid-input')
  })

  it('picks a free name', () => {
    writeDisk('Untitled.md', '')
    expect(core.files.availablePath(folderId, '', 'Untitled', 'note')).toBe('Untitled 2.md')
    expect(core.files.availablePath(folderId, 'sub', 'Untitled', 'drawing')).toBe(
      'sub/Untitled.excalidraw'
    )
  })

  it('saves attachments next to the folder root and links them from the note', () => {
    writeDisk('deep/note.md', '')
    const saved = core.files.saveAttachment({
      folderId,
      noteRelPath: 'deep/note.md',
      data: new Uint8Array([1, 2, 3]),
      extension: 'PNG'
    })
    expect(saved.relPath).toMatch(/^attachments\/\d+-pasted\.png$/)
    expect(saved.markdownPath).toBe(`../${saved.relPath}`)
    expect(fs.readFileSync(path.join(notesDir, saved.relPath))).toEqual(Buffer.from([1, 2, 3]))
  })
})

describe('note index', () => {
  it('indexes titles, tags and links, and finds backlinks and search hits', () => {
    writeDisk('target.md', '---\ntags: [alpha]\n---\n# Target Note\nbody text')
    writeDisk('sub/source.md', 'See [[Target]] and [link](../target.md) zebra')
    writeDisk('other.md', 'nothing here')
    expect(core.files.indexFolder(folderId)).toEqual({ indexed: 3, removed: 0 })
    expect(core.files.indexFolder(folderId)).toEqual({ indexed: 0, removed: 0 })

    const target = core.files.notes(folderId).find((note) => note.relPath === 'target.md')
    expect(target).toMatchObject({ title: 'Target Note', tags: ['alpha'] })
    expect(core.files.backlinks(folderId, 'target.md').map((note) => note.relPath)).toEqual([
      'sub/source.md'
    ])
    expect(core.store.search('zebra')).toEqual([
      expect.objectContaining({ entity: 'note', id: `${folderId}:sub/source.md` })
    ])

    fs.rmSync(path.join(notesDir, 'other.md'))
    expect(core.files.indexFolder(folderId)).toEqual({ indexed: 0, removed: 1 })
  })

  it('forgets a file or a folder subtree without reading the whole index', () => {
    writeDisk('a/b.md', 'findme one')
    writeDisk('a/b/c.md', 'findme two')
    writeDisk('a/b/d/e.md', 'findme three')
    writeDisk('a/bc.md', 'findme four')
    writeDisk('a_b/x.md', 'findme five')
    writeDisk('a%b/y.md', 'findme six')
    core.files.indexFolder(folderId)
    const listNoteIndex = vi.spyOn(core.store, 'listNoteIndex')
    const remaining = (): string[] => {
      listNoteIndex.mockClear()
      return core.files
        .notes(folderId)
        .map((note) => note.relPath)
        .sort()
    }
    const searched = (): string[] =>
      core.store
        .search('findme')
        .map((hit) => hit.id.slice(folderId.length + 1))
        .sort()

    core.files.forgetPath(folderId, 'a/b')
    expect(listNoteIndex).not.toHaveBeenCalled()
    expect(remaining()).toEqual(['a%b/y.md', 'a/b.md', 'a/bc.md', 'a_b/x.md'])
    expect(searched()).toEqual(['a%b/y.md', 'a/b.md', 'a/bc.md', 'a_b/x.md'])

    core.files.forgetPath(folderId, 'a/b.md')
    expect(remaining()).toEqual(['a%b/y.md', 'a/bc.md', 'a_b/x.md'])
    // `_` and `%` are names, not patterns.
    core.files.forgetPath(folderId, 'a_')
    core.files.forgetPath(folderId, 'a%')
    expect(remaining()).toEqual(['a%b/y.md', 'a/bc.md', 'a_b/x.md'])
    core.files.forgetPath(folderId, 'a%b')
    expect(remaining()).toEqual(['a/bc.md', 'a_b/x.md'])
    expect(searched()).toEqual(['a/bc.md', 'a_b/x.md'])
    listNoteIndex.mockRestore()
  })

  it('does not read the whole index for a change to a missing or ignored path', () => {
    writeDisk('kept.md', 'kept')
    core.files.indexFolder(folderId)
    const listNoteIndex = vi.spyOn(core.store, 'listNoteIndex')
    core.files.indexPath(folderId, 'gone.md')
    core.files.indexPath(folderId, 'node_modules/pkg/readme.md')
    core.files.indexPath(folderId, 'dist')
    expect(listNoteIndex).not.toHaveBeenCalled()
    listNoteIndex.mockRestore()
    expect(core.files.notes(folderId).map((note) => note.relPath)).toEqual(['kept.md'])
  })

  it('drops a removed folder from search', () => {
    writeDisk('x.md', 'findme')
    core.files.indexFolder(folderId)
    core.execute('folder.remove', { folderId })
    expect(core.store.search('findme')).toEqual([])
  })

  it('indexes in batches and stops early when the store is closing', async () => {
    for (const name of ['a', 'b', 'c', 'd', 'e']) writeDisk(`${name}.md`, `# ${name}`)
    expect(await core.files.indexFolderInBatches(folderId, { batchSize: 2 })).toEqual({
      indexed: 5,
      removed: 0
    })
    expect(core.files.notes(folderId)).toHaveLength(5)
    expect(await core.files.indexFolderInBatches(folderId)).toEqual({ indexed: 0, removed: 0 })

    for (const name of ['f', 'g', 'h']) writeDisk(`${name}.md`, `# ${name}`)
    expect(
      await core.files.indexFolderInBatches(folderId, {
        batchSize: 1,
        shouldStop: () => true
      })
    ).toEqual({ indexed: 0, removed: 0 })
    expect(core.files.notes(folderId)).toHaveLength(5)
  })

  it('applies skip and symlink rules during incremental traversal', async () => {
    writeDisk('real/note.md', '# Real')
    writeDisk('node_modules/pkg/readme.md', '# Dependency')
    writeDisk('.hidden/note.md', '# Hidden')
    fs.symlinkSync(path.join(notesDir, 'real'), path.join(notesDir, 'linked'), 'dir')
    fs.symlinkSync(path.join(notesDir, 'real/note.md'), path.join(notesDir, 'linked.md'), 'file')
    expect(await core.files.indexFolderInBatches(folderId, { batchSize: 1 })).toEqual({
      indexed: 1,
      removed: 0
    })
    expect(core.files.notes(folderId).map((note) => note.relPath)).toEqual(['real/note.md'])
  })

  it('preserves unseen rows when the entry limit truncates the walk', async () => {
    writeDisk('old.md', '# Old')
    core.files.indexFolder(folderId)
    fs.rmSync(path.join(notesDir, 'old.md'))
    const spy = vi.spyOn(fs, 'opendirSync').mockImplementation((() => {
      let count = 0
      return {
        readSync: () =>
          count++ < 20_001
            ? { name: `${count}.excalidraw`, isFile: () => true, isDirectory: () => false }
            : null,
        closeSync: () => undefined
      } as fs.Dir
    }) as typeof fs.opendirSync)
    const asyncSpy = vi.spyOn(fs.promises, 'opendir').mockImplementation((async () => {
      let count = 0
      return {
        read: async () =>
          count++ < 20_001
            ? { name: `${count}.excalidraw`, isFile: () => true, isDirectory: () => false }
            : null,
        close: async () => undefined
      } as unknown as fs.Dir
    }) as typeof fs.promises.opendir)
    try {
      expect(core.files.indexFolder(folderId)).toEqual({ indexed: 0, removed: 0 })
      expect(await core.files.indexFolderInBatches(folderId, { batchSize: 1000 })).toEqual({
        indexed: 0,
        removed: 0
      })
      expect(core.files.notes(folderId)).toHaveLength(1)
    } finally {
      spy.mockRestore()
      asyncSpy.mockRestore()
    }
  })

  it('yields during traversal even when entries are not notes', async () => {
    for (let i = 0; i < 20; i += 1) writeDisk(`noise-${i}.txt`, '')
    let yielded = false
    setImmediate(() => {
      yielded = true
    })
    const result = await core.files.indexFolderInBatches(folderId, { batchSize: 2 })
    expect(yielded).toBe(true)
    expect(result).toEqual({ indexed: 0, removed: 0 })
  })

  it('does not delete unseen rows when a directory cannot be read', async () => {
    writeDisk('unreadable/old.md', '# Old')
    writeDisk('gone.md', '# Gone')
    core.files.indexFolder(folderId)
    fs.rmSync(path.join(notesDir, 'gone.md'))
    const original = fs.opendirSync
    const spy = vi.spyOn(fs, 'opendirSync').mockImplementation(((
      dir: fs.PathLike,
      options?: unknown
    ) => {
      if (String(dir) === path.join(notesDir, 'unreadable')) throw new Error('unreadable')
      return original(dir, options as never)
    }) as typeof fs.opendirSync)
    const originalAsync = fs.promises.opendir
    const asyncSpy = vi.spyOn(fs.promises, 'opendir').mockImplementation((async (dir) => {
      if (String(dir) === path.join(notesDir, 'unreadable')) throw new Error('unreadable')
      return originalAsync(dir)
    }) as typeof fs.promises.opendir)
    try {
      expect(await core.files.indexFolderInBatches(folderId, { batchSize: 1 })).toEqual({
        indexed: 0,
        removed: 0
      })
      expect(
        core.files
          .notes(folderId)
          .map((note) => note.relPath)
          .sort()
      ).toEqual(['gone.md', 'unreadable/old.md'])
      expect(core.files.indexFolder(folderId)).toEqual({ indexed: 0, removed: 0 })
    } finally {
      spy.mockRestore()
      asyncSpy.mockRestore()
    }
    expect(core.files.indexFolder(folderId)).toEqual({ indexed: 0, removed: 1 })
  })

  it('preserves a recreated file and watcher updates during a scan', async () => {
    writeDisk('recreated.md', '# Original')
    core.files.indexFolder(folderId)
    fs.rmSync(path.join(notesDir, 'recreated.md'))
    for (let i = 0; i < 20; i += 1) writeDisk(`noise-${i}.txt`, '')
    setImmediate(() => {
      writeDisk('recreated.md', '# Recreated')
      core.files.indexPath(folderId, 'recreated.md')
    })
    const result = await core.files.indexFolderInBatches(folderId, { batchSize: 1 })
    expect(result.removed).toBe(0)
    expect(core.files.notes(folderId)).toEqual([
      expect.objectContaining({ relPath: 'recreated.md', title: 'Recreated' })
    ])
  })

  it('keeps stale rows if interrupted after traversal has begun', async () => {
    writeDisk('old.md', '# Old')
    core.files.indexFolder(folderId)
    fs.rmSync(path.join(notesDir, 'old.md'))
    for (let i = 0; i < 10; i += 1) writeDisk(`noise-${i}.txt`, '')
    let stop = false
    setImmediate(() => {
      stop = true
    })
    expect(
      await core.files.indexFolderInBatches(folderId, {
        batchSize: 1,
        shouldStop: () => stop
      })
    ).toEqual({ indexed: 0, removed: 0 })
    expect(core.files.notes(folderId)).toEqual([expect.objectContaining({ relPath: 'old.md' })])
  })

  it('stops when the folder is relocated during traversal', async () => {
    for (let i = 0; i < 10; i += 1) writeDisk(`note-${i}.md`, '# Old')
    const destination = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-relocated-'))
    try {
      setImmediate(() => core.execute('folder.relocate', { folderId, path: destination }))
      const result = await core.files.indexFolderInBatches(folderId, { batchSize: 1 })
      expect(result.removed).toBe(0)
      expect(result.indexed).toBeLessThan(10)
      expect(core.files.indexFolder(folderId).removed).toBe(result.indexed)
    } finally {
      fs.rmSync(destination, { recursive: true, force: true })
    }
  })

  it('stops batching when the folder is removed mid-index', async () => {
    for (const name of ['a', 'b', 'c']) writeDisk(`${name}.md`, `findme ${name}`)
    let calls = 0
    const result = await core.files.indexFolderInBatches(folderId, {
      batchSize: 1,
      shouldStop: () => {
        calls += 1
        if (calls === 2) core.execute('folder.remove', { folderId })
        return false
      }
    })
    expect(result.removed).toBe(0)
    expect(result.indexed).toBeLessThan(3)
    expect(core.files.notes(folderId)).toEqual([])
    expect(core.store.search('findme')).toEqual([])
  })
})
describe('approval plans for files', () => {
  it('previews without writing and applies once', () => {
    const plan = core.plan(
      'file.create',
      { folderId, relPath: 'agent', kind: 'note', content: 'hi' },
      'mcp'
    )
    expect(plan.summary).toBe('create note')
    expect(fs.existsSync(path.join(notesDir, 'agent.md'))).toBe(false)
    core.applyPlan(plan.approvalToken, 'mcp')
    expect(fs.readFileSync(path.join(notesDir, 'agent.md'), 'utf8')).toBe('hi')
  })

  it('refuses to apply when the file changed after the preview', () => {
    writeDisk('a.md', 'one')
    const plan = core.plan('file.write', { folderId, relPath: 'a.md', content: 'agent' }, 'mcp')
    writeDisk('a.md', 'edited by hand')
    expect(codeOf(() => core.applyPlan(plan.approvalToken, 'mcp'))).toBe('plan-stale')
    expect(fs.readFileSync(path.join(notesDir, 'a.md'), 'utf8')).toBe('edited by hand')
  })
})

describe('image paths', () => {
  it('maps note-relative sources to the file protocol and back', () => {
    expect(resolveNoteImageSource('f1', 'a/b/note.md', '../../attachments/x%20y.png')).toBe(
      'workspace-file://f1/attachments/x%20y.png'
    )
    expect(resolveNoteImageSource('f1', 'note.md', 'https://example.com/a.png')).toBe(
      'https://example.com/a.png'
    )
    expect(relativeFromNote('a/b/note.md', 'attachments/x y.png')).toBe(
      '../../attachments/x%20y.png'
    )
    expect(relativeFromNote('note.md', 'attachments/x.png')).toBe('attachments/x.png')
  })
})

describe('files opened from outside the Workspace folders', () => {
  let looseDir: string

  beforeEach(() => {
    looseDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-loose-')))
  })

  afterEach(() => {
    fs.rmSync(looseDir, { recursive: true, force: true })
  })

  it('edits a loose file in place without storing, listing or indexing it', () => {
    const file = path.join(looseDir, 'Readme.md')
    fs.writeFileSync(file, '# Hello')
    const ref = core.files.openFile(file)
    expect(isOpenedFolderId(ref.folderId)).toBe(true)
    expect(ref.relPath).toBe('Readme.md')

    const read = core.files.read(ref.folderId, ref.relPath)
    expect(read.content).toBe('# Hello')
    core.files.write({ ...ref, content: '# Changed', expectedRevision: read.revision }, 'app')
    expect(fs.readFileSync(file, 'utf8')).toBe('# Changed')
    expect(
      codeOf(() =>
        core.files.write({ ...ref, content: 'x', expectedRevision: read.revision }, 'app')
      )
    ).toBe('conflict')

    core.files.move({ ...ref, toRelPath: 'Renamed.md' }, 'app')
    expect(fs.existsSync(path.join(looseDir, 'Renamed.md'))).toBe(true)

    expect(core.files.listFolders().map((folder) => folder.id)).toEqual([folderId])
    expect(core.files.notes(ref.folderId)).toEqual([])
    expect(core.store.listNoteIndex(ref.folderId)).toEqual([])

    core.files.closeOpened(ref.folderId)
    expect(codeOf(() => core.files.read(ref.folderId, 'Renamed.md'))).toBe('not-found')
  })

  it('gives a file inside a Workspace folder that folder', () => {
    writeDisk('sub/inside.md', 'inside')
    expect(core.files.openFile(path.join(notesDir, 'sub', 'inside.md'))).toEqual({
      folderId,
      relPath: 'sub/inside.md'
    })
  })

  it('rejects other file types, missing files and relative paths', () => {
    fs.writeFileSync(path.join(looseDir, 'notes.txt'), 'text')
    expect(codeOf(() => core.files.openFile(path.join(looseDir, 'notes.txt')))).toBe(
      'invalid-input'
    )
    expect(codeOf(() => core.files.openFile(path.join(looseDir, 'missing.md')))).toBe('not-found')
    expect(codeOf(() => core.files.openFile('relative.md'))).toBe('invalid-input')
  })

  it('cannot read outside the opened file folder', () => {
    fs.writeFileSync(path.join(looseDir, 'a.md'), 'a')
    const ref = core.files.openFile(path.join(looseDir, 'a.md'))
    expect(codeOf(() => core.files.read(ref.folderId, '../x.md'))).toBe('invalid-input')
  })
})
