import { describe, expect, it } from 'vitest'
import { isDeleteShortcut } from '../src/renderer/src/lib/isDeleteShortcut'

describe('delete selection shortcut', () => {
  it('uses Command on macOS and Control on Windows and Linux', () => {
    expect(isDeleteShortcut({ key: 'Backspace', metaKey: true, platform: 'darwin' })).toBe(true)
    expect(isDeleteShortcut({ key: 'Delete', metaKey: true, platform: 'MacIntel' })).toBe(true)
    expect(
      isDeleteShortcut({ key: 'Backspace', ctrlKey: true, metaKey: false, platform: 'win32' })
    ).toBe(true)
    expect(
      isDeleteShortcut({ key: 'Delete', ctrlKey: true, metaKey: false, platform: 'linux' })
    ).toBe(true)
  })

  it('does not infer the platform from a pressed modifier or accept modified variants', () => {
    expect(isDeleteShortcut({ key: 'Backspace', metaKey: true, platform: 'win32' })).toBe(false)
    expect(
      isDeleteShortcut({ key: 'Backspace', ctrlKey: true, metaKey: false, platform: 'darwin' })
    ).toBe(false)
    expect(
      isDeleteShortcut({ key: 'Delete', metaKey: true, shiftKey: true, platform: 'darwin' })
    ).toBe(false)
    expect(
      isDeleteShortcut({ key: 'Backspace', metaKey: false, ctrlKey: false, platform: 'win32' })
    ).toBe(false)
  })
})
