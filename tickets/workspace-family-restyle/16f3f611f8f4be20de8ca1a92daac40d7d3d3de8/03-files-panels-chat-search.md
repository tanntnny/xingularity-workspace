# Files, contextual panels, Chat, and Search

**Ticket:** 3 of 3

## Outcome

Give Files, the standalone note editor, right panels, and Search consistent chrome and accessible controls. Make Chat attach and error states clear while preserving the shared conversation behavior.

## Acceptance checks

- [ ] The Files landing has a visible heading; file/drawing and standalone note headers identify the document at the supported minimum widths. Pointer and keyboard users can reach **New note** and other row actions.
- [ ] When switching after a note edit, the main window waits for the save; conflicts preserve edits and expose recovery. A standalone note saves in place without adding a main-window tab.
- [ ] A Chat fixture covers no shares, discovery failure, attach failure, and success. When attached, switching pages updates context separately from the message. Closing Chat restores eligible and enabled details; otherwise the pane closes.
- [ ] Search retains its existing scopes and routes. Check keyboard palette interaction and panel affordances, finish documentation, and verify both apps against shared UI changes in both themes.

## Blocked by

[Shared chrome, Projects, and Settings](01-shared-chrome-projects-settings.md).

## Source

Approval: `16f3f611f8f4be20de8ca1a92daac40d7d3d3de8`; baseline: None. [Spec](../../../specs/workspace-family-restyle/spec.md), scenarios `workspace-family-restyle-01` through `workspace-family-restyle-05` where applicable. Frames: `workspace-restyle-navigate`, `workspace-restyle-browse`, `workspace-restyle-state`, `workspace-restyle-file-chat`, `workspace-restyle-file-save`, `workspace-restyle-share`, `workspace-restyle-theme`.
