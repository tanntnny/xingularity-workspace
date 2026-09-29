import { test, expect } from '@playwright/test'
import {
  _electron as electron,
  type ElectronApplication,
  type Locator,
  type Page
} from 'playwright'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { Project } from '../src/shared/types'
import {
  createEmptyExcalidrawFileDocument,
  serializeStoredExcalidrawFileDocument
} from '../src/shared/excalidrawFile'
import { notebookResourceUri } from '../src/shared/resourceDomain'

declare global {
  interface Window {
    vaultApi: {
      vault: {
        restoreLast: () => Promise<unknown>
      }
    }
  }
}

async function createCommandPaletteVault(): Promise<{ vaultRoot: string; userDataPath: string }> {
  const vaultRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'xingularity-palette-search-'))
  const userDataPath = await fs.mkdtemp(path.join(os.tmpdir(), 'xingularity-palette-search-user-'))
  await Promise.all([
    fs.mkdir(path.join(vaultRoot, 'notebooks', 'Atlas'), { recursive: true }),
    fs.mkdir(path.join(vaultRoot, 'notebooks', 'Drawings'), { recursive: true }),
    fs.mkdir(path.join(vaultRoot, 'notebooks', 'Reference Shelf'), { recursive: true }),
    fs.mkdir(path.join(vaultRoot, 'attachments'), { recursive: true }),
    fs.mkdir(path.join(vaultRoot, 'resources'), { recursive: true })
  ])

  await Promise.all([
    fs.writeFile(
      path.join(vaultRoot, 'notebooks', 'Atlas', 'Test Note.md'),
      '# Test Note\n',
      'utf-8'
    ),
    fs.writeFile(path.join(vaultRoot, 'notebooks', 'IseSC Note.md'), '# IseSC Note\n', 'utf-8'),
    fs.writeFile(
      path.join(vaultRoot, 'notebooks', 'Drawings', 'IseSC Map.excalidraw'),
      serializeStoredExcalidrawFileDocument({
        ...createEmptyExcalidrawFileDocument(),
        metadata: {
          title: 'IseSC Map',
          description: 'An Atlas workspace overview',
          tags: ['architecture']
        }
      }),
      'utf-8'
    )
  ])

  const projects: Project[] = [
    {
      id: 'atlas-project',
      name: 'Atlas Project',
      summary: 'A project for workspace research',
      folderPath: 'Projects/Atlas',
      state: 'active',
      updatedAt: '2026-09-28T09:00:00.000Z',
      icon: { variant: 'outlined', color: '#74a9df' }
    },
    {
      id: 'isesc-project',
      name: 'IseSC Project',
      summary: 'Plan for the next release',
      state: 'active',
      updatedAt: '2026-09-28T10:00:00.000Z',
      icon: { variant: 'filled', color: '#5b8def' }
    }
  ]
  await fs.writeFile(
    path.join(vaultRoot, 'projects.json'),
    JSON.stringify(projects, null, 2),
    'utf-8'
  )
  await fs.writeFile(
    path.join(vaultRoot, 'resources', 'resources.json'),
    JSON.stringify(
      {
        version: 1,
        resources: [
          {
            id: 'atlas-resource',
            type: 'external',
            provider: 'web',
            kind: 'url',
            title: 'Atlas Reference',
            canonicalUri: 'https://example.com/atlas-reference',
            sourceOfTruth: 'external',
            access: 'read-only',
            state: 'available',
            createdAt: '2026-09-28T08:00:00.000Z',
            updatedAt: '2026-09-28T08:00:00.000Z'
          },
          {
            id: 'isesc-resource',
            type: 'notebook',
            provider: 'xingularity',
            kind: 'notebook',
            title: 'IseSC Reference Notebook',
            canonicalUri: notebookResourceUri('Reference Shelf'),
            sourceOfTruth: 'xingularity',
            access: 'read-write',
            state: 'available',
            createdAt: '2026-09-28T08:00:00.000Z',
            updatedAt: '2026-09-28T11:00:00.000Z'
          }
        ]
      },
      null,
      2
    ),
    'utf-8'
  )
  await fs.writeFile(
    path.join(vaultRoot, 'settings.json'),
    JSON.stringify({ calendarTasks: [] }, null, 2),
    'utf-8'
  )
  await fs.writeFile(
    path.join(userDataPath, 'settings.json'),
    JSON.stringify({ lastVaultPath: vaultRoot }, null, 2),
    'utf-8'
  )

  return { vaultRoot, userDataPath }
}

async function launchWorkspace(
  vaultRoot: string,
  userDataPath: string
): Promise<{
  electronApp: ElectronApplication
  page: Page
}> {
  const electronApp = await electron.launch({
    args: [`--user-data-dir=${userDataPath}`, '.'],
    cwd: process.cwd(),
    env: { ...process.env, CI: '1' }
  })
  const mainOutput: string[] = []
  electronApp.process().stdout?.on('data', (chunk: Buffer) => mainOutput.push(chunk.toString()))
  electronApp.process().stderr?.on('data', (chunk: Buffer) => mainOutput.push(chunk.toString()))
  const page = await electronApp.firstWindow()
  const rendererErrors: string[] = []
  page.on('pageerror', (error) => rendererErrors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') rendererErrors.push(message.text())
  })
  const actualUserDataPath = await electronApp.evaluate(({ app }) => app.getPath('userData'))
  await fs.mkdir(actualUserDataPath, { recursive: true })
  await fs.writeFile(
    path.join(actualUserDataPath, 'settings.json'),
    JSON.stringify({ lastVaultPath: vaultRoot }, null, 2),
    'utf-8'
  )
  await page.waitForLoadState('domcontentloaded')
  await page.waitForFunction(() => typeof window.vaultApi?.vault?.restoreLast === 'function')
  const restored = await page.evaluate(() => window.vaultApi.vault.restoreLast())
  expect(
    restored,
    `The fixture vault should restore from the user settings file. Main process output:\n${mainOutput.join('')}`
  ).toBeTruthy()
  await expect(page.getByTestId('sidebar-command-palette'))
    .toBeEnabled({ timeout: 20_000 })
    .catch(async (error: unknown) => {
      const bodyText = await page.locator('body').innerText()
      throw new Error(
        `${String(error)}\nPage body:\n${bodyText}\nRenderer errors:\n${rendererErrors.join('\n')}`
      )
    })
  return { electronApp, page }
}

async function openPalette(page: Page): Promise<{
  palette: Locator
  input: Locator
}> {
  const shortcut = process.platform === 'darwin' ? 'Meta+p' : 'Control+p'
  await page.keyboard.press(shortcut)
  const palette = page.getByRole('dialog', { name: 'Command palette' })
  const input = palette.getByRole('combobox')
  await expect(palette).toBeVisible()
  return { palette, input }
}

test('Cmd+P mixes workspace result kinds and softly ranks leading type cues', async () => {
  const { vaultRoot, userDataPath } = await createCommandPaletteVault()
  let electronApp: ElectronApplication | null = null

  try {
    const launched = await launchWorkspace(vaultRoot, userDataPath)
    electronApp = launched.electronApp
    const { palette, input } = await openPalette(launched.page)

    await input.fill('atlas')
    const results = palette.getByTestId('command-palette-result')
    await expect(results).toHaveCount(4, { timeout: 10_000 })
    await expect(palette.locator('[data-result-kind="note"]')).toBeVisible()
    await expect(palette.locator('[data-result-kind="drawing"]')).toBeVisible()
    await expect(palette.locator('[data-result-kind="project"]')).toBeVisible()
    await expect(palette.locator('[data-result-kind="resource"]')).toBeVisible()

    await input.fill('note test note')
    await expect(palette.locator('[data-result-kind="note"]')).toHaveCount(1)
    await expect(palette.locator('[data-result-kind="note"]')).toContainText('Test Note')

    await input.fill('proj isesc')
    await expect(results).toHaveCount(4)
    await expect(results.first()).toHaveAttribute('data-result-kind', 'project')

    await input.fill('draw isesc')
    await expect(results).toHaveCount(4)
    await expect(results.first()).toHaveAttribute('data-result-kind', 'drawing')

    await input.fill('ref isesc')
    await expect(results).toHaveCount(4)
    await expect(results.first()).toHaveAttribute('data-result-kind', 'resource')
  } finally {
    await electronApp?.close()
    await fs.rm(vaultRoot, { recursive: true, force: true })
    await fs.rm(userDataPath, { recursive: true, force: true })
  }
})

test('Cmd+P opens notes, drawings, projects, and notebook resources', async () => {
  const { vaultRoot, userDataPath } = await createCommandPaletteVault()
  let electronApp: ElectronApplication | null = null

  try {
    const launched = await launchWorkspace(vaultRoot, userDataPath)
    electronApp = launched.electronApp
    const { page } = launched

    let { palette, input } = await openPalette(page)
    await input.fill('note test note')
    await palette.locator('[data-result-kind="note"]').click()
    await expect(palette).toBeHidden()
    await expect(page.getByTestId('note-block-editor')).toBeVisible({ timeout: 10_000 })
    await expect(page.getByTestId('note-block-editor')).toHaveAttribute('data-editor-ready', 'true')
    ;({ palette, input } = await openPalette(page))
    await input.fill('draw isesc')
    await palette.locator('[data-result-kind="drawing"]').click()
    await expect(palette).toBeHidden()
    await expect(page.getByTestId('excalidraw-file-editor')).toHaveAttribute(
      'data-file-path',
      'Drawings/IseSC Map.excalidraw',
      { timeout: 10_000 }
    )
    ;({ palette, input } = await openPalette(page))
    await input.fill('proj isesc')
    await palette.locator('[data-result-kind="project"]').click()
    await expect(palette).toBeHidden()
    await expect(page.getByTestId('project-view-tabs')).toBeVisible({ timeout: 10_000 })
    await expect(
      page.getByLabel('breadcrumb').getByText('IseSC Project', { exact: true })
    ).toBeVisible()
    ;({ palette, input } = await openPalette(page))
    await input.fill('ref isesc')
    await palette.locator('[data-result-kind="resource"]').click()
    await expect(palette).toBeHidden()
    await expect(page.getByTestId('notebook-card-browser')).toBeVisible({ timeout: 10_000 })
    await expect(page.getByTestId('notebook-breadcrumb:current:Reference Shelf')).toBeVisible()
  } finally {
    await electronApp?.close()
    await fs.rm(vaultRoot, { recursive: true, force: true })
    await fs.rm(userDataPath, { recursive: true, force: true })
  }
})
