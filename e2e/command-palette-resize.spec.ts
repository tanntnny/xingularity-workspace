import { test, expect, type Page } from '@playwright/test'
import { _electron as electron, type ElectronApplication } from 'playwright'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

declare global {
  interface Window {
    vaultApi: {
      vault: {
        restoreLast: () => Promise<unknown>
      }
    }
  }
}

async function createFixtureVault(): Promise<{ vaultRoot: string; userDataPath: string }> {
  const vaultRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'xingularity-palette-vault-'))
  const userDataPath = await fs.mkdtemp(path.join(os.tmpdir(), 'xingularity-palette-user-'))
  await fs.mkdir(path.join(vaultRoot, 'notes'), { recursive: true })
  await fs.mkdir(path.join(vaultRoot, 'attachments'), { recursive: true })
  await fs.writeFile(path.join(vaultRoot, 'notes', 'alpha.md'), '# Alpha\n', 'utf-8')
  await Promise.all(
    Array.from({ length: 12 }, (_, index) =>
      fs.writeFile(
        path.join(vaultRoot, 'notes', `needle-result-${String(index).padStart(2, '0')}.md`),
        `# Needle result ${index}\nA searchable fixture note.\n`,
        'utf-8'
      )
    )
  )
  await fs.writeFile(
    path.join(userDataPath, 'settings.json'),
    JSON.stringify({ lastVaultPath: vaultRoot }, null, 2),
    'utf-8'
  )

  return { vaultRoot, userDataPath }
}

interface PaletteHeightSamples {
  before: number
  samples: number[]
  after: number
  inlineHeight: string
  transition: string
}

async function sampleResize(page: Page, query: string): Promise<PaletteHeightSamples> {
  const before = await page
    .locator('[role="dialog"][aria-label="Command palette"]')
    .evaluate((dialog) => dialog.getBoundingClientRect().height)

  await page.evaluate(() => {
    const dialog = document.querySelector<HTMLElement>(
      '[role="dialog"][aria-label="Command palette"]'
    )
    if (!dialog) {
      throw new Error('Command palette dialog is not mounted')
    }

    const paletteWindow = window as typeof window & { __paletteHeightSamples?: number[] }
    const samples: number[] = []
    paletteWindow.__paletteHeightSamples = samples
    const startedAt = performance.now()
    const sampleFrame = (timestamp: number): void => {
      samples.push(dialog.getBoundingClientRect().height)
      if (timestamp - startedAt < 900) {
        requestAnimationFrame(sampleFrame)
      }
    }
    requestAnimationFrame(sampleFrame)
  })

  await page.getByRole('combobox').fill(query)
  await expect(page.getByRole('combobox')).toHaveValue(query)
  await page.waitForTimeout(950)

  const result = await page.evaluate(() => {
    const paletteWindow = window as typeof window & { __paletteHeightSamples?: number[] }
    const dialog = document.querySelector<HTMLElement>(
      '[role="dialog"][aria-label="Command palette"]'
    )
    const content = dialog?.firstElementChild as HTMLElement | null
    return {
      samples: paletteWindow.__paletteHeightSamples ?? [],
      after: dialog?.getBoundingClientRect().height ?? 0,
      inlineHeight: content?.style.height ?? '',
      transition: content?.style.transition ?? ''
    }
  })

  return { before, ...result }
}

function expectAnimatedResize(result: PaletteHeightSamples, direction: 'expand' | 'shrink'): void {
  const distinctHeights = new Set(result.samples.map((height) => Math.round(height)))
  const minHeight = Math.min(...result.samples)
  const maxHeight = Math.max(...result.samples)
  const details = JSON.stringify(result)

  if (direction === 'expand') {
    expect(result.after, `Expected expansion: ${details}`).toBeGreaterThan(result.before + 30)
  } else {
    expect(result.after, `Expected shrinkage: ${details}`).toBeLessThan(result.before - 30)
  }
  expect(maxHeight - minHeight, `Height samples: ${details}`).toBeGreaterThan(30)
  expect(distinctHeights.size, `Height samples: ${details}`).toBeGreaterThan(4)
  expect(result.inlineHeight).not.toBe('')
  expect(result.transition).toContain('680ms')
}

test('command palette animates both expansion and shrinkage as its mode changes', async () => {
  const { vaultRoot, userDataPath } = await createFixtureVault()
  let electronApp: ElectronApplication | null = null

  try {
    electronApp = await electron.launch({
      args: [`--user-data-dir=${userDataPath}`, '.'],
      cwd: process.cwd(),
      env: { ...process.env, CI: '1' }
    })

    const page = await electronApp.firstWindow()
    await page.setViewportSize({ width: 1440, height: 960 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.waitForLoadState('domcontentloaded')
    await page.waitForFunction(() => typeof window.vaultApi?.vault?.restoreLast === 'function')
    await page.evaluate(() => window.vaultApi.vault.restoreLast())

    await expect(page.getByTestId('sidebar-command-palette')).toBeEnabled({ timeout: 20_000 })
    await page.getByTestId('sidebar-command-palette').click()

    const palette = page.getByRole('dialog', { name: 'Command palette' })
    await expect(palette).toBeVisible()
    const searchInput = page.getByRole('combobox')
    await searchInput.fill('no-such-palette-result')
    await expect(page.getByText('Quick Actions')).toBeVisible()
    await page.waitForTimeout(400)

    const expansionSamples = await sampleResize(page, '>')
    expectAnimatedResize(expansionSamples, 'expand')

    const shrinkSamples = await sampleResize(page, 'no-such-palette-result')
    expectAnimatedResize(shrinkSamples, 'shrink')
  } finally {
    await electronApp?.close()
    await fs.rm(vaultRoot, { recursive: true, force: true })
    await fs.rm(userDataPath, { recursive: true, force: true })
  }
})

test('command palette holds stale search rows while pending and shrinks smoothly when results settle', async () => {
  const { vaultRoot, userDataPath } = await createFixtureVault()
  let electronApp: ElectronApplication | null = null

  try {
    electronApp = await electron.launch({
      args: [`--user-data-dir=${userDataPath}`, '.'],
      cwd: process.cwd(),
      env: { ...process.env, CI: '1' }
    })

    const page = await electronApp.firstWindow()
    await page.setViewportSize({ width: 1440, height: 960 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.waitForLoadState('domcontentloaded')
    await page.waitForFunction(() => typeof window.vaultApi?.vault?.restoreLast === 'function')
    await page.evaluate(() => window.vaultApi.vault.restoreLast())

    await expect(page.getByTestId('sidebar-command-palette')).toBeEnabled({ timeout: 20_000 })
    await page.getByTestId('sidebar-command-palette').click()

    const palette = page.getByRole('dialog', { name: 'Command palette' })
    const searchInput = page.getByRole('combobox')
    const commandRoot = palette.locator('[cmdk-root]')
    const commandList = palette.locator('[cmdk-list]')
    await expect(palette).toBeVisible()
    await searchInput.fill('needle')

    const noteRows = palette.locator(
      '[data-testid="command-palette-result"][data-result-kind="note"]'
    )
    await expect(noteRows).toHaveCount(12, { timeout: 10_000 })
    await expect(commandRoot).toHaveAttribute('data-search-pending', 'false')

    const before = await palette.evaluate((dialog) => dialog.getBoundingClientRect().height)
    await page.evaluate(() => {
      const dialog = document.querySelector<HTMLElement>(
        '[role="dialog"][aria-label="Command palette"]'
      )
      if (!dialog) {
        throw new Error('Command palette dialog is not mounted')
      }

      const paletteWindow = window as typeof window & { __paletteSearchHeightSamples?: number[] }
      const samples: number[] = []
      paletteWindow.__paletteSearchHeightSamples = samples
      const startedAt = performance.now()
      const sampleFrame = (timestamp: number): void => {
        samples.push(dialog.getBoundingClientRect().height)
        if (timestamp - startedAt < 1400) {
          requestAnimationFrame(sampleFrame)
        }
      }
      requestAnimationFrame(sampleFrame)
    })

    await searchInput.fill('needle no-match')
    await expect(commandRoot).toHaveAttribute('data-search-pending', 'true')
    await expect(noteRows).toHaveCount(12)
    await expect(noteRows.first()).toHaveAttribute('aria-disabled', 'true')
    await expect(commandList).toHaveAttribute('aria-busy', 'true')

    await expect(commandRoot).toHaveAttribute('data-search-pending', 'false', { timeout: 5_000 })
    await expect(commandList).toHaveAttribute('aria-busy', 'false')
    await expect(noteRows).toHaveCount(0)
    await expect(palette.getByText('Notes', { exact: true })).toHaveCount(0)
    await expect(palette.getByText('Projects', { exact: true })).toHaveCount(0)
    await page.waitForTimeout(750)

    const result = await page.evaluate(() => {
      const paletteWindow = window as typeof window & { __paletteSearchHeightSamples?: number[] }
      const dialog = document.querySelector<HTMLElement>(
        '[role="dialog"][aria-label="Command palette"]'
      )
      return {
        samples: paletteWindow.__paletteSearchHeightSamples ?? [],
        after: dialog?.getBoundingClientRect().height ?? 0
      }
    })

    expect(result.after).toBeLessThan(before - 30)
    expect(result.samples.length).toBeGreaterThan(30)
    for (let index = 1; index < result.samples.length; index += 1) {
      expect(result.samples[index]).toBeLessThanOrEqual(result.samples[index - 1] + 0.5)
    }
  } finally {
    await electronApp?.close()
    await fs.rm(vaultRoot, { recursive: true, force: true })
    await fs.rm(userDataPath, { recursive: true, force: true })
  }
})
