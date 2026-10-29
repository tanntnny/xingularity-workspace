# Architecture

## Processes

```
            ┌──────────────┐   IPC (typed)   ┌───────────────────────────┐
 Renderer ──┤ window.      ├────────────────►│ Electron main             │
 (React)    │ workspaceApi │                 │  WorkspaceHost            │
            └──────────────┘                 │   └─ WorkspaceCore ───────┼──┐
                                             └───────────────────────────┘  │
 xworkspace CLI ── WorkspaceCore ───────────────────────────────────────────┤  one SQLite file
 xworkspace mcp ── WorkspaceCore (agents: Xingular Agent, other MCP clients)┘  (WAL)
```

Three kinds of process open the same database file; none of them is "the" owner. SQLite's WAL and
`busy_timeout` serialize writers. The app polls `PRAGMA data_version` about once a second and
reloads when another process committed, so there are no file watchers and no sync layer.

## The store

`<userData>/data/workspace.db`, opened with Node's built-in `node:sqlite` (`src/core/db.ts`). The
same module loads in Electron main (Node 22), the CLI, the MCP server and tests, so there is no
native addon and no ABI to match. `workspace.db` location is resolved without Electron by
`src/core/home.ts` (`XWORKSPACE_HOME` overrides it).

Each entity table keeps the filterable fields as columns and the whole record as JSON in `data`, so
the types in `src/shared/types.ts` can evolve without a migration per field. Columns such as
`status`, `project_id` and `date` are authoritative and overlaid on read; `version` increases on
every write.

| Table | Holds |
|---|---|
| `projects`, `milestones`, `project_updates` | A project and its children (`ON DELETE CASCADE`) |
| `tasks` | Tasks, linked to project and milestone (`ON DELETE SET NULL`) |
| `task_views` | Saved table, board and calendar views |
| `resources`, `resource_links`, `resource_relations`, `resource_locators` | Resources, project membership, relations, device-local paths |
| `settings`, `meta` | Preferences; `storeId`, `deviceId` |
| `changes` | One row per write: time, actor (`app`/`cli`/`mcp`/`import`/`system`), entity, op, summary |
| `plans` | Pending MCP previews (token hash, input, versions of touched rows) |
| `search_index` | FTS5 over titles and bodies |

Migrations are an append-only list in `src/core/schema.ts`; `PRAGMA user_version` is the count applied.
A newer database than the build supports is refused rather than modified.

## Operations

All changes are typed operations (`src/core/inputs.ts` defines them with zod, `src/core/operations.ts`
implements them): `project.*`, `milestone.*`, `update.*`, `task.*`, `resource.*`, `view.*`. Each
runs in one SQL transaction, so a failure leaves nothing behind. Preview is the same code run inside a
transaction that is rolled back, so what a preview reports is what apply does.

MCP uses preview then apply (`src/core/plans.ts`): the preview stores a single-use hashed token and the
version of every row it would modify; apply re-checks those versions inside its transaction and fails
with `plan-stale` if anything changed in between. The app and CLI apply directly.

Repeating tasks use the shared reconciler (`src/shared/taskRecurrence.ts`): every task write is a
whole-set change that creates, removes or excludes occurrences.

## Main process

`src/main/` is small: `index.ts` (startup, reminders), `workspaceHost.ts` (the store connection, the
change poll, resource effects on disk, preferences, export/backup/import), `workspaceIpc.ts` (channels
and dialogs), `window.ts`, `nativeMenu.ts`, `reminderService.ts`. Filesystem and OS access stays here
or in the preload; the renderer only sees `window.workspaceApi` (`src/shared/workspaceApi.ts`).

## Renderer

`App.tsx` is a shell over a zustand store (`app/workspaceStore.ts`) holding one consistent snapshot of
projects, tasks, resources and views. Pages call actions (`app/actions.ts`) that map UI callbacks to
operations, apply task edits optimistically, and reload. Navigation is `app/navigation.ts`. Shared
primitives, tokens and the app shell come from `../ui` (`@xingular/ui`); see
[design-system](design-system/overview.md).

## Importing a previous vault

`src/import/legacyVault.ts` reads a previous format-2 or per-record vault through the frozen readers in
`src/import/legacy/` and writes projects, milestones, updates, tasks and resources in one transaction.
It never writes to the source. Spreadsheet formulas in old sheets are imported as stored values.

## Verification

`npm run typecheck`, `npm run lint`, `npm run test:run`, `npm run check:ui`. `npm run test:e2e`
builds and runs the Electron spec (`e2e/workspace.spec.ts`); set `XWORKSPACE_APP` to run it against
a packaged build.
