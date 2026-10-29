# Workspace Design System

Workspace's design system is the shared [`Xingular UI`](../../../Xingular%20UI/README.md) package
(`@xingular/ui`), which Xingular Agent uses too. Read its README for the page structure and rules.

## Source Of Truth

- `Xingular UI/styles/index.css` owns theme tokens, base rules, motion, and shell styles.
- `Xingular UI/src/ui` owns primitives, `src/workspace` owns page compositions, and `src/shell`
  owns the app frame (`AppShell`, `AppNavigationSidebar`, `AppTitleBar`, `PageFrame`).
- [main.css](../../src/renderer/src/assets/main.css) imports the shared stylesheet and keeps only
  Workspace feature styles: note editor, calendar, and scheduling code editor.
- `src/renderer/src/components/ui` holds only Workspace-specific primitives built from the shared
  ones: calendar, date picker, task priority and type badges, and the column folder picker. Project and notebook icon
  adapters use the shared `ProjectIcon` and `ProjectIconPicker` controls.
- `Xingular UI/src/ui/icons.tsx` is the Lucide icon registry and `brand-icons.tsx` holds product
  logos. Project and note icons are stored as Lucide glyph names; icons saved earlier under
  Tabler are mapped on read by `normalizeProjectIcon` in `src/shared/projectIcons.ts`.
- Behavioral shell and style rules live in [docs/ai/ui.yaml](../ai/ui.yaml).

## Import Rules

- Import controls, page compositions, and shell components from `@xingular/ui`.
- Do not import `@mui/*` or `@radix-ui/*` directly from feature pages/components.
- `npm run check:ui` enforces these rules and is part of `npm run build`.

## Current Canonical Patterns

- Global shell: `SidebarProvider` + `AppShell` with `AppSidebar` as navigation and `AppTitleBar` holding
  `WorkspaceTabManager`, so the tabs are the topmost row. There is no separate top bar
- Workspace shell: `DocumentWorkspace*` or the `Workspace*` aliases
- Page cards: `WorkspaceSectionCard`
- Empty states: `WorkspaceEmptyState`
- Settings page: section navigation uses `CollapsibleWorkspacePanelSection` + `WorkspaceListRail` in the standard resizable right panel; `WorkspaceSettingsContent` centers the independently scrolling content at a maximum width of 672px
- Settings/forms: `Field` + `Input`/`Select`/`Switch`/`Textarea`
- Semantic values: `StatusChip` for read-only values and `StatusChipSelect` for compact selection.
- `Badge` remains for utility metadata such as counts, dates, and error details—not semantic
  status, priority, type, tag, health, or resource-state values.
- Shell shortcuts: `useWorkspaceShellShortcuts`
