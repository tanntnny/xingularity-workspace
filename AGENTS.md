# Repository Guidelines

## Fast Repository Context

- At the start of every repository task, read [docs/repository-context.md](docs/repository-context.md) before broad exploration.
- Use the context document to choose targeted files and docs, then verify behavior against relevant source code and tests.
- Before changing product behavior or documentation, read [docs/README.md](docs/README.md), the relevant current implementation reference, and the feature or workflow docs covering the affected area.
- Update the context document when process ownership, storage boundaries, product surfaces, required commands, design-system source-of-truth, or authoritative documentation changes.

## Project Structure & Module Organization

- `src/main/`: Electron main-process code, IPC handlers, vault services, schedules, and persistence.
- `src/preload/`: secure renderer bridge exposed to the UI.
- `src/renderer/src/`: React app shell, pages, hooks, renderer utilities, and UI primitives.
- `src/shared/`: cross-process types, IPC channel names, and pure helpers.
- `tests/`: Vitest unit tests such as `calendarTasks.test.ts`.
- `e2e/`: Playwright Electron flows such as `grid-page.spec.ts`.
- `docs/`, `assets/`, `build/`, and `resources/`: product notes, images, icons, and packaging assets.

## Build, Test, and Development Commands

- `npm install`: install dependencies and native bindings.
- `npm run dev`: start the Electron + Vite dev environment.
- `npm run build`: run type checks, then produce a production build.
- `npm run start`: preview the built app.
- `npm run lint`: run ESLint.
- `npm run format`: apply Prettier formatting.
- `npm run test:run`: run Vitest once.
- `npm run test:e2e`: build the app and run Playwright tests.

## Coding Style & Naming Conventions

- Use TypeScript throughout. Follow existing style: 2-space indentation, single quotes, and no semicolons.
- Prefer React function components and hooks. Components/pages use PascalCase filenames like `SettingsPage.tsx`; utilities use camelCase like `calendarTasks.ts`.
- For UI work, follow the Shared UI section below.
- When adding or adjusting UI, normalize nearby styling details such as color, border treatment, and roundedness to match surrounding components.
- Keep shared contracts in `src/shared/` and renderer-only helpers in `src/renderer/src/lib/`.
- Keep comments sparse. Favor descriptive names over explanatory comments.

## Testing Guidelines

- Unit coverage uses Vitest in `tests/`; end-to-end coverage uses Playwright in `e2e/`.
- Name unit tests `*.test.ts` and e2e specs `*.spec.ts`.
- When changing a page or workflow, add or update the nearest targeted test instead of relying only on broad manual checks.
- Prefer `npm run lint` and `npm run test:run` for routine verification.
- Only run Playwright or other heavy e2e coverage when the user explicitly asks for it, or when the change cannot be validated another way.
- When Playwright is needed, run the smallest relevant spec or file scope instead of the full e2e suite.
- Before opening a PR, run the most relevant commands for your change, for example: `npm run lint`, `npm run test:run`, or a targeted Playwright spec such as `npm run test:e2e -- e2e/grid-page.spec.ts` when explicitly needed.

## Commit & Pull Request Guidelines

- Recent history uses very short subjects (`Update`, `update`). Keep commits short and imperative, but make them more specific when possible, for example: `renderer: move grid controls into sidebar`.
- PRs should include a concise summary, affected areas, test evidence, and UI screenshots.
- Link the relevant issue or task when one exists, and note any follow-up work or known limitations.

## Security & Runtime Boundaries

- Keep filesystem, shell, and OS access in `src/main/` or `src/preload/`; do not call Node APIs directly from renderer components.
- Respect Electron’s isolation model (`contextIsolation: true`, `nodeIntegration: false`) when adding new capabilities.

# Implementation Rules

## 1. Fixing and Editing UI

- DO NOT fix the UI adhoc, fix at the primitive components in `../Xingular UI`
- Keep the design consistent
- Use design system principles like always use component-based UI, semantic HTML

## 2. Application UI Styles

- Panel Style: The fronter components always have ligher bg color
- Consistency: The buttons, selection buttons, action buttons, and toggle group buttons, have to have consistent design like roundedness, height, font-size, border color, etc.

## 3. Shared UI

Workspace's tokens, primitives, icons, and app shell come from `../Xingular UI` (`@xingular/ui`),
which Xingular Agent uses too. Read [`../AGENTS.md`](../AGENTS.md) and
[`../Xingular UI/AGENTS.md`](../Xingular%20UI/AGENTS.md) before changing UI.

- Before editing, ask whether the change should apply to Agent as well. If yes, or if it changes
  how a control, token, icon, or the shell looks or behaves, make it in `../Xingular UI`.
- `src/renderer/src/components/ui` holds only Workspace-specific primitives (calendar, date
  picker, task badges, project and notebook icons, column folder picker). Do not add a copy or a
  variant of a shared primitive there.
- Icons are Lucide, imported from `@xingular/ui`. Do not import `lucide-react` directly; add a
  missing icon to the shared registry. Project and note icons are stored as Lucide glyph names.
- After a shared change, run this repo's checks and Xingular Agent's.
- `npm run check:ui` and `npm run verify:icons` enforce these rules.
