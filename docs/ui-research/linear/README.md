# Linear UI reference and Xingular Workspace comparison

Captured 2026-09-29 at a 1440 × 900 viewport. This is a visual audit only; no app UI code was changed.

## Capture scope

- **Linear:** the public [Linear homepage](https://linear.app/) with its interactive product demo switched to **My issues**. The demo uses sample workspace content and is framed inside the marketing page; it is not a signed-in workspace. DOM, bounding boxes, theme variables, and computed styles were inspected through an isolated Brave CDP session.
- **Xingular Workspace:** the current repo build opened on **Tasks** with six synthetic tasks in a disposable vault under `/private/tmp`. No personal vault data was used.
- **Viewport:** both captures use 1440 × 900 CSS pixels. The Linear screenshot retains the page frame around its embedded demo, so compare the workspace area and controls rather than the surrounding page chrome.

The compared Xingular Workspace surface is implemented in [TasksPage.tsx](../../../src/renderer/src/pages/TasksPage.tsx), [TaskTable.tsx](../../../src/renderer/src/components/TaskTable.tsx), and [AppSidebar.tsx](../../../src/renderer/src/components/AppSidebar.tsx). Shared colors and typography are defined in [main.css](../../../src/renderer/src/assets/main.css).

## Screenshots

### Linear — My issues

![Linear public product demo with My issues selected](linear-my-issues-1440x900.png)

### Xingular Workspace — Tasks

![Xingular Workspace Tasks page with synthetic tasks](xingularity-tasks-1440x900.png)

## Comparison

| Area | Linear public demo | Xingular Workspace Tasks | What stands out |
|---|---|---|---|
| Shell | Demo sidebar is 232px wide; issue workspace is 1,070px wide. | Sidebar/main split is about 256px / 1,143px. A workspace tab strip and two 48px header rows sit above page content. | Both use a dark, restrained shell. Xingular Workspace reserves more vertical space for desktop workspace controls. |
| Navigation | Inter Variable, 13px, weight 510; 28px rows, 8px radius, 8px icon gap. Selected/hovered sample uses a subtle white overlay (`rgba(255,255,255,.04)`). | Inter Variable, 14px, weight 700; selected task row is 32px high with a 10px radius and `#1b1b1b` fill. | Xingular Workspace’s navigation reads heavier and more prominent. Linear’s smaller medium-weight labels keep the sidebar quieter. |
| Work list | Issues are grouped by status. Each 40px row fits an issue key, title, linked issue, labels, assignee, and date in the demo’s 1,070px pane. | The task table shows 10 columns. Its measured width is 1,592px against a 1,143px main region; the screenshot clips the date and hides later columns until horizontal navigation. | Column fit is the largest functional visual gap at this viewport. The task table needs a deliberate responsive or horizontal-scroll strategy. |
| Density | 13px Inter navigation and compact 40px issue rows. | 14px/20px table text and 45px rows, with 4px row spacing. | Xingular Workspace gives each task more vertical breathing room, while Linear exposes more issue metadata per visible row. |
| Color | `#08090a` canvas; `#f7f8f8` primary text; `#d0d6e0` secondary text; `#8a8f98` tertiary text; `#7170ff` accent; `#37393a` primary line. | `#080808` canvas; `#eeeeee` text; `#a3a3a3` muted text; `#121213` workspace surface; `#242424` sidebar line; neutral `#e5e5e5` primary with semantic task/status colors. | Both share near-black surfaces and Inter. Linear uses a violet brand accent; Xingular Workspace keeps the shared shell neutral and uses color for task semantics. |
| Interaction | The selected navigation item stays a low-contrast rounded row; issue status, labels, and assignee are compact metadata in the list. | Task title, status, type, priority, project, milestone, dates, tags, and actions are all first-class table columns. | Linear’s list makes the issue title and workflow status the scan path. Xingular Workspace’s table favors broad workspace metadata. |

## Measured details

### Linear

- Page canvas: `rgb(8, 9, 10)`; Inter Variable is the computed UI font.
- Root values: `--header-height: 72px`, `--color-accent: #7170ff`, `--color-text-primary: #f7f8f8`, `--color-text-secondary: #d0d6e0`, `--color-text-tertiary: #8a8f98`, `--color-line-primary: #37393a`.
- Sidebar item: 208 × 28px, `13px / 510`, `0 7px` horizontal padding, 8px gap and radius.
- My Issues content panel: 1,070 × 702px in the public demo; issue rows measure 1,054 × 40px with `0 28px 0 36px` padding.
- The selected/hovered navigation sample’s background measured `rgba(255, 255, 255, 0.04)`. Programmatic focus did not add an outline; keyboard focus-visible behavior was not confirmed.

### Xingular Workspace

- Page canvas: `rgb(8, 8, 8)`; Inter Variable is the computed UI font.
- Root values: `--background: #080808`, `--foreground: #eeeeee`, `--workspace-background: #121213`, `--sidebar-background: #080808`, `--sidebar-border: #242424`, `--muted: #222222`, `--muted-foreground: #a3a3a3`, `--primary: #e5e5e5`.
- Selected Tasks navigation item: 216 × 32px, `14px / 700`, 8px padding/gap and 10px radius.
- Main content width: 1,143px; task table width: 1,592px; task rows: 45px high. At 1440px the table exceeds the main region by 449px.

## Takeaway

The shell already shares Linear’s near-black surfaces and Inter typography. The first visual issue to address is the task table’s width: at the captured viewport it pushes dates, tags, and actions past the visible workspace. After that, the most direct visual alignment opportunity is reducing sidebar label weight and slightly tightening row height. Keep Xingular Workspace’s neutral shell and semantic status colors unless a broader brand change is intended.

This comparison covers the task-list flow only. The public Linear demo is useful evidence for its visual system, but a signed-in workspace and issue-detail comparison would be needed to evaluate the full product UI.
