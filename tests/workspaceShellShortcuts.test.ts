import { describe, expect, it, vi } from 'vitest'
import {
  dispatchWorkspaceShellShortcut,
  type WorkspaceShellShortcutBindings
} from '../src/renderer/src/hooks/useWorkspaceShellShortcuts'

function createBindings(
  overrides: Partial<WorkspaceShellShortcutBindings> = {}
): WorkspaceShellShortcutBindings {
  return {
    enabled: true,
    activePage: 'notes',
    platform: 'darwin',
    shortcutOverrides: {},
    onOpenSearchPalette: vi.fn(),
    onFindInContext: vi.fn(() => true),
    onOpenCommandPalette: vi.fn(),
    onOpenQuickSwitcher: vi.fn(),
    onCreateNote: vi.fn(),
    onToggleSidebar: vi.fn(),
    onRunUndo: vi.fn(),
    onRunRedo: vi.fn(),
    onCreateWorkspaceTab: vi.fn(),
    onCloseActiveWorkspaceTab: vi.fn(),
    onCycleWorkspaceTab: vi.fn(),
    onSelectWorkspaceTab: vi.fn(),
    onNavigateToPage: vi.fn(),
    isPageAvailable: () => true,
    isTypingTarget: () => false,
    ...overrides
  }
}

function createEvent(overrides: Partial<KeyboardEvent> = {}): KeyboardEvent {
  return {
    key: '',
    code: '',
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    target: null,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    ...overrides
  } as KeyboardEvent
}

describe('dispatchWorkspaceShellShortcut', () => {
  it('selects the first workspace tab for Cmd+1', () => {
    const bindings = createBindings()
    const event = createEvent({ key: '1', code: 'Digit1', metaKey: true })

    const handled = dispatchWorkspaceShellShortcut(event, bindings)

    expect(handled).toBe(true)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(bindings.onSelectWorkspaceTab).toHaveBeenCalledWith(0)
  })

  it('selects the fourth workspace tab for Cmd+4', () => {
    const bindings = createBindings()
    const event = createEvent({ key: '4', code: 'Digit4', metaKey: true })

    const handled = dispatchWorkspaceShellShortcut(event, bindings)

    expect(handled).toBe(true)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(bindings.onSelectWorkspaceTab).toHaveBeenCalledWith(3)
  })

  it('creates a workspace tab for Cmd+T', () => {
    const bindings = createBindings()
    const event = createEvent({ key: 't', code: 'KeyT', metaKey: true })

    const handled = dispatchWorkspaceShellShortcut(event, bindings)

    expect(handled).toBe(true)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(bindings.onCreateWorkspaceTab).toHaveBeenCalledOnce()
  })

  it('closes the active workspace tab for Cmd+W', () => {
    const bindings = createBindings()
    const event = createEvent({ key: 'w', code: 'KeyW', metaKey: true })

    const handled = dispatchWorkspaceShellShortcut(event, bindings)

    expect(handled).toBe(true)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(bindings.onCloseActiveWorkspaceTab).toHaveBeenCalledOnce()
  })

  it('does not close a tab when app shortcuts are disabled', () => {
    const bindings = createBindings({ enabled: false })
    const event = createEvent({ key: 'w', code: 'KeyW', metaKey: true })

    const handled = dispatchWorkspaceShellShortcut(event, bindings)

    expect(handled).toBe(false)
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(bindings.onCloseActiveWorkspaceTab).not.toHaveBeenCalled()
  })

  it('toggles the sidebar for Cmd+B', () => {
    const bindings = createBindings()
    const event = createEvent({ key: 'b', code: 'KeyB', metaKey: true })

    const handled = dispatchWorkspaceShellShortcut(event, bindings)

    expect(handled).toBe(true)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(bindings.onToggleSidebar).toHaveBeenCalledOnce()
  })

  it('toggles the sidebar for Ctrl+B on Windows and Linux', () => {
    for (const platform of ['win32', 'linux']) {
      const bindings = createBindings({ platform })
      const event = createEvent({ key: 'b', code: 'KeyB', ctrlKey: true })

      expect(dispatchWorkspaceShellShortcut(event, bindings)).toBe(true)
      expect(event.preventDefault).toHaveBeenCalledOnce()
      expect(bindings.onToggleSidebar).toHaveBeenCalledOnce()
    }
  })

  it('does not use Ctrl+B or Option+B for the sidebar', () => {
    const bindings = createBindings()

    const controlEvent = createEvent({ key: 'b', code: 'KeyB', ctrlKey: true })
    const optionEvent = createEvent({ key: 'b', code: 'KeyB', altKey: true })

    expect(dispatchWorkspaceShellShortcut(controlEvent, bindings)).toBe(false)
    expect(dispatchWorkspaceShellShortcut(optionEvent, bindings)).toBe(false)
    expect(controlEvent.preventDefault).not.toHaveBeenCalled()
    expect(optionEvent.preventDefault).not.toHaveBeenCalled()
    expect(bindings.onToggleSidebar).not.toHaveBeenCalled()
  })

  it('toggles the sidebar even when the active page has no right panel', () => {
    const bindings = createBindings({ activePage: 'resources' })
    const event = createEvent({ key: 'b', code: 'KeyB', metaKey: true })

    const handled = dispatchWorkspaceShellShortcut(event, bindings)

    expect(handled).toBe(true)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(bindings.onToggleSidebar).toHaveBeenCalledOnce()
  })

  it('does not consume Cmd+B while typing', () => {
    const typingTarget = { kind: 'editor' }
    const bindings = createBindings({
      isTypingTarget: (target) => target === (typingTarget as unknown as EventTarget)
    })
    const event = createEvent({
      key: 'b',
      code: 'KeyB',
      metaKey: true,
      target: typingTarget as unknown as EventTarget
    })

    const handled = dispatchWorkspaceShellShortcut(event, bindings)

    expect(handled).toBe(false)
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(bindings.onToggleSidebar).not.toHaveBeenCalled()
  })

  it('opens the active context find and stops Cmd+F propagation', () => {
    const bindings = createBindings()
    const event = createEvent({
      key: 'f',
      code: 'KeyF',
      metaKey: true,
      target: { kind: 'editor' } as unknown as EventTarget,
      stopPropagation: vi.fn()
    })

    const handled = dispatchWorkspaceShellShortcut(event, bindings)

    expect(handled).toBe(true)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(event.stopPropagation).toHaveBeenCalledOnce()
    expect(bindings.onFindInContext).toHaveBeenCalledOnce()
    expect(bindings.onOpenSearchPalette).not.toHaveBeenCalled()
  })

  it('handles Ctrl+F with the active context on non-mac platforms', () => {
    const bindings = createBindings({ activePage: 'tasks', platform: 'win32' })
    const event = createEvent({ key: 'f', code: 'KeyF', ctrlKey: true })

    expect(dispatchWorkspaceShellShortcut(event, bindings)).toBe(true)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(bindings.onFindInContext).toHaveBeenCalledOnce()
    expect(bindings.onOpenSearchPalette).not.toHaveBeenCalled()
  })

  it('leaves Cmd+F unhandled when the active page has no search target', () => {
    const bindings = createBindings({
      activePage: 'settings',
      onFindInContext: vi.fn(() => false)
    })
    const event = createEvent({ key: 'f', code: 'KeyF', metaKey: true })

    expect(dispatchWorkspaceShellShortcut(event, bindings)).toBe(false)
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(bindings.onFindInContext).toHaveBeenCalledOnce()
  })

  it('keeps Cmd+P assigned to the existing search palette', () => {
    const bindings = createBindings()
    const event = createEvent({ key: 'p', code: 'KeyP', metaKey: true })

    expect(dispatchWorkspaceShellShortcut(event, bindings)).toBe(true)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(bindings.onOpenSearchPalette).toHaveBeenCalledOnce()
    expect(bindings.onFindInContext).not.toHaveBeenCalled()
  })

  it('keeps Cmd+Shift+P assigned to command mode', () => {
    const bindings = createBindings()
    const event = createEvent({ key: 'P', code: 'KeyP', metaKey: true, shiftKey: true })

    expect(dispatchWorkspaceShellShortcut(event, bindings)).toBe(true)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(bindings.onOpenCommandPalette).toHaveBeenCalledOnce()
    expect(bindings.onOpenSearchPalette).not.toHaveBeenCalled()
  })

  it('opens Quick Switcher with the catalog chord and honors a saved override', () => {
    const bindings = createBindings()
    const defaultEvent = createEvent({ key: 'k', code: 'KeyK', metaKey: true })

    expect(dispatchWorkspaceShellShortcut(defaultEvent, bindings)).toBe(true)
    expect(bindings.onOpenQuickSwitcher).toHaveBeenCalledOnce()

    const overridden = createBindings({
      shortcutOverrides: { quickSwitcher: { code: 'KeyJ', modifiers: ['primary'] } }
    })
    const oldEvent = createEvent({ key: 'k', code: 'KeyK', metaKey: true })
    const newEvent = createEvent({ key: 'j', code: 'KeyJ', metaKey: true })

    expect(dispatchWorkspaceShellShortcut(oldEvent, overridden)).toBe(false)
    expect(dispatchWorkspaceShellShortcut(newEvent, overridden)).toBe(true)
    expect(overridden.onOpenQuickSwitcher).toHaveBeenCalledOnce()
  })

  it('cycles tabs using the platform-specific chords', () => {
    const macBindings = createBindings()
    const previousOnMac = createEvent({
      key: '[',
      code: 'BracketLeft',
      metaKey: true,
      shiftKey: true
    })
    expect(dispatchWorkspaceShellShortcut(previousOnMac, macBindings)).toBe(true)
    expect(macBindings.onCycleWorkspaceTab).toHaveBeenCalledWith(-1)

    const otherBindings = createBindings({ platform: 'linux' })
    const nextOnLinux = createEvent({ key: 'PageDown', code: 'PageDown', ctrlKey: true })
    expect(dispatchWorkspaceShellShortcut(nextOnLinux, otherBindings)).toBe(true)
    expect(otherBindings.onCycleWorkspaceTab).toHaveBeenCalledWith(1)
  })

  it('does not dispatch shell actions during IME composition', () => {
    const bindings = createBindings()
    const event = createEvent({
      key: 'k',
      code: 'KeyK',
      metaKey: true,
      isComposing: true
    })

    expect(dispatchWorkspaceShellShortcut(event, bindings)).toBe(false)
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(bindings.onOpenQuickSwitcher).not.toHaveBeenCalled()
  })

  it('does not consume Option+Tab on the projects page', () => {
    const bindings = createBindings({ activePage: 'projects' })
    const event = createEvent({ key: 'Tab', code: 'Tab', altKey: true })

    const handled = dispatchWorkspaceShellShortcut(event, bindings)

    expect(handled).toBe(false)
    expect(event.preventDefault).not.toHaveBeenCalled()
  })

  it('does not intercept Option+Tab on the calendar page', () => {
    const bindings = createBindings({ activePage: 'calendar' })
    const event = createEvent({ key: 'Tab', code: 'Tab', altKey: true })

    const handled = dispatchWorkspaceShellShortcut(event, bindings)

    expect(handled).toBe(false)
    expect(event.preventDefault).not.toHaveBeenCalled()
  })

  it('does not consume Option+Tab on unrelated pages', () => {
    const bindings = createBindings({ activePage: 'notes' })
    const event = createEvent({ key: 'Tab', code: 'Tab', altKey: true })

    const handled = dispatchWorkspaceShellShortcut(event, bindings)

    expect(handled).toBe(false)
    expect(event.preventDefault).not.toHaveBeenCalled()
  })

  it('selects tabs while typing in an editable target', () => {
    const typingTarget = { kind: 'input' }
    const bindings = createBindings({
      isTypingTarget: (target) => target === (typingTarget as unknown as EventTarget)
    })
    const event = createEvent({
      key: '2',
      code: 'Digit2',
      metaKey: true,
      target: typingTarget as unknown as EventTarget
    })

    const handled = dispatchWorkspaceShellShortcut(event, bindings)

    expect(handled).toBe(true)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(bindings.onSelectWorkspaceTab).toHaveBeenCalledWith(1)
  })
})
