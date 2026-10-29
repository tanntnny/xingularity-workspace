# Xingular Workspace Overview

Xingular Workspace is a local-first desktop workspace for capturing knowledge, organizing active work, and handling recurring tasks. Workspace content lives in a local vault selected by the user.

## Core values and features

### 1. Keep your workspace yours

Choose where the vault lives and keep notes, attachments, and structured workspace records on your machine. The current app does not provide built-in cloud sync.

### 2. Capture and connect knowledge

Use Sticky Note for quick capture, Notebooks for Markdown notes, and Knowledge to explore relationships among notes and workspace items.

### 3. Turn plans into next actions

Organize work in Projects, track shared Tasks, and schedule work in Calendar.

### 4. Keep resources and recurring costs visible

Collect Resources and link them to projects. Track subscriptions, renewals, and recurring spend in one workspace.

### 5. Automate routine work with control

Create local schedules with scoped permissions, inspect run history, and review proposed changes when a job uses review-before-apply mode.

## Current desktop surfaces

The desktop sidebar groups Sticky Note under Inbox; Notebooks, Projects, Calendar, Tasks, Resources, and Knowledge under Workspace; Scheduling under Automation; and Subscriptions under Finance. Settings is available from the sidebar footer.

Surface availability varies by platform. Scheduling and Sticky Note are desktop-only in the current page-availability logic; Knowledge and Subscriptions depend on platform capabilities outside desktop.

## Product boundary

The selected vault is the home for user workspace data. Some domain models and services remain in the codebase without a current top-level page. Dashboard, Grid, Weekly Plan, and Agent Chat are not active routes in the current renderer; their names should not be presented as available app pages. See the [feature reference](app-features.md) for status notes and the [pages and data reference](app-pages-and-data.md) for implementation details.
