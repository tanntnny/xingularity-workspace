# Repository Context

Fast orientation for repository work. Read it first, then open the specific files and tests for the
change. Verify behavior against code; this is a map, not a replacement.

## Product

Xingular Workspace is a local Electron app for **projects, tasks and resources**, plus the
`xworkspace` command and an MCP server so agents can use the same data. Nothing else: no notes,
calendar page, automation, subscriptions or vault folder. See [overview](overview.md).

## Where things live

| Path | Owns |
|---|---|
| `src/core/` | The SQLite store, typed operations, preview/apply plans, search, export, skill text. No Electron. |
| `src/cli/` | `xworkspace` entry point and command table. |
| `src/mcp/` | MCP server over `src/core`. |
| `src/import/` | One-time import of a previous vault; `legacy/` holds frozen readers for it. |
| `src/main/` | Electron main: store host, IPC, window, reminders. |
| `src/preload/` | `window.workspaceApi` bridge. |
| `src/renderer/src/` | React shell (`App.tsx`, `app/`), pages, components. |
| `src/shared/` | Types, API contract (`workspaceApi.ts`), pure helpers used by more than one side. |
| `tests/`, `e2e/` | Vitest; one Playwright Electron spec. |

Details: [architecture](architecture.md).

## Rules that matter

- All writes go through `WorkspaceCore.execute` (or `plan`/`applyPlan` for MCP). Do not write to
  tables from the app, CLI or MCP directly, and do not add a second writer.
- `src/core` must not import Electron or the renderer. The CLI bundle (`vite.cli.config.ts`) is built
  from it and must run under plain Node 22.13+.
- Filesystem and OS access stays in main or preload. The renderer uses `window.workspaceApi`.
- Fix UI in the shared package `../ui` (`@xingular/ui`), not ad hoc. Icons are Lucide from
  `@xingular/ui`. `npm run check:ui` and `npm run verify:icons` enforce this.
- Changing the schema means appending to `MIGRATIONS` in `src/core/schema.ts`; never edit an applied one.
- The MCP tool names (`x_workspace_*`), the `vaultId` envelope field and the `x-workspace://` source
  URIs are consumed by Xingular Agent (`agent-harness`, `agent-app`). Change them only together with
  those repositories, in separate commits.

## Commands

- `npm run dev` runs the app as **Xingular Workspace (Dev)** with its own data folder (macOS:
  `~/Library/Application Support/Xingular Workspace Dev/data`). Use `xworkspace --dev …` for its store.
  On first launch it seeds fictional sample data into an empty store (`src/core/sampleData.ts`);
  `npm run dev:seed` adds it again.
- `npm run typecheck`, `npm run lint`, `npm run test:run`, `npm run check:ui`, `npm run build`.
- `npm run build:cli` builds `out/cli/xworkspace.js`; `npm run xworkspace -- <args>` runs the source.
- `npm run test:e2e` runs the Electron spec (only when a workflow changed).
- Packaging: `npm run build:mac` / `build:win` / `build:linux` (`electron-builder.yml`).

## Documentation map

- [overview](overview.md), [user guide](user-guide.md)
- [architecture](architecture.md)
- [`xworkspace` command](xworkspace-cli.md), [agent connection](xworkspace-mcp.md)
- [design system](design-system/overview.md), [UI rules](ai/ui.yaml)

Update this file when process ownership, storage, product surfaces, required commands, the
design-system source of truth or the documentation map changes.
