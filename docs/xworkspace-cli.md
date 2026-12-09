# `xworkspace` command

`xworkspace` reads and changes projects, milestones, updates, tasks, resources and saved task views
from a terminal or a script. It works whether or not the app is open: both use the same database
and SQLite handles concurrent writers.

```bash
xworkspace status
xworkspace project create --name "Launch" --tags work,q1
xworkspace task create --title "Write docs" --project <id> --date 2026-05-20 --priority high
xworkspace task list --open --project <id> --pretty
```

The launcher is `bin/xworkspace` (packaged: `Resources/app.asar.unpacked/bin/xworkspace`). It needs
Node 22.13 or newer, because the store uses the built-in `node:sqlite`. `bin/x-workspace` and
`bin/xingular-workspace` are kept as aliases for configurations written before the rename.

## Output

Every command prints one JSON object and sets the exit code. Add `--pretty` to indent it.

```json
{ "ok": true, "command": "task create", "exitCode": 0, "data": { "id": "task-…", "title": "…" } }
{ "ok": false, "command": "task get", "exitCode": 3, "error": { "code": "not-found", "message": "Task not found: x" } }
```

| Exit code | Meaning |
|---|---|
| 0 | Success |
| 2 | Unknown command or flag |
| 3 | Invalid input, or the record was not found |
| 4 | The store was busy, or an I/O error |
| 5 | Conflict (for example a duplicate resource) |

## Input

- Flags map to fields: `--end-date 2026-05-01` sets `endDate`. Unknown flags are rejected, so a typo
  fails instead of being ignored.
- `--input '<json>'`, `--input <file>` or `--input -` (stdin) supplies the full input. Flags given
  as well override it.
- The value `null` clears a field (`--date null`). Lists are comma separated (`--tags a,b`).
- Dates are `YYYY-MM-DD`, times `HH:mm`. Statuses: `pending`, `backlog`, `in-progress`, `blocked`,
  `canceled`, `completed`. Priorities: `low`, `medium`, `high`.

## Changes

Writes apply immediately and are attributed to `cli` in the change log. Add `--dry-run` to run the
same validation and see what would change without changing anything. Deleting a project requires
`--tasks delete` or `--tasks unassign`.

`--home <folder>` (or the `XWORKSPACE_HOME` environment variable) selects another store;
`--dev` selects the development app's store. By default the CLI uses the installed app's store.

## Commands

| Command | Purpose |
|---|---|
| `xworkspace status` | Counts and store identity |
| `xworkspace context` | Bounded snapshot of active projects and open tasks (`--query`, `--project`, `--limit`) |
| `xworkspace search <text>` | Search projects, tasks, milestones, updates, resources and notes |
| `xworkspace changes` | Recent writes, newest first (`--actor app\|cli\|mcp\|import`) |
| `xworkspace project list\|get\|create\|edit\|archive\|delete` | Projects (`archive --restore` reactivates) |
| `xworkspace milestone list\|create\|edit\|delete\|reorder` | Milestones of a project (`--project`) |
| `xworkspace update list\|create\|edit\|delete` | Status updates (`--status on-track\|at-risk\|off-track`, `--markdown`) |
| `xworkspace task list\|get\|create\|edit\|done\|reopen\|delete\|duplicate\|repeat` | Tasks (`list` filters: `--project`, `--milestone`, `--status`, `--open`) |
| `xworkspace resource list\|get\|create\|edit\|delete\|link\|relate` | Resources (`link --projects a,b` sets membership) |
| `xworkspace view list\|create\|edit\|delete` | Saved task views (`--kind table\|board\|calendar`) |
| `xworkspace folder list\|add\|rename\|remove` | Workspace folders (`add <path> [--name]`; `remove` keeps the files) |
| `xworkspace note list\|tree\|read\|backlinks` | Notes and drawings (`list --folder --tag`) |
| `xworkspace note create\|write\|move\|delete` | Change files: `<folder>:<path>` where folder is an id or name, or `--folder`; content from `--content`, `--from-file` or `--stdin`; `write --revision <rev>` refuses to overwrite newer edits; `delete` moves into the folder's `.trash/`; `--dry-run` previews |
| `xworkspace export --out <folder>` | `workspace.json` and one Markdown file per project |
| `xworkspace backup --out <file.db>` | A consistent copy of the database |
| `xworkspace import-vault <folder>` | One-time import from a previous vault (`--dry-run`, `--force`) |
| `xworkspace skill install --destination <folder>` | Install the agent skill |
| `xworkspace mcp` | Serve the workspace to an agent; see [the MCP page](xworkspace-mcp.md) |

`xworkspace help` lists them with their flags.

## Implementation

`src/cli/xworkspace.ts` is the entry point, `src/cli/xworkspace/` holds the argument parser, the
command table (`commands.ts`) and the runner (`run.ts`, which returns the envelope so tests call it
without spawning a process). Every write goes through `WorkspaceCore.execute` in `src/core`; file changes go through
`WorkspaceCore.files` (`src/core/files/`).
`tests/xworkspaceCli.test.ts` covers the contract.
