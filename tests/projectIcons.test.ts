import { describe, expect, it } from 'vitest'
import {
  createRandomProjectIcon,
  normalizeProjectIcon,
  PROJECT_ICON_COLORS,
  toLucideGlyph
} from '../src/shared/projectIcons'

describe('project icon helpers', () => {
  it('creates deterministic icon for same seed', () => {
    const first = createRandomProjectIcon('project-seed')
    const second = createRandomProjectIcon('project-seed')
    expect(first).toEqual(second)
    expect(first.set).toBe('lucide')
    expect(first.variant).toBe('outlined')
    expect(PROJECT_ICON_COLORS).toContain(first.color)
  })

  it('creates different icons for different seeds', () => {
    const first = createRandomProjectIcon('project-a')
    const second = createRandomProjectIcon('project-b')
    expect(first).not.toEqual(second)
  })

  it('normalizes legacy shape icons into the current model', () => {
    expect(
      normalizeProjectIcon(
        {
          shape: 'diamond',
          variant: 'outlined',
          color: '#38bdf8'
        },
        'alpha'
      )
    ).toEqual({
      set: 'lucide',
      glyph: 'folder-kanban',
      shape: undefined,
      variant: 'outlined',
      color: '#38bdf8'
    })
  })

  it('keeps Lucide glyphs as they are', () => {
    expect(
      normalizeProjectIcon(
        {
          set: 'lucide',
          glyph: 'sparkles',
          variant: 'outlined',
          color: '#60a5fa'
        },
        'beta'
      )
    ).toEqual({
      set: 'lucide',
      glyph: 'sparkles',
      shape: undefined,
      variant: 'outlined',
      color: '#60a5fa'
    })
  })

  it('keeps a saved Tabler glyph whose name is the same in Lucide', () => {
    expect(
      normalizeProjectIcon(
        { set: 'tabler', glyph: 'rocket', variant: 'filled', color: '#38bdf8' },
        'gamma'
      )
    ).toEqual({
      set: 'lucide',
      glyph: 'rocket',
      shape: undefined,
      variant: 'outlined',
      color: '#38bdf8'
    })
  })

  it('maps saved Tabler glyphs with different Lucide names', () => {
    expect(
      normalizeProjectIcon(
        { set: 'tabler', glyph: 'device-desktop', variant: 'outlined', color: '#38bdf8' },
        'delta'
      ).glyph
    ).toBe('monitor')
    expect(toLucideGlyph('bulb-filled')).toBe('lightbulb')
    expect(toLucideGlyph('heart-filled')).toBe('heart')
  })

  it('passes through a Tabler glyph with no known Lucide name', () => {
    expect(toLucideGlyph('3d-cube-sphere')).toBe('3d-cube-sphere')
  })

  it('remaps low-contrast project colors deterministically', () => {
    const first = normalizeProjectIcon(
      { glyph: 'rocket', variant: 'filled', color: '#334155' },
      'legacy-project'
    )
    const second = normalizeProjectIcon(
      { glyph: 'rocket', variant: 'filled', color: '#334155' },
      'legacy-project'
    )

    expect(first.color).not.toBe('#334155')
    expect(PROJECT_ICON_COLORS).toContain(first.color)
    expect(second.color).toBe(first.color)
  })
})
