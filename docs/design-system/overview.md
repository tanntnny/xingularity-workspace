# Workspace Design System

This repo has two renderer UI layers inside the app:

- `src/renderer/src/components/ui`
  App-owned primitives only. Feature code should import controls from here instead of vendor UI packages.
- `src/renderer/src/components/workspace`
  Xingular Workspace-style workspace shell and page composition helpers built from the primitive layer.

## Source Of Truth

- [main.css](../../src/renderer/src/assets/main.css) owns the app's theme tokens and shell styles.
- `components/ui` owns shared primitives, and `components/workspace` owns reusable
  shell and page compositions within the app. Edit these renderer sources directly.
- Behavioral shell and style rules live in [docs/ai/ui.yaml](../ai/ui.yaml).
- Feature pages should prefer shared components over raw utility-class composition when a matching primitive exists.

## Import Rules

- Use `components/ui` for controls such as `Button`, `Input`, `Select`, `ToggleGroup`, `Switch`, `Textarea`, `Field`, and sidebar primitives.
- Use `components/workspace` for workspace shell, page sections, empty states, and shared shell composition.
- Do not import `@mui/*` or `@radix-ui/*` directly from feature pages/components.

## Current Canonical Patterns

- Global shell: `SidebarProvider` + `AppSidebar` + `SidebarInset`
- Workspace shell: `DocumentWorkspace*` or the new `Workspace*` aliases from `components/workspace`
- Page cards: `WorkspaceSectionCard`
- Empty states: `WorkspaceEmptyState`
- Settings/forms: `Field` + `Input`/`Select`/`Switch`/`Textarea`
- Semantic values: `StatusChip` for read-only values and `StatusChipSelect` for compact selection;
  all chip labels use the compact 12px (`text-xs`) size, icons carry the semantic color, and labels
  stay `text-foreground`, with only the accent hover surface visible by default.
- `Badge` remains for utility metadata such as counts, dates, and error details—not semantic
  status, priority, type, tag, health, or resource-state values.
- Shell shortcuts: `useWorkspaceShellShortcuts`

## Migration Goal

The target state is consistent design through composition, not more one-off classes:

- shared shell structure
- shared control wrappers
- shared spacing and card language
- shared keyboard behaviors
- shared docs for contributors and agents working on the app
- no copy-and-modify versions of the global sidebar, command palette, or document shell
