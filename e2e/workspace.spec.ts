import { test, expect, type Page } from '@playwright/test'
import { _electron as electron, type ElectronApplication } from 'playwright'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

interface Session {
  app: ElectronApplication
  page: Page
  userData: string
  errors: string[]
}

async function launch(options: { devSession?: boolean } = {}): Promise<Session> {
  const userData = await fs.mkdtemp(path.join(os.tmpdir(), 'xworkspace-e2e-'))
  // XWORKSPACE_APP points at a packaged build (dist/mac-arm64/.../MacOS/Xingular Workspace).
  const packaged = process.env.XWORKSPACE_APP
  const app = await electron.launch({
    ...(packaged ? { executablePath: packaged } : {}),
    args: [...(packaged ? [] : ['.']), `--user-data-dir=${userData}`],
    cwd: process.cwd(),
    env: {
      ...process.env,
      CI: '1',
      // `npm run dev` is "not packaged, with a renderer URL"; the built renderer stands in for the dev server.
      ...(options.devSession
        ? { ELECTRON_RENDERER_URL: pathToFileURL(path.resolve('out/renderer/index.html')).href }
        : {})
    }
  })
  const page = await app.firstWindow()
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  await page.waitForSelector('[data-testid="sidebar-page:projects"]')
  return { app, page, userData, errors }
}

/** Runs the real CLI against the same store the app has open. */
function cli(userData: string, ...args: string[]): { ok: boolean; data: unknown } {
  const output = execFileSync(
    process.execPath,
    ['bin/xworkspace', ...args, '--home', path.join(userData, 'data')],
    { cwd: process.cwd(), encoding: 'utf8' }
  )
  return JSON.parse(output)
}

let session: Session

test.beforeEach(async () => {
  session = await launch()
})

test.afterEach(async () => {
  expect(session.errors, 'renderer console errors').toEqual([])
  await session.app.close()
  await fs.rm(session.userData, { recursive: true, force: true })
})

test('opens straight into Projects with no vault step', async () => {
  const { page } = session
  await expect(page.getByTestId('sidebar-page:projects')).toBeVisible()
  await expect(page.getByTestId('new-project')).toBeVisible()
  await expect(page.getByText('Select a vault')).toHaveCount(0)
})

test('creates a project and a task, and finds the task in the Tasks table', async () => {
  const { page } = session
  await page.getByTestId('new-project').click()
  await expect(page.getByTestId('project-main-detail-panel')).toBeVisible()

  await page.getByTestId('sidebar-page:tasks').click()
  await page.getByTestId('new-task').click()
  await page.getByTestId('task-dialog-title-input').fill('Write the launch plan')
  await page.getByTestId('task-dialog-close').click()

  await page.getByTestId('sidebar-page:tasks').click()
  await expect(page.getByTestId('tasks-table')).toContainText('Write the launch plan')
})

test('switches the Tasks page between table, board and calendar', async () => {
  const { page } = session
  cli(
    session.userData,
    'task',
    'create',
    '--title',
    'On the board',
    '--status',
    'in-progress',
    '--date',
    '2026-03-10'
  )
  await page.getByTestId('sidebar-page:tasks').click()
  await expect(page.getByTestId('tasks-table')).toContainText('On the board')

  await page.getByTestId('task-view-kind:board').click()
  await expect(page.getByTestId('task-board-column:in-progress')).toContainText('On the board')

  await page.getByTestId('task-view-kind:calendar').click()
  await expect(page.getByTestId('calendar-controls')).toBeVisible()
  await expect(page.getByTestId('calendar-current-period')).not.toBeEmpty()
})

test('saves a board as a named view that appears in the sidebar', async () => {
  const { page } = session
  cli(session.userData, 'task', 'create', '--title', 'Kanban me')
  await page.getByTestId('sidebar-page:tasks').click()
  await page.getByTestId('task-view-kind:board').click()
  await page.getByTestId('task-view-save').click()
  await page.getByTestId('save-view-name').fill('My board')
  await page.getByTestId('save-view-confirm').click()

  const views = cli(session.userData, 'view', 'list').data as Array<{ name: string; kind: string }>
  expect(views).toEqual([expect.objectContaining({ name: 'My board', kind: 'board' })])
  await expect(page.locator('[data-testid^="sidebar-view:"]')).toContainText('My board')
  await expect(page.getByTestId('task-board')).toContainText('Kanban me')
})

test('shows a task created by the CLI while the app is open', async () => {
  const { page } = session
  await page.getByTestId('sidebar-page:tasks').click()
  cli(session.userData, 'task', 'create', '--title', 'Added from the terminal')
  // The app notices the other process's write within a couple of seconds, with no reload.
  await expect(page.getByTestId('tasks-table')).toContainText('Added from the terminal', {
    timeout: 8000
  })
})

test('adds a web link as a resource', async () => {
  const { page, userData } = session
  await page.getByTestId('sidebar-page:resources').click()
  await page.getByTestId('new-resource').click()
  await page.getByLabel('URL').fill('https://example.com/spec')
  await page.getByRole('button', { name: 'Add resource' }).click()
  await expect(page.getByText('example.com/spec').first()).toBeVisible()

  const resources = cli(userData, 'resource', 'list').data.records as Array<{
    canonicalUri: string
  }>
  expect(resources.map((r) => r.canonicalUri)).toContain('https://example.com/spec')
})

test('settings: data location, shortcuts and the agent connection', async () => {
  const { page, userData } = session
  await page.getByTestId('sidebar-page:settings').click()
  await page.getByTestId('settings-tab:data').click()
  await expect(page.getByTestId('settings-store-path')).toContainText(path.join(userData, 'data'))

  await page.getByTestId('settings-tab:agent').click()
  await expect(page.getByText('"mcp"').first()).toBeVisible()
  await expect(page.getByTestId('settings-agent-activity')).toBeVisible()

  cli(userData, 'project', 'create', '--name', 'By an agent')
  await page.getByTestId('settings-tab:data').click()
  await page.getByTestId('settings-tab:agent').click()
  await expect(page.getByTestId('settings-agent-activity')).toContainText('By an agent')
})

test('the search palette finds a project and runs a command', async () => {
  const { page } = session
  cli(session.userData, 'project', 'create', '--name', 'Quarterly roadmap')
  await expect(page.getByTestId('sidebar-page:projects')).toBeVisible()
  await page.waitForTimeout(1500)
  await page.getByTestId('sidebar-command-palette').click()
  await page.getByTestId('search-palette-input').fill('roadm')
  await expect(page.getByTestId('search-palette')).toContainText('Quarterly roadmap')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('project-main-detail-panel')).toBeVisible()
})

test.describe('development session', () => {
  test.skip(Boolean(process.env.XWORKSPACE_APP), 'a packaged build is never a development session')

  test('starts with sample projects, tasks, resources and saved views', async () => {
    await session.app.close()
    session = await launch({ devSession: true })
    const { page, userData } = session

    await expect(page.getByTestId('sidebar-page:projects')).toBeVisible()
    await page.getByTestId('sidebar-page:tasks').click()
    await expect(page.getByTestId('tasks-table')).toContainText('Draft homepage copy')
    await expect(page.locator('[data-testid^="sidebar-view:"]')).toHaveCount(3)

    const status = cli(userData, 'status').data as {
      counts: { projects: number; tasks: number; resources: number }
    }
    expect(status.counts.projects).toBe(4)
    expect(status.counts.tasks).toBeGreaterThan(20)
    expect(status.counts.resources).toBe(6)
  })

  test('does not add samples again on the next launch', async () => {
    await session.app.close()
    session = await launch({ devSession: true })
    const first = cli(session.userData, 'status').data as { counts: { tasks: number } }
    const { userData } = session
    await session.app.close()

    const app = await electron.launch({
      args: ['.', `--user-data-dir=${userData}`],
      cwd: process.cwd(),
      env: {
        ...process.env,
        CI: '1',
        ELECTRON_RENDERER_URL: pathToFileURL(path.resolve('out/renderer/index.html')).href
      }
    })
    const page = await app.firstWindow()
    await page.waitForSelector('[data-testid="sidebar-page:projects"]')
    session = { ...session, app, page }
    const second = cli(userData, 'status').data as { counts: { tasks: number } }
    expect(second.counts.tasks).toBe(first.counts.tasks)
  })
})
