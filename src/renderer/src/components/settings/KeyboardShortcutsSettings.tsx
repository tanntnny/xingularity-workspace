import { useEffect, useMemo, useState, type ReactElement } from 'react'
import {
  KEYBOARD_SHORTCUTS,
  LOCAL_KEYBOARD_SHORTCUTS,
  getKeyboardShortcut,
  getKeyboardShortcutDisplayKeys,
  getKeyboardShortcutOverrideError,
  isMacKeyboardPlatform,
  normalizeKeyboardShortcutChord
} from '../../../../shared/keyboardShortcuts'
import type {
  KeyboardShortcutActionId,
  KeyboardShortcutChord,
  KeyboardShortcutOverrides
} from '../../../../shared/types'
import { Button, Input, Shortcut } from '@xingular/ui'
import { SettingsRow, SettingsSection } from './SettingsSection'

interface KeyboardShortcutsSettingsProps {
  overrides: KeyboardShortcutOverrides
  platform: string
  error: string | null
  onUpdate: (overrides: KeyboardShortcutOverrides) => Promise<void>
}

function isModifierOnlyCode(code: string): boolean {
  return [
    'AltLeft',
    'AltRight',
    'ControlLeft',
    'ControlRight',
    'MetaLeft',
    'MetaRight',
    'ShiftLeft',
    'ShiftRight'
  ].includes(code)
}

function ShortcutHint({
  label,
  shortcut,
  platform,
  testId
}: {
  label: string
  shortcut: KeyboardShortcutChord
  platform: string
  testId: string
}): ReactElement {
  return (
    <span className="inline-flex items-center gap-1.5" title={label}>
      <Shortcut keys={getKeyboardShortcutDisplayKeys(shortcut, platform)} data-testid={testId} />
      <span className="text-xs text-muted-foreground">{label}</span>
    </span>
  )
}

export function KeyboardShortcutsSettings({
  overrides,
  platform,
  error,
  onUpdate
}: KeyboardShortcutsSettingsProps): ReactElement {
  const [filter, setFilter] = useState('')
  const [recordingId, setRecordingId] = useState<KeyboardShortcutActionId | null>(null)
  const [recordError, setRecordError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const isMac = isMacKeyboardPlatform(platform)

  const visibleShortcuts = useMemo(() => {
    const normalizedFilter = filter.trim().toLowerCase()
    if (!normalizedFilter) {
      return KEYBOARD_SHORTCUTS
    }
    return KEYBOARD_SHORTCUTS.filter((shortcut) =>
      `${shortcut.label} ${shortcut.description} ${shortcut.scope}`
        .toLowerCase()
        .includes(normalizedFilter)
    )
  }, [filter])

  useEffect(() => {
    if (!recordingId) {
      return
    }

    const onKeyDown = (event: KeyboardEvent): void => {
      event.preventDefault()
      event.stopPropagation()

      if (event.isComposing || event.keyCode === 229 || isModifierOnlyCode(event.code)) {
        return
      }

      if (event.code === 'Escape') {
        setRecordingId(null)
        setRecordError(null)
        return
      }

      const modifiers: Array<'primary' | 'meta' | 'control' | 'alt' | 'shift'> = []
      if (isMac ? event.metaKey : event.ctrlKey) {
        modifiers.push('primary')
      }
      if (event.metaKey && !isMac) modifiers.push('meta')
      if (event.ctrlKey && isMac) modifiers.push('control')
      if (event.altKey) modifiers.push('alt')
      if (event.shiftKey) modifiers.push('shift')

      const candidate = normalizeKeyboardShortcutChord({ code: event.code, modifiers })
      if (!candidate) {
        setRecordError('Use a supported key with at least one modifier.')
        return
      }

      const next = { ...overrides, [recordingId]: candidate }
      const conflict = getKeyboardShortcutOverrideError(next, platform)
      if (conflict) {
        setRecordError(conflict)
        return
      }

      setRecordError(null)
      setSaving(true)
      void onUpdate(next)
        .then(() => {
          setRecordingId(null)
        })
        .catch((saveError: unknown) => {
          setRecordError(saveError instanceof Error ? saveError.message : String(saveError))
        })
        .finally(() => setSaving(false))
    }

    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true })
  }, [isMac, onUpdate, overrides, platform, recordingId])

  const resetOne = (id: KeyboardShortcutActionId): void => {
    const next = { ...overrides }
    delete next[id]
    setRecordError(null)
    setSaving(true)
    void onUpdate(next)
      .catch((saveError: unknown) => {
        setRecordError(saveError instanceof Error ? saveError.message : String(saveError))
      })
      .finally(() => setSaving(false))
  }

  const resetAll = (): void => {
    setRecordError(null)
    setSaving(true)
    void onUpdate({})
      .catch((saveError: unknown) => {
        setRecordError(saveError instanceof Error ? saveError.message : String(saveError))
      })
      .finally(() => setSaving(false))
  }

  return (
    <div className="grid gap-4">
      <SettingsSection
        heading="Application shortcuts"
        headingId="settings-keyboard-shortcuts-heading"
        description="Search the app shortcut reference, record a chord to change it, or reset a shortcut to its platform default. Editor and Vim shortcuts stay with the editor."
        actions={
          <Button
            type="button"
            variant="outline"
            onClick={resetAll}
            disabled={saving || Object.keys(overrides).length === 0}
            data-testid="keyboard-shortcuts-reset-all"
          >
            Reset all
          </Button>
        }
      >
        <div className="border-b border-border px-4 py-3">
          <Input
            aria-label="Search keyboard shortcuts"
            placeholder="Search keyboard shortcuts..."
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            data-testid="keyboard-shortcuts-search"
          />
        </div>
        {error || (recordError && !recordingId) ? (
          <p className="px-4 py-3 text-xs text-destructive" role="alert">
            {error ?? recordError}
          </p>
        ) : null}
        {visibleShortcuts.map((shortcut) => {
          const current = getKeyboardShortcut(shortcut.id, overrides, platform)
          const currentIsDefault = !overrides[shortcut.id]
          const isRecording = recordingId === shortcut.id
          const descriptionId = `keyboard-shortcut-help-${shortcut.id}`
          const recordingHelpId = `keyboard-shortcut-recording-help-${shortcut.id}`

          return (
            <SettingsRow
              key={shortcut.id}
              label={shortcut.label}
              descriptionId={descriptionId}
              description={`${shortcut.scope} · ${shortcut.description} ${shortcut.editableBehavior === 'allowed' ? 'Available while editing text; blocked in dialogs and during IME composition.' : 'Blocked in editable fields and dialogs, and during IME composition.'}`}
              data-testid={`keyboard-shortcut-row-${shortcut.id}`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <Shortcut
                  keys={getKeyboardShortcutDisplayKeys(current, platform)}
                  aria-label={`${shortcut.label}: ${getKeyboardShortcutDisplayKeys(current, platform).join(' plus ')}`}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setRecordError(null)
                    setRecordingId(isRecording ? null : shortcut.id)
                  }}
                  disabled={saving}
                  aria-describedby={
                    isRecording ? `${descriptionId} ${recordingHelpId}` : descriptionId
                  }
                  data-shortcut-recording={isRecording ? 'true' : undefined}
                  data-testid={`keyboard-shortcut-record-${shortcut.id}`}
                >
                  {isRecording ? 'Press a chord · Esc to cancel' : 'Record shortcut'}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => resetOne(shortcut.id)}
                  disabled={saving || currentIsDefault}
                  data-testid={`keyboard-shortcut-reset-${shortcut.id}`}
                >
                  Reset
                </Button>
              </div>
              {isRecording ? (
                <p
                  id={recordingHelpId}
                  className={
                    recordError ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'
                  }
                  role={recordError ? 'alert' : 'status'}
                  data-testid="keyboard-shortcut-error"
                >
                  {recordError ?? 'Press a key chord. Press Escape to cancel.'}
                </p>
              ) : null}
            </SettingsRow>
          )
        })}
        {visibleShortcuts.length === 0 ? (
          <p className="px-4 py-6 text-sm text-muted-foreground">No shortcuts match that search.</p>
        ) : null}
      </SettingsSection>

      <SettingsSection
        heading="Editor and widget shortcuts"
        headingId="settings-keyboard-editor-heading"
        description="Editor and widget controls keep their local behavior and cannot be remapped as application shortcuts."
      >
        <SettingsRow
          label="Markdown editor"
          description="Editor behavior stays local. User-defined Vim mappings remain in the Editor settings tab."
        >
          <div className="flex flex-wrap gap-3">
            <ShortcutHint
              label="Indent"
              shortcut={LOCAL_KEYBOARD_SHORTCUTS.editorIndent}
              platform={platform}
              testId="keyboard-local-shortcut-editor-indent"
            />
            <ShortcutHint
              label="Outdent"
              shortcut={LOCAL_KEYBOARD_SHORTCUTS.editorOutdent}
              platform={platform}
              testId="keyboard-local-shortcut-editor-outdent"
            />
            <ShortcutHint
              label="Hard break"
              shortcut={LOCAL_KEYBOARD_SHORTCUTS.editorHardBreak}
              platform={platform}
              testId="keyboard-local-shortcut-editor-hard-break"
            />
          </div>
        </SettingsRow>
        <SettingsRow
          label="Markdown tables"
          description="Arrow keys or H/J/K/L move between cells; Shift plus an arrow extends selection. Delete and Backspace clear selected cells."
        >
          <div className="flex flex-wrap gap-3">
            <ShortcutHint
              label="Move up"
              shortcut={LOCAL_KEYBOARD_SHORTCUTS.tableMoveUp}
              platform={platform}
              testId="keyboard-local-shortcut-table-up"
            />
            <ShortcutHint
              label="Move left with Vim key"
              shortcut={LOCAL_KEYBOARD_SHORTCUTS.tableMoveLeftVim}
              platform={platform}
              testId="keyboard-local-shortcut-table-vim-left"
            />
            <ShortcutHint
              label="Move down with Vim key"
              shortcut={LOCAL_KEYBOARD_SHORTCUTS.tableMoveDownVim}
              platform={platform}
              testId="keyboard-local-shortcut-table-vim-down"
            />
            <ShortcutHint
              label="Move up with Vim key"
              shortcut={LOCAL_KEYBOARD_SHORTCUTS.tableMoveUpVim}
              platform={platform}
              testId="keyboard-local-shortcut-table-vim-up"
            />
            <ShortcutHint
              label="Move right with Vim key"
              shortcut={LOCAL_KEYBOARD_SHORTCUTS.tableMoveRightVim}
              platform={platform}
              testId="keyboard-local-shortcut-table-vim-right"
            />
            <ShortcutHint
              label="Extend selection"
              shortcut={LOCAL_KEYBOARD_SHORTCUTS.tableExtendSelection}
              platform={platform}
              testId="keyboard-local-shortcut-table-extend"
            />
            <ShortcutHint
              label="Next cell"
              shortcut={LOCAL_KEYBOARD_SHORTCUTS.tableNextCell}
              platform={platform}
              testId="keyboard-local-shortcut-table-next"
            />
            <ShortcutHint
              label="Previous cell"
              shortcut={LOCAL_KEYBOARD_SHORTCUTS.tablePreviousCell}
              platform={platform}
              testId="keyboard-local-shortcut-table-previous"
            />
            <ShortcutHint
              label="Edit cell"
              shortcut={LOCAL_KEYBOARD_SHORTCUTS.tableEditCell}
              platform={platform}
              testId="keyboard-local-shortcut-table-edit"
            />
            <ShortcutHint
              label="Edit with Vim key"
              shortcut={LOCAL_KEYBOARD_SHORTCUTS.tableEditCellVim}
              platform={platform}
              testId="keyboard-local-shortcut-table-edit-vim"
            />
            <ShortcutHint
              label="Exit editing"
              shortcut={LOCAL_KEYBOARD_SHORTCUTS.tableExitCell}
              platform={platform}
              testId="keyboard-local-shortcut-table-exit"
            />
            <ShortcutHint
              label="Clear selected cells"
              shortcut={LOCAL_KEYBOARD_SHORTCUTS.tableClearSelectionBackspace}
              platform={platform}
              testId="keyboard-local-shortcut-table-clear-backspace"
            />
            <ShortcutHint
              label="Clear selected cells"
              shortcut={LOCAL_KEYBOARD_SHORTCUTS.tableClearSelectionDelete}
              platform={platform}
              testId="keyboard-local-shortcut-table-clear-delete"
            />
          </div>
        </SettingsRow>
        <SettingsRow
          label="Forms and lists"
          description="These context actions use Command on macOS and Control on Windows and Linux."
        >
          <div className="flex flex-wrap gap-3">
            <ShortcutHint
              label="Submit supported forms"
              shortcut={LOCAL_KEYBOARD_SHORTCUTS.formSubmit}
              platform={platform}
              testId="keyboard-local-shortcut-submit"
            />
            <ShortcutHint
              label="Delete selection"
              shortcut={LOCAL_KEYBOARD_SHORTCUTS.deleteSelectionBackspace}
              platform={platform}
              testId="keyboard-local-shortcut-delete-backspace"
            />
            <ShortcutHint
              label="Delete selection"
              shortcut={LOCAL_KEYBOARD_SHORTCUTS.deleteSelectionDelete}
              platform={platform}
              testId="keyboard-local-shortcut-delete"
            />
          </div>
        </SettingsRow>
      </SettingsSection>
    </div>
  )
}
