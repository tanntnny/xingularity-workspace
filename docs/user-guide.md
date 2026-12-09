# User guide

## First launch

The app opens straight to **Projects**; there is nothing to set up and no folder to choose. Your
data is stored in a local database inside the app's data folder (**Settings → Data** shows the exact
path).

If you used an earlier version, **Settings → Data → Previous vault** finds it and shows what would
be imported before you confirm. Projects, milestones, updates, tasks and resources are imported.
Notes, calendar events, subscriptions, schedules and meetings are not; the old folder is left
exactly as it was. Notebook links whose folder still exists become links to that folder.

## Tabs

The tab strip at the top of the page area keeps pages, projects, notes, drawings and task views
together. It is the header's own row; the row below it shows where you are (the breadcrumb) and the
page's create button, and the row below that holds the page's controls. Select **New tab** to
open another Projects tab, then navigate within it; navigating replaces the current tab's page.
Select a tab to return to it, or close it with its close control. Tabs and the active tab return
when the app restarts. Each Tasks tab keeps its own filters and calendar mode and date, so week and
month can stay open side by side as separate tabs. Individual tasks still open in a dialog.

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

## Workspace (notes and drawings)

**Add folder** picks any folder on disk; add as many as you like. Each appears as a top-level folder
in the tree, showing its subfolders, `.md` notes and `.excalidraw` drawings. Right-click for New
note, New drawing, New folder, Rename, Move to Trash and Show in file manager; drag to move.
Dependency, cache and build folders (`node_modules`, `venv`, `dist`, `build`, `out`, `target`,
`__pycache__`, `coverage`, `Pods`) and hidden folders such as `.git` are never shown or indexed, so
a repository folder stays browsable. Symbolic links inside a folder are skipped too: a link does not
add its target's notes under a second name. A folder that is itself a link (for example one picked
in the Add folder dialog) is browsed through it. Point a folder at your notes rather than at the
parent of a whole projects directory: the tree shows at most 20,000 entries and notes past that limit
are not indexed.

Notes save as you type. Tags are stored in the note's front matter, `[[Note name]]` links to another
note (a link to a missing note creates it), and the details panel shows the outline and the notes
that link here. Pasted or dropped images are copied into the folder's `attachments/` and linked with
a relative path, so the files still work in other editors. Changes made elsewhere appear in the app;
if you were editing at the same time, the app asks which version to keep.

Removing a folder from the Workspace only forgets it; its files stay on disk.

### Opening a markdown file from Finder

Any `.md` file can open in its own window that holds only the note editor (title, tags, Live
Preview and Source). In Finder, right-click the file and choose **Open With → Xingular Workspace**.
To make that the default for every `.md` file, select one, choose **Get Info**, pick Xingular
Workspace under **Open with** and click **Change All…**. **File → Open Markdown File…** (⌘O) does
the same from inside the app.

The file is edited where it is and saves as you type. A file outside your Workspace folders is not
added to the Workspace page, its search or its tags; images pasted into it go to an `attachments/`
folder next to it. Opening a file from Finder shows only that file; **File → Open Workspace
Window** (⌘0) opens the projects, tasks and resources window.

## Search and shortcuts

`⌘P` (or **Search workspace**) searches projects, milestones, updates, tasks, resources and notes, and runs
commands such as New task. `⌘,` opens Settings. Shortcuts can be changed in **Settings → Shortcuts**.

## Working with an agent

See [Agent connection](xworkspace-mcp.md). **Settings → Agent** has the configuration to copy, an
**Install skill** button, and a list of what agents changed recently.

## Your data

**Export** writes `workspace.json` and a Markdown file per project to a folder you choose.
**Back up** saves a copy of the database. The same operations exist on the command line:
`xworkspace export --out <folder>` and `xworkspace backup --out <file>`.
