# Xingular Workspace Pages And Data Models

This document is the implementation reference for process boundaries, storage, domain models, and page responsibilities. Some domain models below remain in code without a current top-level renderer route; see [App Features](app-features.md) for the active product surface.

## Architecture Summary

Xingular Workspace is organized into three layers:

- `src/main/`: Electron main-process services, vault access, indexing, schedules, reminders, persistence, and IPC handlers
- `src/preload/`: secure renderer bridge that exposes the allowed API surface to the UI
- `src/renderer/src/`: React application pages, components, local UI state, and page workflows

Cross-process contracts live in `src/shared/`, especially:

- `src/shared/types.ts`
- `src/shared/scheduleTypes.ts`
- `src/shared/ipc.ts`
- `src/shared/subscriptions.ts`

## Storage Boundaries

### Workspace browsing and document tools

The Workspace page provides Cards and List presentations over the same canonical
objects. Cards use compact file/folder icon tiles; List provides an expandable
Explorer in the center area, including Sheets and Project folders. The header
contains Search and text-only Cards/List controls. The chosen presentation is
stored per vault in device-local renderer preferences; folder navigation, search,
expansion, and selection belong to the Workspace tab.
Opening a file and returning to its folder preserves the browsing context.

Workspace browsing and its opened Docs, Sheets, and Drawings use the right panel
only for Assistant. The panel opens on request and can be closed to restore the
full center width. Docs expose Outline and Backlinks through **Document
navigation** in the center header. Other product pages retain their own details
panels. Browser visuals and navigation controls live in the shared UI package;
Workspace supplies object data, file actions, and Assistant attachments.

The app distinguishes user-authored notebook content, structured app-managed state, and internal derived metadata. Notebook content and structured workspace records both live in the selected vault; indexes, migration metadata, and device credentials follow separate ownership rules.

During `npm run dev`, `branding.ts` selects `Xingular Workspace Dev` under Electron's
app-data directory before settings or credentials are constructed. The app name
and window title include `(Dev)`. On first use, `VaultRuntime.restoreLast` creates
a format 2 `Development Vault/` inside this profile. Subsequent development
launches restore their own last-selected vault. Browser/session storage and
Assistant data use the development profile too. An explicit Electron
`--user-data-dir` overrides the profile directory. Packaged builds retain their
existing `Xingularity` profile and vault selection.

### Vault-backed content

User workspace content lives in a selected local vault. Storage helpers support
legacy vaults and Workspace object format 2. The marker
`.xingularity/workspace-format.json` selects format 2; a Sheet document's own
schema version is independently `1`.

#### Workspace object format 2

- `workspace/**` contains Markdown Docs, `.excalidraw` Drawings, `.sheet.json`
  Sheets, and folders. Object identity is independent of the path.
- A Project is a folder with a `project.md` marker whose frontmatter has
  `type: project` and Project metadata, including its chosen icon and color.
  `tasksSheetId` and `milestonesSheetId` identify its connected Sheets
  independently of their paths. The Workspace browser uses that icon on the
  folder artwork. The marker body holds the Project description; updates and
  meetings remain Markdown Docs.
- Sheets contain stable tab, column, and row IDs. Column keys name domain
  fields; row cells are keyed by column ID. Supported roles are `table`,
  `tasks`, `milestones`, `events`, `calendar-links`, `resources`, `relations`,
  and `subscriptions`.
- The shared schema validates unique identities, column types, required values,
  calendar dates, times, select options, and formula envelopes. Formula evaluation
  and connected domain validation run in main. Calculated values in connected
  tabs must satisfy their column types before a Sheet save commits.
- Task, Calendar, Project, Resource, Subscription, and headless workspace
  interfaces project these canonical rows through `WorkspaceObjectStore`.
  Domain saves preserve each row's tab and Sheet ownership, and formulas follow
  retained row identities when rows are removed. Task reassignment routes rows
  into or out of the Project's task Sheet.
- Sheet writes require the current content revision and preserve Sheet identity.
  New files cannot reuse an existing Sheet ID or connected row ID of the same
  role. Project milestone projections include calculated values.
- Reusable views live separately in `views/views.json`; they do not own copies
  of the underlying records. Project list views may be customized; Project detail
  pages retain their fixed composition.
- Migration previews and writes a separate destination vault, preserving the
  original vault. Operational transaction journals remain under `.xingularity/`.
  See [Workspace copy migration](reference/workspace-copy-migration.md) for
  destination protection, retry conditions, source fingerprints, and validation.

The contracts are in `src/shared/workspaceObjects.ts` and `src/shared/types.ts`;
storage is in `src/main/workspaceObjectStore.ts`, and fixture-based integration
coverage is in `tests/workspaceObjects.test.ts`.

#### Legacy vault layout

Legacy vaults continue to use these paths:

- `notebooks/**/*.md`, `fleeting/**`, and `attachments/**`
- `settings.json`
- `projects/<encoded-project-id>.json`
- `tasks/<encoded-task-id>.json`
- `calendar/state.json`; collection files such as `events.json`, `links.json`, `connections.json`, and `calendars.json` remain compatibility mirrors or fallbacks
- `weekly-plan/state.json`
- `resources/resources.json`, `resources/relations.json`, and `resources/locators.json`
- `subscriptions/data.json`
- `schedules/jobs.json` and `schedules/runs.json`
- `agent/chats.json` and `agent/runs.json`
- `excalidraw/sessions.json`
- root-level `vault.json`, `migrations.json`, `filemap.json`, and `index.sqlite`

The vault layer is responsible for:

- notebook files
- Excalidraw recovery snapshots (`notebooks/**/*.excalidraw.bak`)
- folder structure
- attachments
- structured workspace records
- note indexing and search metadata

### App-managed structured state

Structured application state is persisted outside note bodies, in domain-specific files inside the selected vault. Internal indexing and migration metadata have separate ownership from user-facing content.

Main structured domains:

- app settings
- projects
- calendar tasks
- sticky note board state
- subscriptions
- resources and their project relations
- schedule jobs and run records
- agent chat sessions
- agent run history
- weekly-plan and grid model state retained by the implementation

In legacy vaults, notebook files stay under `notebooks/` and structured domains
use the files or per-record paths listed above. Format 2 uses the Workspace
object layout described above. Older compatibility paths may still be read
during legacy migration.

Legacy vault behavior:

- older `notes/` roots are copied into `notebooks/`
- older `.appmeta/` and `.xingularity/` metadata is promoted into root-level canonical files
- older page-folder JSON stores are read once and persisted into the canonical page folders
- if both `notes/` and `notebooks/` already exist before migration, vault open fails with a conflict instead of merging automatically

## Top-Level App Settings

The contextual Workspace Assistant uses device-local state under
`<Electron userData>/assistant/<sha256(vault root)>/`: conversations, attached
snapshots, native histories, run evidence, and retention preferences. This is
separate from portable vault content and the legacy `agent/` stores. Its separate
Harness worker has four read-only snapshot tools; reviewed drafts enter objects
through user-driven editor actions. See
[Workspace Assistant](features/workspace-assistant.md).

The renderer anchors most persistent state on `AppSettings`.

### `AppSettings`

Defined in `src/shared/types.ts`.

Key fields:

- `isSidebarCollapsed`: sidebar collapse state
- `lastVaultPath`: last opened vault root
- `lastOpenedNotePath`: last selected note path
- `lastOpenedProjectId`: last selected project
- `favoriteNotePaths`: pinned notes
- `favoriteProjectIds`: pinned projects
- `profile.name`: display name shown in the app shell
- `ai.mistralApiKey`: deprecated compatibility field; new credential material is stored by the device credential service, not in the vault
- `fontFamily`: active UI font family
- `calendarWeeklyHourHeightPx`: per-vault weekly calendar zoom level in pixels per hour
- `calendarTasks`: compatibility task projection; canonical records live in task-role Sheet rows for format 2 or under `tasks/` for legacy vaults
- `tasks`: canonical task projection exposed to current renderer consumers
- `projectIcons`: icon overrides keyed by project id
- `projects`: compatibility project projection; canonical records are Project folder markers and connected Sheets for format 2 or files under `projects/` for legacy vaults
- `gridBoard`: retained spatial board state; Grid is not a current top-level renderer route
- `stickyNoteBoard`: standalone desktop-only notes canvas with viewport, note text, colors, positions, sizes, and z-order

### `AppSettingsUpdate`

Partial update payload used by the renderer to patch settings without resending the full object.

## Vault Domain Models

### `VaultInfo`

Paths that define the active vault:

- `rootPath`
- `notebooksPath`
- `notesPath` (compatibility alias to `notebooksPath`)
- `attachmentsPath`

### `VaultOpenResult`

Returned when opening or creating a vault:

- `info: VaultInfo`
- `notes: NoteListItem[]`

### `NoteMetadata`

Per-note metadata:

- `title`
- `tags`
- `created`
- `updated`

### `StoredNoteDocument`

Markdown note payload read from and written back to the vault:

- `version`
- `tags`
- `markdown`

### `NoteRecord`

Full note payload:

- `id`
- `relPath`
- `metadata`
- `body`

### `NoteListItem`

Primary note list/tree/search source item:

- `relPath`
- `name`
- `dir`
- `createdAt`
- `updatedAt`
- `tags`
- `bodyPreview`
- `mentionTargets`

### `NoteTreeNode`

Recursive folder and note tree model used by the notes tree view.

Shared base fields:

- `id`
- `relPath`
- `name`
- `isProtected`
- `protectionKind`
- `projectId`

Variants:

- `NoteTreeFolder`
- `NoteTreeFile`

Notebook tree folders are user-managed; compatibility fields for older protected-tree
metadata are ignored by the current runtime.

## Project Domain Models

Projects are stored as independent records in `projects/<project-id>.json`. They do not
create, own, or infer membership in notebook folders.

### `Project`

Main project record stored in `projects/<project-id>.json`:

- `id`
- `name`
- `description`
- `icon`
- `state` (`active` or `archived`)
- `startDate`, `endDate`, `tags`
- `resourceRefs` (portable copies of the project's resources; see Linked folders)
- `milestones`, `updates`, `meetings`
- `updatedAt`

### `ProjectIconStyle`

- `shape`
- `variant`
- `color`

Supported icon fields are defined by:

- `ProjectIconShape`
- `ProjectIconVariant`

### Notebook relationship

Notebook files are created and organized independently by the user. Project pages expose
project metadata and linked tasks; they do not contain a managed project-note list or
rewrite notebook tags when projects change.

### Linked folders

A project can be linked to real folders on the machine (its code, usually). The link has three
parts, and only the first is vault data:

| Part | Where | Holds |
|---|---|---|
| Link record | a resource with `kind: 'linked-folder'`, related to the project by `project_contains_resource` | an opaque `canonicalUri` of `xingular-folder://<linkId>`; never a path |
| This device's path | `resources/locators.json` (device-local, excluded from sync and export) | the absolute path, plus the last marker check (`linkState`, `checkedAt`) |
| Marker | `<folder>/.xingular/project.json` and `<folder>/.xingular/.gitignore` in the real folder | `{ schema, projectId, linkId, vaultId, repos }`; the `.gitignore` contains `*` so git never sees the marker |

`vaultId` is the path-independent id from `.xingularity/manifest.json`. A link is one project to one
folder; a project can have several folders, but a folder belongs to one project. Link states are
`ok`, `unverified`, `unbound` (no path on this device), `missing`, `no-marker`, `mismatch`, and
`duplicate-claim`. The state is a fact about this device, so it lives on the locator, not on the
portable resource record.

Workspace writes only the two marker files, never overwrites a marker that belongs to another
project or that it cannot read, never overwrites an existing `.gitignore`, and skips the write when
nothing changed. It refuses the home folder, the vault, and any folder containing the vault.
Markers are not watched: they are checked on demand (Refresh status) and when a link is created or
relinked. Moving a folder or renaming the machine leaves the link in `missing` or `unbound` until
Locate (or a scan) finds the folder again by its marker.

Linking is done from a project's Resources tab ("Project folder"), or in bulk with **Link project
folders**: choose the folder that holds your projects and Workspace proposes a folder per project
(an existing marker first, then a plain local-folder resource, then an exact name, then a similar
name). Only exact matches are pre-selected, nothing is written until you confirm, and applying
re-scans so a stale review cannot write somewhere the scan would no longer offer. The CLI offers the
same through `project discover-folders` and `project link-folder` (see `x-workspace-cli.md`).

## Calendar Domain Models

### `Task`

Unified task record used by Projects, Calendar, and automation. Weekly-planning
contracts remain in the implementation but have no current top-level page. Each
task is stored in `tasks/<task-id>.json`:

- `id`
- `title`
- `description`
- `projectId`
- `date`
- `endDate`
- `completed`
- `status`
- `createdAt`
- `priority`
- `taskType`
- `reminders`
- `time`
- `automationSource`
- `automationSourceKey`

`endDate` defines the end of a task range when `date` is present. When `date` is absent, it
represents a deadline and the task appears on that date in the calendar.

### `TaskReminder`

- `id`
- `type`
- `value`
- `enabled`

Reminder types:

- `minutes`
- `hours`
- `days`

## Weekly Plan Domain Models

Weekly-plan types and storage remain in the implementation, but Weekly Plan is not a current top-level renderer route. Treat these as model/API reference material rather than an available page workflow.

### `WeeklyPlanState`

Root weekly-plan store:

- `weeks`
- `priorities`
- `reviews`

### `WeeklyPlanWeek`

- `id`
- `startDate`
- `endDate`
- `focus`
- `createdAt`
- `updatedAt`

### `WeeklyPlanPriority`

- `id`
- `weekId`
- `title`
- `status`
- `order`
- `linkedProjectId`
- `linkedTaskId`
- `createdAt`
- `updatedAt`

Priority status values:

- `planned`
- `in_progress`
- `done`

### `WeeklyPlanReview`

- `id`
- `weekId`
- `wins`
- `misses`
- `blockers`
- `nextWeek`
- `createdAt`
- `updatedAt`

## Subscription Domain Models

Subscription records are stored per vault and exposed through the subscriptions preload API. Shared helpers in `src/shared/subscriptions.ts` normalize billing intervals, derive monthly spend, filter records, bucket renewals, and compute analytics.

### `SubscriptionRecord`

- `id`
- `name`
- `provider`
- `category`
- `amount`
- `currency`
- `billingCycle`
- `billingIntervalMonths`
- `normalizedMonthlyAmount`
- `nextRenewalAt`
- `status`
- `reviewFlag`
- `lastUsedAt`
- `tags`
- `notes`
- `createdAt`
- `updatedAt`

Subscription status values:

- `active`
- `paused`
- `cancelled`
- `archived`

Billing cycle values:

- `monthly`
- `quarterly`
- `yearly`
- `custom`

Review flag values:

- `none`
- `review`
- `unused`
- `duplicate`
- `expensive`

### `CreateSubscriptionInput`

- `name`
- `provider`
- `category`
- `amount`
- `currency`
- `billingCycle`
- `billingIntervalMonths`
- `nextRenewalAt`
- `status`
- `reviewFlag`
- `lastUsedAt`
- `tags`
- `notes`

### `UpdateSubscriptionInput`

Patch payload for subscription updates. It includes `id` plus optional versions of the mutable record fields. Nullable fields such as `provider`, `nextRenewalAt`, `lastUsedAt`, and `notes` clear the stored value.

### `SubscriptionAnalyticsFilters`

- `search`
- `categories`
- `statuses`
- `includeArchived`

### `SubscriptionAnalytics`

- `totalMonthlyRecurring`
- `totalYearlyRecurring`
- `renewingSoonCount`
- `renewingSoonAmount`
- `reviewCount`
- `potentialSavingsMonthly`
- `treemapNodes`

### `SubscriptionTreemapNode`

- `id`
- `name`
- `value`
- `category`
- `status`
- `reviewFlag`
- `renewalBucket`

Renewal buckets:

- `soon`
- `later`

### `RendererSubscriptionsApi`

- `list()`
- `get(id)`
- `create(input)`
- `update(input)`
- `delete(id)`
- `archive(id)`
- `getAnalytics(filters)`

## Grid Domain Models

Grid board types and persisted state remain in the implementation, but Grid is not a current top-level renderer route.

### `GridBoardState`

- `viewport`
- `items`

### `GridBoardViewport`

- `x`
- `y`
- `zoom`

### `GridBoardItem`

- `id`
- `kind`
- `noteRelPath`
- `projectId`
- `textContent`
- `textStyle`
- `position`
- `size`
- `zIndex`

Board item kinds:

- `note`
- `project`
- `text`

### `GridTextStyle`

- `fontSize`
- `isBold`
- `isItalic`
- `isUnderline`
- `textAlign`
- `color`

## Sticky Note Domain Models

### `StickyNoteBoardState`

- `viewport`
- `notes`

### `StickyNoteItem`

- `id`
- `text`
- `color`
- `position`
- `size`
- `zIndex`

Sticky Note is a standalone desktop-only notes canvas under Inbox. It persists
through `AppSettings.stickyNoteBoard`, uses the shared React Flow dependency for
pan/zoom, free dragging, and resize handles, and uses a fixed 24px note font
size with medium (500) weight rather than storing typography settings per note.

## Search And Knowledge Models

### `SearchResult`

Returned by local search:

- `id`
- `relPath`
- `title`
- `tags`
- `updated`
- `snippet`

### Knowledge graph inputs

The Knowledge page combines `NoteListItem[]` with project, task, and resource entities. It builds links for note mentions, project-task assignment, project-resource relations, and task dependencies. Entity links and note mentions become graph nodes and links in `src/renderer/src/lib/knowledgeGraph.ts`.

## Schedule Domain Models

Schedules are defined in `src/shared/scheduleTypes.ts`.

### `ScheduleJob`

- `id`
- `name`
- `enabled`
- `trigger`
- `runtime`
- `code`
- `permissions`
- `outputMode`
- `createdAt`
- `updatedAt`
- `lastRunAt`
- `nextRunAt`
- `lastStatus`

### `TriggerConfig`

Shared trigger shape with fields based on trigger type:

- `type`
- `time`
- `timezone`
- `intervalMinutes`
- `expression`

Trigger types:

- `manual`
- `daily`
- `every`
- `cron`
- `on_app_start`

### `ScheduleRunRecord`

- `id`
- `jobId`
- `startedAt`
- `endedAt`
- `status`
- `stdout`
- `stderr`
- `errorMessage`
- `proposedActions`
- `appliedActions`

Run status values:

- `idle`
- `running`
- `success`
- `error`
- `review`
- `cancelled`

### `ScriptAction`

Supported automation outputs:

- `task.create`
- `task.update`
- `note.create`
- `note.append`
- `calendar.event.create`

### `SchedulePermission`

Permission scopes available to jobs:

- `network`
- `readNotes`
- `createNotes`
- `updateNotes`
- `createTasks`
- `updateTasks`
- `createCalendarItems`
- `updateProjects`
- `useSecrets`

## Agent Domain Models

Agent chat and run contracts remain in main/preload code, but Agent Chat is not a current top-level renderer route in the current working tree.

### `AgentChatSession`

- `id`
- `title`
- `titleMode`
- `createdAt`
- `updatedAt`
- `messages`

### `AgentChatMessageRecord`

- `id`
- `role`
- `content`
- `createdAt`
- `mentions`
- `contexts`
- `toolSteps`
- `model`

### `AgentChatMentionRef`

- `id`
- `kind`
- `label`
- `notePath`
- `projectId`

Mention kinds:

- `note`
- `project`

### `AgentChatContextSummary`

Resolved context attached to prompts:

- `id`
- `kind`
- `label`
- `detail`

### `AgentChatToolStep`

- `id`
- `toolName`
- `status`
- `inputSummary`
- `outputSummary`
- `approvalRequest`

Tool step status values:

- `completed`
- `error`
- `approval-required`
- `rejected`

### `AgentRunRecord`

- `id`
- `agentName`
- `source`
- `startedAt`
- `endedAt`
- `status`
- `input`
- `output`
- `errorMessage`
- `model`
- `context`

## Import And Export Models

### `ImportedNoteResult`

- `sourceName`
- `relPath`
- `renamed`

### `FailedNoteImportResult`

- `sourceName`
- `error`

### `NoteImportResult`

- `imported`
- `failed`

## Current Page Responsibilities

The desktop sidebar currently exposes Sticky Note, Notebooks, Projects, Calendar, Tasks, Resources, Knowledge, Scheduling, Subscriptions, and Settings. Scheduling and Sticky Note are desktop-only. Knowledge and Subscriptions are capability-dependent outside desktop. The current page list is defined in `src/renderer/src/navigation.ts`, `src/renderer/src/components/AppSidebar.tsx`, and `src/renderer/src/platform/pageAvailability.ts`.

### Sticky Note

Reads and mutates `StickyNoteBoardState`: note text, color, position, size, z-order, and viewport.

### Knowledge

Reads notes, projects, tasks, and resources to visualize note mentions, project-task links, project-resource links, and task dependencies.

### Notebooks

Reads and mutates the note list/tree, note documents, search results, favorites, and attachments. Notebook folders remain user-managed and independent of projects.

### Projects

Reads and mutates project records, project-linked tasks, milestones, updates, and resource relations. Projects do not own notebook folders.

### Tasks

Reads and mutates canonical task records and their project relationships. The page supports search, filtering, grouping, and sorting.

### Resources

Reads and mutates resource records, project relations, and supported provider locators.

### Calendar

Reads and mutates calendar domain state and task records, including dated work and task links.

### Subscriptions

Reads and mutates subscription records and derived recurring-spend and renewal summaries.

### Scheduling

Reads and mutates `ScheduleJob[]` and `ScheduleRunRecord[]`. This page is desktop-only.

### Settings

Reads and mutates `AppSettings`, `VaultInfo`, feature flags, and credential status through the approved settings and credential APIs.

Scheduling Guide and Design Audit are supporting desktop routes rather than core sidebar product surfaces. Dashboard, Grid, Weekly Plan, and Agent Chat have no current top-level page responsibilities, even where related models or services remain.

## IPC Surface

IPC constants are defined in `src/shared/ipc.ts`. Some IPC groups remain available
for implementation contracts even when their former top-level page is not routed.

Main groups:

- vault lifecycle
- desktop helpers
- debug helpers
- file CRUD and export
- search
- attachments
- AI note completion
- agent chat
- agent history
- settings
- schedules
- weekly plan
- agent tools

The preload layer exposes these capabilities to the renderer through `RendererVaultApi`.
