/**
 * Append-only list of migrations; PRAGMA user_version is the count applied.
 *
 * Entity tables keep the filterable fields as columns and the full record as JSON in
 * `data`, so the domain types in src/shared/types.ts can evolve without a column per field.
 * `version` increases on every write and is what preview/apply plans use to detect staleness.
 */
export const MIGRATIONS: string[] = [
  `
  CREATE TABLE meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE projects (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    state      TEXT NOT NULL DEFAULT 'active',
    position   INTEGER NOT NULL DEFAULT 0,
    version    INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL,
    data       TEXT NOT NULL
  );

  CREATE TABLE milestones (
    id         TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    position   INTEGER NOT NULL DEFAULT 0,
    version    INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL,
    data       TEXT NOT NULL
  );
  CREATE INDEX milestones_project ON milestones(project_id, position);

  CREATE TABLE project_updates (
    id         TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    version    INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL,
    data       TEXT NOT NULL
  );
  CREATE INDEX project_updates_project ON project_updates(project_id, created_at);

  CREATE TABLE tasks (
    id           TEXT PRIMARY KEY,
    project_id   TEXT REFERENCES projects(id) ON DELETE SET NULL,
    milestone_id TEXT REFERENCES milestones(id) ON DELETE SET NULL,
    status       TEXT NOT NULL,
    priority     TEXT NOT NULL,
    date         TEXT,
    end_date     TEXT,
    series_id    TEXT,
    version      INTEGER NOT NULL DEFAULT 1,
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL,
    data         TEXT NOT NULL
  );
  CREATE INDEX tasks_project ON tasks(project_id);
  CREATE INDEX tasks_milestone ON tasks(milestone_id);
  CREATE INDEX tasks_status ON tasks(status);
  CREATE INDEX tasks_date ON tasks(date);
  CREATE INDEX tasks_series ON tasks(series_id);

  CREATE TABLE task_views (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    kind       TEXT NOT NULL,
    position   INTEGER NOT NULL DEFAULT 0,
    version    INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL,
    data       TEXT NOT NULL
  );

  CREATE TABLE resources (
    id            TEXT PRIMARY KEY,
    kind          TEXT NOT NULL,
    provider      TEXT NOT NULL,
    title         TEXT NOT NULL,
    canonical_uri TEXT NOT NULL,
    state         TEXT NOT NULL,
    version       INTEGER NOT NULL DEFAULT 1,
    updated_at    TEXT NOT NULL,
    data          TEXT NOT NULL
  );
  CREATE UNIQUE INDEX resources_uri ON resources(canonical_uri);

  CREATE TABLE resource_links (
    resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
    project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    PRIMARY KEY (resource_id, project_id)
  );
  CREATE INDEX resource_links_project ON resource_links(project_id);

  CREATE TABLE resource_relations (
    id      TEXT PRIMARY KEY,
    from_id TEXT NOT NULL,
    to_id   TEXT NOT NULL,
    type    TEXT NOT NULL,
    data    TEXT NOT NULL
  );
  CREATE INDEX resource_relations_from ON resource_relations(from_id);
  CREATE INDEX resource_relations_to ON resource_relations(to_id);

  CREATE TABLE resource_locators (
    resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
    device_id   TEXT NOT NULL,
    data        TEXT NOT NULL,
    PRIMARY KEY (resource_id, device_id)
  );

  CREATE TABLE settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE changes (
    seq       INTEGER PRIMARY KEY AUTOINCREMENT,
    at        TEXT NOT NULL,
    actor     TEXT NOT NULL,
    entity    TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    op        TEXT NOT NULL,
    summary   TEXT NOT NULL
  );

  CREATE TABLE plans (
    token_hash TEXT PRIMARY KEY,
    operation  TEXT NOT NULL,
    input      TEXT NOT NULL,
    actor      TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    touched    TEXT NOT NULL
  );

  CREATE VIRTUAL TABLE search_index USING fts5(
    entity UNINDEXED,
    entity_id UNINDEXED,
    title,
    body,
    tokenize = 'unicode61 remove_diacritics 2'
  );
  `,
  `
  CREATE TABLE workspace_folders (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    position   INTEGER NOT NULL DEFAULT 0,
    version    INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL,
    data       TEXT NOT NULL
  );

  CREATE TABLE folder_locators (
    folder_id TEXT NOT NULL REFERENCES workspace_folders(id) ON DELETE CASCADE,
    device_id TEXT NOT NULL,
    path      TEXT NOT NULL,
    PRIMARY KEY (folder_id, device_id)
  );

  -- A cache of the markdown files in each folder; rebuilt from disk at any time.
  CREATE TABLE note_index (
    folder_id  TEXT NOT NULL REFERENCES workspace_folders(id) ON DELETE CASCADE,
    rel_path   TEXT NOT NULL,
    title      TEXT NOT NULL,
    tags       TEXT NOT NULL,
    links      TEXT NOT NULL,
    mtime_ms   REAL NOT NULL,
    size       INTEGER NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (folder_id, rel_path)
  );
  `,
  `
  CREATE TABLE tombstones (
    entity     TEXT NOT NULL,
    entity_id  TEXT NOT NULL,
    deleted_at TEXT NOT NULL,
    hlc        TEXT NOT NULL,
    device_id  TEXT NOT NULL,
    PRIMARY KEY (entity, entity_id)
  );

  CREATE TABLE entity_sync (
    entity    TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    hlc       TEXT NOT NULL,
    device_id TEXT NOT NULL,
    hash      TEXT NOT NULL,
    PRIMARY KEY (entity, entity_id)
  );

  CREATE TABLE sync_meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE folder_sync (
    folder_id      TEXT PRIMARY KEY REFERENCES workspace_folders(id) ON DELETE CASCADE,
    mode           TEXT NOT NULL DEFAULT 'external',
    last_synced_at TEXT
  );
  `
]
