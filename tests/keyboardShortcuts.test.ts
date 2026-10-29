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

  it('resolves the primary modifier per platform', () => {
    expect(
      formatKeyboardShortcut(getKeyboardShortcut('toggleSidebar', {}, 'darwin'), 'darwin')
    ).toBe('⌘B')
    expect(formatKeyboardShortcut(getKeyboardShortcut('toggleSidebar', {}, 'win32'), 'win32')).toBe(
      'Ctrl+B'
    )
    expect(
      formatKeyboardShortcut(getKeyboardShortcut('searchPalette', {}, 'darwin'), 'darwin')
    ).toBe('⌘P')
    expect(formatKeyboardShortcut(getKeyboardShortcut('openSettings', {}, 'linux'), 'linux')).toBe(
      'Ctrl+,'
    )
    expect(
      getKeyboardShortcutDisplayKeys({ code: 'ArrowUp', modifiers: ['shift'] }, 'darwin')
    ).toEqual(['shift', 'up'])
    expect(formatKeyboardShortcut({ code: 'ArrowUp', modifiers: ['shift'] }, 'darwin')).toBe('⇧↑')
  })

  it('matches logical primary modifiers on each supported platform', () => {
    const toggleSidebar = getKeyboardShortcut('toggleSidebar', {}, 'darwin')
    expect(
      matchesKeyboardShortcut(
        { code: 'KeyB', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false },
        toggleSidebar,
        'darwin'
      )
    ).toBe(true)
    expect(
      matchesKeyboardShortcut(
        { code: 'KeyB', metaKey: false, ctrlKey: true, altKey: false, shiftKey: false },
        getKeyboardShortcut('toggleSidebar', {}, 'win32'),
        'win32'
      )
    ).toBe(true)
  })

  it('rejects conflicting and reserved overrides', () => {
    expect(
      getKeyboardShortcutOverrideError(
        { toggleSidebar: { code: 'KeyP', modifiers: ['primary'] } },
        'darwin'
      )
    ).toContain('conflicts with Search workspace')
    expect(
      getKeyboardShortcutOverrideError(
        { toggleSidebar: { code: 'Tab', modifiers: ['alt'] } },
        'darwin'
      )
    ).toContain('reserved system shortcut')
  })

  it('drops invalid persisted chords and keeps valid action overrides', () => {
    expect(
      normalizeKeyboardShortcutOverrides(
        {
          toggleSidebar: { code: 'KeyJ', modifiers: ['primary'] },
          searchPalette: { code: 'KeyQ', modifiers: [] },
          unknown: { code: 'KeyA', modifiers: ['primary'] }
        },
        'darwin'
      )
    ).toEqual({ toggleSidebar: { code: 'KeyJ', modifiers: ['primary'] } })

    expect(
      normalizeKeyboardShortcutOverrides(
        {
          toggleSidebar: { code: 'KeyJ', modifiers: ['primary', 'meta'] }
        },
        'darwin'
      )
    ).toEqual({})
  })
})
