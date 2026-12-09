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

async function launch(options: { devSession?: boolean; userData?: string } = {}): Promise<Session> {
  const userData = options.userData ?? (await fs.mkdtemp(path.join(os.tmpdir(), 'xworkspace-e2e-')))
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

test('opens Projects with a full-width main panel beside navigation', async () => {
  const { page } = session
  await expect(page.getByTestId('sidebar-page:projects')).toBeVisible()
  await expect(page.getByTestId('new-project')).toBeVisible()
  await expect(page.getByText('Select a vault')).toHaveCount(0)

  const bounds = await page.evaluate(() => {
    const main = document.querySelector<HTMLElement>('[data-workspace-page-area]')
    const sidebar = document.querySelector<HTMLElement>('[data-app-navigation-sidebar]')
    if (!main || !sidebar) throw new Error('Workspace main area or navigation sidebar is missing')
    return {
      mainLeft: main.getBoundingClientRect().left,
      mainRight: main.getBoundingClientRect().right,
      sidebarRight: sidebar.getBoundingClientRect().right,
      viewportWidth: window.innerWidth
    }
  })
  expect(bounds.mainLeft).toBeGreaterThanOrEqual(bounds.sidebarRight)
  expect(Math.abs(bounds.mainLeft - bounds.sidebarRight)).toBeLessThanOrEqual(1)
  expect(Math.abs(bounds.mainRight - bounds.viewportWidth)).toBeLessThanOrEqual(1)
})

test('keeps compact window tabs available beside Projects and Settings', async () => {
  const { app, page, userData } = session
  const nav = page.getByRole('navigation', { name: 'Primary navigation' })
  const tabs = page.locator('[data-workspace-header-row="tabs"]')
  const projects = nav.getByTestId('sidebar-page:projects')
  const list = nav.locator('[data-app-navigation-list]')
  await expect(list.getByTestId('sidebar-page:projects')).toHaveAttribute('aria-current', 'page')
  await expect(nav.getByRole('heading', { name: 'Workspace', exact: true })).toHaveCount(0)
  const headerBounds = (await nav.locator('[data-sidebar="header"]').boundingBox())!
  const projectsBounds = (await projects.boundingBox())!
  const tasksBounds = (await list.getByTestId('sidebar-page:tasks').boundingBox())!
  expect(Math.round(projectsBounds.y - headerBounds.y - headerBounds.height)).toBe(4)
  expect(Math.round(projectsBounds.x - headerBounds.x)).toBe(8)
  expect(Math.round(projectsBounds.height)).toBe(32)
  expect(Math.round(tasksBounds.y - projectsBounds.y - projectsBounds.height)).toBe(4)
  await expect(projects).toHaveCSS('font-size', '14px')
  await expect(projects).toHaveCSS('font-weight', '400')
  await expect(projects).toHaveCSS('background-color', /\/ 0\.15\)$/)
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'New project', exact: true })).toBeVisible()
  expect(Math.round((await tabs.boundingBox())!.height)).toBe(40)
  expect(
    Math.round(
      (await tabs.getByRole('tab', { name: 'Projects', exact: true }).boundingBox())!.height
    )
  ).toBe(24)
  await expect(tabs).toHaveCSS('-webkit-app-region', 'drag')
  await expect(tabs.getByRole('tab', { name: 'Projects', exact: true })).not.toHaveCSS(
    '-webkit-app-region',
    'drag'
  )
  if (process.platform === 'darwin') {
    const trafficLights = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].getWindowButtonPosition()
    )
    expect(trafficLights).toEqual({ x: 16, y: 14 })
  }

  const collapse = nav.getByRole('button', { name: 'Collapse sidebar' })
  await collapse.focus()
  await page.keyboard.press('Enter')
  await expect(nav.getByRole('button', { name: 'Expand sidebar' })).toBeVisible()
  const addTab = tabs.getByTestId('workspace-tab-add')
  await addTab.focus()
  await page.keyboard.press('Enter')
  await expect(tabs.getByRole('tab')).toHaveCount(2)
  const modifier = process.platform === 'darwin' ? 'Meta' : 'Control'
  await page.keyboard.press(`${modifier}+b`)
  await expect(nav.getByRole('button', { name: 'Collapse sidebar' })).toBeVisible()

  const actions = nav.locator('[data-app-navigation-footer-actions]')
  for (const id of ['sidebar-chat', 'sidebar-command-palette', 'sidebar-page:settings']) {
    await expect(actions.getByTestId(id)).toBeVisible()
  }
  const footerInset = await actions.evaluate((cluster) => {
    const footer = cluster.closest('[data-sidebar="footer"]')!
    return Math.round(footer.getBoundingClientRect().right - cluster.getBoundingClientRect().right)
  })
  expect(footerInset).toBe(12)
  await nav.getByTestId('sidebar-page:settings').click()
  await expect(page.getByRole('heading', { name: 'General', exact: true })).toBeVisible()
  await expect(page.locator('[data-workspace-header-row="secondary"]')).toHaveCount(0)
  await page.getByTestId('settings-tab:shortcuts').click()
  await expect(page.getByRole('heading', { name: 'Shortcuts', exact: true })).toBeVisible()
  await expect(page.locator('[data-workspace-settings-content]')).toBeVisible()

  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(980, 640))
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(980)
  await projects.click()
  const label = 'A project with a deliberately long title for the narrow window'
  cli(userData, 'project', 'create', '--name', label)
  const favorite = page.getByRole('button', { name: `Add ${label} to favorites` })
  const table = page.getByTestId('all-projects-table')
  await expect(table).toBeVisible()
  // At the minimum window width the table is the only surface that scrolls sideways;
  // the window itself never does, and every row action stays reachable inside it.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(980)
  await favorite.scrollIntoViewIfNeeded()
  await expect(favorite).toBeInViewport()
  await favorite.click()
  await expect(
    page.getByRole('button', { name: `Remove ${label} from favorites` })
  ).toBeInViewport()
})

test('keeps calendar tabs independent and fills the window height', async () => {
  const { app, page, userData } = session
  await page.getByTestId('sidebar-page:tasks').click()
  await page.getByTestId('task-view-kind:calendar').click()
  await page.getByRole('tab', { name: 'Week', exact: true }).click()
  await expect(page.getByTestId('calendar-week-view')).toBeVisible()

  // The tab strip is its own row; the breadcrumb and page action share the next row, and the
  // page's controls keep the third.
  const tabsRow = page.locator('[data-workspace-header-row="tabs"]')
  const primaryRow = page.locator('[data-workspace-header-row="primary"]')
  const secondaryRow = page.locator('[data-workspace-header-row="secondary"]')
  await expect(tabsRow.locator('nav[aria-label="Workspace tabs"]')).toBeVisible()
  await expect(tabsRow.getByTestId('workspace-tab-add')).toBeVisible()
  await expect(primaryRow).toContainText('Tasks')
  await expect(primaryRow.getByTestId('new-task')).toBeVisible()
  await expect(secondaryRow.getByTestId('task-search-input')).toBeVisible()
  await expect(secondaryRow.getByTestId('task-view-kind:calendar')).toBeVisible()
  const rowOrder = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('[data-workspace-header-row]'))
    return rows.map((row) => row.getAttribute('data-workspace-header-row'))
  })
  expect(rowOrder).toEqual(['tabs', 'primary', 'secondary'])

  await page.getByTestId('workspace-tab-add').click()
  await page.getByTestId('sidebar-page:tasks').click()
  await page.getByTestId('task-view-kind:calendar').click()
  await expect(page.getByTestId('calendar-month-view')).toBeVisible()
  await page.getByRole('tab', { name: 'Calendar week' }).click()
  await expect(page.getByTestId('calendar-week-view')).toBeVisible()
  const bounds = await page.evaluate(() => {
    const area = document.querySelector<HTMLElement>('[data-workspace-page-area]')!
    return { bottom: area.getBoundingClientRect().bottom, height: window.innerHeight }
  })
  expect(Math.abs(bounds.bottom - bounds.height)).toBeLessThanOrEqual(1)
  expect(session.errors, 'renderer console errors before relaunch').toEqual([])
  await app.close()
  session = await launch({ userData })
  const reopened = session.page
  await expect(reopened.getByRole('tab', { name: 'Calendar week' })).toHaveAttribute(
    'aria-selected',
    'true'
  )
  await expect(reopened.getByTestId('calendar-week-view')).toBeVisible()
  await reopened.getByRole('tab', { name: 'Calendar month' }).click()
  await expect(reopened.getByTestId('calendar-month-view')).toBeVisible()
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

  const views = cli(session.userData, 'view', 'list').data as Array<{
    id: string
    name: string
    kind: string
  }>
  expect(views).toEqual([expect.objectContaining({ name: 'My board', kind: 'board' })])
  const primary = page.getByTestId(`sidebar-view:${views[0].id}`)
  const manage = page.getByRole('button', { name: 'Manage My board' })
  const board = page.getByTestId('task-board')
  await expect(page.getByRole('heading', { name: 'Task views' })).toBeVisible()
  await expect(page.getByRole('list', { name: 'Task views' }).getByTestId(`sidebar-view:${views[0].id}`)).toContainText('My board')
  await expect(board).toContainText('Kanban me')

  // Use an inactive view so its selected fill can't hide a missing hover fill.
  await page.getByTestId('sidebar-page:projects').click()
  const projects = page.getByTestId('new-project')
  await expect(projects).toBeVisible()
  await expect(primary).toHaveAttribute('data-active', 'false')
  await page.emulateMedia({ reducedMotion: 'reduce' })

  const outside = page.locator('[data-workspace-page-area]')
  const readBackgrounds = (): Promise<{ row: string; action: string }> =>
    primary.evaluate((button) => {
      const row = button.closest('[data-sidebar="menu-item"]')!
      const action = row.querySelector('[data-sidebar="menu-action"]')!
      const layers: Element[] = []
      for (let layer: Element | null = button; layer; layer = layer.parentElement) {
        layers.unshift(layer)
      }
      // Composite the fills so moving the row tint from the button to its parent is OK.
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 1
      const context = canvas.getContext('2d')!
      const paint = (element: Element): void => {
        context.fillStyle = getComputedStyle(element).backgroundColor
        context.fillRect(0, 0, 1, 1)
      }
      const pixel = (): string => Array.from(context.getImageData(0, 0, 1, 1).data).join(',')
      layers.forEach(paint)
      const rowBackground = pixel()
      context.globalAlpha = Number(getComputedStyle(action).opacity)
      paint(action)
      return { row: rowBackground, action: pixel() }
    })

  await outside.hover()
  const idle = await readBackgrounds()
  await primary.hover()
  const primaryHover = await readBackgrounds()
  await manage.hover()
  const actionHover = await readBackgrounds()
  await outside.hover()
  const afterHover = await readBackgrounds()

  expect.soft(primaryHover.row, 'primary hover tints the inactive row').not.toBe(idle.row)
  expect.soft(actionHover.row, 'Manage hover keeps the same row tint').toBe(primaryHover.row)
  expect.soft(actionHover.action, 'Manage has its own hover fill').not.toBe(actionHover.row)
  expect.soft(actionHover.action, 'Manage fill changes on hover').not.toBe(primaryHover.action)
  expect.soft(afterHover, 'leaving the row clears both hover fills').toEqual(idle)

  const menu = page.getByRole('menu')
  await primary.hover()
  await manage.click()
  await expect(menu.getByRole('menuitem', { name: 'Delete view' })).toBeVisible()
  await expect(projects).toBeVisible()
  await expect(primary).toHaveAttribute('data-active', 'false')
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await expect(manage).toBeFocused()

  await outside.hover()
  await page.keyboard.press('Shift+Tab')
  await expect(primary).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(manage).toBeFocused()
  await expect(manage).toHaveCSS('opacity', '1')
  await page.keyboard.press('Enter')
  await expect(menu.getByRole('menuitem', { name: 'Delete view' })).toBeVisible()
  await expect(projects).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await expect(manage).toBeFocused()

  await page.keyboard.press('Shift+Tab')
  await expect(primary).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(primary).toHaveAttribute('data-active', 'true')
  await expect(board).toContainText('Kanban me')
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

test('settings scroll when they are taller than the window', async () => {
  const { app, page } = session
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1000, 420))
  await page.getByTestId('sidebar-page:settings').click()
  await page.getByTestId('settings-tab:agent').click()
  const scrollport = page.locator('[data-workspace-settings-content]')
  const box = await scrollport.boundingBox()
  expect(box).not.toBeNull()
  await page.mouse.move(box!.x + box!.width / 2, box!.y + 40)
  await page.mouse.wheel(0, 2000)
  await expect.poll(() => scrollport.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
  const activity = await page.getByTestId('settings-agent-activity').boundingBox()
  const port = await scrollport.boundingBox()
  expect(activity!.y + activity!.height).toBeLessThanOrEqual(port!.y + port!.height + 1)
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

test('keeps two note tabs and saves before switching', async () => {
  const { page, userData } = session
  const notes = await fs.mkdtemp(path.join(os.tmpdir(), 'xworkspace-tab-notes-'))
  try {
    await fs.writeFile(path.join(notes, 'First.md'), 'first\n')
    await fs.writeFile(path.join(notes, 'Second.md'), 'second\n')
    const added = cli(userData, 'folder', 'add', notes, '--name', 'Notes') as {
      data: { id: string }
    }
    const folderId = added.data.id
    await page.getByTestId('sidebar-page:files').click()
    await page.getByTestId(`file-node:${folderId}:First.md`).click()
    const editor = page.locator('[data-testid="note-editor-content"] .cm-content')
    await editor.click()
    await page.keyboard.press('ControlOrMeta+End')
    await page.keyboard.type(' unsaved text')
    await page.getByTestId('workspace-tab-add').click()
    await page.getByTestId('sidebar-page:files').click()
    await page.getByTestId(`file-node:${folderId}:Second.md`).click()
    await expect(page.getByTestId('note-title-area')).toContainText('Second')
    expect(await fs.readFile(path.join(notes, 'First.md'), 'utf8')).toContain('unsaved text')
    await page.getByRole('tab', { name: 'First', exact: true }).click()
    await expect(page.getByTestId('note-title-area')).toContainText('First')
    await expect(editor).toContainText('unsaved text')
  } finally {
    await fs.rm(notes, { recursive: true, force: true })
  }
})

test('edits markdown notes in a Workspace folder and follows changes on disk', async () => {
  const { page, userData } = session
  const notes = await fs.mkdtemp(path.join(os.tmpdir(), 'xworkspace-e2e-notes-'))
  try {
    await fs.writeFile(path.join(notes, 'Hello.md'), '# Hello\n\nSee [[Other]].\n')
    await fs.mkdir(path.join(notes, 'Ideas'))
    await fs.writeFile(path.join(notes, 'Ideas', 'Other.md'), 'first version\n')
    const added = cli(userData, 'folder', 'add', notes, '--name', 'Notes') as {
      data: { id: string }
    }
    const folderId = added.data.id

    await page.getByTestId('sidebar-page:files').click()
    await expect(page.getByTestId(`file-node:root:${folderId}`)).toBeVisible()
    await page.getByTestId(`file-node:${folderId}:Hello.md`).click()
    await expect(page.getByTestId('note-title-area')).toContainText('Hello')

    const editor = page.locator('[data-testid="note-editor-content"] .cm-content')
    await editor.click()
    await page.keyboard.press('ControlOrMeta+End')
    await page.keyboard.type('Typed in the app.')
    await editor.evaluate((element) => {
      ;(window as unknown as { __noteEditorNode?: Element }).__noteEditorNode = element
    })
    await expect
      .poll(() => fs.readFile(path.join(notes, 'Hello.md'), 'utf8'), { timeout: 5000 })
      .toContain('Typed in the app.')

    // The autosave refresh must not reload the note: same editor, still focused, caret kept.
    await page.waitForTimeout(1500)
    expect(
      await page.evaluate(() => {
        const node = (window as unknown as { __noteEditorNode?: Element }).__noteEditorNode
        return Boolean(node?.isConnected) && node === document.activeElement
      }),
      'the open note stays mounted and focused across its autosave'
    ).toBe(true)
    await page.keyboard.type(' Still typing.')
    await expect
      .poll(() => fs.readFile(path.join(notes, 'Hello.md'), 'utf8'), { timeout: 5000 })
      .toContain('Typed in the app. Still typing.')

    await page.getByTestId(`file-node:${folderId}:Ideas`).click()
    await page.getByTestId(`file-node:${folderId}:Ideas/Other.md`).click()
    await expect(page.getByTestId('note-backlinks')).toContainText('Hello')
    await expect(editor).toContainText('first version')

    await fs.writeFile(path.join(notes, 'Ideas', 'Other.md'), 'second version from disk\n')
    await expect(editor).toContainText('second version from disk', { timeout: 5000 })

    await page.getByTestId('sidebar-command-palette').click()
    await page.getByTestId('search-palette-input').fill('Typed in the app')
    await page.getByTestId(`search-palette-item:note:${folderId}:Hello.md`).click()
    await expect(page.getByTestId('note-title-area')).toContainText('Hello')
  } finally {
    await fs.rm(notes, { recursive: true, force: true })
  }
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
