import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { WorkspaceFilesPage } from '../src/renderer/src/pages/WorkspaceFilesPage'
import type { WorkspaceFolder } from '../src/shared/workspaceFiles'

const mocks = vi.hoisted(() => ({
  reportError: vi.fn(),
  runOperation: vi.fn(),
  selectFile: vi.fn(),
  selection: { kind: 'root', folderId: 'folder-1' },
  trees: {
    'folder-1': [{ kind: 'folder', name: 'Nested', relPath: 'nested', children: [] }]
  }
}))
vi.mock('../src/renderer/src/app/workspaceStore', () => mocks)
vi.mock('../src/renderer/src/app/navigation', () => ({
  useNavigation: (
    selector: (state: { fileSelection: unknown; selectFile: () => void }) => unknown
  ) => selector({ fileSelection: mocks.selection, selectFile: mocks.selectFile })
}))
vi.mock('../src/renderer/src/app/filesStore', () => ({
  useFilesStore: () => ({ trees: mocks.trees, notes: [] }),
  findNode: () => null,
  loadNotes: vi.fn(),
  loadTree: vi.fn(),
  scheduleFolderRefresh: vi.fn()
}))
vi.mock('../src/renderer/src/platform', () => ({
  requireWorkspaceApi: () => ({ files: {} })
}))

const folder: WorkspaceFolder = {
  id: 'folder-1',
  name: 'Notes',
  path: '/tmp/notes',
  available: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z'
}

describe('Workspace Files folder icons', () => {
  it('uses the two-color folder variants in the tree and folder overview', () => {
    const markup = renderToStaticMarkup(createElement(WorkspaceFilesPage, { folders: [folder] }))

    expect(markup).toContain('data-testid="workspace-files-page"')
    expect(markup).toContain('data-testid="workspace-file-selection-panel"')
    expect(markup).toContain('data-testid="folder-overview"')
    expect(markup).toContain('M32.336 12h-6.562')
    expect(markup).toContain('M30 10h-6.562')
    expect(markup.match(/<linearGradient/g)?.length).toBeGreaterThanOrEqual(2)
  })
})
