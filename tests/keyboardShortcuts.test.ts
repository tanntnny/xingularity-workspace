import { describe, expect, it } from 'vitest'
import {
  formatKeyboardShortcut,
  getKeyboardShortcut,
  getKeyboardShortcutDisplayKeys,
  getKeyboardShortcutOverrideError,
  isMacKeyboardPlatform,
  matchesKeyboardShortcut,
  normalizeKeyboardShortcutOverrides
} from '../src/shared/keyboardShortcuts'

describe('keyboard shortcut catalog', () => {
  it('recognizes native macOS platform names used by the renderer', () => {
    expect(isMacKeyboardPlatform('MacIntel')).toBe(true)
    expect(isMacKeyboardPlatform('darwin')).toBe(true)
    expect(isMacKeyboardPlatform('Linux x86_64')).toBe(false)
  })

  it('resolves the primary modifier and platform-specific tab cycling defaults', () => {
    expect(
      formatKeyboardShortcut(getKeyboardShortcut('quickSwitcher', {}, 'darwin'), 'darwin')
    ).toBe('⌘K')
    expect(formatKeyboardShortcut(getKeyboardShortcut('quickSwitcher', {}, 'win32'), 'win32')).toBe(
      'Ctrl+K'
    )
    expect(
      formatKeyboardShortcut(getKeyboardShortcut('previousWorkspaceTab', {}, 'darwin'), 'darwin')
    ).toBe('⌘⇧[')
    expect(
      formatKeyboardShortcut(getKeyboardShortcut('previousWorkspaceTab', {}, 'linux'), 'linux')
    ).toBe('Ctrl+Page Up')
    expect(
      getKeyboardShortcutDisplayKeys({ code: 'ArrowUp', modifiers: ['shift'] }, 'darwin')
    ).toEqual(['shift', 'up'])
    expect(formatKeyboardShortcut({ code: 'ArrowUp', modifiers: ['shift'] }, 'darwin')).toBe('⇧↑')
  })

  it('matches logical primary modifiers on each supported platform', () => {
    const quickSwitcher = getKeyboardShortcut('quickSwitcher', {}, 'darwin')
    expect(
      matchesKeyboardShortcut(
        { code: 'KeyK', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false },
        quickSwitcher,
        'darwin'
      )
    ).toBe(true)
    expect(
      matchesKeyboardShortcut(
        { code: 'KeyK', metaKey: false, ctrlKey: true, altKey: false, shiftKey: false },
        getKeyboardShortcut('quickSwitcher', {}, 'win32'),
        'win32'
      )
    ).toBe(true)
  })

  it('rejects conflicting and reserved overrides', () => {
    expect(
      getKeyboardShortcutOverrideError(
        { quickSwitcher: { code: 'KeyP', modifiers: ['primary'] } },
        'darwin'
      )
    ).toContain('conflicts with Search workspace')
    expect(
      getKeyboardShortcutOverrideError(
        { quickSwitcher: { code: 'Tab', modifiers: ['alt'] } },
        'darwin'
      )
    ).toContain('reserved system shortcut')
  })

  it('drops invalid persisted chords and keeps valid action overrides', () => {
    expect(
      normalizeKeyboardShortcutOverrides(
        {
          quickSwitcher: { code: 'KeyJ', modifiers: ['primary'] },
          searchPalette: { code: 'KeyQ', modifiers: [] },
          unknown: { code: 'KeyA', modifiers: ['primary'] }
        },
        'darwin'
      )
    ).toEqual({ quickSwitcher: { code: 'KeyJ', modifiers: ['primary'] } })

    expect(
      normalizeKeyboardShortcutOverrides(
        {
          quickSwitcher: { code: 'KeyJ', modifiers: ['primary', 'meta'] }
        },
        'darwin'
      )
    ).toEqual({})
  })
})
