import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { WorkspaceFilesPanel } from '../src/renderer/src/pages/WorkspaceFilesPage'

const mocks = vi.hoisted(() => ({
  selection: { kind: 'file', folderId: 'folder-1', relPath: 'Notes/Hello.md' }
}))

vi.mock('../src/renderer/src/app/workspaceStore', () => ({
  reportError: vi.fn(),
  runOperation: vi.fn()
}))
vi.mock('../src/renderer/src/app/navigation', () => ({
  useNavigation: (
    selector: (state: { fileSelection: unknown; selectFile: () => void }) => unknown
  ) => selector({ fileSelection: mocks.selection, selectFile: vi.fn() })
}))
vi.mock('../src/renderer/src/app/filesStore', () => ({
  useFilesStore: (selector: (state: { notes: unknown[] }) => unknown) => selector({ notes: [] })
}))
vi.mock('../src/renderer/src/platform', () => ({
  requireWorkspaceApi: () => ({ files: { backlinks: () => Promise.resolve([]) } })
}))

describe('Workspace Files note details panel', () => {
  it('stacks the outline and backlinks as separate panel sections', () => {
    const markup = renderToStaticMarkup(createElement(WorkspaceFilesPanel))

    expect(markup).toContain('data-testid="note-details-panel"')
    expect(markup).toContain('data-workspace-scrollport="true"')
    expect(markup).toContain('>Outline</h2>')
    expect(markup).toContain('No headings yet.')
    expect(markup).toContain('data-testid="note-backlinks"')
    expect(markup).toContain('Linked from')
    expect(markup).toContain('No other note links here.')
  })
})
