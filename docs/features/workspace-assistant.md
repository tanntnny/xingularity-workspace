# Workspace Assistant

Workspace Assistant is a contextual right panel powered by `@xingular/harness`.
It reads explicitly attached snapshots and returns answers and drafts. It has no
object mutation tools. A person reviews and inserts drafts through Workspace's
native editor and object APIs.

On the Workspace page and its opened Docs, Sheets, and Drawings, the right panel
is Assistant-only. File browsing stays in the center area's Cards/List views;
Doc Outline and Backlinks are available from **Document navigation** in the
center header. Closing Assistant returns the center to full width.

## User workflow

1. Open Assistant from the toolbar, use **Ask Assistant about selection** in a Doc,
   or select files in the Workspace browser and ask about those objects.
2. Inspect the context chips. A text selection, Sheet range, or filtered view
   includes only its displayed scope. The attachment picker can explicitly include
   whole Docs, Drawings, or Sheets, including all Sheet tabs and columns.
3. Ask a question. Responses stream with a Stop action. Citations open the recorded
   source snapshot; **Open source** opens a Doc or Drawing in its native editor.
4. Review a text, grid, drawing, or saved-view draft. Select another destination
   when needed, then insert or create the object explicitly. Text replacements,
   Sheet changes, and drawing insertions use their editor's undo history.

The model and provider are configured with the existing Mistral credential in
Settings → Agent. The composer lists the models available through Harness and
remembers the selected model for the vault. Attached content is sent to that
provider; local-first storage does not mean inference runs locally.

## Context and execution boundary

The Electron main process supervises a separate utility worker. Harness runs only
inside that worker so its account environment isolation cannot change the app's
main-process environment. The renderer uses typed preload IPC and does not reach
Harness or the filesystem directly.

Each run uses an isolated working directory, a fresh native session directory,
unattended resource loading, no variant, no connected apps, no subagents, and no
Harness memory/history tools. Its frozen capability set contains exactly:

- `read_attached_source`
- `search_attached_sources`
- `query_attached_sheet`
- `inspect_attached_drawing`

The tool policy rejects every other tool. Reads resolve only supplied snapshot
IDs, not filesystem paths. Sheet queries support bounded row paging and column
projection; they do not evaluate code. Drawing snapshots exclude attachment bytes
and application state. URLs and linked objects do not grant further access.

Snapshots carry the originating vault root, scope, and content revision. A request
cannot submit snapshots from another vault. Scope removal, selection changes, or
snapshot changes start a new model conversation. Prior conversations remain
readable in history without being passed to the new conversation.

Limits are 20 sources, 48,000 characters per source, 120,000 attached characters
per request, 60 messages per conversation, and three simultaneous requests. A
truncated source is marked in its chip and preview. Array snapshots retain valid
JSON when bounded. Starting a Harness session does not mean it has completed;
the service waits for the recorded run to settle before accepting its result.

## Drafts and destinations

Model output is validated as inert text, grid, simple drawing, or saved-view data.
Unknown draft kinds are not inserted. Citations must refer to attached sources.
Grid drafts must match the destination's column names or an explicitly selected
range. Typed cells and connected Sheet fields retain their native validation;
imported read-only rows cannot be replaced. Formula validation uses the existing
calculation service before inserting into an open Sheet.

Drawing drafts support text, rectangles, ellipses, and arrows. Saved-view drafts
support task/resource sources, search text, and task status/priority filters and
grouping. The preview states the actual supported configuration. Project detail
layouts and project templates are unaffected.

Review can move between native editors while keeping the draft linked to its
originating conversation. Destination content is checked again before insertion;
stale targets require another review. An insertion is recorded on the draft card
to prevent accidental repeated acceptance. Undoing editor content does not make
that draft card automatically insertable again.

## Local history and recovery

Assistant state is device-local under
`<Electron userData>/assistant/<sha256(vault root)>/`, separate from the portable
vault and the retained legacy Agent Chat stores. It contains conversations,
attached snapshots, native session history, Harness execution records, isolated
account metadata, and retention preferences. Provider credentials remain in the
existing encrypted credential store and are supplied to Harness's in-memory
secret store.

Settings → Agent provides 7/30/90-day retention or retention until manual deletion;
the default is 30 days. Expired conversations and associated native records are
removed when history is read and no request is active. Clearing history removes
local conversations and runtime records, including the derived recall index,
without modifying workspace objects or provider credentials. This does not change
the provider's own retention policy.

Vault changes stop active requests. On restart, requests still marked running are
shown as interrupted and do not restart automatically. Stopping or failing a run
preserves available partial text without exposing unfinished drafts as insertable.

## Verification

- `tests/assistantContext.test.ts`: scoped reads/search, invalid tools, request
  bounds, source provenance, and inert result validation.
- `tests/assistantSheet.test.ts`: selected/filtered projection, stable row IDs,
  typed changes, formulas, range validation, and read-only connected rows.
- `tests/assistantService.test.ts`: the real Harness session manager and tool
  gate with a fake model, settlement, cancellation, vault/scope isolation,
  duplicate requests, retention, and native-record cleanup.
- `e2e/workspace-assistant.spec.ts`: an isolated Electron profile, worker startup,
  source preview, review, native insertion/undo, and cross-object destinations.

Tests do not send model requests using a person's provider account.
