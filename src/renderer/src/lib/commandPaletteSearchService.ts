import {
  createCommandPaletteNoteSearchIndex,
  createCommandPaletteSearchIndex,
  searchCommandPalette,
  searchCommandPaletteNotes,
  type CommandPaletteNoteSearchIndex,
  type CommandPaletteSearchIndex
} from './commandPaletteSearch'

type SearchSources = Parameters<typeof createCommandPaletteSearchIndex>[0]

export interface CommandPaletteSearchService {
  updateSources(next: SearchSources): void
  search(query: string, limit?: number): ReturnType<typeof searchCommandPalette>
  searchNotes(
    query: string,
    mode?: Parameters<typeof searchCommandPaletteNotes>[2],
    limit?: number
  ): ReturnType<typeof searchCommandPaletteNotes>
}

// Keep large indexes in one mutable owner, outside React render closure contexts.
export function createCommandPaletteSearchService(
  initialSources: SearchSources
): CommandPaletteSearchService {
  let sources = initialSources
  let notesIndex: CommandPaletteNoteSearchIndex | undefined
  let index: CommandPaletteSearchIndex | undefined

  const getNotesIndex = (): CommandPaletteNoteSearchIndex => {
    notesIndex ??= createCommandPaletteNoteSearchIndex(sources.notes)
    return notesIndex
  }

  return {
    updateSources(next: SearchSources): void {
      if (next.notes !== sources.notes) notesIndex = undefined
      if (
        next.notes !== sources.notes ||
        next.projects !== sources.projects ||
        next.drawings !== sources.drawings ||
        next.resources !== sources.resources
      ) {
        index = undefined
      }
      sources = next
    },
    search(query: string, limit = 20) {
      index ??= createCommandPaletteSearchIndex(sources, getNotesIndex())
      return searchCommandPalette(index, query, limit)
    },
    searchNotes(
      query: string,
      mode: Parameters<typeof searchCommandPaletteNotes>[2] = 'name',
      limit = 15
    ) {
      return searchCommandPaletteNotes(getNotesIndex(), query, mode, limit)
    }
  }
}
