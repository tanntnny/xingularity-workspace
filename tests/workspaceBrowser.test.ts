import { describe, expect, it } from 'vitest'
import {
  readBrowserStrings,
  readBrowserFilter,
  readBrowserView,
  workspaceBrowserItems
} from '../src/renderer/src/lib/workspaceBrowser'
import type { WorkspaceObject } from '../src/shared/workspaceObjects'

const items: WorkspaceObject[] = [
  { id: 'folder', path: 'Research', name: 'Research', kind: 'folder', updatedAt: '' },
  { id: 'doc', path: 'Research/Brief.md', name: 'Brief', kind: 'doc', updatedAt: '' },
  { id: 'sheet', path: 'Research/Budget.sheet.json', name: 'Budget', kind: 'sheet', updatedAt: '' },
  { id: 'drawing', path: 'Canvas.excalidraw', name: 'Canvas', kind: 'drawing', updatedAt: '' },
  { id: 'project', path: 'Launch', name: 'Launch', kind: 'project', updatedAt: '' },
  {
    id: 'project',
    path: 'Launch/project.md',
    name: 'Project',
    kind: 'doc',
    role: 'project',
    updatedAt: ''
  }
]
const defaults = {
  folder: '',
  query: '',
  filter: 'all',
  stars: [],
  recent: [],
  view: 'cards' as const
}

describe('Workspace browser state and hierarchy', () => {
  it('defaults invalid presentations to Cards and rejects malformed selection state', () => {
    expect(readBrowserView(null)).toBe('cards')
    expect(readBrowserView('table')).toBe('cards')
    expect(readBrowserView('list')).toBe('list')
    expect(readBrowserFilter('invalid')).toBe('all')
    expect(readBrowserFilter('sheet')).toBe('sheet')
    expect(readBrowserStrings('{broken')).toEqual([])
    expect(readBrowserStrings('["one",null,2,"one","two"]')).toEqual(['one', 'two'])
  })

  it('shows immediate folder contents in Cards and nests the same objects in List', () => {
    expect(workspaceBrowserItems(items, defaults).map((item) => item.path)).toEqual([
      'Launch',
      'Research',
      'Canvas.excalidraw'
    ])
    const list = workspaceBrowserItems(items, { ...defaults, view: 'list' })
    expect(list.find((item) => item.id === 'folder')?.children?.map((item) => item.id)).toEqual([
      'doc',
      'sheet'
    ])
    expect(
      workspaceBrowserItems(items, { ...defaults, folder: 'Research' }).map((item) => item.id)
    ).toEqual(['doc', 'sheet'])
    expect(
      workspaceBrowserItems(items, { ...defaults, folder: 'Research', view: 'list' }).map(
        (item) => item.id
      )
    ).toEqual(['doc', 'sheet'])
  })

  it('retains ancestor folders for filtered Sheet results without duplicating objects', () => {
    const result = workspaceBrowserItems(items, { ...defaults, filter: 'sheet', view: 'list' })
    expect(result).toHaveLength(1)
    expect(result[0].id).toBe('folder')
    expect(result[0].children?.map((item) => item.id)).toEqual(['sheet'])
    expect(
      workspaceBrowserItems(items, {
        ...defaults,
        folder: 'Launch',
        query: ' budget ',
        view: 'list'
      })[0].children?.[0].id
    ).toBe('sheet')
  })

  it('keeps Project folders and their marker documents separate despite shared domain IDs', () => {
    const project = workspaceBrowserItems(items, { ...defaults, view: 'list' })[0]
    expect(project.path).toBe('Launch')
    expect(project.children?.[0].path).toBe('Launch/project.md')
    expect(items[0]).not.toHaveProperty('children')
  })

  it('retains recent order and searches the same canonical objects in both layouts', () => {
    const recent = ['sheet', 'drawing', 'doc']
    for (const view of ['cards', 'list'] as const) {
      expect(
        workspaceBrowserItems(items, { ...defaults, filter: 'recent', recent, view }).map(
          (item) => item.id
        )
      ).toEqual(recent)
      expect(
        workspaceBrowserItems(items, {
          ...defaults,
          filter: 'starred',
          stars: ['sheet'],
          view
        }).map((item) => item.id)
      ).toEqual(['sheet'])
    }
  })
})
