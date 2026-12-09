# Shared chrome, Projects, and Settings

**Ticket:** 1 of 3

## Outcome

Use compact tab chrome, a consistent sidebar, and clear Projects and Settings titles. Keep the existing navigation and creation workflows.

## Acceptance checks

- [ ] At default scale the open-tab band is 40 px and compact cards are 24 px. Tabs remain usable with the sidebar collapsed. Search, Chat, and Settings are in the navigation footer; current destination and open utility states are distinct.
- [ ] The active tab and independent task calendar modes restore for the same profile. Pending note save gates navigation. Keyboard tab actions, sidebar toggle, and native drag space remain usable.
- [ ] Projects has a visible title, a labeled **New project** action that opens a newly created untitled project, and accessible row actions at 980 px. Settings has a visible selected-section title, horizontal section choices, properly associated help, a readable scrollport, and no empty toolbar band.
- [ ] Verify Projects and Settings at normal and minimum widths in light/dark. Confirm that consuming the shared components does not shift Agent’s existing layout or interactions.

## Blocked by

None.

## Source

Approval: `16f3f611f8f4be20de8ca1a92daac40d7d3d3de8`; baseline: None. [Spec](../../../specs/workspace-family-restyle/spec.md), scenarios `workspace-family-restyle-01`, `workspace-family-restyle-02`, `workspace-family-restyle-03`, `workspace-family-restyle-05`. Frames: `workspace-restyle-navigate`, `workspace-restyle-browse`, `workspace-restyle-state`, `workspace-restyle-file-save`, `workspace-restyle-theme`.
