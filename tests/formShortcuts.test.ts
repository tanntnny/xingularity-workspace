import { describe, expect, it, vi } from 'vitest'
import {
  handleCommandEnterAction,
  handleCommandEnterSubmit,
  getCommandEnterAriaKeyshortcuts,
  isCommandEnterShortcut,
  type CommandEnterKeyState
} from '../src/renderer/src/lib/formShortcuts'
import { getKeyboardPlatform, isMacKeyboardPlatform } from '../src/shared/keyboardShortcuts'

const runtimePlatform = getKeyboardPlatform()
const runtimeUsesMeta = isMacKeyboardPlatform(runtimePlatform)

const keyState = (overrides: Partial<CommandEnterKeyState> = {}): CommandEnterKeyState => ({
  key: 'Enter',
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  isComposing: false,
  ...overrides
})

const keyboardEvent = (overrides: Partial<CommandEnterKeyState> = {}): Record<string, unknown> => ({
  ...keyState(overrides),
  nativeEvent: { isComposing: overrides.isComposing ?? false },
  preventDefault: vi.fn(),
  stopPropagation: vi.fn()
})

describe('form keyboard shortcuts', () => {
  it('recognizes only the platform primary modifier and Enter without consuming modified variants', () => {
    expect(isCommandEnterShortcut(keyState({ metaKey: true, platform: 'darwin' }))).toBe(true)
    expect(isCommandEnterShortcut(keyState({ ctrlKey: true, platform: 'win32' }))).toBe(true)
    expect(isCommandEnterShortcut(keyState({ ctrlKey: true, platform: 'darwin' }))).toBe(false)
    expect(isCommandEnterShortcut(keyState({ metaKey: true, platform: 'win32' }))).toBe(false)
    expect(isCommandEnterShortcut(keyState())).toBe(false)
    expect(
      isCommandEnterShortcut(keyState({ key: 'Escape', ctrlKey: true, platform: 'win32' }))
    ).toBe(false)
    expect(
      isCommandEnterShortcut(keyState({ metaKey: true, shiftKey: true, platform: 'darwin' }))
    ).toBe(false)
    expect(
      isCommandEnterShortcut(keyState({ ctrlKey: true, altKey: true, platform: 'win32' }))
    ).toBe(false)
    expect(
      isCommandEnterShortcut(keyState({ metaKey: true, isComposing: true, platform: 'darwin' }))
    ).toBe(false)
  })

  it('announces the platform-specific submit shortcut', () => {
    expect(getCommandEnterAriaKeyshortcuts('darwin')).toBe('Meta+Enter')
    expect(getCommandEnterAriaKeyshortcuts('win32')).toBe('Control+Enter')
  })

  it('submits a form through its enabled submitter', () => {
    const submitter = { disabled: false }
    const requestSubmit = vi.fn()
    const event = {
      ...keyboardEvent({
        metaKey: runtimeUsesMeta,
        ctrlKey: !runtimeUsesMeta,
        platform: runtimePlatform
      }),
      currentTarget: {
        querySelectorAll: () => [submitter],
        querySelector: () => submitter,
        requestSubmit
      }
    } as unknown as React.KeyboardEvent<HTMLFormElement>

    handleCommandEnterSubmit(event)

    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(event.stopPropagation).toHaveBeenCalledOnce()
    expect(requestSubmit).toHaveBeenCalledWith(submitter)
  })

  it('does not submit when every submitter is disabled', () => {
    const submitter = { disabled: true }
    const requestSubmit = vi.fn()
    const event = {
      ...keyboardEvent({
        metaKey: runtimeUsesMeta,
        ctrlKey: !runtimeUsesMeta,
        platform: runtimePlatform
      }),
      currentTarget: {
        querySelectorAll: () => [submitter],
        querySelector: () => submitter,
        requestSubmit
      }
    } as unknown as React.KeyboardEvent<HTMLFormElement>

    handleCommandEnterSubmit(event)

    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(event.stopPropagation).not.toHaveBeenCalled()
    expect(requestSubmit).not.toHaveBeenCalled()
  })

  it('runs an action for a non-form editor surface', () => {
    const action = vi.fn()
    const event = keyboardEvent({
      metaKey: runtimeUsesMeta,
      ctrlKey: !runtimeUsesMeta,
      platform: runtimePlatform
    }) as unknown as React.KeyboardEvent<HTMLElement>

    handleCommandEnterAction(event, action)

    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(event.stopPropagation).toHaveBeenCalledOnce()
    expect(action).toHaveBeenCalledOnce()
  })
})
