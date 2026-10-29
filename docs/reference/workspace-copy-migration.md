# Workspace copy migration

The Workspace home page previews and creates a separate format 2 vault. The
source stays selected until the user chooses **Switch to migrated vault** after
a `ready` result. Migration never runs against a real vault as a test fixture.

## Preflight and recovery

- The destination must be empty or contain a matching unfinished migration
  report. A completed destination is rejected, preserving edits made after
  migration. Source and destination paths are resolved before checking for
  overlap, including directory aliases.
- The preview fingerprints source content and supported legacy metadata. Apply
  checks that fingerprint again under the source mutation lock, then checks it
  after conversion. A source edit invalidates the result and requires a new
  preview or destination.
- Linked source paths and links inside unfinished destinations must be resolved
  before migration. They produce explicit errors rather than allowing conversion
  writes to reach another location. Colliding `notes/` and `notebooks/` paths
  also block migration.
- `.xingularity/object-migration.json` records `running`, `failed`, or `ready`,
  counts, errors, warnings, and copied path mappings. An interrupted or failed
  copy can be retried while the source fingerprint matches. Imported Docs and
  Drawings without an ID receive deterministic IDs, stable across those retries.
  Treat an unfinished destination as migration output until it is ready.
  Desktop vault activation, vault initialization, and the headless workspace
  service reject incomplete migration reports. Desktop activation checks this
  before closing the current vault.
  Migration validation errors are returned to the caller without triggering the
  global fatal-error screen.

## Data handling

Legacy notes become Docs under `workspace/`. Projects become structured folders;
tasks, milestones, resources, relations, subscriptions, calendar events and links
use canonical typed Sheet rows. Existing IDs, task reminders and recurrence
metadata travel with the records. Saved views remain configuration in
`views/views.json`. The destination uses the existing stores and headless service
interfaces to project the canonical data.

Attachment files are copied as opaque bytes, including hidden files, and checked
against source checksums. Other supported legacy files remain available under
`.xingularity/migration-source/` when they are not converted into active paths.
Credential material is excluded. Resource locators are retained for this local,
same-device migration; they remain device-local and excluded from portable
transport. Settings are rebuilt without embedded AI credentials.

Malformed canonical task and Project records block preview. Converted Sheets
must satisfy the Sheet schema and connected domain validation, including task
relationships, before the report becomes `ready`. A failed report never enables
the migration page's vault switch action.

Implementation: `src/main/workspaceMigration.ts`. Disposable integration fixtures:
`tests/workspaceMigration.test.ts`; shared store and consumer coverage:
`tests/workspaceObjects.test.ts`, `tests/xWorkspaceCli.test.ts`, and
`tests/workspaceMcp.test.ts`. These guarantees do not imply complete desktop
workflow verification; use the focused Electron spec
`e2e/workspace-views.spec.ts` for the migration and saved-view interaction path.
