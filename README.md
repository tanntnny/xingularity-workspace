# Xingular Workspace

Xingular Workspace is a local-first desktop workspace for capturing knowledge, organizing work, and automating repeatable tasks. User workspace content lives in a local vault selected by the user.

## Product and documentation

- [Product overview](docs/overview.md) — product purpose, core values, and five feature pillars.
- [Documentation index](docs/README.md) — product, user, implementation, and operations references.
- [App features](docs/app-features.md) — current feature behavior and availability.
- [User guide](docs/xingularity-user-guidance.md) — setup and common workflows.
- [Pages and data models](docs/app-pages-and-data.md) — architecture boundaries and canonical storage details.

## Current desktop surfaces

The sidebar groups Sticky Note under Inbox; Notebooks, Projects, Calendar, Tasks, Resources, and Knowledge under Workspace; Scheduling under Automation; and Subscriptions under Finance. Settings is in the sidebar footer. Surface availability varies by platform; Sticky Note and Scheduling are desktop-only in the current page-availability logic.

## Runtime and data boundaries

The selected vault is the home for workspace content. Filesystem, shell, and OS access stays in Electron main or preload code; the renderer uses a narrow preload bridge. The app uses `contextIsolation: true` and `nodeIntegration: false`.

## Development

```bash
npm install
npm run dev
npm run build
npm run lint
npm run test:run
```

For Playwright workflows, run only the relevant spec and follow the repository guidance for when e2e coverage is needed.

`npm run dev` runs as **Xingular Workspace (Dev)** with a separate profile,
settings, credentials, browser storage, and MCP binding. On macOS, its profile is
`~/Library/Application Support/Xingular Workspace Dev/`. On first launch it
creates and opens a format 2 vault at `Development Vault/` inside that profile;
later launches restore the vault last selected in development. The installed
app keeps its existing profile and selected vault.

To populate the development vault with fictional sample projects, tasks, notes,
resources, calendar events, subscriptions, views, and drawings, first preview
the inventory and then apply it once:

```bash
npm run dev:seed -- --preview
npm run dev:seed -- --apply
```

The seed command preserves existing vault content and records a marker so it
does not add the same sample set again.

The development MCP config includes `XINGULAR_WORKSPACE_CONFIG_DIR` so external
clients use the development binding. To use that binding from a terminal on
macOS:

```bash
XINGULAR_WORKSPACE_CONFIG_DIR="$HOME/Library/Application Support/Xingular Workspace Dev/x-workspace" npm run x-workspace -- vault current
```

`npm run start` retains the existing preview profile behavior. Explicit Electron
`--user-data-dir` paths take precedence, including fixture profiles.

## Vault CLI

```bash
npm run xingularity -- vault context --root /path/to/vault --pretty
npm run xingularity -- vault search --root /path/to/vault --query "launch review"
```

Packaging commands are `npm run build:mac`, `npm run build:win`, and `npm run build:linux`.
