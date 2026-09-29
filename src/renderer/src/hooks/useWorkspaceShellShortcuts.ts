import { useEffect } from 'react'
import {
  getKeyboardShortcut,
  getKeyboardShortcutDefinition,
  KEYBOARD_SHORTCUT_ACTION_IDS,
  matchesKeyboardShortcut,
  type KeyboardPlatform
} from '../../../shared/keyboardShortcuts'
import type { KeyboardShortcutActionId, KeyboardShortcutOverrides } from '../../../shared/types'

export interface WorkspaceShellShortcutBindings {
  enabled: boolean
  activePage: string
  platform: KeyboardPlatform
  shortcutOverrides: KeyboardShortcutOverrides
  onOpenSearchPalette: () => void
  onOpenCommandPalette: () => void
  onOpenQuickSwitcher: () => void
  onFindInContext: () => boolean
  onCreateNote: () => void
  onToggleSidebar: () => void
  onRunUndo: () => void
  onRunRedo: () => void
  onCreateWorkspaceTab: () => void
  onCloseActiveWorkspaceTab: () => void
  onCycleWorkspaceTab: (direction: -1 | 1) => void
  onSelectWorkspaceTab: (index: number) => void
  onNavigateToPage: (page: string) => void
  isPageAvailable: (page: string) => boolean
  isTypingTarget: (target: EventTarget | null) => boolean
}

type WorkspaceShellShortcutEvent = Pick<
  KeyboardEvent,
  | 'altKey'
  | 'code'
  | 'ctrlKey'
  | 'isComposing'
  | 'key'
  | 'keyCode'
  | 'metaKey'
  | 'preventDefault'
  | 'shiftKey'
  | 'stopPropagation'
  | 'target'
>

function isWorkspaceShortcutOverlayTarget(target: EventTarget | null): boolean {
  if (typeof Element === 'undefined' || !(target instanceof Element)) {
    return false
  }

  return Boolean(target.closest('[role="dialog"], [aria-modal="true"]'))
}

function isRecordingShortcutTarget(target: EventTarget | null): boolean {
  if (typeof Element === 'undefined' || !(target instanceof Element)) {
    return false
  }

  return Boolean(target.closest('[data-shortcut-recording="true"]'))
}

function findMatchingAction(
  event: WorkspaceShellShortcutEvent,
  shortcutOverrides: KeyboardShortcutOverrides,
  platform: KeyboardPlatform
): KeyboardShortcutActionId | null {
  return (
    KEYBOARD_SHORTCUT_ACTION_IDS.find((id) =>
      matchesKeyboardShortcut(event, getKeyboardShortcut(id, shortcutOverrides, platform), platform)
    ) ?? null
  )
}

export function dispatchWorkspaceShellShortcut(
  event: WorkspaceShellShortcutEvent,
  bindings: WorkspaceShellShortcutBindings
): boolean {
  const {
    enabled,
    platform,
    shortcutOverrides,
    isTypingTarget,
    isPageAvailable
  } = bindings

  if (
    !enabled ||
    event.isComposing ||
    event.keyCode === 229 ||
    isWorkspaceShortcutOverlayTarget(event.target) ||
    isRecordingShortcutTarget(event.target)
  ) {
    return false
  }

  const actionId = findMatchingAction(event, shortcutOverrides, platform)
  if (!actionId) {
    return false
  }

  const definition = getKeyboardShortcutDefinition(actionId)
  const typingTarget = isTypingTarget(event.target)
  if (typingTarget && definition.editableBehavior === 'blocked') {
    return false
  }
  if (actionId === 'openSettings' && !isPageAvailable('settings')) {
    return false
  }

  if (actionId === 'findInContext') {
    if (!bindings.onFindInContext()) {
      return false
    }
    event.preventDefault()
    event.stopPropagation()
    return true
  }

  event.preventDefault()
  switch (actionId) {
    case 'searchPalette':
      bindings.onOpenSearchPalette()
      return true
    case 'commandPalette':
      bindings.onOpenCommandPalette()
      return true
    case 'quickSwitcher':
      bindings.onOpenQuickSwitcher()
      return true
    case 'createNote':
      bindings.onCreateNote()
      return true
    case 'createWorkspaceTab':
      bindings.onCreateWorkspaceTab()
      return true
    case 'closeWorkspaceTab':
      bindings.onCloseActiveWorkspaceTab()
      return true
    case 'previousWorkspaceTab':
      bindings.onCycleWorkspaceTab(-1)
      return true
    case 'nextWorkspaceTab':
      bindings.onCycleWorkspaceTab(1)
      return true
    case 'toggleSidebar':
      bindings.onToggleSidebar()
      return true
    case 'undo':
      bindings.onRunUndo()
      return true
    case 'redo':
      bindings.onRunRedo()
      return true
    case 'openSettings':
      bindings.onNavigateToPage('settings')
      return true
    default: {
      const selectedTabIndex = Number(actionId.slice('selectWorkspaceTab'.length)) - 1
      if (actionId.startsWith('selectWorkspaceTab')) {
        bindings.onSelectWorkspaceTab(selectedTabIndex)
        return true
      }
      return false
    }
  }
}

export function useWorkspaceShellShortcuts(bindings: WorkspaceShellShortcutBindings): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      dispatchWorkspaceShellShortcut(event, bindings)
    }

    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true })
  }, [bindings])
}
