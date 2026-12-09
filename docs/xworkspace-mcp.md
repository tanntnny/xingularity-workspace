# Agent connection (MCP)

`xworkspace mcp` runs an MCP server over stdio. It reads the same database as the app, so it works
with the app closed, and it needs no repository or account.

## Connect

**Settings → Agent** shows the exact configuration for this installation, pinned to this store's
id so a client can never be pointed at a different one. Copy it into the agent's MCP settings:

```json
{
  "mcpServers": {
    "x_workspace": {
      "command": "/path/to/bin/xworkspace",
      "args": ["mcp", "--expected-store-id", "<store id>"]
    }
  }
}
```

Add `--allow-writes` to also register the change tools. Xingular Agent has a preset under
**Settings → Connections** (it uses the `workspace` connection kind and the same tool names).
`--expected-vault-id` is accepted as an alias of `--expected-store-id`. `--home <folder>` and `--dev`
choose another store, as for the CLI.

## Chat with a live Agent conversation

The main window's **Chat** control opens a side panel. In Xingular Agent, the row menu of a session
offers **Share with Workspace**; Workspace then lists that conversation and attaches to it. Sharing
writes `workspace-shares.json` beside Agent's profile (`~/.xagent` for production,
`~/.xingular-harness-dev` for development), readable only by its owner. The credential stays in
Workspace's main process and never reaches the renderer.

A share covers one live conversation. A grant dies with that live session (including the 30-minute
idle close), so a conversation that stops being live shows “Attaches after its next reply in Agent”;
Agent renews the grant on its next reply. Stopping the share in Agent revokes the credential.
Anyone who can read another user's files on this machine, or the file itself, could use a live grant
until it is revoked, so the file is kept at mode 0600 and validated on read.

The panel renders the shared conversation library from `@xingular/ui`, sends the current page as
explicit context (not as the person's message), and offers Allow/Deny and question answers. A
decision whose details cannot be shown completely must still be resolved in Agent. Workspace data
access still requires the store-pinned MCP connection above. Google and Outlook calendar access is
not yet connected to Chat.

## Reading

Read tools return an envelope with `ok`, `vaultId` (the store id), `retrievedAt`, a content
`revision`, bounded `data`, citable `sources` and `truncated`. Source URIs look like
`x-workspace://<store id>/<kind>/<id>`.

| Tool | Returns |
|---|---|
| `x_workspace_status`, `x_workspace_context`, `x_workspace_search` | Counts, a bounded snapshot, search hits |
| `x_workspace_project_list` / `_get` | Projects with milestones, updates and resources |
| `x_workspace_task_list` / `_get` | Tasks (filter by project and status) |
| `x_workspace_milestone_list` / `_get`, `x_workspace_update_list` / `_get` | Project children |
| `x_workspace_resource_list` / `_get` | Resource metadata |
| `x_workspace_folder_list`, `x_workspace_note_tree` | Workspace folders and the files in one |
| `x_workspace_note_list` / `_get` | Notes (title, tags, links); one note's content, `revision` and backlinks |

Lists take `limit` (default 20, maximum 100), `offset` and `maxChars` (the whole envelope stays
under it). Credentials and device-local paths are removed, and links are reduced to plain web URLs.

## Changing

With `--allow-writes`, two more tools exist:

1. `x_workspace_mutation_preview` validates a change, returns the current record, the proposed
   input, a summary and an `approvalToken`. It changes nothing.
2. `x_workspace_mutation_apply` applies exactly that preview. Tokens are single use, belong to the
   MCP session that issued them and expire after five minutes.

A token is not user approval; the client must obtain that before applying. Plans record the version
of every row they would modify, so a change made in the app or the CLI after the preview makes the
apply fail with `plan-stale` instead of overwriting it. Operation names are `project.create`,
`task.update`, `milestone.delete`, `resource.link` and so on (the earlier `project.task.create` style
names still work). Files use `file.create` (`kind` note, drawing or folder), `file.write` (pass
`expectedRevision` from `x_workspace_note_get`), `file.move` and `file.delete` with `folderId` and
`relPath`; the plan records each file's revision and applying fails with `plan-stale` if the file
changed. Workspace folders are added with `folder.add` (an absolute path) and forgotten with
`folder.remove`. Writes are logged as `mcp`, which **Settings → Agent** shows under recent activity.

## Skill

`xworkspace skill install --destination <folder>` (or **Install skill** in Settings) writes a short
`SKILL.md` that teaches an agent the commands and the approval flow.

## Implementation

`src/mcp/server.ts` registers the tools over `src/core`; `src/core/plans.ts` implements preview and
apply. `tests/xworkspaceMcp.test.ts` runs a real MCP client against the server.
