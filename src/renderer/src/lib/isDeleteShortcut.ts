import {
  getKeyboardPlatform,
  LOCAL_KEYBOARD_SHORTCUTS,
  matchesKeyboardShortcut,
  type KeyboardPlatform
} from '../../../shared/keyboardShortcuts'

export function isDeleteShortcut(event: {
  metaKey: boolean
  ctrlKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
  platform?: KeyboardPlatform
  key: string
  code?: string
}): boolean {
  const isBackspace = event.key === 'Backspace'
  if (!isBackspace && event.key !== 'Delete') {
    return false
  }

  return matchesKeyboardShortcut(
    {
      code: event.code ?? (isBackspace ? 'Backspace' : 'Delete'),
      metaKey: event.metaKey,
      ctrlKey: event.ctrlKey ?? false,
      altKey: event.altKey ?? false,
      shiftKey: event.shiftKey ?? false
    },
    isBackspace
      ? LOCAL_KEYBOARD_SHORTCUTS.deleteSelectionBackspace
      : LOCAL_KEYBOARD_SHORTCUTS.deleteSelectionDelete,
    getKeyboardPlatform(event.platform)
  )
}
