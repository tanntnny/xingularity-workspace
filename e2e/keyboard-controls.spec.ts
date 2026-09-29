import { expect, test } from '@playwright/test'
import { _electron as electron, type ElectronApplication, type Page } from 'playwright'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

async function createFixture(): Promise<{ vaultRoot: string; userDataRoot: string }> {
  const vaultRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'xingularity-keyboard-vault-'))
  const userDataRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'xingularity-keyboard-user-'))
  await fs.mkdir(path.join(vaultRoot, 'notes'), { recursive: true })
  await fs.mkdir(path.join(vaultRoot, 'attachments'), { recursive: true })
  await fs.writeFile(
    path.join(userDataRoot, 'settings.json'),
    JSON.stringify({ lastVaultPath: vaultRoot }, null, 2),
    'utf-8'
  )
  return { vaultRoot, userDataRoot }
}

async function launchWithFixture(userDataRoot: string): Promise<{
  electronApp: ElectronApplication
  page: Page
}> {
  const electronApp = await electron.launch({
    args: [`--user-data-dir=${userDataRoot}`, '.'],
    cwd: process.cwd(),
    env: { ...process.env, CI: '1' }
  })
  const page = await electronApp.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await expect(page.getByTestId('sidebar-page:notes')).toBeVisible({ timeout: 20_000 })
  return { electronApp, page }
}

test('app shortcuts are searchable, remappable, collision-safe, and distinct from editor controls', async () => {
  const { vaultRoot, userDataRoot } = await createFixture()
  let electronApp: ElectronApplication | null = null

  try {
    const launchResult = await launchWithFixture(userDataRoot)
    electronApp = launchResult.electronApp
    const { page } = launchResult
    const primary = process.platform === 'darwin' ? 'Meta' : 'Control'
    const tabShortcutLabel = process.platform === 'darwin' ? '⌘T' : 'Ctrl+T'
    const tabShortcutAria = process.platform === 'darwin' ? 'Meta+t' : 'Control+t'
    const newTabButton = page.getByTestId('workspace-tab-add')

    await expect(newTabButton).toHaveAttribute('title', `New tab (${tabShortcutLabel})`)
    await expect(newTabButton).toHaveAttribute('aria-keyshortcuts', tabShortcutAria)

    await page.getByTestId('sidebar-page:settings').click()
    const keyboardTab = page.getByRole('tab', { name: 'Keyboard', exact: true })
    await keyboardTab.click()
    await expect(keyboardTab).toHaveAttribute('aria-selected', 'true')
    const keyboardPanel = page.locator('#settings-tab-panel-keyboard')
    await expect(keyboardPanel).toBeVisible()

    const shortcutSearch = page.getByTestId('keyboard-shortcuts-search')
    await shortcutSearch.fill('Quick Switcher')
    await expect(keyboardTab).toHaveAttribute('aria-selected', 'true')
    await expect(keyboardPanel).toBeVisible()
    const quickSwitcherRow = page.getByTestId('keyboard-shortcut-row-quickSwitcher')
    await expect(quickSwitcherRow).toBeVisible()
    await expect(
      quickSwitcherRow.getByTestId('keyboard-shortcut-record-quickSwitcher')
    ).toBeVisible()
    await expect(keyboardTab).toHaveAttribute('aria-selected', 'true')

    await quickSwitcherRow.getByTestId('keyboard-shortcut-record-quickSwitcher').click()
    await page.keyboard.press(`${primary}+p`)
    await expect(quickSwitcherRow.getByTestId('keyboard-shortcut-error')).toContainText(
      'conflicts with Search workspace'
    )

    await page.keyboard.press(`${primary}+Shift+x`)
    await expect(quickSwitcherRow.getByTestId('keyboard-shortcut-record-quickSwitcher')).toHaveText(
      'Record shortcut'
    )
    await expect(quickSwitcherRow.locator('kbd')).toContainText('X')
    await expect
      .poll(async () => {
        const settings = JSON.parse(
          await fs.readFile(path.join(userDataRoot, 'settings.json'), 'utf-8')
        ) as { shortcutOverrides?: Record<string, { code: string; modifiers: string[] }> }
        return settings.shortcutOverrides?.quickSwitcher
      })
      .toEqual({ code: 'KeyX', modifiers: ['primary', 'shift'] })

    await page.keyboard.press(`${primary}+Shift+x`)
    const palette = page.getByRole('dialog', { name: 'Command palette' })
    await expect(palette).toBeVisible()
    await expect(
      page.getByTestId('quick-switcher-page').filter({ hasText: 'Projects' })
    ).toBeVisible()
    await page.getByTestId('quick-switcher-page').filter({ hasText: 'Projects' }).click()
    await expect(palette).toHaveCount(0)
    await expect(page.getByTestId('all-projects-page')).toBeVisible()

    await page.getByTestId('sidebar-page:settings').click()
    await page.getByRole('tab', { name: 'Keyboard', exact: true }).click()
    await page.getByTestId('keyboard-shortcuts-search').focus()
    await page.keyboard.press(`${primary}+Shift+x`)
    await expect(page.getByRole('dialog', { name: 'Command palette' })).toHaveCount(0)

    await page.keyboard.press(`${primary}+Shift+p`)
    const commandPalette = page.getByRole('dialog', { name: 'Command palette' })
    await expect(commandPalette).toBeVisible()
    await commandPalette.getByRole('combobox').fill('>keyboard shortcuts')
    const openKeyboardShortcuts = page.getByText('Open Keyboard Shortcuts', { exact: true })
    await expect(openKeyboardShortcuts).toBeVisible()
    await openKeyboardShortcuts.click()
    await expect(page.locator('#settings-tab-panel-keyboard')).toBeVisible()

    await shortcutSearch.fill('Create workspace tab')
    const createWorkspaceTabRow = page.getByTestId('keyboard-shortcut-row-createWorkspaceTab')
    await createWorkspaceTabRow.getByTestId('keyboard-shortcut-record-createWorkspaceTab').click()
    await page.keyboard.press(`${primary}+Shift+c`)
    await expect(newTabButton).toHaveAttribute(
      'title',
      `New tab (${process.platform === 'darwin' ? '⌘⇧C' : 'Ctrl+Shift+C'})`
    )
    await expect(newTabButton).toHaveAttribute(
      'aria-keyshortcuts',
      process.platform === 'darwin' ? 'Meta+Shift+c' : 'Control+Shift+c'
    )
    await createWorkspaceTabRow.getByTestId('keyboard-shortcut-reset-createWorkspaceTab').click()
    await expect(newTabButton).toHaveAttribute('title', `New tab (${tabShortcutLabel})`)

    await shortcutSearch.fill('Quick Switcher')
    const resetQuickSwitcher = page.getByTestId('keyboard-shortcut-reset-quickSwitcher')
    await resetQuickSwitcher.click()
    await expect
      .poll(async () => {
        const settings = JSON.parse(
          await fs.readFile(path.join(userDataRoot, 'settings.json'), 'utf-8')
        ) as { shortcutOverrides?: Record<string, unknown> }
        return settings.shortcutOverrides?.quickSwitcher
      })
      .toBeUndefined()
  } finally {
    await electronApp?.close()
    await fs.rm(vaultRoot, { recursive: true, force: true })
    await fs.rm(userDataRoot, { recursive: true, force: true })
  }
})
