import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { CommandPaletteMatchText } from '../src/renderer/src/components/CommandPaletteMatchText'
import type {
  NoteListItem,
  NoteTreeExcalidrawFile,
  Project,
  ResourceRef
} from '../src/shared/types'
import {
  createCommandPaletteCommandSearchIndex,
  createCommandPaletteBodyExcerpt,
  createCommandPaletteSearchIndex,
  createCommandPaletteNoteSearchIndex,
  createCommandPaletteProjectSearchIndex,
  parseCommandPaletteSearchInput,
  searchCommandPalette,
  searchCommandPaletteCommands,
  searchCommandPaletteNotes,
  searchCommandPaletteProjects
} from '../src/renderer/src/lib/commandPaletteSearch'

const NOTE: NoteListItem = {
  relPath: 'Projects/Research/Roadmap.md',
  name: 'Roadmap.md',
  dir: 'Projects/Research',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
  tags: ['planning'],
  bodyPreview: 'A launch plan with a needle in the middle of the roadmap.',
  mentionTargets: ['release planning']
}

const PROJECT: Project = {
  id: 'project-1',
  name: 'Apollo Launch',
  summary: 'Coordinate the launch plan',
  folderPath: 'Projects/Research',
  state: 'active',
  updatedAt: '2026-01-03T00:00:00.000Z',
  icon: {
    variant: 'outlined',
    color: '#74a9df'
  }
}

const DRAWING: NoteTreeExcalidrawFile = {
  id: 'excalidraw:Design/System Map.excalidraw',
  kind: 'excalidraw',
  relPath: 'Design/System Map.excalidraw',
  name: 'System Map.excalidraw',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-04T00:00:00.000Z',
  metadata: {
    title: 'Component map',
    description: 'Storyboard for the workspace navigation',
    tags: ['architecture', 'visual spec']
  }
}

const RESOURCE: ResourceRef = {
  id: 'resource-reference-1',
  type: 'external',
  provider: 'web',
  kind: 'url',
  title: 'Navigation reference',
  canonicalUri: 'https://example.com/workspace-navigation',
  sourceOfTruth: 'external',
  access: 'read-only',
  state: 'available',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-05T00:00:00.000Z',
  labels: [{ key: 'topic', value: 'visual spec' }]
}

describe('command palette search metadata', () => {
  it('recognizes only a leading type cue and preserves the remaining query', () => {
    expect(parseCommandPaletteSearchInput('note test note')).toEqual({
      mode: 'name',
      query: 'test note',
      preferredKind: 'note'
    })
    expect(parseCommandPaletteSearchInput('proj isesc')).toEqual({
      mode: 'name',
      query: 'isesc',
      preferredKind: 'project'
    })
    expect(parseCommandPaletteSearchInput('notes project')).toEqual({
      mode: 'name',
      query: 'project',
      preferredKind: 'note'
    })
    expect(parseCommandPaletteSearchInput('@note contents')).toEqual({
      mode: 'body',
      query: 'note contents'
    })
  })

  it('interleaves all entity kinds and boosts a cue without filtering other matches', () => {
    const index = createCommandPaletteSearchIndex({
      notes: [{ ...NOTE, name: 'Atlas Plan.md', relPath: 'Atlas Plan.md', dir: '' }],
      projects: [{ ...PROJECT, name: 'Atlas Plan', summary: '' }],
      drawings: [{ ...DRAWING, name: 'Atlas Plan.excalidraw', relPath: 'Atlas Plan.excalidraw' }],
      resources: [{ ...RESOURCE, title: 'Atlas Plan', canonicalUri: 'https://example.com/atlas' }]
    })

    const results = searchCommandPalette(index, 'project atlas plan')

    expect(results.map((result) => result.kind)).toContain('note')
    expect(results.map((result) => result.kind)).toContain('drawing')
    expect(results.map((result) => result.kind)).toContain('project')
    expect(results.map((result) => result.kind)).toContain('resource')
    expect(results[0]?.kind).toBe('project')
    expect(results.map((result) => result.kind)).toEqual(
      expect.arrayContaining(['note', 'drawing', 'project', 'resource'])
    )
  })

  it('searches drawing metadata and resource labels and URIs', () => {
    const index = createCommandPaletteSearchIndex({
      notes: [],
      projects: [],
      drawings: [DRAWING],
      resources: [RESOURCE]
    })

    expect(searchCommandPalette(index, 'storyboard navigation')[0]).toMatchObject({
      kind: 'drawing',
      title: 'Component map',
      tags: ['architecture', 'visual spec']
    })
    expect(searchCommandPalette(index, 'workspace navigation')[0]).toMatchObject({
      kind: 'resource',
      title: 'Navigation reference',
      value: 'resource:resource-reference-1'
    })
  })

  it('shows the ten most recently updated items for a cue-only query', () => {
    const projects = Array.from({ length: 12 }, (_, index) => ({
      ...PROJECT,
      id: `project-${index}`,
      name: `Project ${index}`,
      updatedAt: `2026-01-${String(index + 1).padStart(2, '0')}T00:00:00.000Z`
    }))
    const index = createCommandPaletteSearchIndex({
      notes: [NOTE],
      projects,
      drawings: [],
      resources: []
    })

    const results = searchCommandPalette(index, 'proj')

    expect(results).toHaveLength(10)
    expect(results.every((result) => result.kind === 'project')).toBe(true)
    expect(results[0]?.title).toBe('Project 11')
    expect(results[9]?.title).toBe('Project 2')
  })

  it('highlights visible command labels while preserving fuzzy ranking', () => {
    const index = createCommandPaletteCommandSearchIndex([
      {
        value: '>go projects',
        label: 'Go to Projects',
        keywords: ['workspace']
      }
    ])

    const [result] = searchCommandPaletteCommands(index, 'gpr')

    expect(result.highlights?.title).toEqual([
      { start: 0, end: 1 },
      { start: 6, end: 8 }
    ])
  })

  it('highlights matching note titles and individual folder breadcrumbs', () => {
    const index = createCommandPaletteNoteSearchIndex([NOTE])

    const [result] = searchCommandPaletteNotes(index, 'research', 'name', 10)

    expect(result.highlights?.title).toEqual([])
    expect(result.highlights?.folders?.[0]).toEqual([])
    expect(result.highlights?.folders?.[1]).toEqual([{ start: 0, end: 8 }])
  })

  it('highlights a fuzzy command-style match as separate characters in visible text', () => {
    const index = createCommandPaletteNoteSearchIndex([
      {
        ...NOTE,
        name: 'Go Projects.md',
        relPath: 'Go Projects.md',
        dir: ''
      }
    ])

    const [result] = searchCommandPaletteNotes(index, 'gpr', 'name', 10)
    const title = result.title
    const ranges = result.highlights?.title ?? []

    expect(ranges.map((range) => title.slice(range.start, range.end))).toEqual(['G', 'Pr'])
  })

  it('returns a bounded body excerpt with correctly shifted highlight ranges', () => {
    const body = `${'context '.repeat(18)}needle ${'tail '.repeat(18)}`
    const excerpt = createCommandPaletteBodyExcerpt(body, 'needle', 40)

    expect(excerpt).toBeDefined()
    expect(excerpt!.text.length).toBeLessThanOrEqual(44)
    expect(excerpt!.highlights.map((range) => excerpt!.text.slice(range.start, range.end))).toEqual(
      ['needle']
    )
  })

  it('searches and highlights visible project summaries', () => {
    const index = createCommandPaletteProjectSearchIndex([PROJECT])

    const [result] = searchCommandPaletteProjects(index, 'launch', 10)

    expect(result.title).toBe('Apollo Launch')
    expect(result.subtitle).toBe('Coordinate the launch plan')
    expect(result.icon).toEqual(PROJECT.icon)
    expect(result.highlights?.title).toEqual([{ start: 7, end: 13 }])
    expect(result.highlights?.subtitle).toEqual([{ start: 15, end: 21 }])
  })

  it('highlights diacritic-insensitive matches against the original title', () => {
    const index = createCommandPaletteNoteSearchIndex([
      {
        ...NOTE,
        name: 'Café Roadmap.md',
        relPath: 'Café Roadmap.md',
        dir: ''
      }
    ])

    const [result] = searchCommandPaletteNotes(index, 'cafe', 'name', 10)

    expect(result.title).toBe('Café Roadmap')
    expect(result.highlights?.title).toEqual([{ start: 0, end: 4 }])
  })

  it('renders highlighted text as safe semantic markup', () => {
    const markup = renderToStaticMarkup(
      createElement(CommandPaletteMatchText, {
        text: '<script>launch</script>',
        ranges: [{ start: 8, end: 14 }]
      })
    )

    expect(markup).toContain('&lt;script&gt;')
    expect(markup).toContain('<mark')
    expect(markup).toContain('>launch</mark>')
    expect(markup).toContain('class="search-match-highlight"')
    expect(markup).not.toContain('<script>')
  })
})
