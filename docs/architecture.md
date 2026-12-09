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

| Table                                                                    | Holds                                                                                     |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| `projects`, `milestones`, `project_updates`                              | A project and its children (`ON DELETE CASCADE`)                                          |
| `tasks`                                                                  | Tasks, linked to project and milestone (`ON DELETE SET NULL`)                             |
| `task_views`                                                             | Saved table, board and calendar views                                                     |
| `resources`, `resource_links`, `resource_relations`, `resource_locators` | Resources, project membership, relations, device-local paths                              |
| `settings`, `meta`                                                       | Preferences; `storeId`, `deviceId`                                                        |
| `changes`                                                                | One row per write: time, actor (`app`/`cli`/`mcp`/`import`/`system`), entity, op, summary |
| `plans`                                                                  | Pending MCP previews (token hash, input, versions of touched rows)                        |
| `search_index`                                                           | FTS5 over titles and bodies, notes included                                               |
| `workspace_folders`, `folder_locators`                                   | Folders on the Workspace page; their path on each device                                  |
| `note_index`                                                             | Cache of each note's title, tags, links, mtime and size; rebuilt from disk at any time    |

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

## Workspace files

Notes (`.md`) and drawings (`.excalidraw`) stay plain files in the folders the user adds; the
database only records the folders and a rebuildable index. `src/core/files/workspaceFiles.ts` is
their only writer for the app, CLI and MCP: paths are relative to a folder and may not leave it
(`..`, absolute paths and symlinks are refused), writes are atomic, `write` takes an
`expectedRevision` (a content hash) and fails with `conflict` when the file changed, and every change
is logged in `changes` as entity `note`. Symbolic links inside a folder are neither listed nor
indexed, so a link cannot show the same note under two names; a folder that is itself a link is
browsed through it. Deletes from the app go to the system Trash; from the CLI or
MCP into `<folder>/.trash/`. Images are saved in `<folder>/attachments/` and linked by a relative
path. MCP previews of file operations record file revisions instead of row versions.

In the app, `src/main/folderWatcher.ts` watches each folder (recursive `fs.watch`), skips the app's
own writes, updates the index and sends `files:changed`; the renderer reloads the tree and the open
note, or shows a conflict banner when there are unsaved edits. The tree, the index and the directory
walk behind a change event share one skip list (`SKIPPED_DIRS`): dependency, cache and build output
folders and hidden folders are never browsed or indexed, so adding the top of a repository does not
pull `node_modules` READMEs into search. `WorkspaceHost` catches up after a folder is added and at
startup: `indexFolderInBatches` reads directories asynchronously and indexes notes in bounded
batches. Incomplete, interrupted or capped scans do not remove unseen index entries; the CLI and MCP
server use the synchronous `indexFolder`. Workspace page trees use asynchronous filesystem reads,
and overlapping refreshes are coalesced. Individual note indexing and index cleanup still use
synchronous store and filesystem operations. `src/main/workspaceFileProtocol.ts`
serves images as `workspace-file://<folderId>/<path>`, limited to image types inside a folder.

A `.md` file opened from Finder, the command line or **File → Open Markdown File…** goes through
`WorkspaceFiles.openFile(absolutePath)`. A file inside a Workspace folder gets that folder's ref.
Any other file gets a session-only folder (`opened_<hash>`, see `isOpenedFolderId`) whose root is
the file's parent folder: it is held in memory, never stored, listed or indexed, and released when
its last window closes. Reads, writes, renames, attachments and images then use the usual paths and
checks. `src/main/documentWindows.ts` opens one window per file (`?document=<folderId>&path=<relPath>`),
which renders `src/renderer/src/DocumentWindow.tsx` (the note editor only) instead of `App`, flushes
pending edits on close, and watches the parent folder without recursion. `index.ts` takes the
single-instance lock and forwards macOS `open-file` events and `.md` arguments; the
`fileAssociations` entry in `electron-builder.yml` registers the app for `.md` in Finder.

## Main process

`src/main/` is small: `index.ts` (startup, reminders), `workspaceHost.ts` (the store connection, the
change poll, resource effects on disk, Workspace files, preferences, export/backup/import),
`workspaceIpc.ts` (channels and dialogs), `folderWatcher.ts`, `workspaceFileProtocol.ts`, `window.ts`, `nativeMenu.ts`, `reminderService.ts`. Filesystem and OS access stays here
or in the preload; the renderer only sees `window.workspaceApi` (`src/shared/workspaceApi.ts`).

The Chat panel attaches to a live Harness conversation that Agent has shared. `agentShares.ts` reads
Agent's owner-only `workspace-shares.json` with strict checks (regular file, mode 0600, loopback
endpoint, matching session) and returns entries without credentials; `agentSessionClient.ts` holds
the chosen credential in memory and exposes only conversation operations over IPC. The renderer sends
the current page as explicit context and renders the shared `@xingular/ui/ui/chat` components. Agent
renews a grant on the conversation's next reply, because a grant ends with its live session.

## Renderer

`App.tsx` is a shell over a zustand store (`app/workspaceStore.ts`) holding one consistent snapshot of
projects, tasks, resources and views. Pages call actions (`app/actions.ts`) that map UI callbacks to
operations, apply task edits optimistically, and reload. Navigation is `app/navigation.ts`. Shared
primitives, tokens and the app shell come from `../ui` (`@xingular/ui`); see
[design-system](design-system/overview.md).

The shell's first load carries only what the first paint needs. Heavy editors and screens load on
demand through `React.lazy` + `Suspense`: `src/main.tsx` defers `DocumentWindow`, the Workspace page
defers the Excalidraw editor, the Tasks page defers the FullCalendar month view, `App.tsx` defers the
task dialog and the milestone screen, and `src/renderer/src/components/Editor.tsx` defers the shared
CodeMirror/KaTeX editor for every editor call site. Keep a new heavy import behind one of those
boundaries; `outputs/dev-startup/README.md` re-measures the first load. For packaged app startup,
`scripts/measure-packaged-startup.md` describes opt-in, path-free timings with disposable profiles.

An IPC handler that throws a `CoreError` does not raise the renderer's error page: the rejection
reaches the caller, which reports it (`reportError` toast, or the "folder is not available" state).
Only unexpected IPC failures are broadcast as fatal `appError` events
(`src/main/errorReporting.ts`).

## Importing a previous vault

`src/import/legacyVault.ts` reads a previous format-2 or per-record vault through the frozen readers in
`src/import/legacy/` and writes projects, milestones, updates, tasks and resources in one transaction.
It never writes to the source. Spreadsheet formulas in old sheets are imported as stored values.

## Verification

`npm run typecheck`, `npm run lint`, `npm run test:run`, `npm run check:ui`. `npm run test:e2e`
builds and runs the Electron spec (`e2e/workspace.spec.ts`); set `XWORKSPACE_APP` to run it against
a packaged build.
