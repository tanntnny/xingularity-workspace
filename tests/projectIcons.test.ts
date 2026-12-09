import { describe, expect, it } from 'vitest'
import {
  createRandomProjectIcon,
  normalizeProjectIcon,
  PROJECT_ICON_COLORS,
  toSolarGlyph
} from '../src/shared/projectIcons'

describe('project icon helpers', () => {
  it('creates deterministic Solar icons', () => {
    const first = createRandomProjectIcon('project-seed')
    expect(first).toEqual(createRandomProjectIcon('project-seed'))
    expect(first).not.toEqual(createRandomProjectIcon('another-seed'))
    expect(first.set).toBe('solar')
    expect(first.variant).toBe('outlined')
    expect(PROJECT_ICON_COLORS).toContain(first.color)
  })

  it('converts legacy Lucide and Tabler glyphs without losing color', () => {
    expect(normalizeProjectIcon({ set: 'lucide', glyph: 'briefcase', color: '#60a5fa' }, 'a'))
      .toEqual({ set: 'solar', glyph: 'case', shape: undefined, variant: 'outlined', color: '#60a5fa' })
    expect(normalizeProjectIcon({ set: 'tabler', glyph: 'bulb-filled', color: '#38bdf8' }, 'b').glyph)
      .toBe('lightbulb')
    expect(toSolarGlyph('device-desktop', 'tabler')).toBe('monitor')
    expect(toSolarGlyph('folder-kanban', 'lucide')).toBe('folder-kanban')
  })

  it('preserves Solar glyphs and normalizes legacy shapes deterministically', () => {
    expect(normalizeProjectIcon({ set: 'solar', glyph: 'rocket', color: '#38bdf8' }, 'a').glyph).toBe('rocket')
    const legacy = { shape: 'diamond' as const, color: '#38bdf8' }
    expect(normalizeProjectIcon(legacy, 'a')).toEqual(normalizeProjectIcon(legacy, 'a'))
    expect(normalizeProjectIcon(legacy, 'a').set).toBe('solar')
  })

  it('preserves unknown legacy names for catalog fallback', () => {
    expect(toSolarGlyph('unknown-glyph', 'lucide')).toBe('unknown-glyph')
  })

  it('remaps low-contrast project colors deterministically', () => {
    const icon = { glyph: 'rocket', variant: 'filled' as const, color: '#334155' }
    const first = normalizeProjectIcon(icon, 'legacy-project')
    expect(first.color).not.toBe('#334155')
    expect(PROJECT_ICON_COLORS).toContain(first.color)
    expect(normalizeProjectIcon(icon, 'legacy-project').color).toBe(first.color)
  })
})
