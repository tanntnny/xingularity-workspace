import { test, expect } from '@playwright/test'
import { _electron as electron, type ElectronApplication } from 'playwright'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { Project } from '../src/shared/types'
import {
  createStoredNoteDocumentFromText,
  serializeStoredNoteDocument
} from '../src/shared/noteDocument'

async function createWorkspaceSearchVault(): Promise<{
  vaultRoot: string
  userDataPath: string
}> {
  const vaultRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'xingularity-contextual-search-'))
  const userDataPath = await fs.mkdtemp(
    path.join(os.tmpdir(), 'xingularity-contextual-search-user-')
  )
  await fs.mkdir(path.join(vaultRoot, 'notes'), { recursive: true })
  await fs.mkdir(path.join(vaultRoot, 'notebooks', 'Projects', 'Fern Research'), {
    recursive: true
  })
  await fs.mkdir(path.join(vaultRoot, 'attachments'), { recursive: true })
  await fs.writeFile(
    path.join(vaultRoot, 'notes', 'alpha.md'),
    serializeStoredNoteDocument(
      createStoredNoteDocumentFromText(
        'A greenhouse notebook entry about rare ferns. The Greenhouse needs daily checks.'
      )
    ),
    'utf-8'
  )

  const project: Project = {
    id: 'project-search-e2e',
    name: 'Fern Research',
    description: 'Project description must not be part of name-only search.',
    summary: 'Project summary',
    state: 'active',
    updatedAt: '2026-09-28T09:00:00.000Z',
    icon: { variant: 'filled', color: '#2563eb' }
  }
  await fs.writeFile(path.join(vaultRoot, 'projects.json'), JSON.stringify([project], null, 2))
  await fs.writeFile(
    path.join(vaultRoot, 'settings.json'),
    JSON.stringify(
      {
        calendarTasks: [
          {
            id: 'task-search-e2e',
            title: 'Polish brass lantern',
            description: 'Keep the stained glass clean',
            tags: ['workshop'],
            date: '2026-09-28',
            completed: false,
            status: 'pending',
            createdAt: '2026-09-28T09:00:00.000Z',
            priority: 'high',
            reminders: []
          }
        ]
      },
      null,
      2
    ),
    'utf-8'
  )
  await fs.writeFile(
    path.join(userDataPath, 'settings.json'),
    JSON.stringify({ lastVaultPath: vaultRoot }, null, 2),
    'utf-8'
  )

  return { vaultRoot, userDataPath }
}

test('Cmd/Ctrl+F opens note find or focuses the active page search', async () => {
  const { vaultRoot, userDataPath } = await createWorkspaceSearchVault()
  let electronApp: ElectronApplication | null = null

  try {
    electronApp = await electron.launch({
      args: [`--user-data-dir=${userDataPath}`, '.'],
      cwd: process.cwd(),
      env: { ...process.env, CI: '1' }
    })

    const page = await electronApp.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    await page.waitForFunction(() => {
      const api = (window as Window & { vaultApi?: { vault?: { restoreLast?: unknown } } }).vaultApi
      return typeof api?.vault?.restoreLast === 'function'
    })
    await page.evaluate(() => {
      const api = (
        window as Window & {
          vaultApi: { vault: { restoreLast: () => Promise<unknown> } }
        }
      ).vaultApi
      return api.vault.restoreLast()
    })

    const shortcut = process.platform === 'darwin' ? 'Meta+f' : 'Control+f'
    await page.getByTestId('sidebar-page:notes').click()
    const noteRow = page.getByTestId('note-tree-row:alpha.md')
    await expect(noteRow).toBeVisible({ timeout: 20_000 })
    await noteRow.click()
    await expect(page.getByTestId('note-block-editor')).toBeVisible({ timeout: 20_000 })

    await page.keyboard.press(shortcut)
    const noteFindInput = page.getByTestId('note-find-input')
    await expect(noteFindInput).toBeFocused()
    await expect(page.getByRole('dialog', { name: 'Workspace search' })).toHaveCount(0)
    await noteFindInput.fill('greenhouse')
    const noteFindCount = page.getByTestId('note-find-count')
    await expect(noteFindCount).toHaveText('1 / 2')
    await expect(page.locator('[data-testid="note-block-editor"] .cm-searchMatch')).toHaveCount(2)
    await expect(page.locator('[data-testid="note-block-editor"] .cm-searchMatch').first()).toHaveCSS(
      'background-color',
      'rgb(161, 98, 7)'
    )

    await noteFindInput.press('Enter')
    await expect(noteFindCount).toHaveText('2 / 2')
    await noteFindInput.press('Enter')
    await expect(noteFindCount).toHaveText('1 / 2')
    await noteFindInput.press('Shift+Enter')
    await expect(noteFindCount).toHaveText('2 / 2')
    await noteFindInput.fill('not in this note')
    await expect(noteFindCount).toHaveText('0 / 0')
    await expect(page.locator('[data-testid="note-block-editor"] .cm-searchMatch')).toHaveCount(0)
    await noteFindInput.press('Escape')
    await expect(page.getByTestId('note-find-bar')).toHaveCount(0)
    await expect
      .poll(() =>
        page.evaluate(() =>
          Boolean(document.activeElement?.closest('[data-testid="note-block-editor"]'))
        )
      )
      .toBe(true)

    await page.getByTestId('sidebar-page:projects').click()
    const projectSearch = page.getByTestId('project-search-input')
    await page.keyboard.press(shortcut)
    await expect(projectSearch).toBeFocused()
    await projectSearch.fill('fern')
    await expect(page.getByTestId('all-projects-page').getByText('Fern Research')).toBeVisible()
    await projectSearch.fill('description must not be part')
    await expect(page.getByTestId('all-projects-page').getByText('Fern Research')).toHaveCount(0)

    await page.getByTestId('sidebar-page:tasks').click()
    const taskSearch = page.getByTestId('task-search-input')
    await page.keyboard.press(shortcut)
    await expect(taskSearch).toBeFocused()
    await taskSearch.fill('lantern')
    await page.keyboard.press('Tab')
    await page.keyboard.press(shortcut)
    await expect(taskSearch).toBeFocused()
    await expect(taskSearch).toHaveValue('lantern')

    await page.getByTestId('sidebar-page:resources').click()
    await page.keyboard.press(shortcut)
    await expect(page.getByTestId('resource-search-input')).toBeFocused()

    const commandPaletteShortcut = process.platform === 'darwin' ? 'Meta+p' : 'Control+p'
    await page.keyboard.press(commandPaletteShortcut)
    const commandPalette = page.getByRole('dialog', { name: 'Command palette' })
    await expect(commandPalette).toBeVisible()
    await page.keyboard.press(shortcut)
    await expect(commandPalette).toBeVisible()
    await expect(page.getByTestId('resource-search-input')).not.toBeFocused()
  } finally {
    await electronApp?.close()
    await fs.rm(vaultRoot, { recursive: true, force: true })
    await fs.rm(userDataPath, { recursive: true, force: true })
  }
})
