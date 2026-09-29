import { test, expect } from '@playwright/test'
import { _electron as electron, type CDPSession, type Page } from 'playwright'
import fs from 'node:fs/promises'
import { createWriteStream } from 'node:fs'
import { once } from 'node:events'
import os from 'node:os'
import path from 'node:path'
import {
  createStoredNoteDocumentFromText,
  serializeStoredNoteDocument
} from '../src/shared/noteDocument'

interface HeapSample {
  phase: string
  operations: number
  usedHeapBytes: number
  totalHeapBytes: number
  documents: number
  nodes: number
  listeners: number
}

async function collectHeap(
  cdp: CDPSession,
  phase: string,
  operations: number
): Promise<HeapSample> {
  await cdp.send('HeapProfiler.collectGarbage')
  await cdp.send('HeapProfiler.collectGarbage')
  const heap = await cdp.send('Runtime.getHeapUsage')
  const dom = await cdp.send('Memory.getDOMCounters')
  return {
    phase,
    operations,
    usedHeapBytes: heap.usedSize,
    totalHeapBytes: heap.totalSize,
    documents: dom.documents,
    nodes: dom.nodes,
    listeners: dom.jsEventListeners
  }
}

async function saveHeapSnapshot(cdp: CDPSession, filename: string): Promise<void> {
  const stream = createWriteStream(filename)
  const writeChunk = ({ chunk }: { chunk: string }): void => {
    stream.write(chunk)
  }
  cdp.on('HeapProfiler.addHeapSnapshotChunk', writeChunk)
  try {
    await cdp.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false })
  } finally {
    cdp.off('HeapProfiler.addHeapSnapshotChunk', writeChunk)
    stream.end()
    await once(stream, 'finish')
  }
}

async function openNote(page: Page, relPath: string): Promise<void> {
  const row = page.getByTestId(`note-tree-row:${relPath}`)
  await expect(row).toBeVisible()
  await row.click()
  await expect(page.getByTestId('note-block-editor')).toHaveAttribute('data-editor-ready', 'true')
  await expect
    .poll(() => page.evaluate(() => window.__XINGULARITY_E2E__!.getCurrentNoteSnapshot()))
    .toMatchObject({ path: relPath })
}

test('notebook operations release renderer heap after repeated edit, menu, rename and move cycles', async ({
  browserName
}, testInfo) => {
  void browserName
  test.setTimeout(15 * 60_000)
  const label = process.env.XINGULARITY_HEAP_LABEL ?? 'regression'
  const cycles = Number(process.env.XINGULARITY_HEAP_CYCLES ?? 24)
  const captureSnapshots = process.env.XINGULARITY_HEAP_SNAPSHOTS === '1'
  const referenceCount = Number(process.env.XINGULARITY_HEAP_NOTES ?? 24)
  const artifacts =
    process.env.XINGULARITY_HEAP_ARTIFACT_DIR ??
    (await fs.mkdtemp(path.join(os.tmpdir(), `xingularity-notebook-heap-${label}-`)))
  await fs.mkdir(artifacts, { recursive: true })
  const vaultRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'xingularity-notebook-heap-vault-'))
  const userData = await fs.mkdtemp(path.join(os.tmpdir(), 'xingularity-notebook-heap-user-'))
  for (const folder of ['notes/left', 'notes/right', 'notes/reference', 'attachments']) {
    await fs.mkdir(path.join(vaultRoot, folder), { recursive: true })
  }
  const text =
    '# Notebook heap fixture\n\n' +
    Array.from(
      { length: 80 },
      (_, i) => `Paragraph ${i}: synthetic notebook text for repeated edits.\n`
    ).join('\n')
  await fs.writeFile(
    path.join(vaultRoot, 'notes/alpha.md'),
    serializeStoredNoteDocument(createStoredNoteDocumentFromText(text))
  )
  await fs.writeFile(
    path.join(vaultRoot, 'notes/beta.md'),
    serializeStoredNoteDocument(createStoredNoteDocumentFromText('Beta fixture\n'))
  )
  for (let i = 0; i < referenceCount; i++) {
    await fs.writeFile(
      path.join(vaultRoot, `notes/reference/reference-${i}.md`),
      serializeStoredNoteDocument(createStoredNoteDocumentFromText(text, ['heap-fixture']))
    )
  }
  await fs.writeFile(
    path.join(userData, 'settings.json'),
    JSON.stringify({ lastVaultPath: vaultRoot })
  )
  const app = await electron.launch({
    args: [process.env.XINGULARITY_HEAP_APP_ENTRY ?? '.', `--user-data-dir=${userData}`],
    cwd: process.cwd(),
    env: { ...process.env, CI: '1' }
  })
  const samples: HeapSample[] = []
  const pageErrors: string[] = []
  const consoleErrors: string[] = []
  let completed = false
  let notePath = 'alpha.md'
  let operationCount = 0
  try {
    const page = await app.firstWindow()
    page.on('pageerror', (error) => pageErrors.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error' || message.type() === 'warning') {
        consoleErrors.push(message.text())
      }
    })
    await expect(page.getByTestId('sidebar-page:notes')).toBeEnabled({ timeout: 120_000 })
    await page.getByTestId('sidebar-page:notes').click()
    await expect(page.getByTestId('note-tree-row:alpha.md')).toBeVisible({ timeout: 30_000 })
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('HeapProfiler.enable')

    const edit = async (marker: string): Promise<void> => {
      await page.locator('[data-testid="note-block-editor"] .cm-content').click()
      await page.keyboard.press('Control+End')
      await page.keyboard.press('Enter')
      await page.keyboard.type(marker)
      await expect
        .poll(
          async () => {
            const saved = await fs.readFile(path.join(vaultRoot, 'notebooks', notePath), 'utf8')
            return saved.includes(marker)
          },
          { timeout: 15_000 }
        )
        .toBe(true)
    }
    const menu = async (): Promise<void> => {
      await page.getByTestId(`note-tree-row:${notePath}`).click({ button: 'right' })
      await expect(page.getByRole('menuitem', { name: 'Rename', exact: true })).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('menuitem', { name: 'Rename', exact: true })).toHaveCount(0)
    }
    const move = async (): Promise<void> => {
      const targetFolder = notePath.startsWith('left/') ? 'right' : 'left'
      await page.getByTestId(`note-tree-row:${notePath}`).click()
      await page.waitForTimeout(100)
      await page
        .getByTestId(`note-tree-row:${notePath}`)
        .dragTo(page.getByTestId(`note-tree-row:${targetFolder}`), { steps: 12 })
      notePath = `${targetFolder}/${path.basename(notePath)}`
      await expect(page.getByTestId(`note-tree-row:${notePath}`)).toBeVisible({ timeout: 15_000 })
      await expect
        .poll(async () =>
          fs.access(path.join(vaultRoot, 'notebooks', notePath)).then(
            () => true,
            () => false
          )
        )
        .toBe(true)
      await openNote(page, notePath)
      await page.waitForTimeout(500)
    }
    const rename = async (): Promise<void> => {
      const nextName = path.basename(notePath) === 'alpha.md' ? 'alpha-renamed' : 'alpha'
      await page.getByTestId(`note-tree-row:${notePath}`).click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Rename', exact: true }).click()
      const input = page.getByTestId(`note-tree-input:${notePath}`)
      await expect(input).toBeFocused()
      await input.fill(nextName)
      await input.press('Enter')
      notePath = path.join(path.dirname(notePath), `${nextName}.md`)
      await expect(page.getByTestId(`note-tree-row:${notePath}`)).toBeVisible({ timeout: 15_000 })
      await openNote(page, notePath)
      await page.waitForTimeout(500)
    }
    const switchNotes = async (): Promise<void> => {
      await openNote(page, 'beta.md')
      await openNote(page, notePath)
    }
    const search = async (): Promise<void> => {
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+p' : 'Control+p')
      const palette = page.getByRole('dialog', { name: 'Command palette' })
      await expect(palette).toBeVisible()
      await palette.getByRole('combobox').fill('alpha')
      await expect(palette.locator('[data-note-path]').first()).toBeVisible({ timeout: 15000 })
      await page.keyboard.press('Escape')
      await expect(palette).toBeHidden()
    }
    const sample = async (phase: string): Promise<void> => {
      const value = await collectHeap(cdp, phase, operationCount)
      samples.push(value)
      console.log(
        `HEAP ${label} ${phase} operations=${operationCount} usedMB=${(value.usedHeapBytes / 1024 ** 2).toFixed(2)} nodes=${value.nodes} listeners=${value.listeners}`
      )
      await fs.writeFile(path.join(artifacts, 'samples.json'), JSON.stringify(samples, null, 2))
    }

    await openNote(page, notePath)
    await edit('heap-warmup')
    await menu()
    await switchNotes()
    await search()
    await sample('warmup')
    if (captureSnapshots) await saveHeapSnapshot(cdp, path.join(artifacts, 'warmup.heapsnapshot'))

    const phases: Array<[string, (i: number) => Promise<void>]> = [
      ['edit', (i) => edit(`heap-edit-${i}`)],
      ['tree-menu', menu],
      ['switch', switchNotes],
      ['search', search],
      ['rename', rename],
      ['move', move],
      [
        'combined',
        async (i) => {
          await edit(`heap-combined-${i}`)
          await move()
          await menu()
          await switchNotes()
        }
      ]
    ]
    for (const [phase, action] of phases) {
      for (let i = 0; i < cycles; i++) {
        await action(i)
        operationCount++
        if ((i + 1) % 8 === 0) await sample(`${phase}:${i + 1}`)
      }
      await sample(`${phase}:complete`)
      if (captureSnapshots)
        await saveHeapSnapshot(cdp, path.join(artifacts, `${phase}.heapsnapshot`))
    }
    expect(pageErrors).toEqual([])
    await expect(page.getByTestId('note-block-editor')).toBeVisible()
    const growthMb = (samples.at(-1)!.usedHeapBytes - samples[0].usedHeapBytes) / 1024 ** 2
    if (process.env.XINGULARITY_HEAP_ASSERT_STABLE !== '0') expect(growthMb).toBeLessThan(20)
    completed = true
  } catch (error) {
    await fs.writeFile(path.join(artifacts, 'failure.txt'), String(error))
    const page = await app.firstWindow()
    await page.screenshot({ path: path.join(artifacts, 'failure.png') }).catch(() => undefined)
    throw error
  } finally {
    await fs.writeFile(
      path.join(artifacts, 'last-note.md'),
      await fs.readFile(path.join(vaultRoot, 'notebooks', notePath), 'utf8').catch(String)
    )
    await fs.writeFile(
      path.join(artifacts, 'report.json'),
      JSON.stringify(
        {
          label,
          cycles,
          noteCount: referenceCount + 2,
          operationCount,
          samples,
          pageErrors,
          consoleErrors,
          completed,
          status: completed ? 'passed' : 'failed',
          expectedStatus: testInfo.expectedStatus
        },
        null,
        2
      )
    )
    console.log(`HEAP artifacts: ${artifacts}`)
    await testInfo.attach('notebook-heap-report', {
      path: path.join(artifacts, 'report.json'),
      contentType: 'application/json'
    })
    await Promise.race([
      app.close(),
      new Promise<void>((resolve) =>
        setTimeout(() => {
          app.process().kill('SIGKILL')
          resolve()
        }, 5000)
      )
    ])
    await fs.rm(vaultRoot, { recursive: true, force: true })
    await fs.rm(userData, { recursive: true, force: true })
  }
})
