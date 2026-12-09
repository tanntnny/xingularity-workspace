import {
  ProjectIconGlyph,
  ProjectIconInput,
  ProjectIconSet,
  ProjectIconShape,
  ProjectIconStyle,
  ProjectIconSymbol,
  ProjectIconVariant
} from './types'

export const PROJECT_ICON_SHAPES: ProjectIconShape[] = [
  'circle',
  'square',
  'triangle',
  'diamond',
  'hex'
]

export const PROJECT_ICON_SETS: ProjectIconSet[] = ['solar']
export const PROJECT_ICON_SYMBOLS: ProjectIconSymbol[] = [
  'case',
  'folder-kanban',
  'rocket',
  'lightbulb',
  'target',
  'book',
  'box',
  'test-tube',
  'sparkles',
  'pen-tool',
  'monitor',
  'megaphone',
  'globe',
  'shield',
  'camera',
  'calendar'
]
// Project icons use Solar Outline; the field stays for compatibility.
export const PROJECT_ICON_VARIANTS: ProjectIconVariant[] = ['outlined']

export const PROJECT_ICON_COLORS: string[] = [
  '#38bdf8',
  '#22d3ee',
  '#60a5fa',
  '#818cf8',
  '#a78bfa',
  '#e879f9',
  '#f472b6',
  '#fb7185',
  '#fb923c',
  '#fbbf24',
  '#facc15',
  '#a3e635',
  '#4ade80',
  '#2dd4bf',
  '#34d399',
  '#94a3b8'
]

export const DEFAULT_PROJECT_ICON_COLOR = PROJECT_ICON_COLORS[0]
const PROJECT_ICON_CONTRAST_SURFACE = '#212122'
const PROJECT_ICON_MIN_CONTRAST_RATIO = 3

export function createRandomProjectIcon(seed: string): ProjectIconStyle {
  const hash = hashString(seed)
  const glyph = PROJECT_ICON_SYMBOLS[hash % PROJECT_ICON_SYMBOLS.length]

  return {
    set: 'solar',
    glyph,
    shape: undefined,
    variant: 'outlined',
    color: PROJECT_ICON_COLORS[Math.floor(hash / 13) % PROJECT_ICON_COLORS.length]
  }
}

export function normalizeProjectIcon(
  icon: ProjectIconInput | null | undefined,
  fallbackSeed: string
): ProjectIconStyle {
  if (!icon || typeof icon !== 'object') {
    return createRandomProjectIcon(fallbackSeed)
  }

  const candidateGlyph =
    typeof icon.glyph === 'string' ? icon.glyph : typeof icon.shape === 'string' ? icon.shape : null
  const preservesSymbolGlyph =
    icon.set === 'tabler' ||
    icon.set === 'lucide' ||
    icon.set === 'solar' ||
    (icon.set === undefined && !!candidateGlyph && (PROJECT_ICON_SYMBOLS.includes(candidateGlyph) || candidateGlyph in LUCIDE_TO_SOLAR_GLYPHS))
  const glyph = preservesSymbolGlyph
    ? icon.set !== 'solar'
      ? toSolarGlyph(normalizeSymbolGlyph(candidateGlyph), icon.set === 'tabler' ? 'tabler' : 'lucide')
      : normalizeSymbolGlyph(candidateGlyph)
    : PROJECT_ICON_SYMBOLS[
        hashString(`${fallbackSeed}:${candidateGlyph ?? ''}`) % PROJECT_ICON_SYMBOLS.length
      ]

  return {
    set: 'solar',
    glyph,
    shape: undefined,
    variant: 'outlined',
    color: normalizeProjectIconColor(icon.color, fallbackSeed)
  }
}

// Icons saved before the move to Lucide carry Tabler glyph names. Names that are the same
// in both sets pass through; these are the common ones that differ.
const TABLER_TO_LUCIDE_GLYPHS: Record<string, string> = {
  adjustments: 'sliders-horizontal',
  'alert-circle': 'circle-alert',
  'alert-triangle': 'triangle-alert',
  bolt: 'zap',
  'brand-github': 'git-branch',
  bulb: 'lightbulb',
  'chart-dots': 'chart-scatter',
  checklist: 'list-checks',
  'circle-check': 'circle-check',
  'device-desktop': 'monitor',
  'device-laptop': 'laptop',
  'device-mobile': 'smartphone',
  'device-speaker': 'megaphone',
  dots: 'ellipsis',
  flask: 'flask-conical',
  home: 'house',
  'layout-dashboard': 'layout-dashboard',
  'layout-grid': 'layout-grid',
  'layout-kanban': 'folder-kanban',
  'list-check': 'list-checks',
  'mood-smile': 'smile',
  notes: 'notebook-text',
  photo: 'image',
  school: 'graduation-cap',
  'shopping-cart': 'shopping-cart',
  tool: 'wrench',
  trash: 'trash-2',
  world: 'globe'
}

export function toLucideGlyph(tablerGlyph: string): ProjectIconSymbol {
  const base = tablerGlyph.replace(/-filled$/, '')
  return TABLER_TO_LUCIDE_GLYPHS[base] ?? base
}

const LUCIDE_TO_SOLAR_GLYPHS: Record<string, string> = {
  briefcase: 'case', 'book-open': 'book', package: 'box',
  'flask-conical': 'test-tube', house: 'home-2', smartphone: 'smartphone-2',
  'graduation-cap': 'square-academic-cap', 'shopping-cart': 'cart', wrench: 'settings',
  'trash-2': 'trash-bin-trash'
}

export function toSolarGlyph(glyph: string, set: 'tabler' | 'lucide'): ProjectIconSymbol {
  const lucide = set === 'tabler' ? toLucideGlyph(glyph) : glyph
  return LUCIDE_TO_SOLAR_GLYPHS[lucide] ?? lucide
}

export function resolveProjectIconSet(): ProjectIconSet {
  return 'solar'
}

export function resolveProjectIconGlyph(
  icon: Pick<ProjectIconStyle, 'set' | 'glyph' | 'shape'>
): ProjectIconGlyph {
  return normalizeSymbolGlyph(typeof icon.glyph === 'string' ? icon.glyph : null)
}

export function isProjectIconColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value)
}

function normalizeProjectIconColor(value: unknown, fallbackSeed: string): string {
  if (!isProjectIconColor(value)) {
    return DEFAULT_PROJECT_ICON_COLOR
  }

  if (getProjectIconContrastRatio(value) >= PROJECT_ICON_MIN_CONTRAST_RATIO) {
    return value
  }

  return PROJECT_ICON_COLORS[
    hashString(`${fallbackSeed}:${value.toLowerCase()}`) % PROJECT_ICON_COLORS.length
  ]
}

function getProjectIconContrastRatio(color: string): number {
  const foregroundLuminance = getRelativeLuminance(color)
  const surfaceLuminance = getRelativeLuminance(PROJECT_ICON_CONTRAST_SURFACE)
  const lighter = Math.max(foregroundLuminance, surfaceLuminance)
  const darker = Math.min(foregroundLuminance, surfaceLuminance)
  return (lighter + 0.05) / (darker + 0.05)
}

function getRelativeLuminance(color: string): number {
  const channels = [0, 2, 4].map(
    (offset) => Number.parseInt(color.slice(offset + 1, offset + 3), 16) / 255
  )
  const linearChannels = channels.map((channel) =>
    channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  )

  return 0.2126 * linearChannels[0] + 0.7152 * linearChannels[1] + 0.0722 * linearChannels[2]
}

function hashString(value: string): number {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }

  return hash >>> 0
}

function normalizeSymbolGlyph(value: string | null): ProjectIconSymbol {
  return value?.trim() ? value.trim() : PROJECT_ICON_SYMBOLS[0]
}
