# Collection pages and forms

**Ticket:** 2 of 3

## Outcome

Use the same hierarchy, controls, and recovery language in Tasks, Resources, and project details, while preserving each view’s existing workflow.

## Acceptance checks

- [ ] Tasks and Resources have full-page titles; project subviews identify the project and current view in compact headers. Named creation actions and controls stay reachable at minimum width.
- [ ] Keyboard users can see focus in collection searches and actions. Empty, no-match, and error states provide the applicable create, clear, or recovery action, without dropping unsaved input.
- [ ] Create a task, switch Table/Board/Calendar, and save a named view. Add a resource and detach it from one of two projects without deleting the resource or the other link.

## Blocked by

[Shared chrome, Projects, and Settings](01-shared-chrome-projects-settings.md).

## Source

Approval: `16f3f611f8f4be20de8ca1a92daac40d7d3d3de8`; baseline: None. [Spec](../../../specs/workspace-family-restyle/spec.md), scenarios `workspace-family-restyle-02` and `workspace-family-restyle-03`. Frames: `workspace-restyle-browse`, `workspace-restyle-state`.
