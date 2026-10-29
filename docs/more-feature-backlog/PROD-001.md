# PROD-001 — Reconcile shipped, hidden, and documented features

Status: shipped registry and visible route decision.

## Before change

Example: weekly planning and agent history existed in main/preload contracts but were absent from the normal renderer route and sidebar, while product documents described them as user-facing.

## After change

`FEATURE_REGISTRY` gives every backlog ID a status, priority, and summary. Weekly Plan and Agent now have normal desktop routes, sidebar icons, availability entries, and renderer workspaces. The registry and this record distinguish visible behavior from experimental/backend foundations.

## Verification

Page availability, sidebar shortcut, and icon tests pass; `tests/pageAvailability.test.ts`, `tests/sidebarShortcuts.test.ts`, and `tests/pageIcons.test.ts` cover the route decision.

## Current route note

This record preserves the route state when the feature registry landed. In the current working tree, Weekly Plan and Agent Chat no longer have top-level renderer routes. Their models and service contracts remain in code. See [App Features](../app-features.md) for current page availability.
