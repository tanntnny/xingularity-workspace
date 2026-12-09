# Xingular Workspace Cross-Device Sync

Xingular Workspace has two distinct data layers that require different sync strategies:

1. **Structured SQLite Store (`workspace.db`):** `projects`, `milestones`, `project_updates`,
   `tasks`, `task_views`, `resources`, `resource_links`, `resource_relations`, and
   `workspace_folders`.
   - Raw SQLite WAL files must never be synced via file-level cloud folders (iCloud/OneDrive/Dropbox).
   - Instead, `WorkspaceCore` exports/imports incremental entity snapshots and `tombstones` ordered by
     Hybrid Logical Clock (`hlc`) through the shared Xingular E2EE Sync Envelope (`namespace:
     'workspace:db'`), preserving the single-writer invariant (`WorkspaceCore` remains the sole DB
     writer).
   - Device-local tables (`folder_locators`, `resource_locators`, `plans`, `note_index`,
     `search_index`) never sync; FTS5 and note indexes rebuild locally after applying remote batches.

2. **Plain Note & Drawing Folders (`.md`, `.excalidraw`, `attachments/`):**
   - Configured per folder in `folder_sync.mode`:
     - **`managed`**: Synced content-addressed through the Xingular E2EE Sync Envelope
       (`namespace: 'workspace:files'`), respecting `SKIPPED_DIRS`, atomic writes via
       `WorkspaceCore.files`, and non-destructive `<stem>.conflict-<device>-<ts><ext>` files on
       concurrent offline edits.
     - **`external`**: User binds each computer's local path in `folder_locators` (e.g., iCloud
       Drive, OneDrive, Syncthing, or a Git checkout); Workspace syncs only the folder metadata and
       leaves file replication to the external tool.
