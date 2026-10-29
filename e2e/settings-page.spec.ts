import { test, expect, Page } from '@playwright/test'
import { _electron as electron, ElectronApplication } from 'playwright'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  createStoredNoteDocumentFromText,
  serializeStoredNoteDocument
} from '../src/shared/noteDocument'

declare global {
  interface Window {
    vaultApi: {
      vault: {
        restoreLast: () => Promise<unknown>
      }
    }
  }
}

async function createFixtureVault(): Promise<string> {
  const rootPath = await fs.mkdtemp(path.join(os.tmpdir(), 'xingularity-settings-e2e-vault-'))
  await fs.mkdir(path.join(rootPath, 'notes'), { recursive: true })
  await fs.mkdir(path.join(rootPath, 'attachments'), { recursive: true })
  await fs.writeFile(
    path.join(rootPath, 'notes', 'alpha.md'),
    serializeStoredNoteDocument(createStoredNoteDocumentFromText('Alpha note\n')),
    'utf-8'
  )
  return rootPath
}

async function readVaultSettings(vaultRoot: string): Promise<Record<string, unknown>> {
  const raw = await fs.readFile(path.join(vaultRoot, 'settings.json'), 'utf-8')
  return JSON.parse(raw) as Record<string, unknown>
}

async function launchWithFixture(vaultRoot: string): Promise<{
  electronApp: ElectronApplication
  page: Page
}> {
  const electronApp = await electron.launch({
    args: ['.'],
    cwd: process.cwd(),
    env: {
      ...process.env,
      CI: '1'
    }
  })

  const userDataPath = await electronApp.evaluate(({ app }) => app.getPath('userData'))
  await fs.mkdir(userDataPath, { recursive: true })
  await fs.writeFile(
    path.join(userDataPath, 'settings.json'),
    JSON.stringify({ lastVaultPath: vaultRoot }, null, 2),
    'utf-8'
  )

  const page = await electronApp.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  const notesPageButton = page.getByTestId('sidebar-page:notes')
  try {
    await expect(notesPageButton).toBeVisible({ timeout: 5_000 })
  } catch {
    await page.evaluate(() => window.vaultApi.vault.restoreLast())
    await expect(notesPageButton).toBeVisible({ timeout: 20_000 })
  }

  return { electronApp, page }
}

test.describe('settings page', () => {
  test('separates workspace and appearance concerns', async () => {
    const vaultRoot = await createFixtureVault()
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await page.getByRole('button', { name: 'Settings' }).first().click()
      await expect(page.getByRole('heading', { name: 'Settings' })).toHaveCount(0)
      const settingsTabs = page
        .getByTestId('workspace-right-panel-content')
        .getByTestId('settings-tabs')
      await expect(settingsTabs).toBeVisible()
      const settingsLayout = await page.evaluate(() => {
        const content = document.querySelector('[data-workspace-settings-content]')!
        const navigation = document.querySelector('[data-testid="settings-tabs"]')!
        const column = content.firstElementChild!
        return {
          contentRight: content.getBoundingClientRect().right,
          navigationLeft: navigation.getBoundingClientRect().left,
          columnWidth: column.getBoundingClientRect().width
        }
      })
      expect(settingsLayout.navigationLeft).toBeGreaterThanOrEqual(settingsLayout.contentRight)
      expect(settingsLayout.columnWidth).toBeLessThanOrEqual(672)
      const themeStyles = await page.evaluate(() => ({
        colorScheme: getComputedStyle(document.documentElement).colorScheme,
        bodyBackground: getComputedStyle(document.body).backgroundColor
      }))
      expect(themeStyles.colorScheme).toBe('dark')
      expect(themeStyles.bodyBackground).toBe('rgb(8, 8, 8)')
      await expect(page.getByText('Editor Defaults', { exact: true })).toHaveCount(0)
      await expect(page.getByText('Shortcuts', { exact: true })).toHaveCount(0)

      await expect(settingsTabs.getByRole('button', { name: 'Profile' })).toBeVisible()
      await expect(settingsTabs.getByRole('button', { name: 'Workspace' })).toBeVisible()
      await expect(settingsTabs.getByRole('button', { name: 'Appearance' })).toBeVisible()
      await expect(settingsTabs.getByRole('button', { name: 'Editor' })).toBeVisible()
      await expect(settingsTabs.getByRole('button', { name: 'Agent' })).toBeVisible()
      await expect(settingsTabs.getByRole('button', { name: 'Notification' })).toHaveCount(0)

      await settingsTabs.getByRole('button', { name: 'Workspace' }).click()
      await expect(page.getByRole('heading', { name: 'Workspace' })).toBeVisible()
      await expect(page.getByText('Active vault', { exact: true })).toBeVisible()
      await expect(page.getByText(vaultRoot, { exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Manage Vaults' })).toBeVisible()
      await page.getByTestId('sidebar-vault-manager').click()
      await expect(page.getByRole('dialog', { name: 'Manage vaults' })).toBeVisible()
      await expect(page.getByPlaceholder('Search vaults or actions...')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Close' })).toHaveCount(0)
      await page.getByPlaceholder('Search vaults or actions...').fill('create new')
      await expect(page.getByText('Create New Vault')).toBeVisible()
      await expect(page.getByText('Add Existing Vault')).toHaveCount(0)
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog', { name: 'Manage vaults' })).toHaveCount(0)
      await expect(page.getByText('App font')).toHaveCount(0)

      await settingsTabs.getByRole('button', { name: 'Appearance' }).click()
      await expect(page.getByRole('heading', { name: 'Appearance' })).toBeVisible()
      await expect(page.getByText('App font', { exact: true })).toBeVisible()
      await expect(page.getByText('Color theme', { exact: true })).toBeVisible()
      await expect(page.getByText('Dark', { exact: true })).toBeVisible()
      const fontSelect = page.getByTestId('settings-app-font-select')
      await expect(fontSelect).toContainText('Inter')
      await fontSelect.click()
      await page.getByRole('option', { name: 'System Serif' }).click()
      await expect(fontSelect).toContainText('System Serif')
      await expect
        .poll(async () => (await readVaultSettings(vaultRoot)).fontFamily)
        .toBe('system-serif')
      const codeFontSelect = page.getByTestId('settings-code-font-select')
      await expect(codeFontSelect).toContainText('JetBrains Mono')
      await codeFontSelect.click()
      await page.getByRole('option', { name: 'Fira Code' }).click()
      await expect(codeFontSelect).toContainText('Fira Code')
      await expect
        .poll(async () => (await readVaultSettings(vaultRoot)).codeFontFamily)
        .toBe('fira-code')
      await expect(page.getByText('Performance Mode', { exact: true })).toHaveCount(0)
      await expect(page.getByRole('switch', { name: 'Enable performance mode' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Atmosphere' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Dark' })).toHaveCount(0)
      await expect(page.getByText('Active vault')).toHaveCount(0)

      await settingsTabs.getByRole('button', { name: 'Editor' }).click()
      await expect(page.getByRole('heading', { name: 'Editor' })).toBeVisible()
      await expect(page.getByText('Vim mode', { exact: true })).toBeVisible()
      await expect(page.getByTestId('vim-mode-setting-icon')).toBeVisible()
      const vimModeSwitch = page.getByRole('switch', { name: 'Enable Vim mode' })
      await expect(vimModeSwitch).toHaveAttribute('aria-checked', 'false')
      await vimModeSwitch.click()
      await expect(vimModeSwitch).toHaveAttribute('aria-checked', 'true')
      await expect
        .poll(async () => (await readVaultSettings(vaultRoot)).editorVimModeEnabled)
        .toBe(true)
      await page.getByRole('button', { name: 'Add Mapping' }).click()
      await page.getByPlaceholder('ij').fill('ij')
      await expect
        .poll(async () => (await readVaultSettings(vaultRoot)).editorVimKeyMappings)
        .toEqual([
          {
            id: expect.any(String),
            mode: 'insert',
            sequence: 'ij',
            action: 'enterNormalMode'
          }
        ])
      await page.getByRole('button', { name: 'Add Mapping' }).click()
      await page.getByLabel('Mode').nth(1).click()
      const modePopover = page.getByRole('dialog', { name: 'Mode options' })
      await modePopover.getByRole('textbox', { name: 'Search modes' }).fill('visual')
      await modePopover.getByText('Visual', { exact: true }).click()
      await page.getByPlaceholder('ij').nth(1).fill('Y')
      await page.getByLabel('Action').nth(1).click()
      const actionPopover = page.getByRole('dialog', { name: 'Action options' })
      await actionPopover.getByRole('textbox', { name: 'Search actions' }).fill('yank')
      await actionPopover.getByText('Yank selection', { exact: true }).click()
      await expect
        .poll(async () => (await readVaultSettings(vaultRoot)).editorVimKeyMappings)
        .toEqual([
          {
            id: expect.any(String),
            mode: 'insert',
            sequence: 'ij',
            action: 'enterNormalMode'
          },
          {
            id: expect.any(String),
            mode: 'visual',
            sequence: 'Y',
            action: 'yankSelection'
          }
        ])

      await settingsTabs.getByRole('button', { name: 'Agent' }).click()
      await expect(page.getByRole('heading', { name: 'Agent' })).toBeVisible()
      await expect(page.getByText('Mistral API Key')).toBeVisible()
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })
})
