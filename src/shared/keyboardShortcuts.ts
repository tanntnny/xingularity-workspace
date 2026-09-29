import type {
  KeyboardShortcutActionId,
  KeyboardShortcutChord,
  KeyboardShortcutModifier,
  KeyboardShortcutOverrides
} from './types'

export const KEYBOARD_SHORTCUT_ACTION_IDS: readonly KeyboardShortcutActionId[] = [
  'searchPalette',
  'commandPalette',
  'quickSwitcher',
  'findInContext',
  'createNote',
  'createWorkspaceTab',
  'closeWorkspaceTab',
  'previousWorkspaceTab',
  'nextWorkspaceTab',
  'toggleSidebar',
  'undo',
  'redo',
  'openSettings',
  'selectWorkspaceTab1',
  'selectWorkspaceTab2',
  'selectWorkspaceTab3',
  'selectWorkspaceTab4',
  'selectWorkspaceTab5',
  'selectWorkspaceTab6',
  'selectWorkspaceTab7',
  'selectWorkspaceTab8',
  'selectWorkspaceTab9'
]

export type KeyboardPlatform = 'darwin' | 'win32' | 'linux' | string

export interface KeyboardShortcutDefinition {
  id: KeyboardShortcutActionId
  label: string
  description: string
  scope: string
  editableBehavior: 'allowed' | 'blocked'
  defaultMac: KeyboardShortcutChord
  defaultOther: KeyboardShortcutChord
}

const chord = (code: string, ...modifiers: KeyboardShortcutModifier[]): KeyboardShortcutChord => ({
  code,
  modifiers
})

const primary = (code: string, ...modifiers: KeyboardShortcutModifier[]): KeyboardShortcutChord =>
  chord(code, 'primary', ...modifiers)

const sharedPrimary = (
  id: KeyboardShortcutActionId,
  label: string,
  description: string,
  code: string,
  modifiers: KeyboardShortcutModifier[] = [],
  editableBehavior: KeyboardShortcutDefinition['editableBehavior'] = 'blocked'
): KeyboardShortcutDefinition => ({
  id,
  label,
  description,
  scope: 'Application',
  editableBehavior,
  defaultMac: primary(code, ...modifiers),
  defaultOther: primary(code, ...modifiers)
})

const selectTabDefinitions = Array.from({ length: 9 }, (_, index) => {
  const tabNumber = index + 1
  const id = `selectWorkspaceTab${tabNumber}` as KeyboardShortcutActionId
  return sharedPrimary(
    id,
    `Select workspace tab ${tabNumber}`,
    `Activate the workspace tab in position ${tabNumber}.`,
    `Digit${tabNumber}`,
    [],
    'allowed'
  )
})

export const KEYBOARD_SHORTCUTS: readonly KeyboardShortcutDefinition[] = [
  sharedPrimary(
    'searchPalette',
    'Search workspace',
    'Search notes, projects, resources, and other indexed workspace content.',
    'KeyP',
    [],
    'allowed'
  ),
  sharedPrimary(
    'commandPalette',
    'Open command palette',
    'Open searchable commands and page actions.',
    'KeyP',
    ['shift'],
    'allowed'
  ),
  sharedPrimary(
    'quickSwitcher',
    'Quick Switcher',
    'Jump to an available page or an open workspace tab.',
    'KeyK'
  ),
  sharedPrimary(
    'findInContext',
    'Find in current context',
    'Open note find or focus the active page search field.',
    'KeyF',
    [],
    'allowed'
  ),
  sharedPrimary('createNote', 'Create note', 'Create a note in the active vault.', 'KeyN'),
  sharedPrimary(
    'createWorkspaceTab',
    'Create workspace tab',
    'Open a new workspace tab.',
    'KeyT',
    [],
    'allowed'
  ),
  sharedPrimary(
    'closeWorkspaceTab',
    'Close workspace tab',
    'Close the active workspace tab, preserving the app’s unsaved-change flow.',
    'KeyW',
    [],
    'allowed'
  ),
  {
    id: 'previousWorkspaceTab',
    label: 'Previous workspace tab',
    description: 'Activate the previous workspace tab.',
    scope: 'Application',
    editableBehavior: 'blocked',
    defaultMac: primary('BracketLeft', 'shift'),
    defaultOther: chord('PageUp', 'primary')
  },
  {
    id: 'nextWorkspaceTab',
    label: 'Next workspace tab',
    description: 'Activate the next workspace tab.',
    scope: 'Application',
    editableBehavior: 'blocked',
    defaultMac: primary('BracketRight', 'shift'),
    defaultOther: chord('PageDown', 'primary')
  },
  sharedPrimary('toggleSidebar', 'Toggle sidebar', 'Show or hide the left sidebar.', 'KeyB'),
  sharedPrimary(
    'undo',
    'Undo app action',
    'Undo the last app-level action.',
    'KeyZ',
    [],
    'blocked'
  ),
  sharedPrimary(
    'redo',
    'Redo app action',
    'Redo the last app-level action.',
    'KeyZ',
    ['shift'],
    'blocked'
  ),
  sharedPrimary('openSettings', 'Open Settings', 'Navigate to Settings.', 'Comma'),
  ...selectTabDefinitions
]

export const LOCAL_KEYBOARD_SHORTCUTS = {
  formSubmit: chord('Enter', 'primary'),
  deleteSelectionBackspace: chord('Backspace', 'primary'),
  deleteSelectionDelete: chord('Delete', 'primary'),
  editorIndent: chord('Tab'),
  editorOutdent: chord('Tab', 'shift'),
  editorHardBreak: chord('Enter', 'shift'),
  tableMoveUp: chord('ArrowUp'),
  tableMoveDown: chord('ArrowDown'),
  tableMoveLeft: chord('ArrowLeft'),
  tableMoveRight: chord('ArrowRight'),
  tableMoveUpVim: chord('KeyK'),
  tableMoveDownVim: chord('KeyJ'),
  tableMoveLeftVim: chord('KeyH'),
  tableMoveRightVim: chord('KeyL'),
  tableClearSelectionBackspace: chord('Backspace'),
  tableClearSelectionDelete: chord('Delete'),
  tableNextCell: chord('Tab'),
  tablePreviousCell: chord('Tab', 'shift'),
  tableEditCell: chord('Enter'),
  tableEditCellVim: chord('KeyI'),
  tableExtendSelection: chord('ArrowUp', 'shift'),
  tableExitCell: chord('Escape')
} satisfies Record<string, KeyboardShortcutChord>

const definitionsById = new Map(KEYBOARD_SHORTCUTS.map((entry) => [entry.id, entry]))
const MODIFIER_ORDER: readonly KeyboardShortcutModifier[] = [
  'primary',
  'meta',
  'control',
  'alt',
  'shift'
]
const VALID_KEY_CODES =
  /^(?:Key[A-Z]|Digit[0-9]|Numpad[0-9]|F(?:[1-9]|1[0-2])|Arrow(?:Up|Down|Left|Right)|Page(?:Up|Down)|Home|End|Comma|Period|Slash|Semicolon|Quote|BracketLeft|BracketRight|Backslash|Minus|Equal|Backquote|Space|Enter|Backspace|Delete|Tab|Escape|Insert)$/
const VALID_MODIFIERS = new Set<KeyboardShortcutModifier>(MODIFIER_ORDER)

export function isMacKeyboardPlatform(platform: KeyboardPlatform): boolean {
  return /^(?:darwin|mac)/i.test(platform)
}

export function getKeyboardPlatform(platform?: KeyboardPlatform): KeyboardPlatform {
  if (platform) {
    return platform
  }

  if (typeof navigator !== 'undefined' && navigator.platform) {
    return navigator.platform
  }

  return 'win32'
}

export function getDefaultKeyboardShortcut(
  id: KeyboardShortcutActionId,
  platform: KeyboardPlatform
): KeyboardShortcutChord {
  const definition = definitionsById.get(id)
  if (!definition) {
    throw new Error(`Unknown keyboard shortcut action: ${id}`)
  }

  const selected = isMacKeyboardPlatform(platform) ? definition.defaultMac : definition.defaultOther
  return { code: selected.code, modifiers: [...selected.modifiers] }
}

export function getKeyboardShortcut(
  id: KeyboardShortcutActionId,
  overrides: KeyboardShortcutOverrides,
  platform: KeyboardPlatform
): KeyboardShortcutChord {
  const override = overrides[id]
  return override
    ? { code: override.code, modifiers: [...override.modifiers] }
    : getDefaultKeyboardShortcut(id, platform)
}

export function normalizeKeyboardShortcutChord(value: unknown): KeyboardShortcutChord | null {
  if (typeof value !== 'object' || value === null) {
    return null
  }

  const candidate = value as { code?: unknown; modifiers?: unknown }
  if (
    typeof candidate.code !== 'string' ||
    !VALID_KEY_CODES.test(candidate.code) ||
    !Array.isArray(candidate.modifiers) ||
    candidate.modifiers.length === 0 ||
    candidate.modifiers.length > MODIFIER_ORDER.length ||
    !candidate.modifiers.every(
      (modifier): modifier is KeyboardShortcutModifier =>
        typeof modifier === 'string' && VALID_MODIFIERS.has(modifier as KeyboardShortcutModifier)
    )
  ) {
    return null
  }

  const modifiers = candidate.modifiers as KeyboardShortcutModifier[]
  if (new Set(modifiers).size !== modifiers.length) {
    return null
  }

  if (
    modifiers.includes('primary') &&
    (modifiers.includes('meta') || modifiers.includes('control'))
  ) {
    return null
  }

  return {
    code: candidate.code,
    modifiers: [...modifiers].sort(
      (left, right) => MODIFIER_ORDER.indexOf(left) - MODIFIER_ORDER.indexOf(right)
    )
  }
}

function resolvedModifierSet(
  modifiers: readonly KeyboardShortcutModifier[],
  platform: KeyboardPlatform
): Set<'meta' | 'control' | 'alt' | 'shift'> {
  const resolved = new Set<'meta' | 'control' | 'alt' | 'shift'>()
  for (const modifier of modifiers) {
    if (modifier === 'primary') {
      resolved.add(isMacKeyboardPlatform(platform) ? 'meta' : 'control')
    } else {
      resolved.add(modifier)
    }
  }
  return resolved
}

function normalizedChordKey(chordValue: KeyboardShortcutChord, platform: KeyboardPlatform): string {
  const modifiers = resolvedModifierSet(chordValue.modifiers, platform)
  return `${['meta', 'control', 'alt', 'shift'].filter((modifier) => modifiers.has(modifier as never)).join('+')}:${chordValue.code}`
}

export function matchesKeyboardShortcut(
  event: Pick<KeyboardEvent, 'altKey' | 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey'>,
  chordValue: KeyboardShortcutChord,
  platform: KeyboardPlatform
): boolean {
  if (event.code !== chordValue.code) {
    return false
  }

  const expected = resolvedModifierSet(chordValue.modifiers, platform)
  return (
    event.metaKey === expected.has('meta') &&
    event.ctrlKey === expected.has('control') &&
    event.altKey === expected.has('alt') &&
    event.shiftKey === expected.has('shift')
  )
}

export function getKeyboardShortcutOverrideError(
  overrides: KeyboardShortcutOverrides,
  platform: KeyboardPlatform
): string | null {
  const used = new Map<string, KeyboardShortcutActionId>()

  for (const id of KEYBOARD_SHORTCUT_ACTION_IDS) {
    const rawOverride = overrides[id]
    const effective = rawOverride
      ? normalizeKeyboardShortcutChord(rawOverride)
      : getDefaultKeyboardShortcut(id, platform)
    if (!effective) {
      return `${findShortcutLabel(id)} has an invalid shortcut.`
    }

    const modifiers = resolvedModifierSet(effective.modifiers, platform)
    if (
      (effective.code === 'Tab' && modifiers.has('alt')) ||
      (effective.code === 'F4' && modifiers.has('alt')) ||
      (effective.code === 'KeyQ' && modifiers.has('meta')) ||
      (effective.code === 'Tab' && modifiers.has('meta')) ||
      (effective.code === 'Delete' && modifiers.has('control') && modifiers.has('alt'))
    ) {
      return `${findShortcutLabel(id)} conflicts with a reserved system shortcut.`
    }

    const key = normalizedChordKey(effective, platform)
    const existing = used.get(key)
    if (existing) {
      return `${findShortcutLabel(id)} conflicts with ${findShortcutLabel(existing)}.`
    }
    used.set(key, id)
  }

  return null
}

export function normalizeKeyboardShortcutOverrides(
  value: unknown,
  platform: KeyboardPlatform
): KeyboardShortcutOverrides {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return {}
  }

  const source = value as Record<string, unknown>
  const normalized: KeyboardShortcutOverrides = {}
  for (const id of KEYBOARD_SHORTCUT_ACTION_IDS) {
    if (!(id in source)) {
      continue
    }
    const candidate = normalizeKeyboardShortcutChord(source[id])
    if (!candidate) {
      continue
    }

    const next = { ...normalized, [id]: candidate }
    if (!getKeyboardShortcutOverrideError(next, platform)) {
      normalized[id] = candidate
    }
  }
  return normalized
}

export function getKeyboardShortcutDisplayKeys(
  chordValue: KeyboardShortcutChord,
  platform: KeyboardPlatform
): string[] {
  const keyMap: Partial<Record<string, string>> = {
    ArrowDown: 'down',
    ArrowLeft: 'left',
    ArrowRight: 'right',
    ArrowUp: 'up',
    BracketLeft: '[',
    BracketRight: ']',
    Backspace: 'backspace',
    Comma: ',',
    Delete: 'delete',
    Enter: 'enter',
    Escape: 'esc',
    PageDown: 'Page Down',
    PageUp: 'Page Up',
    Space: 'space',
    Tab: 'tab'
  }
  const modifierKeys: string[] = []
  for (const modifier of chordValue.modifiers) {
    if (modifier === 'primary') {
      modifierKeys.push(isMacKeyboardPlatform(platform) ? 'cmd' : 'ctrl')
    } else if (modifier === 'meta') {
      modifierKeys.push(isMacKeyboardPlatform(platform) ? 'cmd' : 'meta')
    } else if (modifier === 'control') {
      modifierKeys.push('ctrl')
    } else if (modifier === 'alt') {
      modifierKeys.push(isMacKeyboardPlatform(platform) ? 'option' : 'alt')
    } else {
      modifierKeys.push('shift')
    }
  }

  const codeLabel =
    keyMap[chordValue.code] ??
    (chordValue.code.startsWith('Key')
      ? chordValue.code.slice(3)
      : chordValue.code.startsWith('Digit')
        ? chordValue.code.slice(5)
        : chordValue.code)
  return [...modifierKeys, codeLabel]
}

export function formatKeyboardShortcut(
  chordValue: KeyboardShortcutChord,
  platform: KeyboardPlatform
): string {
  return getKeyboardShortcutDisplayKeys(chordValue, platform)
    .map((key) => {
      if (key === 'cmd') return '⌘'
      if (key === 'ctrl') return 'Ctrl'
      if (key === 'option') return '⌥'
      if (key === 'shift') return isMacKeyboardPlatform(platform) ? '⇧' : 'Shift'
      if (key === 'alt') return 'Alt'
      if (key === 'meta') return 'Meta'
      if (key === 'backspace') return '⌫'
      if (key === 'delete') return '⌦'
      if (key === 'down') return '↓'
      if (key === 'esc') return 'Esc'
      if (key === 'left') return '←'
      if (key === 'right') return '→'
      if (key === 'tab') return 'Tab'
      if (key === 'up') return '↑'
      if (key === 'enter') return 'Enter'
      if (key === 'space') return 'Space'
      return key
    })
    .join(isMacKeyboardPlatform(platform) ? '' : '+')
}

export function getKeyboardShortcutAriaKeyshortcuts(
  chordValue: KeyboardShortcutChord,
  platform: KeyboardPlatform
): string {
  const expected = resolvedModifierSet(chordValue.modifiers, platform)
  const modifiers = ['meta', 'control', 'alt', 'shift']
    .filter((modifier) => expected.has(modifier as never))
    .map((modifier) =>
      modifier === 'meta'
        ? 'Meta'
        : modifier === 'control'
          ? 'Control'
          : modifier === 'alt'
            ? 'Alt'
            : 'Shift'
    )
  const codeMap: Record<string, string> = {
    Backspace: 'Backspace',
    BracketLeft: '[',
    BracketRight: ']',
    Comma: ',',
    Delete: 'Delete',
    Enter: 'Enter',
    Escape: 'Escape',
    PageDown: 'PageDown',
    PageUp: 'PageUp',
    Space: 'Space',
    Tab: 'Tab'
  }
  const key =
    codeMap[chordValue.code] ??
    (chordValue.code.startsWith('Key')
      ? chordValue.code.slice(3).toLowerCase()
      : chordValue.code.startsWith('Digit')
        ? chordValue.code.slice(5)
        : chordValue.code)
  return [...modifiers, key].join('+')
}

export function getCodeMirrorKeybinding(chordValue: KeyboardShortcutChord): string {
  const modifierMap: Record<KeyboardShortcutModifier, string> = {
    primary: 'Mod',
    meta: 'Meta',
    control: 'Ctrl',
    alt: 'Alt',
    shift: 'Shift'
  }
  const codeMap: Record<string, string> = {
    ArrowDown: 'Down',
    ArrowLeft: 'Left',
    ArrowRight: 'Right',
    ArrowUp: 'Up',
    Backspace: 'Backspace',
    BracketLeft: '[',
    BracketRight: ']',
    Comma: ',',
    Delete: 'Delete',
    Enter: 'Enter',
    Escape: 'Escape',
    PageDown: 'PageDown',
    PageUp: 'PageUp',
    Space: 'Space',
    Tab: 'Tab'
  }
  const key =
    codeMap[chordValue.code] ??
    (chordValue.code.startsWith('Key')
      ? chordValue.code.slice(3).toLowerCase()
      : chordValue.code.startsWith('Digit')
        ? chordValue.code.slice(5)
        : chordValue.code)
  return [...chordValue.modifiers.map((modifier) => modifierMap[modifier]), key].join('-')
}

export function findShortcutLabel(id: KeyboardShortcutActionId): string {
  return definitionsById.get(id)?.label ?? id
}

export function getKeyboardShortcutDefinition(
  id: KeyboardShortcutActionId
): KeyboardShortcutDefinition {
  const definition = definitionsById.get(id)
  if (!definition) {
    throw new Error(`Unknown keyboard shortcut action: ${id}`)
  }
  return definition
}
