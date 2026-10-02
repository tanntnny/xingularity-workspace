import { describe, expect, it } from 'vitest'

import {
  PROJECT_ICON_CATALOG,
  PROJECT_ICON_PICKER_RESULT_LIMIT,
  getProjectIconCatalogEntry,
  searchProjectIcons
} from '../src/renderer/src/lib/projectIconCatalog'
import { PROJECT_ICON_SYMBOLS } from '../src/shared/projectIcons'

describe('project icon catalog', () => {
  it('loads the full Lucide catalog', () => {
    expect(PROJECT_ICON_CATALOG.length).toBeGreaterThan(1500)

    const rocket = getProjectIconCatalogEntry('rocket')

    expect(rocket.glyph).toBe('rocket')
    expect(rocket.label).toBe('Rocket')
    expect(rocket.icon).toBeDefined()
  })

  it('keeps every canonical project icon available', () => {
    for (const glyph of PROJECT_ICON_SYMBOLS) {
      expect(getProjectIconCatalogEntry(glyph).glyph).toBe(glyph)
    }
  })

  it('shows the default project icon for a glyph Lucide does not have', () => {
    const entry = getProjectIconCatalogEntry('3d-cube-sphere')

    expect(entry.glyph).toBe(PROJECT_ICON_SYMBOLS[0])
  })
})

describe('project icon search', () => {
  it('keeps the blank picker bounded and includes the current icon', () => {
    const result = searchProjectIcons('', { glyph: 'anchor' })

    expect(result.entries.length).toBeLessThanOrEqual(PROJECT_ICON_PICKER_RESULT_LIMIT)
    expect(result.isTruncated).toBe(false)
    expect(result.entries[0].glyph).toBe('anchor')
  })

  it('ranks exact icon names before broader matches', () => {
    const result = searchProjectIcons('rocket')

    expect(result.entries[0].glyph).toBe('rocket')
    expect(result.entries.some((entry) => entry.glyph === 'briefcase')).toBe(false)
  })

  it('caps broad searches and reports that more results are available', () => {
    const result = searchProjectIcons('a')

    expect(result.totalMatches).toBeGreaterThan(PROJECT_ICON_PICKER_RESULT_LIMIT)
    expect(result.entries).toHaveLength(PROJECT_ICON_PICKER_RESULT_LIMIT)
    expect(result.isTruncated).toBe(true)
  })

  it('returns an accessible empty state for an unknown name', () => {
    const result = searchProjectIcons('not-a-real-project-icon')

    expect(result.entries).toHaveLength(0)
    expect(result.totalMatches).toBe(0)
    expect(result.isTruncated).toBe(false)
  })
})
