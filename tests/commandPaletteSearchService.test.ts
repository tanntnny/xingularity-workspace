import { describe, expect, it, vi } from 'vitest'
import type { NoteListItem } from '../src/shared/types'
import * as search from '../src/renderer/src/lib/commandPaletteSearch'
import { createCommandPaletteSearchService } from '../src/renderer/src/lib/commandPaletteSearchService'

const note: NoteListItem = {
  relPath: 'alpha.md',
  name: 'alpha.md',
  dir: '',
  tags: [],
  createdAt: '2026-01-01',
  updatedAt: '2026-01-01',
  bodyPreview: 'A needle in the notebook'
}

describe('command palette search ownership', () => {
  it('builds lazily and shares the note index between both search paths', () => {
    const build = vi.spyOn(search, 'createCommandPaletteNoteSearchIndex')
    const combinedBuild = vi.spyOn(search, 'createCommandPaletteSearchIndex')
    try {
      const sources = { notes: [note], projects: [], drawings: [], resources: [] }
      const service = createCommandPaletteSearchService(sources)
      service.updateSources(sources)
      expect(build).not.toHaveBeenCalled()
      expect(service.searchNotes('alpha')).toHaveLength(1)
      expect(service.search('alpha')).toHaveLength(1)
      expect(build).toHaveBeenCalledTimes(1)
      expect(combinedBuild.mock.calls[0][1]).toBe(build.mock.results[0].value)
      service.searchNotes('needle', 'body')
      service.search('@needle')
      expect(build).toHaveBeenCalledTimes(1)
    } finally {
      vi.restoreAllMocks()
    }
  })

  it('stable callbacks search updated content and paths after invalidation', () => {
    const sources = { notes: [note], projects: [], drawings: [], resources: [] }
    const service = createCommandPaletteSearchService(sources)
    const searchNotes = service.searchNotes
    service.search('alpha')
    service.updateSources({
      ...sources,
      notes: [
        {
          ...note,
          name: 'renamed.md',
          relPath: 'left/renamed.md',
          bodyPreview: 'Replacement content'
        }
      ]
    })
    expect(service.searchNotes).toBe(searchNotes)
    expect(searchNotes('alpha')).toEqual([])
    expect(searchNotes('renamed')[0].subtitle).toBe('left/renamed.md')
    expect(service.search('@needle')).toEqual([])
    expect(service.search('@Replacement')[0].subtitle).toBe('left/renamed.md')
    service.updateSources({ ...sources, notes: [] })
    expect(searchNotes('renamed')).toEqual([])
  })
})
