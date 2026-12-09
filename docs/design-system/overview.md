# Workspace Design System

Workspace's design system is the shared [`ui`](../../../ui/README.md) package (`@xingular/ui`), which
Xingular Agent uses too. Read its README for the page structure and rules.

## Source of truth

- `ui/styles/index.css` owns theme tokens, base rules, motion and shell styles.
- `ui/src/ui` owns primitives, `src/workspace` page compositions, and `src/shell` the app frame
  (`AppShell`, `AppNavigationSidebar`, `AppTitleBar`).
- [main.css](../../src/renderer/src/assets/main.css) imports the shared stylesheet and keeps only
  Workspace feature styles.
- `src/main/window.ts` supplies native sidebar vibrancy on macOS. `App.tsx` leaves the navigation
  shell clear so the effect shows there; the main page surface stays opaque, and other platforms use
  the neutral fallback.
- `src/renderer/src/components/ui` holds only Workspace-specific primitives built from the shared
  ones (date and time pickers for tasks and milestones).
- `ui/src/ui/icons.tsx` is the shared Solar icon registry. The separately named handmade
  `FolderDuotone` and `FolderOpenDuotone` remain reserved for the Workspace Files tree and folder
  overview. Project icons use Solar glyph names; older Tabler and Lucide names are mapped on read
  by `normalizeProjectIcon` (`src/shared/projectIcons.ts`). Brand identities remain separate.
- Solar icons are by [480 Design](https://www.figma.com/community/file/1166831539721848736), distributed under
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); the React package is
  [@solar-icons/react](https://github.com/saoudi-dev/solar-icons).
- Behavioral rules live in [ai/ui.yaml](../ai/ui.yaml).

## Import rules

- Import controls, compositions and shell components from `@xingular/ui`.
- Do not import `@mui/*` or `@radix-ui/*` directly from feature code, and do not use raw
  `<button>`, `<input>`, `<select>` or `<textarea>`; use `Button`, `Input`, `Select`, `Textarea`.
- `npm run check:ui` enforces these rules and is part of `npm run build`.

## Patterns in use

- Shell: `SidebarProvider` + `AppShell` use the shared primary `AppNavigationSidebar` chrome.
  Workspace’s destinations start directly below the branded header; saved Task views have a separate
  heading. Open pages and files remain in the top strip, and Chat, Search, and Settings are
  right-aligned in the pinned sidebar footer.
- Pages: `DocumentWorkspace` with `DocumentWorkspaceMainHeader`, `DocumentWorkspaceMain` and an
  optional `DocumentWorkspacePanel`. The compact tab band is window chrome. Projects and Settings
  use a visible page or section title; the title and labeled primary action come before page controls.
  Contextual views can still use a compact breadcrumb. Omit the controls band when it is not needed.
- Dialogs: `Dialog*` for forms, `AlertDialog*` for confirmations and short prompts. Electron has no
  `window.prompt`; never use it.
- Semantic values (status, priority, type, tag, health): `StatusChip` / `StatusChipSelect`. `Badge` is
  for counts and dates.
- Settings: a horizontal section selector and a readable-width `WorkspaceSettingsContent` scrollport,
  with `SettingsSection` + `SettingsRow` for fields.
