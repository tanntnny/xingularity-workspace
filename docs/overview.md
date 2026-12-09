# Xingular Workspace

Xingular Workspace is a local desktop app for the work you actually track: **projects**, the
**tasks** inside them, and the **resources** (links, files, folders) they depend on. It stays out of
your way and is built to be used by people and by agents.

## What it does

- **Projects** hold a description, milestones and a feed of status updates. A project's health,
  progress and next milestone are derived from its tasks.
- **Tasks** have status, priority, dates, reminders and optional repetition. The Tasks page shows
  them as a **table**, a **board** or a **calendar**, and any arrangement can be saved as a named
  view that appears in the sidebar.
- **Resources** are web links and local files or folders. Each can belong to several projects.
- **Workspace** browses and edits markdown notes and Excalidraw drawings in folders you add, with
  live preview, pasted images, tags, an outline and backlinks. Notes stay plain files on disk and
  are not tied to projects, tasks or resources.
- **Agents** read and change the same data through the `xworkspace` command and an MCP server.
  Xingular Agent connects to it; every change an agent proposes is shown for approval first.

## Principles

- **One place for the data.** Everything lives in a single local database. The app, the command
  line and agents all use it, and the app notices their changes within a second.
- **Nothing leaves the machine.** There is no account, sync or cloud service.
- **You can always leave.** `xworkspace export` writes plain JSON and one Markdown file per
  project; `xworkspace backup` copies the database.
- **Agents are guests.** They act through typed operations, writes carry who made them, and the
  Agent settings page lists recent activity.

## What it is not

It is not a calendar, a spreadsheet or an automation runner. Earlier versions kept projects and
tasks as files inside a vault folder; now they live in the database, and the Workspace page only
edits the note folders you choose. The previous vault can be imported once (projects, milestones,
updates, tasks and resources) and is never modified; add the vault folder on the Workspace page to
keep editing its notes.

## Where to go next

- [User guide](user-guide.md)
- [Architecture](architecture.md)
- [`xworkspace` command](xworkspace-cli.md)
- [Agent connection (MCP)](xworkspace-mcp.md)
