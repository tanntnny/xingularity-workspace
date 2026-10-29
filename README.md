# Xingular Workspace

Xingular Workspace is a local desktop app for **projects, tasks and resources**. Tasks can be viewed as
a table, a board or a calendar and saved as named views. The same data is available to scripts and
agents through the `xworkspace` command and an MCP server, so Xingular Agent can read and propose
changes to it. Everything is stored in one local database; nothing is uploaded.

## Documentation

- [Overview](docs/overview.md) — what it is and is not
- [User guide](docs/user-guide.md) — first launch, workflows, importing the previous vault
- [Architecture](docs/architecture.md) — processes, the SQLite store, operations
- [`xworkspace` command](docs/xworkspace-cli.md) and [agent connection](docs/xworkspace-mcp.md)
- [Documentation index](docs/README.md)

## Development

```bash
npm install
npm run dev          # Electron + Vite, as "Xingular Workspace (Dev)" with its own data folder
npm run dev:seed     # add the sample data again to the dev store (-- --force)
npm run typecheck
npm run lint
npm run test:run
npm run check:ui     # shared-UI consistency rules
npm run build        # typecheck, check:ui, CLI bundle, app build
```

The Electron end-to-end spec is `npm run test:e2e` (`e2e/workspace.spec.ts`). To run it against a
packaged build, set `XWORKSPACE_APP` to the built executable.

The command line runs from source with `npm run xworkspace -- <command>`; use `--dev` to target the
development app's data. Requires Node 22.13 or newer (the store uses the built-in `node:sqlite`).

Packaging: `npm run build:mac`, `npm run build:win`, `npm run build:linux` (`electron-builder.yml`).
The shared UI package is the sibling `../ui`; the agent app and harness are `../agent-app` and
`../agent-harness`.

## Sample data in development

`npm run dev` fills an **empty** dev store with fictional projects, milestones, updates, tasks (every status, with overdue, today, upcoming and unscheduled dates, plus a repeating meeting), resources and three saved task views. Dates are relative to today. It runs once, never touches a store that already has data, and never happens in a packaged build. `npm run dev:seed` adds the set again on request (`-- --force` if it was already added). The data is in `src/core/sampleData.ts`.

## Data

The database is `<app data>/data/workspace.db`. Use **Settings → Data** to export, back up or import a
previous vault, or `xworkspace export` / `backup` / `import-vault` from a terminal.
