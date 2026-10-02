import { ICON_CATALOG, getCatalogIcon } from '@xingular/ui/ui/icon-catalog'
import type { FilledIcon } from '@xingular/ui/ui/icons'
import type { ProjectIconSymbol, ProjectIconStyle } from '../../../shared/types'
import { PROJECT_ICON_SYMBOLS } from '../../../shared/projectIcons'

export const PROJECT_ICON_PICKER_RESULT_LIMIT = 48

export interface ProjectIconCatalogEntry {
  glyph: ProjectIconSymbol
  label: string
  icon: FilledIcon
  searchText: string
}

function toLabel(glyph: ProjectIconSymbol): string {
  return glyph
    .split('-')
    .map((part) => (part ? `${part[0].toUpperCase()}${part.slice(1)}` : part))
    .join(' ')
}

function createCatalogEntry(glyph: ProjectIconSymbol, icon: FilledIcon): ProjectIconCatalogEntry {
  const label = toLabel(glyph)
  return { glyph, label, icon, searchText: `${label} ${glyph}`.toLowerCase() }
}

export const PROJECT_ICON_CATALOG: ProjectIconCatalogEntry[] = ICON_CATALOG.map((entry) =>
  createCatalogEntry(entry.glyph, entry.Icon)
).sort((left, right) => left.label.localeCompare(right.label))

const DEFAULT_PROJECT_ICON_ENTRY = createCatalogEntry(
  PROJECT_ICON_SYMBOLS[0],
  getCatalogIcon(PROJECT_ICON_SYMBOLS[0]) ?? PROJECT_ICON_CATALOG[0].icon
)

/** Resolves a stored glyph to its icon; an unknown glyph shows the default project icon. */
export function getProjectIconCatalogEntry(glyph: ProjectIconSymbol): ProjectIconCatalogEntry {
  const icon = getCatalogIcon(glyph)
  return icon ? createCatalogEntry(glyph, icon) : DEFAULT_PROJECT_ICON_ENTRY
}

function getSearchRank(entry: ProjectIconCatalogEntry, query: string): number {
  const normalizedGlyph = entry.glyph.toLowerCase()
  const normalizedLabel = entry.label.toLowerCase()
  if (normalizedGlyph === query || normalizedLabel === query) return 0
  if (normalizedGlyph.startsWith(query) || normalizedLabel.startsWith(query)) return 1
  return 2
}

export function getFeaturedProjectIconEntries(
  currentIcon?: Pick<ProjectIconStyle, 'glyph'>
): ProjectIconCatalogEntry[] {
  const entries: ProjectIconCatalogEntry[] = []
  const seen = new Set<string>()

  const addEntry = (glyph: ProjectIconSymbol | undefined): void => {
    if (!glyph) return

    const entry = getProjectIconCatalogEntry(glyph)
    if (seen.has(entry.glyph)) return

    seen.add(entry.glyph)
    entries.push(entry)
  }

  addEntry(currentIcon?.glyph)
  for (const glyph of PROJECT_ICON_SYMBOLS) {
    addEntry(glyph)
  }

  return entries.slice(0, PROJECT_ICON_PICKER_RESULT_LIMIT)
}

export interface ProjectIconSearchResult {
  entries: ProjectIconCatalogEntry[]
  totalMatches: number
  isTruncated: boolean
}

export function searchProjectIcons(
  query: string,
  currentIcon?: Pick<ProjectIconStyle, 'glyph'>
): ProjectIconSearchResult {
  const normalizedQuery = query.trim().toLowerCase()
  if (!normalizedQuery) {
    const entries = getFeaturedProjectIconEntries(currentIcon)
    return { entries, totalMatches: entries.length, isTruncated: false }
  }

  const matches = PROJECT_ICON_CATALOG.filter((entry) => entry.searchText.includes(normalizedQuery))
  matches.sort((left, right) => {
    const rankOrder = getSearchRank(left, normalizedQuery) - getSearchRank(right, normalizedQuery)
    if (rankOrder !== 0) return rankOrder

    return left.label.localeCompare(right.label)
  })

  return {
    entries: matches.slice(0, PROJECT_ICON_PICKER_RESULT_LIMIT),
    totalMatches: matches.length,
    isTruncated: matches.length > PROJECT_ICON_PICKER_RESULT_LIMIT
  }
}
