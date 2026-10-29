# User guide

## First launch

The app opens straight to **Projects**; there is nothing to set up and no folder to choose. Your
data is stored in a local database inside the app's data folder (**Settings → Data** shows the exact
path).

If you used an earlier version, **Settings → Data → Previous vault** finds it and shows what would
be imported before you confirm. Projects, milestones, updates, tasks and resources are imported.
Notes, calendar events, subscriptions, schedules and meetings are not; the old folder is left
exactly as it was. Notebook links whose folder still exists become links to that folder.

## Projects

Create a project with **New project**. Open it to write a description, add milestones and post
status updates (on track, at risk, off track). Tasks belong to a project and optionally to one of
its milestones. Archive a project to hide it, or delete it and choose whether its tasks are kept.

## Tasks

**New task** opens a dialog for title, project, milestone, dates, priority, type, tags, reminders
and repetition. On the Tasks page choose **Table**, **Board** or **Calendar**:

- Table groups and sorts tasks and filters by status, project, milestone, type, priority and tags.
- Board has one column per status. Drag a card to change its status.
- Calendar shows scheduled tasks by month, week or day. Drag a task to another day to reschedule.

**Save as view** keeps the current type, filters and grouping under a name. Saved views appear in the
sidebar and keep following changes you make while they are open.

## Resources

Add a web link, or choose a file or folder on this computer. The app keeps a link to the location;
it never copies or changes the file. A resource can belong to several projects. Missing files are
marked, and **Refresh** checks them again.

## Search and shortcuts

`⌘P` (or **Search workspace**) searches projects, milestones, updates, tasks and resources, and runs
commands such as New task. `⌘,` opens Settings. Shortcuts can be changed in **Settings → Shortcuts**.

## Working with an agent

See [Agent connection](xworkspace-mcp.md). **Settings → Agent** has the configuration to copy, an
**Install skill** button, and a list of what agents changed recently.

## Your data

**Export** writes `workspace.json` and a Markdown file per project to a folder you choose.
**Back up** saves a copy of the database. The same operations exist on the command line:
`xworkspace export --out <folder>` and `xworkspace backup --out <file>`.
