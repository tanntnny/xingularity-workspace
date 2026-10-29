# Xingular Workspace Repository Context

This document is the fast orientation map for repository work. Read it at the
start of every task, then inspect the targeted source files, tests, and deeper
documentation needed for the change. It is intentionally compact and is not a
replacement for verifying behavior against code.

## Product and runtime

Xingular Workspace is a local-first Electron desktop workspace for knowledge
capture, projects, tasks, calendar planning, resources, subscriptions, and local
automation. User workspace content lives in a user-selected vault. The
application uses Electron process isolation and exposes renderer capabilities
through a narrow preload bridge.

The current desktop sidebar includes Sticky Note, Workspace, Projects, Calendar,
Tasks, Resources, Knowledge, Scheduling, Subscriptions, and Settings. Platform
availability varies. Weekly-plan, grid, and agent models or services may remain
in code without a current top-level renderer route. Use the navigation source
and [App Features](app-features.md) for the active product surface.

## Ownership boundaries

- src/main/ owns filesystem and OS access, vault services, persistence,
  indexing, schedules, reminders, agent services, and IPC handlers.
- src/preload/ exposes the approved main-process capabilities to the renderer.
- src/renderer/src/ contains the React shell, pages, components, hooks, and
  renderer-only utilities.
- src/shared/ contains cross-process types, IPC channel names, and pure
  helpers.
- tests/ contains Vitest unit and integration coverage.
- e2e/ contains Playwright Electron workflows.

Keep filesystem, shell, and OS access in main or preload. Renderer code must
respect context isolation and must not call Node APIs directly.

## Persistence and data boundaries

The selected vault is the canonical home for user workspace data, including
notebooks, attachments, projects, calendar tasks, weekly plans, subscriptions,
schedules, agent records, Excalidraw sessions, and Sticky Note board state.
Internal metadata, migration
markers, file maps, and the local search index are maintained separately from
the user-facing content boundary.

Workspace object format 2 is selected by `.xingularity/workspace-format.json`.
Its canonical Docs, Drawings, Sheets, and Project folders live under `workspace/`;
reusable views live in `views/views.json`. Project folders use `project.md` and
refer to task/milestone Sheets by identity. Domain stores and headless interfaces
adapt the same Sheet rows through `workspaceObjectStore.ts`. Legacy vaults retain
their existing layout; migration writes a separate copy. Read the format-specific
storage section of [Pages and data models](app-pages-and-data.md) and the contracts
in `src/shared/workspaceObjects.ts` before changing these paths or projections.

Before changing storage or migration behavior, read:

- [README.md](../README.md) for the current vault layout and migration summary
- [app-pages-and-data.md](app-pages-and-data.md) for page responsibilities and
  data models
- [revamp/DATA-OWNERSHIP-MATRIX.md](revamp/DATA-OWNERSHIP-MATRIX.md) for
  canonical, derived, device-local, secret, and recovery-only ownership
- [revamp/SYNC-AND-EXTERNAL-EDIT-PROTOCOL.md](revamp/SYNC-AND-EXTERNAL-EDIT-PROTOCOL.md)
  for external-edit and reconciliation rules

Do not assume that a visible file is safe to edit, portable, or canonical
without checking the relevant service and ownership documentation.

Linked project folders connect a project to real folders on the machine. The vault stores only an
opaque `linked-folder` resource (`xingular-folder://<linkId>`); the absolute path and the last
marker check live in the device-local `resources/locators.json`; and each folder carries a small
`.xingular/` marker (`project.json`, plus a `.gitignore` containing `*`) written outside the vault.
Markers are not watched or synced. See `src/main/linkedFolderMarker.ts`,
`src/main/linkedFolderService.ts`, `src/main/linkedFolderScan.ts`, and `src/shared/linkedFolders.ts`.

## Agent and CLI context

The JSON-only `xingularity vault ...` CLI remains the compatibility interface
for explicit-root inspection and portable vault operations. The standalone
`x-workspace` CLI is the agent-facing interface for one per-user bound vault;
it supports bounded context plus notes, projects, tasks, milestones, updates,
meetings, and resource metadata operations while the app is open or closed.
The primary context commands are:

    npm run xingularity -- vault context --root /path/to/vault --pretty
    npm run x-workspace -- context --pretty

Read [xingularity-cli.md](xingularity-cli.md) and
[x-workspace-cli.md](x-workspace-cli.md) before changing CLI output, context
redaction, validation, exit codes, vault binding, or the shared x-workspace
guidance. The new CLI uses the shared headless workspace service and preview /
apply mutation contract; it must not import Electron or create a second vault
write path.
Agent Chat services use the same read-only workspace.context boundary through
the main/preload contract, but Agent Chat is not a current top-level renderer
route.

## Renderer and design-system map

Workspace Assistant is a contextual right panel, distinct from the retained Agent
Chat services. Electron main supervises `assistantWorker.ts` as a utility process;
only that worker embeds the sibling `@xingular/harness` dependency. Its policy and
frozen capabilities allow four read-only attached-snapshot tools. User-controlled
draft insertion uses native editors and object APIs. Conversations, snapshots,
Harness sessions/run records, and retention preferences are device-local under
`<userData>/assistant/<vault-root hash>/`; credentials remain in the encrypted
credential store. See [Workspace Assistant](features/workspace-assistant.md).

Shared primitives, page compositions, the app shell, theme tokens, and shell styles
live in the sibling Xingular UI package (../Xingular UI, imported as @xingular/ui) and
are shared with Xingular Agent. src/renderer/src/components/ui holds only
Workspace-specific primitives, and src/renderer/src/assets/main.css holds only
Workspace feature styles.

Workspace file browsing uses the shared `WorkspaceObjectBrowser` Cards/List
presentations in the center. Its page and opened Docs, Sheets, and Drawings have
an Assistant-only right panel. Doc Outline and Backlinks live in the center
header's shared `WorkspaceDocumentNavigation` popover. Browser data and actions
remain Workspace-owned; presentation preferences are device-local per vault.

Before changing shared UI, read the Xingular UI README,
[design-system/overview.md](design-system/overview.md), and [ai/ui.yaml](ai/ui.yaml).
Fix UI in the shared package, then run its checks and both apps' checks. npm run
check:ui fails when feature code bypasses the shared layer; run npm run verify:icons
for icon changes.

## Common commands

- npm install installs dependencies and native bindings.
- npm run dev starts the Electron and Vite development environment.
  It uses the separate `Xingular Workspace Dev` app-data profile and creates
  `Development Vault/` there on first launch. Settings, credentials, Chromium
  storage, Assistant data, and CLI/MCP binding are isolated from the installed
  app. `branding.ts` configures the profile before services start; `runtime.ts`
  restores or initializes the development vault. See the README development
  section for the macOS paths and CLI configuration override.
- npm run dev:seed -- --preview inspects the development-vault sample inventory;
  npm run dev:seed -- --apply adds the sample dataset once while preserving
  existing content. See the README development section.
- npm run build runs type checks and creates a production build.
- npm run lint runs ESLint.
- npm run test:run runs the Vitest suite once.
- npm run test:e2e builds the app and runs Playwright; use it only for changed
  workflows or when explicitly requested.
- npm run perf:audit builds the app and runs the macOS-first Electron performance
  audit against a generated representative vault. Use `npm run perf:audit:smoke`
  for a short validation run; raw traces and JSON reports stay in the system
  temporary directory.

Follow AGENTS.md and the shared command-wrapper instructions when running
commands. Prefer targeted inspection and verification over reading the whole
repository.

## Documentation map

- [README.md](../README.md): repository entry point and main commands
- [Documentation index](README.md): documentation index and conventions
- [Workspace copy migration](reference/workspace-copy-migration.md): format 2 conversion, retry safety, and validation boundaries
- [overview.md](overview.md): product purpose, values, and feature pillars
- [app-features.md](app-features.md): user-facing feature summary
- [xingularity-user-guidance.md](xingularity-user-guidance.md): setup and user workflows
- [app-pages-and-data.md](app-pages-and-data.md): page responsibilities and data
  models
- [design-notes.md](design-notes.md): vault and indexing rationale
- [xingularity-cli.md](xingularity-cli.md): CLI contracts and context boundaries
- [design-system/overview.md](design-system/overview.md): renderer primitives
  and reusable workspace layer
- [features/editor-interaction-behavior.md](features/editor-interaction-behavior.md):
  editor movement, Markdown list Enter, fenced code-block, and Vim behavior
  investigation and contract
- [features/centralize-workspace.md](features/centralize-workspace.md):
  context-layer product and architecture proposal
- [revamp/README.md](revamp/README.md): vault reconciliation and sync
  architecture set
- [revamp/NOTE-DRAFT-DURABILITY-AUDIT.md](revamp/NOTE-DRAFT-DURABILITY-AUDIT.md):
  note draft loss audit, lifecycle barriers, recovery, and regression coverage
- [performance-review.md](performance-review.md): performance findings,
  historical renderer measurements, and the current remediation policy
- [notebook-memory-profile.md](notebook-memory-profile.md): renderer OOM root
  cause, before/after heap measurements, callback/index ownership, and the
  focused Playwright memory regression
- [performance-audit-log.md](performance-audit-log.md): append-only measured
  runs from the Electron performance audit harness
- [more-feature-backlog/README.md](more-feature-backlog/README.md): tracked
  gaps, risks, and follow-up work

When documentation conflicts with implementation, treat the relevant source,
tests, and runtime contracts as authoritative and update the affected
documentation as part of the change when appropriate.

## Maintenance rule

Update this document when any of the following changes:

- top-level process ownership or security boundaries
- canonical vault layout or persistence ownership
- primary product surfaces or route structure
- required development, test, or verification commands
- renderer design-system source-of-truth or reuse rules
- the authoritative documentation map

Keep transient branch status, work-in-progress findings, and exhaustive file
inventories out of this document.

## MCP integration

`src/mcp/server.ts` exposes the bound vault through persistent stdio (`x-workspace mcp`); `src/main/workspacePlans.ts` shares preview/apply handling with the JSON CLI. Settings → Agent → MCP explicitly binds the current vault and supplies a read-only config through typed preload IPC. MCP works with Electron closed and never follows app vault switches implicitly. Packaged launchers and CLI output are unpacked for external Node clients. See [MCP contract and setup](x-workspace-mcp.md).

## macOS Quick Look

The macOS package includes a read-only Markdown Quick Look extension in `quicklook/`. The extension uses a sandboxed native preview and locally bundled shared Markdown UI. The normal Electron Builder package configuration runs `scripts/after-pack-quicklook.cjs` before app signing. It reads only the selected UTF-8 file (maximum 2 MiB); links and images are inert.
