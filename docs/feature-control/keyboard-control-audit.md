# Keyboard Control Audit and Recommendations

## Purpose and audit baseline

This document records the keyboard-control audit and its implementation. The behavior inventory and recommendations below preserve the pre-implementation baseline; see Implementation status and the [user guide](../xingularity-user-guidance.md) for the current behavior.

The baseline inventory reflects source reviewed on 2026-09-28. “Bound” means a key handler was found; a visible key hint by itself does not prove that the chord is handled.

Notation: `⌘` means Command on macOS; `Ctrl` means Control on Windows and Linux; `Option` / `Alt` means the platform’s Alt key. Controls inside an editor or widget are scoped to that control and should not be treated as shell shortcuts.

## Implementation status

- The app-level shortcut catalog now drives shell bindings, platform-aware labels, recording and reset controls in Settings → Keyboard, and accessible shortcut hints. `⌘` is used on macOS; `Ctrl` is used on Windows and Linux. Keyboard remapping is saved in device settings across vaults, rejects collisions and reserved chords, and has a reset path. The command palette includes an “Open Keyboard Shortcuts” action.
- Search (`⌘/Ctrl+P`), command mode (`⌘/Ctrl+Shift+P`), and the Quick Switcher (`⌘/Ctrl+K`) have distinct actions. The Quick Switcher covers available pages and open workspace tabs. Platform-specific previous/next tab controls and Control+B sidebar toggling are included; direct `1…9` tab selection remains available.
- Shell shortcuts use catalogued focus rules. IME composition and dialogs are guarded, and shortcuts marked unavailable in editable fields pass through to the active editor. Editor and Vim mappings stay separate from app-level remapping.
- Form submit and list deletion resolve the platform from the runtime instead of guessing from the modifier pressed. Their accessible hints follow the same platform convention. Markdown table controls are listed in Settings and use the shared local shortcut definitions.
- Task dialog property selection advances through status, task type, priority, project, and—when available—milestone. Choosing “No project” skips the milestone picker; dismissing a picker does not advance the sequence.

Focused unit and Electron workflow checks cover the catalog, remapping and collision handling, keyboard focus rules, table movement, and task-property progression. See [keyboard control tests](../../tests/workspaceShellShortcuts.test.ts), [shortcut catalog tests](../../tests/keyboardShortcuts.test.ts), [keyboard controls E2E](../../e2e/keyboard-controls.spec.ts), and [task dialog E2E](../../e2e/project-page.spec.ts).

## Pre-implementation keyboard behavior

### Shell and workspace

| Binding                                 | Observed behavior                                                    | Scope and audit note                                                                                                                                                                                                           |
| --------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `⌘P` / `Ctrl+P`                         | Opens the search palette.                                            | Search palette supports note, project, and command results. The shortcut does not itself select a search scope.                                                                                                                |
| `⌘⇧P` / `Ctrl+Shift+P`                  | Opens command mode with the `>` query prefix.                        | Shell-level command palette.                                                                                                                                                                                                   |
| `⌘F` / `Ctrl+F`                         | Calls the active page’s find behavior.                               | Opens find in an active Markdown note, or focuses the search field on Projects list, Tasks, and Resources. Other contexts leave the event unhandled. This is not the workspace-wide search action described in the user guide. |
| `⌘N` / `Ctrl+N`                         | Creates a note when a vault is active.                               | App-level handler; currently not scoped away from dialogs or editable fields.                                                                                                                                                  |
| `⌘T` / `Ctrl+T`                         | Creates a workspace tab.                                             | Shell handler.                                                                                                                                                                                                                 |
| `⌘W` / `Ctrl+W`                         | Closes the active workspace tab.                                     | Shell handler runs before the vault-enabled check and does not check editable or modal focus. Confirm intended behavior for dialogs and the last tab.                                                                          |
| `⌘1…9` / `Ctrl+1…9`                     | Selects the workspace tab at that position, for the first nine tabs. | It selects tabs, not pages, and is currently handled even while an editable control has focus. Tab labels show these hints.                                                                                                    |
| `⌘B`                                    | Toggles the left sidebar.                                            | Only the Meta/Command form is bound; `Ctrl+B` is not. The handler avoids editable targets and modal overlays.                                                                                                                  |
| `⌘Z` / `Ctrl+Z`; `⌘⇧Z` / `Ctrl+Shift+Z` | Runs app-level undo / redo.                                          | Used when focus is outside editable controls; editors retain their own history behavior.                                                                                                                                       |
| `⌘,` / `Ctrl+,`                         | Navigates to Settings when that page is available.                   | Shell-level route shortcut; the sidebar currently displays the Command key hint.                                                                                                                                               |
| `Option+Tab` / `Alt+Tab`                | Cycles Calendar view through month, week, and day.                   | Only active on Calendar outside editable controls. This chord can conflict with operating-system or window-manager switching and should not be promoted cross-platform without validation.                                     |

These bindings are implemented across the [shell dispatcher](../../src/renderer/src/hooks/useWorkspaceShellShortcuts.ts) and [App wiring](../../src/renderer/src/App.tsx). [Shortcut tests](../../tests/workspaceShellShortcuts.test.ts) cover tab selection, tab creation/closure, sidebar behavior, find behavior, and Calendar view cycling.

### Editor, widgets, and forms

| Context                 | Observed keyboard behavior                                                                                                                                                                                                   | Source of truth                                                                                                                            |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Markdown editor         | `Tab` indents and `Shift+Tab` outdents; `Shift+Enter` inserts a hard break. Vim mode is optional and supports user-defined Vim mappings.                                                                                     | [Editor interaction contract](../features/editor-interaction-behavior.md) and Settings. Keep CodeMirror/Vim bindings owned by the editor.  |
| Rendered Markdown table | Arrow keys or `h/j/k/l` move between cells; Shift plus movement extends selection; `Tab` / `Shift+Tab` move through cells; `Enter` or `i` edits a cell; `Escape` exits cell editing; Delete/Backspace clears selected cells. | [Markdown table interaction](../../src/renderer/src/components/MarkdownTableView.tsx) and the editor contract.                             |
| Forms and prompts       | `⌘Enter` / `Ctrl+Enter` submits in several forms and prompts.                                                                                                                                                                | Shared [form shortcut helper](../../src/renderer/src/lib/formShortcuts.ts); usage and visible hints are not uniform across all call sites. |
| Notes and task lists    | `⌘Backspace` / `⌘Delete` deletes the current selection in several list contexts.                                                                                                                                             | [Delete shortcut helper](../../src/renderer/src/lib/isDeleteShortcut.ts); Meta-only today, so Windows/Linux parity is missing.             |
| Calendar task cards     | `Enter` or `Space` opens a focused task; the delete chord is handled on the task card. Holding Option/Alt while dragging changes the operation to copy.                                                                      | Calendar task and drag handlers. The modifier-drag gesture is not a shortcut chord.                                                        |
| Palette and menus       | Arrow keys move through choices; Enter selects; Escape closes or cancels according to the active control.                                                                                                                    | Shared command/menu primitives and their local handlers. Preserve normal focus and screen-reader behavior.                                 |

General app-level shortcut remapping was not found. The existing configurable mappings apply to Vim mode in the note editor only.

## Pre-implementation audit findings

1. **The documented map does not match the current shell bindings.** The [user guide](../xingularity-user-guidance.md) assigns `⌘1…5`, `⌘D`, `⌘K`, `⌘G`, and `⌘I` to pages. The current shell handler assigns `⌘/Ctrl+1…9` to workspace tabs and only has a direct page binding for Settings. Other pages remain reachable through the command palette.
2. **Some hints look like bindings but are not backed by a global handler.** The command palette displays `⌘K` beside “Go to Knowledge,” but no corresponding app-level `K` binding was found. The `⌘N` hint does match the new-note handler.
3. **Search roles are unclear.** `⌘/Ctrl+F` is context-local in the current handler; the user guide describes an option to search all workspace content. `⌘/Ctrl+P` opens the broad search palette, but its entity coverage and scope are not stated alongside the binding.
4. **Platform labels and focus rules vary by shortcut.** Sidebar toggle is Command-only, while most shell bindings accept Command or Control. Delete helpers are Meta-only. The shared shortcut display renders `cmd/meta` as `⌘` without platform detection, even when the handler accepts Control. Several shell shortcuts do not exclude editable fields or dialogs, while others do; `⌘/Ctrl+1…9` intentionally works while typing in the current tests.
5. **Power-user controls are split across surfaces.** App bindings live in the shell hook and App component, while editor, table, form, and list behavior is owned locally. Hints are separately authored in components. This makes drift and accidental shortcut collisions likely.
6. **A potentially unreliable chord is assigned to Calendar.** `Option/Alt+Tab` is a poor cross-platform default because the operating system or window manager may reserve it.

## Original recommendations

### P0 — Make behavior and hints agree

- Establish one shortcut catalog as the source for runtime bindings, platform-aware labels, accessible `aria-keyshortcuts` hints, the in-app shortcut reference, and focused tests. Each entry should state its action, scope, platform chord, and whether it is allowed while an editor, text field, dialog, or IME composition is active.
- Correct the `⌘K` hint: either bind it to the shown action or remove the hint. Do not show page-navigation chords that the runtime does not handle.
- Resolve search semantics: keep `F` for active-context find and make `P` clearly identify the search palette’s scope and indexed entity types. Do not add another workspace-search chord until it has a distinct, discoverable behavior.
- Define and apply one cross-platform convention (`⌘` on macOS, `Ctrl` on Windows/Linux) for shell actions where a platform equivalent is safe. Preserve editor-native shortcuts inside editable controls.
- Treat this audit as the current reference for later documentation reconciliation; the existing user guide is intentionally not changed in this task.

### P1 — Add a small, high-value navigation layer

| Proposed binding                                                     | Action                                                   | Scope and guardrails                                                                                                                                                  |
| -------------------------------------------------------------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `⌘K` / `Ctrl+K`                                                      | Open a Quick Switcher for pages and open workspace tabs. | Shell context only. Reuse searchable page/tab entries; remove the current “Go to Knowledge” key hint. Do not steal the key while editing text or composing IME input. |
| `⌘⇧[ / ⌘⇧]` on macOS; `Ctrl+PageUp / Ctrl+PageDown` on Windows/Linux | Select the previous / next workspace tab.                | Shell context only. Keep `⌘/Ctrl+1…9` for direct tab selection. Verify the chords on supported keyboard layouts and pass them through from editors and dialogs.       |
| `Ctrl+B` on Windows/Linux alongside existing `⌘B` on macOS           | Toggle the left sidebar.                                 | Shell context only, matching the existing editable-target and modal-overlay guards. Do not intercept editor bold behavior.                                            |
| Existing `⌘/Ctrl+P` and `⌘/Ctrl+Shift+P`                             | Retain search and command-palette entry points.          | Make their distinct roles visible in the shortcut reference; do not reassign them to page navigation.                                                                 |

Do not bind a new Calendar view chord to `Alt+Tab`. Keep view switching available through the existing visible controls and command palette until a safe, platform-verified chord is chosen.

### P2 — Offer expert control after the catalog is reliable

- Add app-level shortcut customization in Settings only after runtime bindings and hints use the shared catalog.
- Support resetting defaults and flagging duplicate bindings within the same active scope. Keep editor/Vim mappings separate from app-shell bindings.
- Add a searchable “Keyboard shortcuts” entry to the command palette and Settings. It should show current platform chords, scope, and context limitations rather than aspirational mappings.

## Original acceptance checks

- Every displayed shortcut invokes the stated action, and every built-in action has a discoverable, platform-correct label.
- Search, command mode, page switching, tab selection, and local find remain distinct and predictable.
- Shell shortcuts do not steal ordinary typing, editor/Vim controls, IME composition, or dialog-local controls unless the action is explicitly designed to work there.
- Tab switching and close actions preserve pending edits and have defined behavior for the final tab and open dialogs.
- Calendar view shortcuts work on supported operating systems without intercepting OS/window-manager commands.
- Shortcut customization detects same-scope collisions, supports restoring defaults, and leaves editor/Vim mappings intact.

## References

- [Shell bindings and app handlers](../../src/renderer/src/hooks/useWorkspaceShellShortcuts.ts), [App shortcut wiring](../../src/renderer/src/App.tsx)
- [Command palette actions and hints](../../src/renderer/src/components/CommandPalette.tsx), [shortcut display primitive](../../src/renderer/src/components/ui/kbd.tsx), [workspace tab hints](../../src/renderer/src/components/ui/document-workspace.tsx)
- [Editor keyboard contract](../features/editor-interaction-behavior.md), [shortcut tests](../../tests/workspaceShellShortcuts.test.ts)
