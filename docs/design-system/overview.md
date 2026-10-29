# Workspace Design System

Workspace's design system is the shared [`ui`](../../../ui/README.md) package (`@xingular/ui`), which
Xingular Agent uses too. Read its README for the page structure and rules.

## Source of truth

- `ui/styles/index.css` owns theme tokens, base rules, motion and shell styles.
- `ui/src/ui` owns primitives, `src/workspace` page compositions, and `src/shell` the app frame
  (`AppShell`, `AppNavigationSidebar`, `AppTitleBar`).
- [main.css](../../src/renderer/src/assets/main.css) imports the shared stylesheet and keeps only
  Workspace feature styles.
- `src/renderer/src/components/ui` holds only Workspace-specific primitives built from the shared
  ones (date and time pickers for tasks and milestones).
- `ui/src/ui/icons.tsx` is the Lucide icon registry. Project icons are stored as Lucide glyph names;
  icons saved earlier under Tabler are mapped on read by `normalizeProjectIcon`
  (`src/shared/projectIcons.ts`).
- Behavioral rules live in [ai/ui.yaml](../ai/ui.yaml).

## Import rules

- Import controls, compositions and shell components from `@xingular/ui`.
- Do not import `@mui/*` or `@radix-ui/*` directly from feature code, and do not use raw
  `<button>`, `<input>`, `<select>` or `<textarea>`; use `Button`, `Input`, `Select`, `Textarea`.
- `npm run check:ui` enforces these rules and is part of `npm run build`.

## Patterns in use

- Shell: `SidebarProvider` + `AppShell` with `AppNavigation` (`src/renderer/src/app/AppNavigation.tsx`)
  and `AppTitleBar`.
- Pages: `DocumentWorkspace` with `DocumentWorkspaceMainHeader`, `DocumentWorkspaceMain` and an
  optional `DocumentWorkspacePanel`; header actions are `WorkspaceIconButton` (`variant="accent"` for
  create actions).
- Dialogs: `Dialog*` for forms, `AlertDialog*` for confirmations and short prompts. Electron has no
  `window.prompt`; never use it.
- Semantic values (status, priority, type, tag, health): `StatusChip` / `StatusChipSelect`. `Badge` is
  for counts and dates.
- Settings: `SettingsSection` + `SettingsRow`.
