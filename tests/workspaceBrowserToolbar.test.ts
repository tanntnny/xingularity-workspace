import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { WorkspaceBrowserToolbar } from '../src/renderer/src/components/WorkspaceBrowserToolbar'

describe('Workspace browser toolbar', () => {
  it('shows search and text-only Cards/List controls', () => {
    const markup = renderToStaticMarkup(
      createElement(WorkspaceBrowserToolbar, {
        query: '',
        onQueryChange: () => undefined,
        view: 'cards',
        onViewChange: () => undefined
      })
    )
    const buttons = markup.match(/<button\b[\s\S]*?<\/button>/g) ?? []

    expect(markup).toContain('aria-label="Search Workspace files"')
    expect(markup).toContain('placeholder="Search Workspace…"')
    expect(markup).toContain('Cards')
    expect(markup).toContain('List')
    expect(markup).not.toContain('All files')
    expect(markup).not.toContain('Collapse all folders')
    expect(buttons).toHaveLength(2)
    expect(buttons.join('')).not.toContain('<svg')
  })
})
