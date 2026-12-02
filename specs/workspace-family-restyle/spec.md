# Workspace family restyle

## Goal

Make Xingular Workspace feel like a sibling of Xingular Agent Electron from the window frame through page hierarchy, controls, panels, and feedback. Keep how people switch between pages and files, organize projects and tasks, edit documents, and attach a shared conversation.

The selected direction is compact window tabs. See the [user flow](../user-flow.excalidraw), [data flow](../data-flow.excalidraw), and [glossary](../GLOSSARY.md). Projects and Settings are the first reference screens. Workspace’s **New project** still creates an untitled project immediately and opens its editable detail.

## Scope and decisions

- **Window chrome** is the top band for compact open-item tabs and native window dragging. Use the Agent reference of a 40 px chrome band and compact 24 px tab cards at default scale. Keep Workspace’s open pages and files across the top, including when the left sidebar is collapsed. Workspace retains its product mark, primary destinations, badges, saved task views, and sidebar resize/collapse behavior.
- **Navigation** uses regular-weight rows, visible selected/hover/focus treatments, and a compact footer containing Chat, Search, and Settings. A group that cannot collapse has a plain label. A sidebar destination updates the active tab; it does not start a new tab or create a second navigation history. Utility toggles communicate open state separately from the current destination.
- **Page hierarchy** has two levels: a full page with a visible serif heading at the reference 30 px scale, or an editor/detail surface with a compact contextual heading. Breadcrumbs show context rather than substituting for page titles. Use a named, prominent primary action for creation when applicable, and include a toolbar row only when there are controls. Settings keeps General, Data, Shortcuts, and Agent as horizontal section choices with a readable-width body and the selected section as the heading.
- **Contextual panel** is the resizable right slot. Keep its existing project/Files eligibility, sizing, and shared details-open preference. Chat uses the same slot and temporarily takes precedence over details. The sidebar footer opens Chat; a panel control in page chrome shows or hides the current panel. Opening and closing a panel does not navigate away from the current work.
- Share generic chrome, heading, control and panel treatments through `@xingular/ui`. Keep Workspace tables, board/calendar, file tree, and data/actions in Workspace. Keep Agent’s spaces, sessions, Settings rail, and conversation/panel workflows. Shared defaults must not unintentionally change existing consumers. Native traffic lights and vibrancy are host concerns; only adjust Workspace placement if required for alignment. No storage, integration, or model behavior changes.

## Intended behavior

### workspace-family-restyle-01 — Switch work without losing your place

The window shows the active destination, the open window tabs, and the content as distinct levels. A person can add, select, or close a tab while navigation is expanded or collapsed. A destination or saved view replaces the active tab. Switching between notes waits for pending saves; on a save conflict the person stays in the current note and can use the existing recovery. Relaunch restores valid saved tabs and their durable state, including independent calendar modes. Long labels can truncate visually without losing an accessible name.

- **Check:** In Electron, open independent Week and Month task tabs plus a note; edit the note and switch immediately. Quit and reopen with the same profile; confirm the selected tab, both calendar modes, and the saved text. Repeat the note switch with a save conflict and confirm that navigation does not proceed. Verify keyboard add/select/close, sidebar collapse and recovery with the existing shortcut, native dragging in empty chrome, and clickable tab and window controls.
- **Frames:** `workspace-restyle-navigate`, `workspace-restyle-state`, `workspace-restyle-file-save`.

### workspace-family-restyle-02 — Find the page and its main action

Projects, Tasks, Resources, Settings and the Workspace Files landing each give the person a visible page or section heading. Project details identify the current project and view; opened notes and drawings and the standalone note window identify the current document in a compact header. Creation appears near the page title where available and enters the existing workflow. Controls sit beneath the title when needed; a page without controls has no blank toolbar band. At the 980 px minimum, only the relevant table/control group can scroll horizontally, and primary and row actions remain reachable.

- **Check:** At 1320 × 840 and at the 980 px minimum, capture Projects and Settings in light and dark, then the other destinations and contextual headers. Verify visible heading and action order, no window-level horizontal overflow, and access to project row actions. Activate **New project** and confirm that an untitled project is created immediately and its editable detail opens without a naming prompt. Verify workspace/editor surfaces and dialogs stay opaque while the macOS sidebar retains native vibrancy.
- **Frames:** `workspace-restyle-browse`, `workspace-restyle-state`.

### workspace-family-restyle-03 — Use familiar controls and recover in place

Collections use consistent search, filter, and selection treatments with keyboard-visible focus. Empty collections offer their existing create action where available; filtered results with no matches offer a way to clear the filters. A real error stays distinct from an empty data set and offers the supported recovery where one exists. Forms use consistent action placement and keep visible and programmatic labels, descriptions and validation attached to their controls. A recoverable error does not clear unsaved input. Settings section navigation remains horizontal, and its readable body scrolls independently when needed. The search palette keeps its existing search and command scope.

- **Check:** Keyboard-navigate the palette and select a real result, check visible focus on Projects/Tasks/Resources search, filter to no matches and clear, and verify Settings sections and form help at a short height. Create a task, switch Table/Board/Calendar and save a named view. Add a resource and detach it from one project without deleting it from the store or from another linked project. Check empty and error states with isolated data, including recovery from an unavailable folder.
- **Frames:** `workspace-restyle-browse`, `workspace-restyle-state`.

### workspace-family-restyle-04 — Work in Files and open contextual help

The Files tree, note/drawing content and eligible Outline/Linked from pane keep their roles. A file row action such as **New note** is discoverable with a pointer and reachable on keyboard focus. A standalone note opened from Finder or **File → Open Markdown File…** stays separate from the project shell. Opening Chat over a project or note replaces its panel content without closing the page. Closing Chat shows details if the active page has an eligible panel and the shared details-open preference is on; otherwise the slot closes. Chat distinguishes looking for shares, no shares, available shares, and discovery or attachment errors. It explains **Share with Workspace** and **Refresh**, and enables Attach only for a live share. The attached transcript and composer use the existing shared controls and send current page context separately from the person’s message.

- **Check:** In a test folder, use keyboard actions to create and open a note, then verify editor, outline/backlinks, and file recovery. Verify a loose note opens in its own window, identifies the file at the standalone window’s 480 px minimum, and saves in place. With a disposable Agent fixture, open Chat over an eligible file, attach, switch page, and send; verify the recipient receives new page context separately from the message. Close Chat on eligible pages with details on and off, and on an ineligible page. Test an empty share list, a rejected discovery call, and a rejected attachment separately; errors offer recovery and a rejected discovery never shows “No conversation is shared.” No live model is needed.
- **Frames:** `workspace-restyle-file-chat`, `workspace-restyle-file-save`, `workspace-restyle-share`.

### workspace-family-restyle-05 — Share the design without shifting Agent

Both renderers use the reusable Xingular treatments where appropriate. Workspace adopts the compact chrome and page hierarchy; Agent keeps its current navigation, session and panel experiences. Light/dark foregrounds, selected and focused states, and control dimensions work with both CSS consumers. The Workspace sidebar fallback is opaque on platforms without native macOS vibrancy.

- **Check:** Compare Agent Projects, Settings, and a conversation with details open before and after shared changes, in both themes and at normal and narrow widths. Check that layout, right-panel state, shortcuts, and focus still work; only then remove any duplicate Agent rule. Run both apps’ repository checks plus the shared UI checks. Record unverified platforms or states separately.
- **Frames:** `workspace-restyle-navigate`, `workspace-restyle-browse`, `workspace-restyle-theme`.
