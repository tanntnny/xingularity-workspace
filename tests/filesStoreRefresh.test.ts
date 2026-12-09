import { beforeEach, expect, it, vi } from 'vitest'
import type { WorkspaceFileNode } from '../src/shared/workspaceFiles'

const mocks = vi.hoisted(() => ({ tree: vi.fn(), notes: vi.fn(), reportError: vi.fn() }))
vi.mock('../src/renderer/src/platform', () => ({
  requireWorkspaceApi: () => ({ files: { tree: mocks.tree, notes: mocks.notes } })
}))
vi.mock('../src/renderer/src/app/workspaceStore', () => ({ reportError: mocks.reportError }))

import { loadNotes, loadTree, useFilesStore } from '../src/renderer/src/app/filesStore'

beforeEach(() => {
  mocks.tree.mockReset()
  mocks.notes.mockReset()
  mocks.reportError.mockReset()
  useFilesStore.setState({ trees: {}, notes: [] })
})

it('re-reads the tree when a refresh arrives during an earlier request', async () => {
  let finish!: (value: WorkspaceFileNode[]) => void
  const first = new Promise<WorkspaceFileNode[]>((resolve) => {
    finish = resolve
  })
  mocks.tree
    .mockReturnValueOnce(first)
    .mockResolvedValueOnce([{ kind: 'note', name: 'new.md', relPath: 'new.md' }])
  const pending = loadTree('folder')
  const refreshed = loadTree('folder')
  finish([{ kind: 'note', name: 'old.md', relPath: 'old.md' }])
  await Promise.all([pending, refreshed])
  expect(mocks.tree).toHaveBeenCalledTimes(2)
  expect(useFilesStore.getState().trees.folder?.map((node) => node.name)).toEqual(['new.md'])
  expect(mocks.reportError).not.toHaveBeenCalled()
})

it('re-reads note summaries when an index update arrives during a request', async () => {
  let finish!: (value: never[]) => void
  const first = new Promise<never[]>((resolve) => {
    finish = resolve
  })
  mocks.notes.mockReturnValueOnce(first).mockResolvedValueOnce([{ relPath: 'new.md' }])
  const pending = loadNotes()
  const refreshed = loadNotes()
  finish([])
  await Promise.all([pending, refreshed])
  expect(mocks.notes).toHaveBeenCalledTimes(2)
  expect(useFilesStore.getState().notes).toEqual([{ relPath: 'new.md' }])
})
