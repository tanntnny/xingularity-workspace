# Xingular Workspace App Features

This reference describes the current renderer product. Page names and availability are checked against `src/renderer/src/navigation.ts`, `src/renderer/src/components/AppSidebar.tsx`, and `src/renderer/src/platform/pageAvailability.ts`.

## Current surface and status

The desktop sidebar currently exposes Sticky Note, Notebooks, Projects, Calendar, Tasks, Resources, Knowledge, Scheduling, Subscriptions, and Settings. Scheduling and Sticky Note are desktop-only. On mobile and web, Knowledge and Subscriptions depend on platform capability; other available pages are listed in the page-availability source.

The desktop route model also contains supporting Scheduling Guide and Design Audit screens. They are not core sidebar feature areas.

Dashboard, Grid, Weekly Plan, and Agent Chat are not active renderer routes in the current working tree. Related grid state, weekly-planning services/data, and agent chat services/contracts remain in code; their presence does not make them current user-facing pages. The shared feature registry records backlog implementation statuses and is not the source of current route availability.

## Core values and features

### 1. Keep your workspace yours

Xingular Workspace uses a user-selected local vault for workspace content. Notes and attachments sit alongside structured project, task, calendar, resource, subscription, and schedule records. The app has no built-in cloud sync in the current build. Internal indexes and migration metadata are implementation details; see [Pages and data models](app-pages-and-data.md) for canonical paths and ownership.

On the Workspace page, Project folders show the Project's chosen glyph and color. The Create menu lets users choose an icon for both manual and template-based Projects.

### 2. Capture and connect knowledge

- Sticky Note provides a movable, resizable desktop capture board with editable notes and color choices.
- Notebooks store Markdown notes in user-managed folders, with tags, note mentions, attachments, export, favorites, and local full-text search.
- Knowledge visualizes note mentions and structured relationships among projects, tasks, resources, and task dependencies.
- Workspace search and the command palette help find notes, pages, and available actions.

### 3. Turn plans into next actions

- Projects hold project details, status and progress context, linked tasks, milestones, updates, and resources.
- Tasks can be searched, filtered, grouped, sorted, assigned to projects, and given dates and task metadata.
- Calendar presents dated work and supports scheduled and unscheduled tasks, recurrence, and reminders.

Tasks are shared across the Tasks, Projects, Calendar, and automation surfaces. A Weekly Plan page is not currently routed.

### 4. Keep resources and recurring costs visible

- Resources can be searched, filtered, previewed or opened, and linked to projects. Provider-backed resource options depend on feature settings and configuration.
- Subscriptions track providers, categories, billing cycles, renewal dates, status, usage review, tags, and notes. The page derives monthly and yearly spend summaries and renewal views.

### 5. Automate routine work with control

The desktop Scheduling workspace supports JavaScript and Python jobs with manual, daily, interval, cron, and app-start triggers. Jobs use explicit capability permissions, expose run history and logs, and can either apply supported actions automatically or pause for review before applying them.

## Supporting workspace capabilities

The contextual [Workspace Assistant](features/workspace-assistant.md) reads selected
Docs, Sheet ranges, Drawings, and filtered task/resource views. It streams answers
and source-linked drafts in the right panel. The assistant cannot mutate objects;
users review and insert drafts through native editors or explicitly create new
objects and supported saved views. Settings → Agent configures the existing
Mistral credential and device-local conversation retention.

Settings cover profile, vault, appearance, editor, keyboard, sync, agent, and developer configuration. Workspace tabs and saved task/resource views let users keep related workspaces open and configure useful views. Provider integrations and external writes are conditional or experimental; their presence in code is not a promise of an enabled production connection.

## Verification boundary

This document describes behavior exposed by the current application source. Backlog records and retained backend contracts are useful implementation context, but do not establish that a page is available. For storage ownership and domain contracts, use [Pages and data models](app-pages-and-data.md); for setup and workflows, use the [user guide](xingularity-user-guidance.md).
