# Xingular Workspace User Guide

Xingular Workspace is a local-first desktop workspace for capturing knowledge, organizing work, and automating repeatable tasks. Your selected local vault holds workspace content. See the [overview](overview.md) for the product pillars and the [feature reference](app-features.md) for current availability details.

## Getting started

### Open or create a vault

Choose a local folder when prompted, or change the location from Settings → Workspace. The app restores the last opened vault when possible. The vault contains notebook files, attachments, and structured workspace records; see [Pages and data models](app-pages-and-data.md) for the canonical layout.

When an older vault is opened, the app can migrate legacy note and metadata locations. If both legacy `notes/` and current `notebooks/` directories exist, the app reports a conflict instead of merging them automatically.

## Main navigation

On desktop, the sidebar includes:

- **Inbox:** Sticky Note
- **Workspace:** Workspace, Projects, Calendar, Tasks, Resources, Knowledge
- **Automation:** Scheduling
- **Finance:** Subscriptions
- **Settings:** profile and app configuration

Sticky Note and Scheduling are desktop-only. Other platform surfaces can differ; Knowledge and Subscriptions depend on platform capabilities outside desktop.

## Sticky Note

Use Sticky Note as a quick capture board. Add notes, edit their text, choose a color, and arrange or resize them on the canvas. The board saves its notes and layout in the workspace state.

## Workspace

Browse Docs, Sheets, Drawings, folders, and Project folders in the center area.
Choose **Cards** for compact icon tiles or **List** for an expandable file tree.
Cards is the initial default; the app remembers your presentation for each vault.
Search, file-type filters, selection, favorites, and file actions work in both
presentations. Returning from a file restores its folder and browsing context.

The right panel is reserved for **Assistant**, opened from the toolbar. For Docs,
use **Document navigation** in the center header to access Outline and Backlinks.

Use Docs in Workspace to write and organize Markdown content. Create and move notes and folders, edit or preview notes, manage tags and favorites, and export notes. Notes support frontmatter titles and tags, inline `#tags`, `[[note]]` mentions, attachments, and pasted images. Local full-text search covers note content and metadata.

## Knowledge

Knowledge displays a graph of note mentions and structured links between projects, tasks, resources, and task dependencies. Select a graph item to open its corresponding workspace content. Orphan visibility and graph layout settings are available in the Knowledge workspace.

## Projects

Use Projects to organize active work. Project workspaces include project details and linked tasks, with supporting milestones, updates, and resources where available. Tasks remain independent records and can be reassigned between projects. Notebook folders are user-managed and are not owned by projects.

## Tasks

Tasks provides a searchable, sortable list of workspace tasks. Filter and group tasks to focus the list, open a task for its details, or duplicate it. Project assignment and date information stay connected to the Projects and Calendar views.

## Calendar

Use Calendar to view and plan dated work. Tasks can remain unscheduled until they are ready, or receive dates, priorities, task types, reminders, and recurrence settings. Calendar data can include additional provider-backed capabilities when those are enabled and configured; do not assume external calendar writes are available.

## Resources

Resources provides a searchable, filterable catalog of workspace materials. Link resources to projects, open or preview them, and use locate/reveal actions when supported by the resource type. External provider resources depend on their feature settings and configuration.

## Subscriptions

Use Subscriptions to track recurring spend for tools, vendors, and services. Records can include category, provider, billing cycle, renewal date, status, usage review, tags, and notes. The page derives normalized monthly and yearly totals, upcoming renewal views, and review summaries. Billing cycles include monthly, quarterly, yearly, and custom intervals.

## Scheduling

Scheduling is a desktop workspace for local automation jobs. Jobs can use JavaScript or Python and run manually, daily, at an interval, by cron, or when the app starts. Configure the permissions a job needs and inspect its run history and logs. Depending on the job, results can be applied automatically or held for review.

## Settings

Settings includes profile and workspace configuration, appearance, editor behavior, keyboard shortcuts, and additional sync, agent, or developer settings. Provider credentials use device secure storage when supported; the legacy vault API-key field is not the canonical credential store.

## Keyboard shortcuts

Use `Command` (`⌘`) on macOS and `Control` (`Ctrl`) on Windows and Linux.

- `⌘/Ctrl + F`: find in the current context
- `⌘/Ctrl + P`: search indexed workspace content
- `⌘/Ctrl + Shift + P`: open searchable commands and page actions
- `⌘/Ctrl + K`: open the Quick Switcher for pages and workspace tabs
- `⌘/Ctrl + N`: create a note
- `⌘/Ctrl + T`: open a workspace tab
- `⌘/Ctrl + W`: close the active workspace tab and follow its unsaved-change flow
- macOS `⌘ + Shift + [` / `⌘ + Shift + ]`; Windows/Linux `Ctrl + Page Up` / `Ctrl + Page Down`: switch workspace tabs
- `⌘/Ctrl + 1` through `⌘/Ctrl + 9`: select a workspace tab by position
- `⌘/Ctrl + B`: show or hide the sidebar when focus is outside editable fields and dialogs
- `⌘/Ctrl + Z` / `⌘/Ctrl + Shift + Z`: undo or redo an app action when focus is outside an editor
- `⌘/Ctrl + ,`: open Settings

In Settings → Keyboard, search, remap, or reset application shortcuts. Conflicting and reserved shortcuts are rejected. Editor, Markdown table, form, and list shortcuts are documented in the same settings area.

## Where data lives

Notebook Markdown and attachments are stored in the selected vault, alongside structured records for projects, tasks, calendar data, resources, subscriptions, and schedules. Search indexes and migration metadata have separate ownership rules. For canonical paths, compatibility files, and recovery details, see [Pages and data models](app-pages-and-data.md) and the [data ownership matrix](revamp/DATA-OWNERSHIP-MATRIX.md).

## Current caveats

- The app is local-first and has no built-in cloud sync in the current build.
- Provider-backed resources and calendar capabilities depend on explicit configuration; external writes are not implied.
- Scheduling requires desktop support. Feature availability can differ by platform.

## Markdown Quick Look on macOS

After installing Xingular Workspace, select a Markdown file in Finder and press Space to preview it with Xingular styling. The preview is read-only and does not load images or open links. Files must be UTF-8 and no larger than 2 MiB. If another preview appears, check the available Quick Look extensions in macOS settings and competing Markdown preview apps; provider selection is controlled by macOS.
