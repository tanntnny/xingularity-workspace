import { test, expect, type Page } from '@playwright/test'
import { _electron as electron, type ElectronApplication, type Locator } from 'playwright'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { CalendarTask, Project } from '../src/shared/types'
import { initializeObjectWorkspace } from '../src/main/workspaceMigration'
import { WorkspaceObjectStore } from '../src/main/workspaceObjectStore'
import { saveProjectTemplate } from '../src/main/projectTemplates'
import {
  createStoredNoteDocumentFromText,
  serializeStoredNoteDocument
} from '../src/shared/noteDocument'

function createFixtureProject(): Project {
  return {
    id: 'project-1',
    name: 'Launch project',
    summary: 'Launch project',
    description: 'Launch project',
    state: 'active',
    updatedAt: '2026-08-29T00:00:00.000Z',
    icon: {
      set: 'tabler',
      glyph: 'folder-kanban',
      variant: 'filled',
      color: '#2563eb'
    }
  }
}

function createFixtureTask(): CalendarTask {
  return {
    id: 'task-1',
    title: 'Launch brief',
    projectId: 'project-1',
    tags: ['planning'],
    completed: false,
    status: 'pending',
    createdAt: '2026-08-29T00:00:00.000Z',
    priority: 'high',
    taskType: 'assignment',
    reminders: []
  }
}

async function createFixtureVault(): Promise<string> {
  const rootPath = await fs.mkdtemp(
    path.join(os.tmpdir(), 'xingularity-workspace-views-e2e-vault-')
  )
  const project = createFixtureProject()
  const task = createFixtureTask()

  await Promise.all([
    fs.mkdir(path.join(rootPath, 'notebooks', 'Projects', project.name), { recursive: true }),
    fs.mkdir(path.join(rootPath, 'attachments'), { recursive: true }),
    fs.mkdir(path.join(rootPath, 'tasks'), { recursive: true })
  ])
  await fs.writeFile(
    path.join(rootPath, 'projects.json'),
    JSON.stringify([project], null, 2),
    'utf8'
  )
  await fs.writeFile(
    path.join(rootPath, 'tasks', `${encodeURIComponent(task.id)}.json`),
    JSON.stringify(task, null, 2),
    'utf8'
  )

  return rootPath
}

async function launchWithFixture(vaultRoot: string): Promise<{
  electronApp: ElectronApplication
  page: Page
  userDataPath: string
}> {
  const userDataPath = await fs.mkdtemp(path.join(os.tmpdir(), 'xingularity-workspace-views-user-'))
  const profilePath = path.join(userDataPath, 'xingularity')
  await fs.mkdir(profilePath)
  await fs.writeFile(
    path.join(profilePath, 'settings.json'),
    JSON.stringify({ lastVaultPath: vaultRoot }, null, 2),
    'utf8'
  )

  const launcher = path.join(userDataPath, 'launch.cjs')
  await fs.writeFile(
    launcher,
    `require('electron').app.setPath('appData', ${JSON.stringify(userDataPath)}); require(${JSON.stringify(path.resolve('out/main/index.js'))})`
  )

  const electronApp = await electron.launch({
    args: [launcher],
    cwd: process.cwd(),
    env: { ...process.env, CI: '1' }
  })
  expect(await electronApp.evaluate(({ app }) => app.getPath('userData'))).toBe(profilePath)
  const page = await electronApp.firstWindow()

  await page.waitForLoadState('domcontentloaded')
  await page.waitForFunction(() => typeof window.vaultApi?.vault?.restoreLast === 'function')
  await expect
    .poll(
      async () =>
        page.evaluate(async () => {
          try {
            await window.vaultApi.vault.restoreLast()
          } catch {
            // Retry while the temporary fixture vault is being initialized.
          }

          const commandPalette = document.querySelector<HTMLButtonElement>(
            '[data-testid="sidebar-command-palette"]'
          )
          return commandPalette ? !commandPalette.disabled : false
        }),
      { timeout: 60_000 }
    )
    .toBe(true)

  return { electronApp, page, userDataPath }
}

function savedViewButton(page: Page, name: string): Locator {
  return page.locator('button[data-testid^="sidebar-view:"]').filter({ hasText: name })
}

async function getSavedViewId(page: Page, name: string): Promise<string> {
  const button = savedViewButton(page, name)
  const testId = await button.getAttribute('data-testid')
  if (!testId) {
    throw new Error(`Saved view button not found for ${name}`)
  }
  return testId.replace('sidebar-view:', '')
}

async function waitForSavedViewName(page: Page, viewId: string, name: string): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(
          ({ id }) =>
            window.vaultApi.settings
              .get()
              .then(
                (settings) => settings.workspaceViews.find((view) => view.id === id)?.name ?? null
              ),
          { id: viewId }
        ),
      { timeout: 15_000 }
    )
    .toBe(name)
}

async function waitForSavedViewIcon(page: Page, viewId: string, glyph: string): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(
          ({ id }) =>
            window.vaultApi.settings
              .get()
              .then(
                (settings) => settings.workspaceViews.find((view) => view.id === id)?.icon.glyph
              ),
          { id: viewId }
        ),
      { timeout: 15_000 }
    )
    .toBe(glyph)
}

test.describe('workspace views', () => {
  test('switches Cards and List in the center and keeps the file right panel Assistant-only', async () => {
    const vaultRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'workspace-browser-e2e-'))
    await initializeObjectWorkspace(vaultRoot)
    await fs.mkdir(path.join(vaultRoot, 'workspace/Research'))
    await fs.mkdir(path.join(vaultRoot, 'workspace/Archive'))
    await fs.writeFile(
      path.join(vaultRoot, 'workspace/Research/Brief.md'),
      serializeStoredNoteDocument(
        createStoredNoteDocumentFromText('# Launch brief\n\n## Scope\n\nOriginal content.\n')
      )
    )
    await fs.writeFile(
      path.join(vaultRoot, 'workspace/Links.md'),
      serializeStoredNoteDocument(
        createStoredNoteDocumentFromText('# Links\n\n[[Research/Brief]]\n')
      )
    )
    await new WorkspaceObjectStore(vaultRoot).createSheet('Research/Budget.sheet.json', 'Budget')
    const { electronApp, page, userDataPath } = await launchWithFixture(vaultRoot)
    try {
      const browser = page.getByTestId('workspace-object-browser')
      await page.getByTestId('sidebar-page:notes').click()
      await expect(browser).toHaveAttribute('data-view', 'cards')
      await expect(page.getByTestId('workspace-right-panel-content')).toHaveCount(0)
      await expect(page.getByTestId('note-file-tree-panel')).toHaveCount(0)
      await expect(
        browser.getByRole('button', { name: 'Open Research', exact: true })
      ).toBeVisible()
      await page.setViewportSize({ width: 1200, height: 800 })
      await expect(
        browser.getByRole('button', { name: 'Open Research', exact: true }).locator('svg')
      ).toHaveCSS('width', '48px')
      await page.screenshot({ path: '/private/tmp/workspace-browser-cards.png' })
      await browser.getByRole('button', { name: 'Open Research', exact: true }).click()
      await browser.getByRole('group', { name: 'Brief', exact: true }).hover()
      await browser.getByRole('checkbox', { name: 'Select Brief for context' }).check()
      await page.getByRole('tab', { name: 'List', exact: true }).click()
      await expect(browser).toHaveAttribute('data-view', 'list')
      await expect(browser.getByRole('treeitem', { name: 'Brief', exact: true })).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await browser.getByRole('button', { name: 'Open Budget', exact: true }).click()
      await expect(page.getByLabel('Sheet editor')).toBeVisible()
      await expect(page.getByTestId('workspace-right-panel-content')).toHaveCount(0)
      await page.getByRole('button', { name: 'Back to Workspace', exact: true }).click()
      await expect(browser).toHaveAttribute('data-view', 'list')
      await browser.getByRole('button', { name: 'Open Brief', exact: true }).click()
      await expect(page.getByTestId('note-block-editor')).toBeVisible()
      await expect(page.getByTestId('workspace-right-panel-content')).toHaveCount(0)
      await page.getByRole('button', { name: 'Document navigation', exact: true }).click()
      await expect(
        page.getByRole('button', { name: 'Jump to heading: Scope', exact: true })
      ).toBeVisible()
      await page.getByRole('tab', { name: 'Backlinks', exact: true }).click()
      await expect(page.getByTestId('note-backlinks-list')).toBeVisible()
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Ask Assistant', exact: true }).click()
      await expect(page.getByTestId('workspace-right-panel-content')).toBeVisible()
      await expect(page.getByRole('tab', { name: 'Details', exact: true })).toHaveCount(0)
      await expect(page.getByTestId('note-file-tree-panel')).toHaveCount(0)
      await page.getByRole('button', { name: 'Ask Assistant', exact: true }).click()
      await expect(page.getByTestId('workspace-right-panel-content')).toHaveCount(0)
      await page.getByTestId('notebook-breadcrumb:ancestor:Research').click()
      await expect(browser).toHaveAttribute('data-view', 'list')
      await expect(
        browser.getByRole('checkbox', { name: 'Select Brief for context' })
      ).toBeChecked()
      await browser.getByRole('button', { name: 'Manage Brief', exact: true }).click()
      await page.getByRole('menuitem', { name: 'Rename or move', exact: true }).click()
      await page.getByRole('textbox', { name: 'New Workspace path' }).fill('Research/Renamed.md')
      await page.getByRole('button', { name: 'Move item', exact: true }).click()
      await expect(browser.getByRole('button', { name: 'Open Renamed', exact: true })).toBeVisible()
      await page.getByRole('button', { name: 'Parent folder', exact: true }).click()
      await browser.getByRole('button', { name: 'Expand Research', exact: true }).click()
      await expect(browser.getByRole('treeitem', { name: 'Budget', exact: true })).toBeVisible()
      await browser
        .getByRole('treeitem', { name: 'Budget', exact: true })
        .dragTo(browser.getByRole('treeitem', { name: 'Archive', exact: true }))
      await expect
        .poll(async () =>
          Boolean(
            await fs
              .stat(path.join(vaultRoot, 'workspace/Archive/Budget.sheet.json'))
              .catch(() => null)
          )
        )
        .toBe(true)
      await page.screenshot({ path: '/private/tmp/workspace-browser-list.png' })
      await page.evaluate(() => document.documentElement.classList.remove('dark'))
      await page.setViewportSize({ width: 760, height: 700 })
      await page.screenshot({ path: '/private/tmp/workspace-browser-narrow.png' })
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
      ).toBe(true)
      await page.reload()
      await expect(page.getByTestId('workspace-object-browser')).toHaveAttribute(
        'data-view',
        'list',
        { timeout: 30_000 }
      )
      expect(
        await page.evaluate(
          (root) => localStorage.getItem(`beacon:workspace-view:${root}`),
          vaultRoot
        )
      ).toBe('list')
    } finally {
      await electronApp.close()
      await Promise.all(
        [vaultRoot, userDataPath].map((root) => fs.rm(root, { recursive: true, force: true }))
      )
    }
  })

  test('shows project icons on folder fronts and preserves choices for both creation flows', async () => {
    const vaultRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'workspace-project-icons-e2e-'))
    await initializeObjectWorkspace(vaultRoot)
    await fs.mkdir(path.join(vaultRoot, 'workspace/Ordinary folder'), { recursive: true })
    const sourceProject = {
      ...createFixtureProject(),
      icon: { set: 'lucide' as const, glyph: 'folder-kanban', variant: 'outlined' as const, color: '#38bdf8' }
    }
    const store = new WorkspaceObjectStore(vaultRoot)
    await store.writeProjects([sourceProject])
    await saveProjectTemplate(vaultRoot, sourceProject.id, 'Launch template')

    const { electronApp, page, userDataPath } = await launchWithFixture(vaultRoot)
    try {
      await page.getByTestId('sidebar-page:notes').click()
      const browser = page.getByTestId('workspace-object-browser')
      await expect(browser).toHaveAttribute('data-view', 'cards')
      await expect(
        browser.getByRole('button', { name: 'Open Ordinary folder', exact: true }).locator(
          '[data-project-folder-icon]'
        )
      ).toHaveCount(0)
      await browser.getByRole('button', { name: 'Open Projects', exact: true }).click()
      const sourceFolder = browser.getByRole('button', { name: 'Open Launch project', exact: true })
      await expect(sourceFolder.locator('[data-project-folder-icon]')).toHaveAttribute(
        'data-project-folder-color',
        '#38bdf8'
      )
      await expect(sourceFolder.locator('[data-project-folder-glyph] .lucide-folder-kanban')).toHaveCount(1)

      await page.getByRole('button', { name: 'Create Workspace object', exact: true }).click()
      await page.getByRole('menuitem', { name: 'Create Project folder', exact: true }).click()
      const manualDialog = page.getByRole('dialog', { name: 'Create Project folder' })
      await manualDialog.getByRole('button', { name: 'Change project icon' }).click()
      const manualPicker = page.getByRole('dialog', { name: 'Choose project icon' })
      await manualPicker.getByRole('combobox', { name: 'Search project icons' }).fill('rocket')
      await manualPicker.getByTestId('project-icon-option:rocket').click()
      await manualPicker.getByRole('radio', { name: 'Select #22d3ee icon color' }).click()
      await manualDialog.getByRole('textbox', { name: 'New Workspace object name' }).fill('Manual icon project')
      await expect(manualPicker).toBeHidden()
      await expect(manualDialog).toBeVisible()
      await manualDialog.getByRole('button', { name: 'Create', exact: true }).click()
      await expect(manualDialog).toBeHidden()
      await page.getByTestId('notebook-breadcrumb:ancestor:Projects').click()
      const manualFolder = browser.getByRole('button', { name: 'Open Manual icon project', exact: true })
      await expect(manualFolder.locator('[data-project-folder-icon]')).toHaveAttribute(
        'data-project-folder-color',
        '#22d3ee'
      )
      await expect(manualFolder.locator('[data-project-folder-glyph] .lucide-rocket')).toHaveCount(1)

      await page.getByRole('tab', { name: 'List', exact: true }).click()
      await expect(browser).toHaveAttribute('data-view', 'list')
      await expect(manualFolder.locator('[data-project-folder-icon]')).toHaveAttribute(
        'data-project-folder-color',
        '#22d3ee'
      )

      await page.getByRole('button', { name: 'Create Workspace object', exact: true }).click()
      await page.getByRole('menuitem', { name: 'Create project from template', exact: true }).click()
      const templateDialog = page.getByRole('dialog', { name: 'Create project from template' })
      await templateDialog.getByRole('button', { name: 'Change project icon' }).click()
      const templatePicker = page.getByRole('dialog', { name: 'Choose project icon' })
      await templatePicker.getByRole('combobox', { name: 'Search project icons' }).fill('lightbulb')
      await templatePicker.getByTestId('project-icon-option:lightbulb').click()
      await templatePicker.getByRole('radio', { name: 'Select #a78bfa icon color' }).click()
      await templateDialog.getByRole('textbox', { name: 'New Workspace object name' }).fill('Template icon project')
      await expect(templatePicker).toBeHidden()
      await expect(templateDialog).toBeVisible()
      await templateDialog.getByRole('button', { name: 'Create project', exact: true }).click()
      await expect(templateDialog).toBeHidden()
      await page.getByTestId('notebook-breadcrumb:ancestor:Projects').click()
      const templateFolder = browser.getByRole('button', {
        name: 'Open Template icon project',
        exact: true
      })
      await expect(templateFolder.locator('[data-project-folder-icon]')).toHaveAttribute(
        'data-project-folder-color',
        '#a78bfa'
      )
      await expect(templateFolder.locator('[data-project-folder-glyph] .lucide-lightbulb')).toHaveCount(1)
    } finally {
      await electronApp.close()
      await Promise.all(
        [vaultRoot, userDataPath].map((root) => fs.rm(root, { recursive: true, force: true }))
      )
    }
  })

  test('migrates a disposable vault and reopens a duplicated Project view over canonical records', async () => {
    const vaultRoot = await createFixtureVault()
    const destination = await fs.mkdtemp(path.join(os.tmpdir(), 'workspace-migrated-e2e-'))
    const { electronApp, page, userDataPath } = await launchWithFixture(vaultRoot)
    try {
      await fs.mkdir(path.join(destination, '.xingularity'))
      await fs.writeFile(
        path.join(destination, '.xingularity/object-migration.json'),
        JSON.stringify({ version: 1, status: 'running', errors: [] })
      )
      const blockedSwitch = await page.evaluate(async (root) => {
        try {
          await window.vaultApi.vault.switchSaved(root)
          return ''
        } catch (error) {
          return String(error)
        }
      }, destination)
      expect(blockedSwitch).toContain('migration is incomplete')
      await expect(page.getByTestId('sidebar-page:tasks')).toBeEnabled()
      await fs.rm(path.join(destination, '.xingularity'), { recursive: true })
      await page.getByTestId('sidebar-page:notes').click()
      await page.getByLabel('Migration destination').fill(destination)
      await page.getByRole('button', { name: 'Preview migration', exact: true }).click()
      await expect(
        page.getByRole('button', { name: 'Create migrated vault', exact: true })
      ).toBeEnabled()
      await page.getByRole('button', { name: 'Create migrated vault', exact: true }).click()
      await expect(
        page.getByText('Migration validated. The new vault is ready.', { exact: true })
      ).toBeVisible({ timeout: 30_000 })
      await expect(page.getByTestId('sidebar-page:notes')).toHaveAttribute('data-active', 'true')
      await page.getByRole('button', { name: 'Switch to migrated vault', exact: true }).click()
      await expect(page.getByLabel('Migration destination')).toHaveCount(0)
      await expect
        .poll(async () =>
          page.evaluate(async () =>
            (await window.vaultApi.settings.get()).tasks.map((task) => task.id)
          )
        )
        .toEqual(['task-1'])
      expect(
        JSON.parse(await fs.readFile(path.join(vaultRoot, 'tasks/task-1.json'), 'utf8')).id
      ).toBe('task-1')
      await page.getByTestId('sidebar-create-view').click()
      await page.getByTestId('sidebar-create-view-option:projects').click()
      await expect(page.getByLabel('Project list view')).toBeVisible()
      const viewId = await getSavedViewId(page, 'Untitled Projects View')
      await waitForSavedViewName(page, viewId, 'Untitled Projects View')
      await page.getByLabel('View name', { exact: true }).fill('Launch projects')
      await expect(page.getByLabel('View name', { exact: true })).toHaveValue('Launch projects')
      await page.getByLabel('View name', { exact: true }).press('Tab')
      await waitForSavedViewName(page, viewId, 'Launch projects')
      await page.getByLabel('Saved view search').fill('Launch')
      await expect
        .poll(async () =>
          page.evaluate(
            async (id) =>
              (await window.vaultApi.settings.get()).workspaceViews.find((view) => view.id === id)
                ?.config.searchQuery,
            viewId
          )
        )
        .toBe('Launch')
      await page.getByTestId(`sidebar-view-actions:${viewId}`).click()
      await page.getByRole('menuitem', { name: 'Duplicate view', exact: true }).click()
      const copy = savedViewButton(page, 'Launch projects copy')
      await expect(copy).toBeVisible()
      await page.getByTestId('sidebar-page:tasks').click()
      await copy.click()
      await expect(page.getByLabel('Saved view search')).toHaveValue('Launch')
      await page
        .getByLabel('Project list view')
        .getByRole('button', { name: 'Launch project', exact: true })
        .click()
      await expect(page.getByLabel('Project list view')).toHaveCount(0)
      await expect(page.getByText('Launch brief', { exact: true }).first()).toBeVisible()
      expect(
        JSON.parse(await fs.readFile(path.join(destination, 'views/views.json'), 'utf8'))
      ).toHaveLength(2)
    } finally {
      await electronApp.close()
      await Promise.all(
        [vaultRoot, destination, userDataPath].map((root) =>
          fs.rm(root, { recursive: true, force: true })
        )
      )
    }
  })

  test('shows tooltips for workspace icon buttons on hover and focus', async () => {
    const vaultRoot = await createFixtureVault()
    const { electronApp, page, userDataPath } = await launchWithFixture(vaultRoot)

    try {
      const addTabButton = page.getByTestId('workspace-tab-add')
      await expect(addTabButton).toBeVisible()

      await addTabButton.hover()
      await expect(page.getByRole('tooltip', { name: 'New tab' })).toBeVisible()

      await addTabButton.focus()
      await expect(page.getByRole('tooltip', { name: 'New tab' })).toBeVisible()
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
      await fs.rm(userDataPath, { recursive: true, force: true })
    }
  })

  test('creates, configures, opens, and deletes task and resource views', async () => {
    const vaultRoot = await createFixtureVault()
    const { electronApp, page, userDataPath } = await launchWithFixture(vaultRoot)

    try {
      await expect(
        page.locator('[data-sidebar="group-label"]').filter({ hasText: 'Workspace' })
      ).toBeVisible()
      await expect(page.getByTestId('sidebar-page:notes')).toBeVisible()
      await expect(page.getByTestId('sidebar-page:tasks')).toBeVisible()
      await expect(page.getByTestId('sidebar-page:resources')).toBeVisible()
      await expect(page.getByTestId('sidebar-create-view')).toBeVisible()

      await page.getByTestId('sidebar-create-view').click()
      await page.getByTestId('sidebar-create-view-option:tasks').click()

      const taskViewButton = savedViewButton(page, 'Untitled Tasks View')
      await expect(taskViewButton).toBeVisible()
      const taskViewId = await getSavedViewId(page, 'Untitled Tasks View')
      await expect(page.getByTestId('workspace-view-page')).toBeVisible()
      await expect(page.getByTestId('workspace-view-identity')).toHaveCount(0)
      await expect(page.getByTestId('tasks-table')).toBeVisible()
      await expect(page.locator('[data-testid^="workspace-tab:"]')).toHaveCount(1)
      await expect(page.getByTestId('workspace-tab:workspace-tab-1')).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await expect(page.getByText('Launch brief', { exact: true })).toBeVisible()
      const taskViewBreadcrumb = page
        .locator('nav[aria-label="breadcrumb"]')
        .filter({ hasText: 'Untitled Tasks View' })
        .first()
      await expect(taskViewBreadcrumb).toBeVisible()
      await expect(taskViewBreadcrumb.locator('[data-project-icon-surface]')).toHaveCount(1)
      await expect(page.getByTestId('sidebar-page:tasks')).toHaveAttribute('data-active', 'false')
      await expect(taskViewButton).toHaveAttribute('data-active', 'true')

      const taskViewTrigger = page.getByTestId('workspace-view-breadcrumb-trigger')
      await taskViewTrigger.click()
      const taskViewEditor = page.getByTestId('workspace-view-edit-popover')
      await expect(taskViewEditor).toBeVisible()
      const taskViewName = page.getByTestId('workspace-view-name-row')
      await expect(taskViewName).toBeFocused()
      await taskViewName.fill('Planning')
      await taskViewName.press('Enter')
      await expect(taskViewEditor).toBeVisible()
      await waitForSavedViewName(page, taskViewId, 'Planning')

      await page.getByTestId('workspace-view-icon-trigger').click()
      const taskViewIconPicker = page.getByRole('dialog', { name: 'Choose view icon' })
      await expect(taskViewIconPicker).toBeVisible()
      await taskViewIconPicker.getByPlaceholder('Search icon names...').fill('rocket')
      await taskViewIconPicker.getByTestId('workspace-view-icon-option:rocket').click()
      await expect(taskViewEditor).toBeVisible()
      await waitForSavedViewIcon(page, taskViewId, 'rocket')
      await page.keyboard.press('Escape')
      await expect(taskViewIconPicker).toBeHidden()
      await page.keyboard.press('Escape')
      await expect(taskViewEditor).toBeHidden()

      await page.getByTestId('task-search-input').fill('launch')
      await expect
        .poll(
          () =>
            page.evaluate(
              ({ id }) =>
                window.vaultApi.settings.get().then((settings) => {
                  const view = settings.workspaceViews.find((candidate) => candidate.id === id)
                  return view?.source === 'tasks' ? view.config.searchQuery : null
                }),
              { id: taskViewId }
            ),
          { timeout: 15_000 }
        )
        .toBe('launch')

      const renamedTaskViewButton = savedViewButton(page, 'Planning')
      await expect(renamedTaskViewButton).toBeVisible()
      await page.getByTestId('sidebar-create-view').click()
      await page.getByTestId('sidebar-create-view-option:resources').click()
      const resourceViewButton = savedViewButton(page, 'Untitled Resources View')
      await expect(resourceViewButton).toBeVisible()
      const resourceViewId = await getSavedViewId(page, 'Untitled Resources View')
      await expect(page.getByTestId('workspace-view-page')).toBeVisible()
      await expect(page.getByTestId('workspace-view-identity')).toHaveCount(0)
      await expect(page.getByRole('heading', { name: 'No resources found' })).toBeVisible()
      await expect(page.locator('[data-testid^="workspace-tab:"]')).toHaveCount(1)
      const resourceViewBreadcrumb = page
        .locator('nav[aria-label="breadcrumb"]')
        .filter({ hasText: 'Untitled Resources View' })
        .first()
      await expect(resourceViewBreadcrumb).toBeVisible()
      await expect(resourceViewBreadcrumb.locator('[data-project-icon-surface]')).toHaveCount(1)
      await expect(page.getByTestId('sidebar-page:resources')).toHaveAttribute(
        'data-active',
        'false'
      )
      await expect(resourceViewButton).toHaveAttribute('data-active', 'true')

      const resourceViewTrigger = page.getByTestId('workspace-view-breadcrumb-trigger')
      await resourceViewTrigger.click()
      await expect(page.getByTestId('workspace-view-edit-popover')).toBeVisible()
      await page.keyboard.press('Escape')

      await expect(
        page.locator('[data-testid^="workspace-tab:"][aria-selected="true"]')
      ).toContainText('Untitled Resources View')
      await page.getByTestId('sidebar-page:notes').click()
      await expect(page.getByTestId('sidebar-page:notes')).toHaveAttribute('data-active', 'true')
      await expect(page.locator('[data-testid^="workspace-tab:"]')).toHaveCount(1)
      await resourceViewButton.click()
      await expect(page.getByTestId('workspace-view-page')).toBeVisible()
      await expect(page.locator('[data-testid^="workspace-tab:"]')).toHaveCount(1)
      await expect(page.getByTestId('workspace-tab:workspace-tab-1')).toHaveAttribute(
        'aria-selected',
        'true'
      )

      await page.getByTestId(`sidebar-view-actions:${resourceViewId}`).click()
      await page.getByTestId(`sidebar-view-delete:${resourceViewId}`).click()
      await expect(page.getByTestId('workspace-view-delete-confirm')).toBeVisible()
      await page.getByTestId('workspace-view-delete-confirm').click()
      await expect(savedViewButton(page, 'Untitled Resources View')).toHaveCount(0)
      await expect(page.getByTestId('sidebar-page:resources')).toHaveAttribute(
        'data-active',
        'true'
      )

      await renamedTaskViewButton.click()
      await expect(page.getByTestId('workspace-view-page')).toBeVisible()
      await expect(page.getByTestId('workspace-view-identity')).toHaveCount(0)
      await expect(
        page.locator('[data-testid^="workspace-tab:"][aria-selected="true"]')
      ).toContainText('Planning')
      const renamedTaskViewBreadcrumb = page
        .locator('nav[aria-label="breadcrumb"]')
        .filter({ hasText: 'Planning' })
        .first()
      await expect(renamedTaskViewBreadcrumb.locator('[data-project-icon-surface]')).toHaveCount(1)
      await expect(page.getByTestId('sidebar-page:tasks')).toHaveAttribute('data-active', 'false')
      await expect(renamedTaskViewButton).toHaveAttribute('data-active', 'true')
      await page.getByTestId(`sidebar-view-actions:${taskViewId}`).click()
      await page.getByTestId(`sidebar-view-delete:${taskViewId}`).click()
      await page.getByTestId('workspace-view-delete-confirm').click()
      await expect(savedViewButton(page, 'Planning')).toHaveCount(0)
      await expect(page.getByTestId('sidebar-page:tasks')).toHaveAttribute('data-active', 'true')

      await expect
        .poll(
          () =>
            page.evaluate(() =>
              window.vaultApi.settings.get().then((settings) => settings.workspaceViews)
            ),
          { timeout: 15_000 }
        )
        .toEqual([])
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
      await fs.rm(userDataPath, { recursive: true, force: true })
    }
  })
})
