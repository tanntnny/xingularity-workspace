import { test, expect, type Locator, type Page } from '@playwright/test'
import { _electron as electron, ElectronApplication } from 'playwright'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  createStoredNoteDocumentFromText,
  parseStoredNoteDocument,
  serializeStoredNoteDocument
} from '../src/shared/noteDocument'
import { noteMentionHref } from '../src/shared/noteMentions'
import { StoredNoteDocument } from '../src/shared/types'

interface NoteSnapshot {
  path: string | null
  content: string
}

interface PageLeaveSaveDebug {
  requestedPage: string | null
  notePath: string | null
  snapshotContent: string
  fingerprint: string | null
  attempted: boolean
  writeCompleted: boolean
  skippedReason: string | null
  lastError: string | null
}

interface VisibleNoteBlock {
  type: string
  text: string
}

function markdownLineToVisibleBlock(line: string): VisibleNoteBlock {
  if (/^#{1,6}\s+/.test(line)) {
    return {
      type: 'heading',
      text: line.replace(/^#{1,6}\s+/, '').trim()
    }
  }

  if (/^\s*[-*+]\s+/.test(line)) {
    return {
      type: 'bulletListItem',
      text: line.replace(/^\s*[-*+]\s+/, '').trim()
    }
  }

  if (/^\s*\d+\.\s+/.test(line)) {
    return {
      type: 'numberedListItem',
      text: line.replace(/^\s*\d+\.\s+/, '').trim()
    }
  }

  return {
    type: 'paragraph',
    text: line.trim()
  }
}

function getPersistedVisibleBlocks(document: StoredNoteDocument): VisibleNoteBlock[] {
  const blocks = document.markdown
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map(markdownLineToVisibleBlock)

  return blocks.filter(
    (block, index) =>
      !(index === blocks.length - 1 && block.type === 'paragraph' && block.text.length === 0)
  )
}

declare global {
  interface Window {
    __XINGULARITY_E2E__?: {
      getCurrentNoteSnapshot: () => NoteSnapshot | Promise<NoteSnapshot>
      getLastPageLeaveSaveDebug: () => PageLeaveSaveDebug
    }
    vaultApi: {
      files: {
        readNote: (relPath: string) => Promise<string>
        writeNote: (relPath: string, content: string) => Promise<void>
        readNoteDocument: (relPath: string) => Promise<StoredNoteDocument>
        writeNoteDocument: (relPath: string, document: StoredNoteDocument) => Promise<void>
      }
      vault: {
        restoreLast: () => Promise<unknown>
      }
    }
  }
}

async function createFixtureVault(
  alphaContent: string,
  alphaTags: string[] = [],
  betaContent = 'Side note\n'
): Promise<string> {
  const rootPath = await fs.mkdtemp(path.join(os.tmpdir(), 'xingularity-e2e-vault-'))
  await fs.mkdir(path.join(rootPath, 'notes'), { recursive: true })
  await fs.mkdir(path.join(rootPath, 'attachments'), { recursive: true })
  await fs.writeFile(
    path.join(rootPath, 'notes', 'alpha.md'),
    serializeStoredNoteDocument(createStoredNoteDocumentFromText(alphaContent, alphaTags)),
    'utf-8'
  )
  await fs.writeFile(
    path.join(rootPath, 'notes', 'beta.md'),
    serializeStoredNoteDocument(createStoredNoteDocumentFromText(betaContent)),
    'utf-8'
  )
  return rootPath
}

async function writeDrawingFixture(vaultRoot: string, relPath: string): Promise<void> {
  const absolutePath = path.join(vaultRoot, 'notes', relPath)
  await fs.writeFile(
    absolutePath,
    JSON.stringify(
      {
        version: 1,
        scene: {
          type: 'excalidraw',
          version: 2,
          source: 'https://excalidraw.com',
          elements: [],
          appState: { viewBackgroundColor: 'transparent' },
          files: {}
        }
      },
      null,
      2
    ),
    'utf-8'
  )
}

async function createNestedNoteLinkFixtureVault(): Promise<string> {
  const rootPath = await fs.mkdtemp(path.join(os.tmpdir(), 'xingularity-nested-note-link-vault-'))
  await fs.mkdir(path.join(rootPath, 'notes', 'f1'), { recursive: true })
  await fs.mkdir(path.join(rootPath, 'attachments'), { recursive: true })
  await fs.writeFile(
    path.join(rootPath, 'notes', 'map.md'),
    serializeStoredNoteDocument(createStoredNoteDocumentFromText('Map note\n')),
    'utf-8'
  )
  await fs.writeFile(
    path.join(rootPath, 'notes', 'master.md'),
    serializeStoredNoteDocument(createStoredNoteDocumentFromText('Root master\n')),
    'utf-8'
  )
  await fs.writeFile(
    path.join(rootPath, 'notes', 'f1', 'master.md'),
    serializeStoredNoteDocument(createStoredNoteDocumentFromText('Nested master\n')),
    'utf-8'
  )
  return rootPath
}

async function createUnresolvedNoteLinkFixtureVault(): Promise<string> {
  const rootPath = await fs.mkdtemp(
    path.join(os.tmpdir(), 'xingularity-unresolved-note-link-vault-')
  )
  await fs.mkdir(path.join(rootPath, 'notes'), { recursive: true })
  await fs.mkdir(path.join(rootPath, 'attachments'), { recursive: true })
  await fs.writeFile(
    path.join(rootPath, 'notes', 'map.md'),
    serializeStoredNoteDocument(
      createStoredNoteDocumentFromText(`See [Missing](${noteMentionHref('missing')})\n`)
    ),
    'utf-8'
  )
  return rootPath
}

async function launchWithFixture(vaultRoot: string): Promise<{
  electronApp: ElectronApplication
  page: Page
}> {
  const userDataPath = await fs.mkdtemp(path.join(os.tmpdir(), 'xingularity-e2e-user-data-'))
  await fs.mkdir(userDataPath, { recursive: true })
  await fs.writeFile(
    path.join(userDataPath, 'settings.json'),
    JSON.stringify({ lastVaultPath: vaultRoot }, null, 2),
    'utf-8'
  )

  const electronApp = await electron.launch({
    args: [`--user-data-dir=${userDataPath}`, '.'],
    cwd: process.cwd(),
    env: {
      ...process.env,
      CI: '1'
    }
  })

  const actualUserDataPath = await electronApp.evaluate(({ app }) => app.getPath('userData'))
  if (actualUserDataPath !== userDataPath) {
    await fs.mkdir(actualUserDataPath, { recursive: true })
    await fs.writeFile(
      path.join(actualUserDataPath, 'settings.json'),
      JSON.stringify({ lastVaultPath: vaultRoot }, null, 2),
      'utf-8'
    )
  }

  const page = await electronApp.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await page.waitForFunction(() => typeof window.vaultApi?.vault?.restoreLast === 'function')
  await page.waitForFunction(
    () => typeof window.__XINGULARITY_E2E__?.getLastPageLeaveSaveDebug === 'function'
  )
  const notesPageButton = page.getByTestId('sidebar-page:notes')
  await expect(notesPageButton).toBeVisible({ timeout: 60_000 })
  await expect(notesPageButton).toBeEnabled({ timeout: 60_000 })
  await notesPageButton.click()
  await expectNotePanelReady(page)

  return { electronApp, page }
}

function getNotePanelToggle(page: Page): Locator {
  return page
    .getByTestId('note-file-tree-panel')
    .getByRole('button', { name: 'File tree', exact: true })
    .or(page.getByTestId('notes-tree-view'))
    .or(page.getByTestId('notebook-empty-state'))
    .first()
}

async function expectNotePanelReady(page: Page): Promise<void> {
  await expect(getNotePanelToggle(page)).toBeVisible({ timeout: 20_000 })
}

async function getCurrentNoteSnapshot(page: Page): Promise<NoteSnapshot> {
  return page.evaluate(() => window.__XINGULARITY_E2E__!.getCurrentNoteSnapshot())
}

async function getCurrentVimCursorChar(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const cursor = document.querySelector(
      '[data-testid="note-block-editor"] .note-vim-block-cursor-char'
    )

    return cursor?.textContent ?? null
  })
}

async function getEditorSelectionState(page: Page): Promise<{
  anchorInEditor: boolean
  anchorOffset: number | null
  anchorText: string
  anchorTextLength: number | null
}> {
  return page.evaluate(() => {
    const selection = window.getSelection()
    const editorRoot = document.querySelector('[data-testid="note-block-editor"]')
    const editable = editorRoot?.querySelector('[contenteditable="true"]')
    const anchorNode = selection?.anchorNode ?? null
    const anchorText =
      anchorNode?.nodeType === Node.TEXT_NODE
        ? (anchorNode.textContent ?? '')
        : (anchorNode?.parentElement?.textContent ?? '')

    return {
      anchorInEditor: Boolean(anchorNode && editable?.contains(anchorNode)),
      anchorOffset: selection?.anchorOffset ?? null,
      anchorText,
      anchorTextLength: anchorNode?.nodeType === Node.TEXT_NODE ? anchorText.length : null
    }
  })
}

async function getLastPageLeaveSaveDebug(page: Page): Promise<PageLeaveSaveDebug> {
  return page.evaluate(() => window.__XINGULARITY_E2E__!.getLastPageLeaveSaveDebug())
}

async function readNoteFromDisk(page: Page, relPath: string): Promise<string> {
  return page.evaluate((pathArg) => window.vaultApi.files.readNote(pathArg), relPath)
}

async function readNoteDocumentFromDisk(page: Page, relPath: string): Promise<StoredNoteDocument> {
  return page.evaluate((pathArg) => window.vaultApi.files.readNoteDocument(pathArg), relPath)
}

async function readNoteDocumentFromVault(
  vaultRoot: string,
  relPath: string
): Promise<StoredNoteDocument> {
  const raw = await fs.readFile(path.join(vaultRoot, 'notes', relPath), 'utf-8')
  return parseStoredNoteDocument(raw)
}

async function openNote(page: Page, relPath: string): Promise<void> {
  const treeRow = page.getByTestId(`note-tree-row:${relPath}`)
  const treeRowVisible = await treeRow.isVisible().catch(() => false)
  if (treeRowVisible) {
    await expect(treeRow).toBeVisible({ timeout: 20_000 })
    await treeRow.click()
  } else {
    await page.getByTestId(`note-preview:${relPath}`).click()
  }
  await expect
    .poll(async () => (await getCurrentNoteSnapshot(page)).path, { timeout: 15_000 })
    .toBe(relPath)
}

async function getNoteScrollTop(page: Page): Promise<number> {
  return page.evaluate(() => {
    const scrollContainer = document.querySelector<HTMLElement>(
      '[data-testid="note-editor-scroll"]'
    )
    if (!scrollContainer) {
      throw new Error('Note editor scroll container is not mounted')
    }

    return scrollContainer.scrollTop
  })
}

async function getFindTargetMetrics(
  page: Page,
  lineText: string
): Promise<{
  activeLineText: string
  isVisible: boolean
  scrollTop: number
}> {
  return page.evaluate((expectedLineText) => {
    const scrollContainer = document.querySelector<HTMLElement>(
      '[data-testid="note-editor-scroll"]'
    )
    const editor = document.querySelector<HTMLElement>('[data-testid="note-block-editor"]')
    const targetLine = Array.from(editor?.querySelectorAll<HTMLElement>('.cm-line') ?? []).find(
      (line) => line.textContent?.includes(expectedLineText)
    )
    if (!scrollContainer || !targetLine) {
      return {
        activeLineText: '',
        isVisible: false,
        scrollTop: scrollContainer?.scrollTop ?? 0
      }
    }

    const scrollRect = scrollContainer.getBoundingClientRect()
    const lineRect = targetLine.getBoundingClientRect()

    return {
      activeLineText: targetLine.textContent ?? '',
      isVisible: lineRect.top >= scrollRect.top && lineRect.bottom <= scrollRect.bottom,
      scrollTop: scrollContainer.scrollTop
    }
  }, lineText)
}

async function expectActiveFindMatch(page: Page, counter: string, lineText: string): Promise<void> {
  await expect(page.getByTestId('note-find-count')).toHaveText(counter)
  await expect
    .poll(async () => {
      const metrics = await getFindTargetMetrics(page, lineText)
      return metrics.activeLineText.includes(lineText) && metrics.isVisible
    })
    .toBe(true)
}

async function setNoteScrollTop(page: Page, scrollTop: number): Promise<void> {
  await page.evaluate((nextScrollTop) => {
    const scrollContainer = document.querySelector<HTMLElement>(
      '[data-testid="note-editor-scroll"]'
    )
    if (!scrollContainer) {
      throw new Error('Note editor scroll container is not mounted')
    }

    scrollContainer.scrollTop = nextScrollTop
  }, scrollTop)
}

async function startNoteTreeDrag(
  page: Page,
  sourceRelPath: string,
  targetRelPath: string
): Promise<void> {
  await page.evaluate(
    ({ sourceRelPath, targetRelPath }) => {
      const source = document.querySelector<HTMLElement>(
        `[data-testid="note-tree-row:${sourceRelPath}"]`
      )
      const target = document.querySelector<HTMLElement>(
        `[data-testid="note-tree-row:${targetRelPath}"]`
      )
      if (!source || !target) {
        throw new Error('Note tree drag visual fixtures are missing')
      }

      const sourceRect = source.getBoundingClientRect()
      const targetRect = target.getBoundingClientRect()
      const dataTransfer = new DataTransfer()
      const sourceClientX = sourceRect.left + sourceRect.width / 2
      const sourceClientY = sourceRect.top + sourceRect.height / 2
      const targetClientX = targetRect.left + targetRect.width / 2
      const targetClientY = targetRect.top + targetRect.height / 2

      source.dispatchEvent(
        new DragEvent('dragstart', {
          bubbles: true,
          cancelable: true,
          dataTransfer,
          clientX: sourceClientX,
          clientY: sourceClientY
        })
      )
      target.dispatchEvent(
        new DragEvent('dragover', {
          bubbles: true,
          cancelable: true,
          dataTransfer,
          clientX: targetClientX,
          clientY: targetClientY
        })
      )
    },
    { sourceRelPath, targetRelPath }
  )
}

async function startNoteTreePointerDrag(
  page: Page,
  sourceRelPath: string,
  targetRelPath: string
): Promise<void> {
  const source = page.getByTestId(`note-tree-row:${sourceRelPath}`)
  const target = page.getByTestId(`note-tree-row:${targetRelPath}`)
  const sourceBox = await source.boundingBox()
  const targetBox = await target.boundingBox()
  if (!sourceBox || !targetBox) {
    throw new Error('Note tree pointer drag bounds are unavailable')
  }

  const sourcePoint = {
    x: sourceBox.x + sourceBox.width / 2,
    y: sourceBox.y + sourceBox.height / 2
  }
  const targetPoint = {
    x: targetBox.x + targetBox.width / 2,
    y: targetBox.y + targetBox.height / 2
  }

  await page.mouse.move(sourcePoint.x, sourcePoint.y)
  await page.mouse.down()
  await page.mouse.move(sourcePoint.x + 12, sourcePoint.y + 2, { steps: 6 })
  await page.mouse.move(targetPoint.x, targetPoint.y, { steps: 20 })
}

async function endNoteTreeDrag(page: Page, sourceRelPath: string): Promise<void> {
  await page.evaluate((sourceRelPath) => {
    const source = document.querySelector<HTMLElement>(
      `[data-testid="note-tree-row:${sourceRelPath}"]`
    )
    source?.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true }))
  }, sourceRelPath)
}

async function replaceEditorContent(page: Page, lines: string[]): Promise<void> {
  const editor = page.locator('[data-testid="note-block-editor"] [contenteditable="true"]').first()
  await editor.click()
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A')
  await page.keyboard.press('Backspace')

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    if (line.length > 0) {
      await page.keyboard.type(line)
    }
    if (index < lines.length - 1) {
      await page.keyboard.press('Enter')
    }
  }
}

async function insertCodeBlockFromSlash(page: Page): Promise<void> {
  const editor = page.locator('[data-testid="note-block-editor"] [contenteditable="true"]').first()
  await editor.click()
  await page.keyboard.type('/code')
  await expect(page.getByTestId('note-slash-completion')).toBeVisible({ timeout: 10_000 })
  await page.keyboard.press('Enter')
  await expect
    .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 10_000 })
    .toBe('```\n\n```')
}

async function focusFirstCodeBlock(page: Page): Promise<void> {
  const codeContent = page
    .locator('[data-testid="note-block-editor"] .note-live-code-block .note-live-code-preview')
    .first()
  await expect(codeContent).toBeVisible({ timeout: 10_000 })
  await codeContent.click({ position: { x: 6, y: 10 } })
  await expect(page.locator('[data-testid="note-block-editor"] .note-live-code-block')).toHaveCount(
    0
  )
  await expect(
    page.locator('[data-testid="note-block-editor"] .cm-line.note-live-code-source-line')
  ).not.toHaveCount(0)
}

async function renameCurrentOpenNote(page: Page, nextName: string): Promise<void> {
  await page.getByRole('heading', { level: 1, name: 'alpha' }).click()
  const nameInput = page.locator('input[type="text"]').first()
  await expect(nameInput).toBeVisible({ timeout: 10_000 })
  await nameInput.fill(nextName)
  await nameInput.press('Enter')
}

function toShortcutCode(key: string): string {
  if (/^[0-9]$/.test(key)) {
    return `Digit${key}`
  }

  if (/^[a-z]$/i.test(key)) {
    return `Key${key.toUpperCase()}`
  }

  if (key === ',') {
    return 'Comma'
  }

  return key
}

async function pressAppShortcut(page: Page, key: string): Promise<void> {
  const useMetaKey = process.platform === 'darwin'
  const code = toShortcutCode(key)
  await page.evaluate(
    ({ shortcutKey, shortcutCode, shortcutUsesMetaKey }) => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: shortcutKey,
          code: shortcutCode,
          metaKey: shortcutUsesMetaKey,
          ctrlKey: !shortcutUsesMetaKey,
          bubbles: true,
          cancelable: true
        })
      )
    },
    {
      shortcutKey: key,
      shortcutCode: code,
      shortcutUsesMetaKey: useMetaKey
    }
  )
}

async function delayNoteDocumentWrites(page: Page, delayMs: number): Promise<void> {
  await page.evaluate((nextDelayMs) => {
    const original = window.vaultApi.files.writeNoteDocument.bind(window.vaultApi.files)
    window.vaultApi.files.writeNoteDocument = async (relPath, document) => {
      await new Promise((resolve) => window.setTimeout(resolve, nextDelayMs))
      return original(relPath, document)
    }
  }, delayMs)
}

async function getVisibleNoteBlocks(page: Page): Promise<VisibleNoteBlock[]> {
  const { content: markdown } = await getCurrentNoteSnapshot(page)
  return getPersistedVisibleBlocks({
    version: 1,
    tags: [],
    markdown
  })
}

async function dispatchPageHide(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.dispatchEvent(new Event('pagehide'))
  })
}

async function getEditorTextGap(page: Page, upperText: string, lowerText: string): Promise<number> {
  const { content: value } = await getCurrentNoteSnapshot(page)
  const upperIndex = value.split('\n').findIndex((line) => line.trim() === upperText)
  const lowerIndex = value.split('\n').findIndex((line) => line.trim() === lowerText)

  if (upperIndex < 0 || lowerIndex < 0) {
    throw new Error(`Could not measure editor text positions for "${upperText}" and "${lowerText}"`)
  }

  return lowerIndex - upperIndex
}

async function sampleEditorInstanceCounts(
  page: Page,
  durationMs: number
): Promise<Array<{ proseMirrorCount: number; text: string }>> {
  return page.evaluate((nextDurationMs) => {
    return new Promise<Array<{ proseMirrorCount: number; text: string }>>((resolve) => {
      const samples: Array<{ proseMirrorCount: number; text: string }> = []
      const startedAt = performance.now()

      const sample = (): void => {
        const root = document.querySelector('[data-testid="note-milkdown-root"]')
        const editors = Array.from(root?.querySelectorAll('.ProseMirror') ?? [])
        samples.push({
          proseMirrorCount: editors.length,
          text: editors.map((editor) => editor.textContent ?? '').join('\n---editor---\n')
        })

        if (performance.now() - startedAt >= nextDurationMs) {
          resolve(samples)
          return
        }

        window.requestAnimationFrame(sample)
      }

      sample()
    })
  }, durationMs)
}

test.describe('note page block editor switching', () => {
  test('keeps find navigation visible in both editor modes and wraps through matches', async () => {
    const paragraphs = Array.from({ length: 110 }, (_, index) => {
      if (index === 32) return 'First needle result'
      if (index === 64) return 'Second needle result'
      if (index === 96) return 'Third needle result'
      return `Filler paragraph ${index + 1}`
    })
    const vaultRoot = await createFixtureVault(`# Alpha\n\n${paragraphs.join('\n\n')}`)
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')
      const editor = page.getByTestId('note-block-editor')
      const findInput = page.getByTestId('note-find-input')
      const startOfDocumentShortcut =
        process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home'

      for (const mode of ['live', 'source'] as const) {
        await page.getByTestId(`note-editor-mode-tab:${mode}`).click()
        await expect(editor).toHaveAttribute('data-editor-mode', mode)
        await setNoteScrollTop(page, 0)
        await expect.poll(() => getNoteScrollTop(page)).toBe(0)
        await editor.locator('.cm-line').first().click()
        await page.keyboard.press(startOfDocumentShortcut)

        await pressAppShortcut(page, 'f')
        await expect(findInput).toBeFocused()
        await findInput.fill('needle')
        await expectActiveFindMatch(page, '1 / 3', 'First needle result')
        await expect.poll(() => getNoteScrollTop(page)).toBeGreaterThan(0)

        await page.getByRole('button', { name: 'Find next' }).click()
        await expectActiveFindMatch(page, '2 / 3', 'Second needle result')

        await findInput.press('Enter')
        await expectActiveFindMatch(page, '3 / 3', 'Third needle result')

        await findInput.press('Enter')
        await expectActiveFindMatch(page, '1 / 3', 'First needle result')

        await findInput.press('Shift+Enter')
        await expectActiveFindMatch(page, '3 / 3', 'Third needle result')

        await page.getByRole('button', { name: 'Find previous' }).click()
        await expectActiveFindMatch(page, '2 / 3', 'Second needle result')

        await findInput.press('Escape')
        await expect(page.getByTestId('note-find-bar')).toBeHidden()
      }
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('keeps the caret on a clicked heading character while revealing its source prefix', async () => {
    const vaultRoot = await createFixtureVault('# Alpha heading\n\nPlain paragraph')
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')
      const editorLines = page.locator('[data-testid="note-block-editor"] .cm-line')
      const headingLine = editorLines.first()
      await editorLines.last().click()
      await expect(headingLine).toHaveClass(/note-live-heading-1/)

      const clickPoint = await headingLine.evaluate((line) => {
        const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT)
        let textNode: Text | null = null
        while (walker.nextNode()) {
          const candidate = walker.currentNode as Text
          if (candidate.data.includes('Alpha heading')) {
            textNode = candidate
            break
          }
        }
        if (!textNode) throw new Error('Rendered heading text was not found')

        const characterIndex = textNode.data.indexOf('heading') + 2
        const range = document.createRange()
        range.setStart(textNode, characterIndex)
        range.setEnd(textNode, characterIndex + 1)
        const rect = range.getBoundingClientRect()
        return { x: rect.left + 1, y: rect.top + rect.height / 2 }
      })

      await page.mouse.click(clickPoint.x, clickPoint.y)
      await expect(headingLine).toHaveClass(/note-live-heading-1/)
      const headingMarker = headingLine.locator('.note-live-leading-source-marker')
      await expect(headingMarker).toHaveText('# ')
      await expect(headingMarker).toBeVisible()
      const headingTypography = await headingLine.evaluate((line) => {
        const marker = line.querySelector<HTMLElement>('.note-live-leading-source-marker')
        if (!marker) throw new Error('Heading source marker was not found')
        const childStyles = Array.from(line.querySelectorAll<HTMLElement>('*')).map((node) => {
          const style = getComputedStyle(node)
          return {
            decoration: style.textDecorationLine,
            borderBottom: style.borderBottomStyle
          }
        })
        return {
          headingFontSize: getComputedStyle(line).fontSize,
          markerFontSize: getComputedStyle(marker).fontSize,
          headingDecoration: getComputedStyle(line).textDecorationLine,
          markerDecoration: getComputedStyle(marker).textDecorationLine,
          childStyles
        }
      })
      expect(headingTypography.markerFontSize).toBe(headingTypography.headingFontSize)
      expect(headingTypography.headingDecoration).toBe('none')
      expect(headingTypography.markerDecoration).toBe('none')
      expect(
        headingTypography.childStyles.every(
          ({ decoration, borderBottom }) => decoration === 'none' && borderBottom === 'none'
        )
      ).toBe(true)
      const headingMarkerRect = await headingMarker.boundingBox()
      const activeCharacterRect = await headingLine.evaluate((line) => {
        const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT)
        let textNode: Text | null = null
        while (walker.nextNode()) {
          const candidate = walker.currentNode as Text
          if (candidate.data.includes('Alpha heading')) {
            textNode = candidate
            break
          }
        }
        if (!textNode) throw new Error('Active heading text was not found')

        const characterIndex = textNode.data.indexOf('heading') + 2
        const range = document.createRange()
        range.setStart(textNode, characterIndex)
        range.setEnd(textNode, characterIndex + 1)
        const rect = range.getBoundingClientRect()
        return { left: rect.left, top: rect.top, height: rect.height }
      })
      expect(headingMarkerRect).not.toBeNull()
      expect((headingMarkerRect?.x ?? 0) + (headingMarkerRect?.width ?? 0)).toBeLessThanOrEqual(
        activeCharacterRect.left
      )
      const cursorRect = await page
        .locator('[data-testid="note-block-editor"] .cm-cursor-primary')
        .boundingBox()
      expect(cursorRect).not.toBeNull()
      expect(Math.abs((cursorRect?.x ?? 0) - activeCharacterRect.left)).toBeLessThan(16)
      expect(
        Math.abs(
          (cursorRect?.y ?? 0) +
            (cursorRect?.height ?? 0) / 2 -
            (activeCharacterRect.top + activeCharacterRect.height / 2)
        )
      ).toBeLessThan(5)
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('reveals raw source on every line covered by a selection', async () => {
    const vaultRoot = await createFixtureVault('# First\n# Middle\n# Last')
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      const editor = page.getByTestId('note-block-editor')
      const lines = editor.locator('.cm-line')
      await expect(lines).toHaveCount(3)

      await lines.first().click()
      await page.keyboard.press('Home')
      await page.keyboard.press('Shift+ArrowDown')
      await page.keyboard.press('Shift+ArrowDown')

      const markers = await lines.evaluateAll((lineNodes) =>
        lineNodes.map(
          (line) => line.querySelector('.note-live-leading-source-marker')?.textContent ?? null
        )
      )
      expect(markers).toEqual(['# ', '# ', '# '])
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('keeps one exact source document across live preview, Vim, and table edits', async () => {
    const initialContent = [
      'alpha bravo',
      '',
      '| Name | Value |',
      '| --- | --- |',
      '| first | one |',
      '',
      'last line'
    ].join('\n')
    const vaultRoot = await createFixtureVault(initialContent)
    await fs.writeFile(
      path.join(vaultRoot, 'settings.json'),
      JSON.stringify({ editorVimModeEnabled: true }, null, 2),
      'utf-8'
    )
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')
      const editor = page.getByTestId('note-block-editor')
      const content = editor.locator('.cm-content')
      await expect(editor).toHaveAttribute('data-vim-mode', 'normal')
      await expect(content).toHaveCount(1)
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content)
        .toBe(initialContent)

      await content.locator('.cm-line').first().click()
      await page.keyboard.press('0')
      await page.keyboard.press('e')
      await page.keyboard.press('i')
      await page.keyboard.type('X')
      await page.keyboard.press('Escape')

      const vimEditedContent = initialContent.replace('alpha bravo', 'alphXa bravo')
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content)
        .toBe(vimEditedContent)

      await page.getByTestId('note-editor-mode-tab:source').click()
      await expect(editor).toHaveAttribute('data-editor-mode', 'source')
      await expect(content).toHaveCount(1)
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content)
        .toBe(vimEditedContent)

      await page.getByTestId('note-editor-mode-tab:live').click()
      await expect(editor).toHaveAttribute('data-editor-mode', 'live')
      const table = editor.locator('.note-live-table')
      await expect(table).toBeVisible()

      const firstCell = table.locator('[data-table-row="1"][data-table-column="0"]')
      await firstCell.focus()
      await page.keyboard.press('l')
      await expect
        .poll(() =>
          page.evaluate(
            () => (document.activeElement as HTMLElement | null)?.dataset.tableColumn ?? null
          )
        )
        .toBe('1')
      await page.keyboard.press('Enter')
      await page.keyboard.type(' updated')
      await page.keyboard.press('Escape')

      await firstCell.click({ button: 'right' })
      const tableMenu = page.getByTestId('note-live-table-context-menu')
      await expect(tableMenu).toBeVisible()
      await tableMenu.getByTestId('note-live-table-menu-add-row-after').click()
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content)
        .toContain('| first | one updated |\n|  |  |')

      await page.getByTestId('note-editor-mode-tab:source').click()
      const finalSnapshot = await getCurrentNoteSnapshot(page)
      expect(finalSnapshot.content.split('\n')).toEqual([
        'alphXa bravo',
        '',
        '| Name | Value |',
        '| --- | --- |',
        '| first | one updated |',
        '|  |  |',
        '',
        'last line'
      ])
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('supports rectangular cell selection, native text editing, TSV clipboard, and table menus', async () => {
    const wrappedOwner = 'A long owner description that wraps across the selected table row'
    const initialContent = [
      'Table demo',
      '',
      '| Name | Value | Owner |',
      '| --- | --- | --- |',
      `| first | one | ${wrappedOwner} |`,
      '| second | two | B |',
      '| third | three | C |'
    ].join('\n')
    const vaultRoot = await createFixtureVault(initialContent)
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')
      const editor = page.getByTestId('note-block-editor')
      const table = editor.locator('.note-live-table')
      const tableSurface = table.locator('.note-live-table-surface')
      await expect(table).toBeVisible()

      const firstCell = table.locator('[data-table-row="1"][data-table-column="0"]')
      const secondRowSecondCell = table.locator('[data-table-row="2"][data-table-column="1"]')
      await firstCell.click()
      await expect(table.locator('[data-selected="true"]')).toHaveCount(1)
      await expect(tableSurface).toHaveAttribute('data-selection-mode', 'cell')

      await secondRowSecondCell.click({ modifiers: ['Shift'] })
      await expect(table.locator('[data-selected="true"]')).toHaveCount(4)
      const selectionRectangle = table.getByTestId('note-live-table-selection-rectangle')
      await expect(selectionRectangle).toBeVisible()
      const selectionGeometry = await page.evaluate(() => {
        const rectangle = document.querySelector<HTMLElement>(
          '[data-testid="note-live-table-selection-rectangle"]'
        )
        const selectedCells = Array.from(
          document.querySelectorAll<HTMLElement>('.note-live-table-cell[data-selected="true"]')
        )
          .map((cell) => cell.closest('th,td')?.getBoundingClientRect())
          .filter((rect): rect is DOMRect => Boolean(rect))
        if (!rectangle || selectedCells.length === 0) return null
        const rectangleRect = rectangle.getBoundingClientRect()
        return {
          rectangle: {
            left: rectangleRect.left,
            top: rectangleRect.top,
            right: rectangleRect.right,
            bottom: rectangleRect.bottom
          },
          selected: {
            left: Math.min(...selectedCells.map((rect) => rect.left)),
            top: Math.min(...selectedCells.map((rect) => rect.top)),
            right: Math.max(...selectedCells.map((rect) => rect.right)),
            bottom: Math.max(...selectedCells.map((rect) => rect.bottom))
          }
        }
      })
      expect(selectionGeometry).not.toBeNull()
      expect(
        Math.abs(selectionGeometry!.rectangle.left - selectionGeometry!.selected.left)
      ).toBeLessThanOrEqual(1)
      expect(
        Math.abs(selectionGeometry!.rectangle.top - selectionGeometry!.selected.top)
      ).toBeLessThanOrEqual(1)
      expect(
        Math.abs(selectionGeometry!.rectangle.right - selectionGeometry!.selected.right)
      ).toBeLessThanOrEqual(1)
      expect(
        Math.abs(selectionGeometry!.rectangle.bottom - selectionGeometry!.selected.bottom)
      ).toBeLessThanOrEqual(1)
      const selectedCellBackgrounds = await page.evaluate(() =>
        Array.from(
          document.querySelectorAll<HTMLElement>(
            '.note-live-table :is(th, td)[aria-selected="true"]'
          )
        ).map((cell) => getComputedStyle(cell).backgroundColor)
      )
      expect(selectedCellBackgrounds).toHaveLength(4)
      expect(new Set(selectedCellBackgrounds).size).toBe(1)
      expect(selectedCellBackgrounds[0]).not.toBe('rgba(0, 0, 0, 0)')
      const selectedCellAlpha = await page.evaluate(() => {
        const background = getComputedStyle(
          document.querySelector<HTMLElement>('.note-live-table :is(th, td)[aria-selected="true"]')!
        ).backgroundColor
        const match = background.match(/\/\s*([0-9.]+)\)?$/)
        return match ? Number(match[1]) : 1
      })
      expect(selectedCellAlpha).toBeLessThanOrEqual(0.3)

      await firstCell.click()
      await page.keyboard.press('Shift+l')
      await expect(table.locator('[data-selected="true"]')).toHaveCount(2)
      await expect
        .poll(() =>
          page.evaluate(
            () => (document.activeElement as HTMLElement | null)?.dataset.tableColumn ?? null
          )
        )
        .toBe('1')

      await firstCell.click()
      await page.keyboard.press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+ArrowRight`)
      await expect(table.locator('[data-selected="true"]')).toHaveCount(1)
      await expect
        .poll(() =>
          page.evaluate(
            () => (document.activeElement as HTMLElement | null)?.dataset.tableColumn ?? null
          )
        )
        .toBe('0')

      await page.keyboard.press('ControlOrMeta+c')
      await page.keyboard.press('Delete')
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content)
        .toContain(`|  |  | ${wrappedOwner} |\n|  |  | B |`)

      await firstCell.click()
      await page.keyboard.press('ControlOrMeta+v')
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content)
        .toContain(`| first | one | ${wrappedOwner} |\n| second | two | B |`)

      const textCell = table.locator('[data-table-row="3"][data-table-column="1"]')
      await textCell.dblclick()
      await expect(textCell).toHaveAttribute('data-editing', 'true')
      await expect(tableSurface).toHaveAttribute('data-selection-mode', 'text')
      await expect(textCell).toHaveCSS('user-select', 'text')
      expect(
        await page.evaluate(() => {
          const cell = document.querySelector(
            '.note-live-table-cell[data-table-row="3"][data-table-column="1"]'
          )
          if (!cell) return ''
          const range = document.createRange()
          range.selectNodeContents(cell)
          const selection = window.getSelection()
          selection?.removeAllRanges()
          selection?.addRange(range)
          return selection?.toString() ?? ''
        })
      ).toBe('three')
      await page.keyboard.press('Escape')

      await firstCell.click({ button: 'right' })
      const menu = page.getByTestId('note-live-table-context-menu')
      await expect(menu).toBeVisible()
      for (const action of [
        'copy',
        'cut',
        'clear',
        'add-row-before',
        'add-row-after',
        'delete-rows',
        'add-column-before',
        'add-column-after',
        'delete-columns',
        'remove-table'
      ]) {
        await expect(menu.getByTestId(`note-live-table-menu-${action}`).locator('svg')).toHaveCount(
          1
        )
      }
      await menu.getByTestId('note-live-table-menu-add-row-before').click()
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content)
        .toContain(`| --- | --- | --- |\n|  |  |  |\n| first | one | ${wrappedOwner} |`)

      const headerCell = table.locator('[data-table-row="0"][data-table-column="0"]')
      await headerCell.click({ button: 'right' })
      await expect(menu).toBeVisible()
      await expect(menu.getByTestId('note-live-table-menu-delete-rows')).toBeDisabled()

      await page.keyboard.press('Escape')
      const bodyCell = table.locator('[data-table-row="2"][data-table-column="0"]')
      await bodyCell.click({ button: 'right' })
      await expect(menu).toBeVisible()
      await menu.getByTestId('note-live-table-menu-add-column-before').click()
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content)
        .toContain('|  | Name | Value | Owner |')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('keeps preview tables within the readable width and scrolls dense columns internally', async () => {
    const longText =
      'This is a deliberately long table value that should wrap inside its cell instead of widening the notebook page. '.repeat(
        8
      )
    const denseColumnCount = 12
    const denseHeader = Array.from(
      { length: denseColumnCount },
      (_, index) => `Column ${index + 1}`
    )
    const denseSeparator = Array.from({ length: denseColumnCount }, () => '---')
    const denseRow = Array.from({ length: denseColumnCount }, (_, index) => `Value ${index + 1}`)
    const initialContent = [
      'Table width demo',
      '',
      '| Description | Status |',
      '| --- | --- |',
      `| ${longText} | Ready |`,
      '',
      `| ${denseHeader.join(' | ')} |`,
      `| ${denseSeparator.join(' | ')} |`,
      `| ${denseRow.join(' | ')} |`
    ].join('\n')
    const vaultRoot = await createFixtureVault(initialContent)
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')
      await page.setViewportSize({ width: 820, height: 800 })

      const editor = page.getByTestId('note-block-editor')
      const tables = editor.locator('.note-live-table')
      await expect(tables).toHaveCount(2)

      const metrics = await page.evaluate(() => {
        const editorPage = document.querySelector<HTMLElement>(
          '[data-testid="note-editor-page-content"]'
        )
        const noteScroll = document.querySelector<HTMLElement>('[data-testid="note-editor-scroll"]')
        const tableElements = Array.from(
          document.querySelectorAll<HTMLElement>(
            '[data-testid="note-block-editor"] .note-live-table'
          )
        )

        return {
          editorWidth: editorPage?.getBoundingClientRect().width ?? 0,
          noteScrollWidth: noteScroll?.scrollWidth ?? 0,
          noteClientWidth: noteScroll?.clientWidth ?? 0,
          tables: tableElements.map((table) => ({
            width: table.getBoundingClientRect().width,
            clientWidth: table.clientWidth,
            scrollWidth: table.scrollWidth
          })),
          longCellHeight:
            tableElements[0]
              ?.querySelector<HTMLElement>('[data-table-row="1"][data-table-column="0"]')
              ?.getBoundingClientRect().height ?? 0
        }
      })

      expect(metrics.tables).toHaveLength(2)
      expect(metrics.tables[0].width).toBeLessThanOrEqual(metrics.editorWidth + 1)
      expect(metrics.tables[1].width).toBeLessThanOrEqual(metrics.editorWidth + 1)
      expect(metrics.tables[0].scrollWidth).toBeLessThanOrEqual(metrics.tables[0].clientWidth + 1)
      expect(metrics.tables[1].scrollWidth).toBeGreaterThan(metrics.tables[1].clientWidth)
      expect(metrics.noteScrollWidth).toBeLessThanOrEqual(metrics.noteClientWidth + 1)
      expect(metrics.longCellHeight).toBeGreaterThan(32)

      await page.setViewportSize({ width: 1200, height: 800 })
      await expect(tables).toHaveCount(2)
      const wideMetrics = await page.evaluate(() => {
        const editorPage = document.querySelector<HTMLElement>(
          '[data-testid="note-editor-page-content"]'
        )
        const noteScroll = document.querySelector<HTMLElement>('[data-testid="note-editor-scroll"]')
        const tableElements = Array.from(
          document.querySelectorAll<HTMLElement>(
            '[data-testid="note-block-editor"] .note-live-table'
          )
        )
        return {
          editorWidth: editorPage?.getBoundingClientRect().width ?? 0,
          noteScrollWidth: noteScroll?.scrollWidth ?? 0,
          noteClientWidth: noteScroll?.clientWidth ?? 0,
          tables: tableElements.map((table) => ({
            width: table.getBoundingClientRect().width,
            clientWidth: table.clientWidth,
            scrollWidth: table.scrollWidth
          }))
        }
      })

      expect(wideMetrics.tables[0].width).toBeLessThanOrEqual(wideMetrics.editorWidth + 1)
      expect(wideMetrics.tables[1].width).toBeLessThanOrEqual(wideMetrics.editorWidth + 1)
      expect(wideMetrics.tables[0].scrollWidth).toBeLessThanOrEqual(
        wideMetrics.tables[0].clientWidth + 1
      )
      expect(wideMetrics.tables[1].scrollWidth).toBeGreaterThan(wideMetrics.tables[1].clientWidth)
      expect(wideMetrics.noteScrollWidth).toBeLessThanOrEqual(wideMetrics.noteClientWidth + 1)
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('renders fenced code blocks as full-width widgets with copy feedback', async () => {
    const initialContent = [
      'Before',
      '',
      '```ts',
      'const value = 42',
      'console.log(value)',
      '```',
      '',
      'After'
    ].join('\n')
    const vaultRoot = await createFixtureVault(initialContent)
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      const editor = page.getByTestId('note-block-editor')
      const codeBlock = editor.getByTestId('note-live-code-block')
      const codePreview = codeBlock.getByTestId('note-live-code-preview')
      const copyButton = codeBlock.getByTestId('note-live-code-copy-button')

      await expect(codeBlock).toHaveCount(1)
      await expect(codePreview).toHaveText('const value = 42\nconsole.log(value)')
      await expect(codeBlock).toHaveCSS('width', /px/)
      await expect(codeBlock).toHaveCSS('border-top-style', 'solid')
      await expect(codeBlock).toHaveCSS('border-radius', /[1-9]/)
      await expect(codePreview).toHaveCSS('font-family', /JetBrains Mono/)

      await expect(copyButton).toHaveAttribute('aria-label', 'Copy code block')
      await expect(copyButton).toHaveAttribute('title', 'Copy code block')
      await expect(copyButton).toHaveAttribute('data-state', 'idle')
      await expect(copyButton.locator('svg')).toHaveAttribute('data-icon', 'copy')
      await expect(copyButton).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')

      await copyButton.click()
      await expect(copyButton).toHaveAttribute('data-state', 'copied')
      await expect(copyButton).toHaveAttribute('aria-label', 'Code block copied')
      await expect(copyButton.locator('svg')).toHaveAttribute('data-icon', 'check')
      await expect(codePreview).toHaveText('const value = 42\nconsole.log(value)')

      await page.waitForTimeout(2_100)
      await expect(copyButton).toHaveAttribute('data-state', 'idle')
      await expect(copyButton.locator('svg')).toHaveAttribute('data-icon', 'copy')

      await codePreview.click({ position: { x: 8, y: 10 } })
      await expect(codeBlock).toHaveCount(0)
      const activeCodeLines = editor.locator('.cm-line.note-live-code-source-line')
      const activeCopyButton = editor.getByTestId('note-live-code-copy-button')
      await expect(activeCodeLines).toHaveCount(4)
      await expect(activeCodeLines.nth(0)).toHaveText('```ts')
      await expect(activeCodeLines.nth(1)).toHaveText('const value = 42')
      await expect(activeCodeLines.nth(2)).toHaveText('console.log(value)')
      await expect(activeCodeLines.nth(3)).toHaveText('```')
      await expect(activeCodeLines.nth(0)).toHaveCSS('border-top-style', 'solid')
      await expect(activeCodeLines.nth(3)).toHaveCSS('border-bottom-style', 'solid')
      await expect(activeCodeLines.nth(0)).toHaveCSS('padding-top', '8px')
      await expect(activeCodeLines.nth(3)).toHaveCSS('padding-bottom', '8px')
      await expect(activeCopyButton).toBeVisible()
      await activeCopyButton.click()
      await expect(activeCopyButton).toHaveAttribute('data-state', 'copied')

      await editor.locator('.cm-line').filter({ hasText: 'After' }).click()
      await expect(codeBlock).toHaveCount(1)

      await page.getByTestId('note-editor-mode-tab:source').click()
      await expect(editor).toHaveAttribute('data-editor-mode', 'source')
      await expect(editor.getByTestId('note-live-code-copy-button')).toHaveCount(0)
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('keeps a trailing empty code line visible in preview and source shell', async () => {
    const initialContent = ['Before', '', '```ts', 'const value = 42', '', '```', '', 'After'].join(
      '\n'
    )
    const vaultRoot = await createFixtureVault(initialContent)
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      const editor = page.getByTestId('note-block-editor')
      const codeBlock = editor.getByTestId('note-live-code-block')
      const codePreview = codeBlock.getByTestId('note-live-code-preview')
      const previewLines = codePreview.getByTestId('note-live-code-line')

      await expect(previewLines).toHaveCount(2)
      await expect(codePreview.locator('[data-empty="true"]')).toHaveCount(1)
      await expect(codePreview.locator('[data-empty="true"]')).toHaveCSS('min-height', '20px')
      await expect(codePreview).toHaveCSS('padding-top', '8px')
      await expect(codePreview).toHaveCSS('padding-bottom', '8px')

      await codePreview.click({ position: { x: 8, y: 10 } })
      const activeCodeLines = editor.locator('.cm-line.note-live-code-source-line')
      await expect(activeCodeLines).toHaveCount(4)
      await expect(activeCodeLines.nth(0)).toHaveText('```ts')
      await expect(activeCodeLines.nth(1)).toHaveText('const value = 42')
      await expect(activeCodeLines.nth(2)).toHaveText('')
      await expect(activeCodeLines.nth(3)).toHaveText('```')
      await expect(activeCodeLines.nth(2)).toHaveCSS('min-height', '20px')
      await expect(editor.getByTestId('note-live-code-copy-button')).toBeVisible()
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('renders an empty fenced code block with a static preview', async () => {
    const vaultRoot = await createFixtureVault(['Before', '', '```', '```', '', 'After'].join('\n'))
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      const editor = page.getByTestId('note-block-editor')
      const codeBlock = editor.getByTestId('note-live-code-block')
      const codePreview = codeBlock.getByTestId('note-live-code-preview')
      const copyButton = codeBlock.getByTestId('note-live-code-copy-button')

      await expect(codeBlock).toHaveCount(1)
      await expect(codePreview).toBeVisible()
      await expect(codeBlock).toHaveCSS('border-top-style', 'solid')
      await expect(codeBlock).toHaveCSS('border-bottom-style', 'solid')
      await expect(codeBlock).toHaveCSS('border-radius', /[1-9]/)
      await expect(copyButton).toBeVisible()
      await copyButton.click()
      await expect(copyButton).toHaveAttribute('data-state', 'copied')
      await expect.poll(async () => page.evaluate(() => navigator.clipboard.readText())).toBe('')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('auto-completes backtick fences and removes an empty block on Backspace', async () => {
    const vaultRoot = await createFixtureVault('')
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      const editor = page.getByTestId('note-block-editor')
      const outerContent = editor.locator('.cm-content').first()
      await outerContent.click()
      await page.keyboard.type('```')

      await expect.poll(async () => (await getCurrentNoteSnapshot(page)).content).toBe('```\n\n```')
      await expect(editor.getByTestId('note-live-code-block')).toHaveCount(0)
      await expect(editor.locator('.cm-line')).toHaveCount(3)
      await expect(editor.locator('.cm-line').nth(0)).toHaveText('```')
      await expect(editor.locator('.cm-line').nth(1)).toHaveText('')
      await expect(editor.locator('.cm-line').nth(2)).toHaveText('```')

      await page.keyboard.press('Backspace')
      await expect(editor.getByTestId('note-live-code-block')).toHaveCount(0)
      await expect.poll(async () => (await getCurrentNoteSnapshot(page)).content).toBe('')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('fits long fenced code blocks to the row and scrolls their preview', async () => {
    const longCodeLine = `const result = ${'value + '.repeat(40)}value`
    const vaultRoot = await createFixtureVault(
      ['Before', '', '```ts', longCodeLine, '```', '', 'After'].join('\n')
    )
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      const editor = page.getByTestId('note-block-editor')
      const codeBlock = editor.getByTestId('note-live-code-block')
      await expect(codeBlock).toHaveCount(1)

      const codeBlockGeometry = await editor.evaluate((root) => {
        const pageContent = document.querySelector<HTMLElement>(
          '[data-testid="note-editor-page-content"]'
        )
        const block = root.querySelector<HTMLElement>('[data-testid="note-live-code-block"]')
        const scroller = root.querySelector<HTMLElement>('.note-live-code-block-scroll')
        const content = root.querySelector<HTMLElement>('.note-live-code-block-preview')
        const editorContent = root.querySelector<HTMLElement>('.cm-content')
        const copyButton = root.querySelector<HTMLElement>(
          '[data-testid="note-live-code-copy-button"]'
        )
        if (!pageContent || !block || !scroller || !content || !editorContent || !copyButton)
          throw new Error('Long code block geometry elements were not found')

        const blockBounds = block.getBoundingClientRect()
        const pageBounds = pageContent.getBoundingClientRect()
        const scrollerStyles = getComputedStyle(scroller)
        const contentBounds = content.getBoundingClientRect()
        const copyButtonBounds = copyButton.getBoundingClientRect()

        return {
          blockWidth: blockBounds.width,
          pageWidth: pageBounds.width,
          editorContentWidth: editorContent.getBoundingClientRect().width,
          contentWidth: contentBounds.width,
          clientWidth: scroller.clientWidth,
          scrollWidth: scroller.scrollWidth,
          overflowX: scrollerStyles.overflowX,
          copyButtonLeft: copyButtonBounds.left,
          copyButtonRight: copyButtonBounds.right,
          blockLeft: blockBounds.left,
          blockRight: blockBounds.right
        }
      })

      expect(codeBlockGeometry.blockWidth).toBeCloseTo(codeBlockGeometry.editorContentWidth, 0)
      expect(codeBlockGeometry.blockWidth).toBeLessThanOrEqual(codeBlockGeometry.pageWidth + 1)
      expect(codeBlockGeometry.contentWidth).toBeGreaterThan(codeBlockGeometry.clientWidth)
      expect(codeBlockGeometry.scrollWidth).toBeGreaterThan(codeBlockGeometry.clientWidth)
      expect(codeBlockGeometry.overflowX).toBe('auto')
      expect(codeBlockGeometry.copyButtonLeft).toBeGreaterThanOrEqual(
        codeBlockGeometry.blockLeft - 1
      )
      expect(codeBlockGeometry.copyButtonRight).toBeLessThanOrEqual(
        codeBlockGeometry.blockRight + 1
      )
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('moves into fenced code blocks with the outer editor cursor', async () => {
    const initialContent = ['Before', '', '```ts', 'alpha', 'beta', '```', '', 'After'].join('\n')
    const vaultRoot = await createFixtureVault(initialContent)
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      const editor = page.getByTestId('note-block-editor')
      const codeBlock = editor.getByTestId('note-live-code-block')
      await editor
        .locator('.cm-line')
        .filter({ hasText: 'Before' })
        .click({ position: { x: 8, y: 8 } })
      await page.keyboard.press('End')
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('ArrowDown')

      await expect(codeBlock).toHaveCount(0)
      await expect(editor.locator('.cm-line').filter({ hasText: '```ts' })).toHaveCount(1)

      await page.keyboard.type('x')
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain('```ts\nxalpha\nbeta\n```')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('shows notebook cards in the center browser', async () => {
    const vaultRoot = await createFixtureVault('Alpha note\n')
    await fs.mkdir(path.join(vaultRoot, 'notes', 'archive'), { recursive: true })
    await fs.writeFile(
      path.join(vaultRoot, 'notes', 'archive', 'nested.md'),
      serializeStoredNoteDocument(createStoredNoteDocumentFromText('Nested note\n')),
      'utf-8'
    )
    await fs.mkdir(path.join(vaultRoot, 'notes', 'archive', '2025'), { recursive: true })
    await fs.writeFile(
      path.join(vaultRoot, 'notes', 'archive', '2025', 'january.md'),
      serializeStoredNoteDocument(createStoredNoteDocumentFromText('January note\n')),
      'utf-8'
    )
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await expect(page.getByTestId('notebook-card-browser')).toBeVisible()
      await expect(page.getByTestId('notebook-card:alpha.md')).toBeVisible()
      await expect(page.getByTestId('notebook-card:beta.md')).toBeVisible()
      await expect(page.getByTestId('notebook-card-menu:alpha.md')).toHaveCount(0)
      await page
        .getByTestId('notebook-card:archive')
        .getByRole('button', { name: 'Open folder archive' })
        .click()
      await expect(page.getByTestId('notebook-card:archive/nested.md')).toBeVisible()
      await expect(page.getByTestId('notebook-breadcrumb:root')).toBeVisible()
      await expect(page.getByTestId('notebook-breadcrumb:current:archive')).toBeVisible()
      await page
        .getByTestId('notebook-card:archive/2025')
        .getByRole('button', { name: 'Open folder 2025' })
        .click()
      await expect(page.getByTestId('notebook-card:archive/2025/january.md')).toBeVisible()
      await expect(page.getByTestId('notebook-breadcrumb:ancestor:archive')).toBeVisible()
      await expect(page.getByTestId('notebook-breadcrumb:current:archive/2025')).toBeVisible()
      await page.getByTestId('notebook-breadcrumb:ancestor:archive').click()
      await expect(page.getByTestId('notebook-card:archive/nested.md')).toBeVisible()
      await page.getByTestId('notebook-breadcrumb:root').click()
      await expect(page.getByTestId('notebook-card:archive')).toBeVisible()
      await openNote(page, 'alpha.md')
      await expect(page.getByTestId('note-block-editor')).toBeVisible()
      const noteRootBreadcrumb = page.getByTestId('notebook-breadcrumb:root')
      await expect(noteRootBreadcrumb).toHaveAttribute('type', 'button')
      await expect(noteRootBreadcrumb).toBeEnabled()
      await expect(noteRootBreadcrumb).toHaveCSS('pointer-events', 'auto')
      await expect(noteRootBreadcrumb).toHaveCSS('-webkit-app-region', 'no-drag')
      await noteRootBreadcrumb.click()
      await expect(page.getByTestId('notebook-card-browser')).toBeVisible()
      await expect(page.getByTestId('notebook-card:alpha.md')).toBeVisible()
      await page
        .getByTestId('notebook-card:archive')
        .getByRole('button', { name: 'Open folder archive' })
        .click()
      await page
        .getByTestId('notebook-card:archive/2025')
        .getByRole('button', { name: 'Open folder 2025' })
        .click()
      await page
        .getByTestId('notebook-card:archive/2025/january.md')
        .getByRole('button', { name: 'Open january' })
        .click()
      await expect(page.getByTestId('note-block-editor')).toBeVisible()
      await expect(page.getByTestId('notebook-breadcrumb:ancestor:archive')).toBeVisible()
      await expect(page.getByTestId('notebook-breadcrumb:ancestor:archive/2025')).toBeVisible()
      await page.getByTestId('notebook-breadcrumb:ancestor:archive').click()
      await expect(page.getByTestId('notebook-card:archive/nested.md')).toBeVisible()
      await page.getByTestId('notebook-breadcrumb:root').click()
      await openNote(page, 'alpha.md')
      await openNote(page, 'beta.md')

      page.once('dialog', (dialog) => dialog.accept())
      await page.getByRole('button', { name: 'Delete Note' }).click()

      await expect(page.getByTestId('notebook-card-browser')).toBeVisible()
      await expect(page.getByTestId('notebook-card:alpha.md')).toBeVisible()
      await page
        .getByTestId('notebook-card:alpha.md')
        .getByRole('button', { name: 'Open alpha' })
        .click()
      await expect(page.getByTestId('note-block-editor')).toBeVisible()
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('uses trailing ellipsis for all notebook card labels without fading', async () => {
    const vaultRoot = await createFixtureVault('Alpha note\n')
    const longFolderName = 'A very long folder name that should be truncated'
    const longNoteName = 'A very long notebook filename that should be truncated.md'
    const longDrawingName = 'A very long drawing filename that should be truncated.excalidraw'

    await fs.mkdir(path.join(vaultRoot, 'notes', longFolderName), { recursive: true })
    await fs.writeFile(
      path.join(vaultRoot, 'notes', longNoteName),
      serializeStoredNoteDocument(createStoredNoteDocumentFromText('Long note\n')),
      'utf-8'
    )
    await writeDrawingFixture(vaultRoot, longDrawingName)

    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      const entries = [
        {
          relPath: longFolderName,
          displayName: longFolderName
        },
        {
          relPath: longNoteName,
          displayName: longNoteName.replace(/\.md$/i, '')
        },
        {
          relPath: longDrawingName,
          displayName: longDrawingName.replace(/\.excalidraw$/i, '')
        }
      ]

      for (const entry of entries) {
        const card = page.getByTestId(`notebook-card:${entry.relPath}`)
        await expect(card).toBeVisible()

        const title = page.getByTestId(`notebook-card-title:${entry.relPath}`)
        await expect(title).toHaveAttribute('title', entry.displayName)
        await expect(title).toHaveCSS('-webkit-line-clamp', '2')
        await expect(card.locator('.workspace-text-fade')).toHaveCount(0)
        await expect(card.locator('.workspace-text-ellipsis')).toHaveCount(2)

        const styleState = await title.evaluate((element) => {
          const style = window.getComputedStyle(element)
          return {
            maskImage: style.getPropertyValue('-webkit-mask-image'),
            lineClamp: style.getPropertyValue('-webkit-line-clamp')
          }
        })

        expect(styleState.maskImage).toBe('none')
        expect(styleState.lineClamp).toBe('2')
      }
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('opens context menus from notebook cards and unused browser space', async () => {
    const vaultRoot = await createFixtureVault('Alpha note\n')
    await fs.mkdir(path.join(vaultRoot, 'notes', 'archive'), { recursive: true })
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      const browser = page.getByTestId('notebook-card-browser')
      const content = page.getByTestId('notebook-card-content')
      const alphaCard = page.getByTestId('notebook-card:alpha.md')
      const betaCard = page.getByTestId('notebook-card:beta.md')
      const archiveCard = page.getByTestId('notebook-card:archive')

      await alphaCard.click({ button: 'right' })
      const alphaMenu = page.getByTestId('notebook-card-context-menu:alpha.md')
      await expect(alphaMenu).toBeVisible()
      await expect(alphaMenu.getByRole('menuitem', { name: 'New note', exact: true })).toBeVisible()
      const renameItem = alphaMenu.getByRole('menuitem', { name: 'Rename', exact: true })
      await expect(renameItem).toBeVisible()
      const primaryColor = await page.evaluate(() => {
        const probe = document.createElement('span')
        probe.className = 'text-primary'
        document.body.append(probe)
        const color = getComputedStyle(probe).color
        probe.remove()
        return color
      })
      await expect(renameItem.locator('svg')).toHaveCSS('color', primaryColor)
      await expect(alphaCard.getByRole('button', { name: 'Open alpha' })).toHaveAttribute(
        'aria-pressed',
        'true'
      )
      await page.keyboard.press('Escape')

      await betaCard.click({ button: 'right' })
      await expect(page.getByTestId('notebook-card-context-menu:beta.md')).toBeVisible()
      await expect(betaCard.getByRole('button', { name: 'Open beta' })).toHaveAttribute(
        'aria-pressed',
        'true'
      )
      await expect(alphaCard.getByRole('button', { name: 'Open alpha' })).toHaveAttribute(
        'aria-pressed',
        'false'
      )
      await page.keyboard.press('Escape')

      await archiveCard.click({ button: 'right' })
      const archiveMenu = page.getByTestId('notebook-card-context-menu:archive')
      await expect(archiveMenu).toBeVisible()
      await expect(
        archiveMenu.getByRole('menuitem', { name: 'Export nested notes', exact: true })
      ).toBeVisible()
      await archiveMenu.getByRole('menuitem', { name: 'Export nested notes', exact: true }).hover()
      await expect(page.getByRole('menuitem', { name: 'as PDF', exact: true })).toBeVisible()
      await page.keyboard.press('Escape')
      await page.keyboard.press('Escape')

      const contentBox = await content.boundingBox()
      if (!contentBox) {
        throw new Error('Notebook browser content bounds are unavailable')
      }
      const browserBox = await browser.boundingBox()
      if (!browserBox) {
        throw new Error('Notebook browser bounds are unavailable')
      }
      expect(contentBox.height).toBeGreaterThanOrEqual(browserBox.height - 2)

      await page.mouse.click(
        contentBox.x + Math.max(40, contentBox.width - 40),
        contentBox.y + Math.max(40, contentBox.height - 40),
        { button: 'right' }
      )
      const browserMenu = page.getByTestId('notebook-browser-context-menu')
      await expect(browserMenu).toBeVisible()
      await expect(
        browserMenu.getByRole('menuitem', { name: 'New folder', exact: true })
      ).toBeVisible()
      await page.keyboard.press('Escape')

      await archiveCard.getByRole('button', { name: 'Open folder archive' }).click()
      await expect(browser.getByTestId('notebook-card-empty-state')).toBeVisible()

      const emptyContentBox = await content.boundingBox()
      if (!emptyContentBox) {
        throw new Error('Empty notebook browser content bounds are unavailable')
      }

      await page.mouse.click(emptyContentBox.x + 16, emptyContentBox.y + 16, { button: 'right' })
      await expect(browserMenu).toBeVisible()
      await expect(
        browserMenu.getByRole('menuitem', { name: 'New note', exact: true })
      ).toBeVisible()
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('shows an upright floating preview while dragging a notebook card', async () => {
    const vaultRoot = await createFixtureVault('Alpha note\n')
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      const source = page.getByTestId('notebook-card-browser').getByTestId('notebook-card:alpha.md')
      await expect(source).toBeVisible()

      await page.evaluate(() => {
        const source = document.querySelector<HTMLElement>('[data-testid="notebook-card:alpha.md"]')
        if (!source) {
          throw new Error('Notebook card drag fixture is missing')
        }

        const rect = source.getBoundingClientRect()
        const dataTransfer = new DataTransfer()
        source.dispatchEvent(
          new DragEvent('dragstart', {
            bubbles: true,
            cancelable: true,
            dataTransfer,
            clientX: rect.left + rect.width / 2,
            clientY: rect.top + rect.height / 2
          })
        )
      })

      const floatingPreview = page.locator('[data-floating-drag-preview="true"]')
      await expect(floatingPreview).toBeVisible()
      await expect
        .poll(() =>
          floatingPreview.evaluate((element) => {
            const transform = getComputedStyle(element).transform
            if (transform === 'none') {
              return true
            }
            const matrix = new DOMMatrixReadOnly(transform)
            return Math.abs(matrix.b) <= 0.01 && Math.abs(matrix.c) <= 0.01
          })
        )
        .toBe(true)
      await expect(source).toHaveAttribute('data-dragging', 'true')

      await page.evaluate(() => {
        const source = document.querySelector<HTMLElement>('[data-testid="notebook-card:alpha.md"]')
        source?.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true }))
      })

      await expect(floatingPreview).toHaveCount(0)
      await expect(source).toHaveAttribute('data-dragging', 'false')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('moves a notebook card into a folder by drag and drop', async () => {
    const vaultRoot = await createFixtureVault('Alpha note\n')
    await fs.mkdir(path.join(vaultRoot, 'notes', 'archive'), { recursive: true })
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      const source = page.getByTestId('notebook-card:alpha.md')
      const target = page.getByTestId('notebook-card:archive')
      await expect(source).toBeVisible()
      await expect(target).toBeVisible()

      await page.evaluate(() => {
        const source = document.querySelector<HTMLElement>('[data-testid="notebook-card:alpha.md"]')
        const target = document.querySelector<HTMLElement>('[data-testid="notebook-card:archive"]')
        if (!source || !target) {
          throw new Error('Notebook card folder-drop fixtures are missing')
        }

        const sourceRect = source.getBoundingClientRect()
        const targetRect = target.getBoundingClientRect()
        const dataTransfer = new DataTransfer()
        const clientX = targetRect.left + targetRect.width / 2
        const clientY = targetRect.top + targetRect.height / 2

        source.dispatchEvent(
          new DragEvent('dragstart', {
            bubbles: true,
            cancelable: true,
            dataTransfer,
            clientX: sourceRect.left + sourceRect.width / 2,
            clientY: sourceRect.top + sourceRect.height / 2
          })
        )
        target.dispatchEvent(
          new DragEvent('dragover', {
            bubbles: true,
            cancelable: true,
            dataTransfer,
            clientX,
            clientY
          })
        )
        target.dispatchEvent(
          new DragEvent('drop', {
            bubbles: true,
            cancelable: true,
            dataTransfer,
            clientX,
            clientY
          })
        )
        source.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true }))
      })

      await expect
        .poll(async () => {
          try {
            await fs.access(path.join(vaultRoot, 'notebooks', 'archive', 'alpha.md'))
            return true
          } catch {
            return false
          }
        })
        .toBe(true)
      await expect
        .poll(async () => {
          try {
            await fs.access(path.join(vaultRoot, 'notebooks', 'alpha.md'))
            return true
          } catch {
            return false
          }
        })
        .toBe(false)
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('moves a notebook card with a native pointer drag', async () => {
    const vaultRoot = await createFixtureVault('Alpha note\n')
    await fs.mkdir(path.join(vaultRoot, 'notes', 'archive'), { recursive: true })
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      const source = page.getByTestId('notebook-card:alpha.md')
      const target = page.getByTestId('notebook-card:archive')
      await expect(source).toBeVisible()
      await expect(target).toBeVisible()

      await source.dragTo(target, { steps: 20 })

      await expect
        .poll(async () => {
          try {
            await fs.access(path.join(vaultRoot, 'notebooks', 'archive', 'alpha.md'))
            return true
          } catch {
            return false
          }
        })
        .toBe(true)
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('moves a notebook folder with a native pointer drag', async () => {
    const vaultRoot = await createFixtureVault('Alpha note\n')
    await fs.mkdir(path.join(vaultRoot, 'notes', 'source'), { recursive: true })
    await fs.writeFile(
      path.join(vaultRoot, 'notes', 'source', 'nested.md'),
      serializeStoredNoteDocument(createStoredNoteDocumentFromText('Nested note\n')),
      'utf-8'
    )
    await fs.mkdir(path.join(vaultRoot, 'notes', 'target'), { recursive: true })
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      const source = page.getByTestId('notebook-card:source')
      const target = page.getByTestId('notebook-card:target')
      await expect(source).toBeVisible()
      await expect(target).toBeVisible()

      await source.dragTo(target, { steps: 20 })

      await expect
        .poll(async () => {
          try {
            await fs.access(path.join(vaultRoot, 'notebooks', 'target', 'source', 'nested.md'))
            return true
          } catch {
            return false
          }
        })
        .toBe(true)
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('moves a file with a native pointer drag in the right-panel file tree', async () => {
    const vaultRoot = await createFixtureVault('Alpha note\n')
    await fs.mkdir(path.join(vaultRoot, 'notes', 'archive'), { recursive: true })
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      const source = page.getByTestId('note-tree-row:alpha.md')
      const target = page.getByTestId('note-tree-row:archive')
      await expect(source).toBeVisible()
      await expect(target).toBeVisible()

      await source.dragTo(target, { steps: 20 })

      await expect(page.getByTestId('note-tree-row:archive/alpha.md')).toBeVisible({
        timeout: 20_000
      })
      await expect
        .poll(async () => {
          try {
            await fs.access(path.join(vaultRoot, 'notebooks', 'archive', 'alpha.md'))
            return true
          } catch {
            return false
          }
        })
        .toBe(true)
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('moves a folder with a native pointer drag in the right-panel file tree', async () => {
    const vaultRoot = await createFixtureVault('Alpha note\n')
    await fs.mkdir(path.join(vaultRoot, 'notes', 'source'), { recursive: true })
    await fs.writeFile(
      path.join(vaultRoot, 'notes', 'source', 'nested.md'),
      serializeStoredNoteDocument(createStoredNoteDocumentFromText('Nested note\n')),
      'utf-8'
    )
    await fs.mkdir(path.join(vaultRoot, 'notes', 'archive'), { recursive: true })
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      const source = page.getByTestId('note-tree-row:source')
      const target = page.getByTestId('note-tree-row:archive')
      await expect(source).toBeVisible()
      await expect(target).toBeVisible()

      await source.dragTo(target, { steps: 20 })

      await expect(page.getByTestId('note-tree-row:archive/source')).toBeVisible({
        timeout: 20_000
      })
      await expect
        .poll(async () => {
          try {
            await fs.access(path.join(vaultRoot, 'notebooks', 'archive', 'source', 'nested.md'))
            return true
          } catch {
            return false
          }
        })
        .toBe(true)
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('shows surfaced previews and highlights valid right-panel folder drops', async () => {
    const vaultRoot = await createFixtureVault('Alpha note\n')
    await fs.mkdir(path.join(vaultRoot, 'notes', 'source'), { recursive: true })
    await fs.writeFile(
      path.join(vaultRoot, 'notes', 'source', 'nested.md'),
      serializeStoredNoteDocument(createStoredNoteDocumentFromText('Nested note\n')),
      'utf-8'
    )
    await fs.mkdir(path.join(vaultRoot, 'notes', 'archive'), { recursive: true })
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      const target = page.getByTestId('note-tree-row:archive')
      const preview = page.getByTestId('note-tree-drag-preview')
      await expect(target).toBeVisible()

      await startNoteTreeDrag(page, 'alpha.md', 'archive')

      await expect(preview).toBeVisible({ timeout: 10_000 })
      await expect(preview).toHaveAttribute('data-drag-preview-variant', 'surface')
      await expect
        .poll(() => preview.evaluate((element) => getComputedStyle(element).backgroundColor))
        .not.toMatch(/transparent|rgba\(0, 0, 0, 0\)/)
      await expect(target).toHaveAttribute('data-drag-over', 'true')

      await endNoteTreeDrag(page, 'alpha.md')
      await expect(preview).toHaveCount(0)
      await expect(target).toHaveAttribute('data-drag-over', 'false')

      await startNoteTreeDrag(page, 'source', 'archive')

      await expect(preview).toBeVisible({ timeout: 10_000 })
      await expect(preview).toContainText('source')
      await expect(target).toHaveAttribute('data-drag-over', 'true')
      await endNoteTreeDrag(page, 'source')
      await expect(preview).toHaveCount(0)
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('highlights a folder during native pointer file and folder drags', async () => {
    const vaultRoot = await createFixtureVault('Alpha note\n')
    await fs.mkdir(path.join(vaultRoot, 'notes', 'source'), { recursive: true })
    await fs.writeFile(
      path.join(vaultRoot, 'notes', 'source', 'nested.md'),
      serializeStoredNoteDocument(createStoredNoteDocumentFromText('Nested note\n')),
      'utf-8'
    )
    await fs.mkdir(path.join(vaultRoot, 'notes', 'archive'), { recursive: true })
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      const target = page.getByTestId('note-tree-row:archive')
      await expect(target).toBeVisible()

      const initialBackground = await target.evaluate(
        (element) => getComputedStyle(element).backgroundColor
      )
      await startNoteTreePointerDrag(page, 'alpha.md', 'archive')
      await expect(target).toHaveAttribute('data-drag-over', 'true', { timeout: 10_000 })
      await expect
        .poll(() => target.evaluate((element) => getComputedStyle(element).backgroundColor))
        .not.toBe(initialBackground)
      const dropBackgroundChannels = await target.evaluate((element) => {
        const channels = getComputedStyle(element).backgroundColor.match(/\d+(?:\.\d+)?/g) ?? []
        return channels.slice(0, 3).map(Number)
      })
      expect(dropBackgroundChannels).toHaveLength(3)
      expect(new Set(dropBackgroundChannels).size).toBe(1)
      await page.mouse.up()

      await expect(page.getByTestId('note-tree-row:archive/alpha.md')).toBeVisible({
        timeout: 20_000
      })

      await expect(page.getByTestId('note-tree-row:source')).toBeVisible()
      await startNoteTreePointerDrag(page, 'source', 'archive')
      await expect(target).toHaveAttribute('data-drag-over', 'true', { timeout: 10_000 })
      await page.mouse.up()
      await expect(target).toHaveAttribute('data-drag-over', 'false', { timeout: 10_000 })
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('keeps a 400-row file tree drag within the frame budget', async () => {
    const vaultRoot = await createFixtureVault('Alpha note\n')
    await fs.mkdir(path.join(vaultRoot, 'notes', 'archive'), { recursive: true })
    await Promise.all(
      Array.from({ length: 398 }, (_, index) =>
        fs.writeFile(
          path.join(vaultRoot, 'notes', `note-${String(index + 1).padStart(3, '0')}.md`),
          serializeStoredNoteDocument(createStoredNoteDocumentFromText(`Note ${index + 1}\n`)),
          'utf-8'
        )
      )
    )
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      const source = page.getByTestId('note-tree-row:alpha.md')
      const target = page.getByTestId('note-tree-row:archive')
      await expect(source).toBeVisible()
      await expect(target).toBeVisible()

      await page.evaluate(() => {
        const treeRoot = document.querySelector<HTMLElement>('[data-testid="notes-tree-view"]')
        if (!treeRoot) {
          throw new Error('Note tree root is not mounted')
        }

        let isActive = false
        let frameId: number | null = null
        let lastFrameTime: number | null = null
        let frameGaps: number[] = []
        let longTaskCount = 0
        let childListMutationCount = 0
        const mutationRowIds = new Set<string>()

        const collectMutations = (records: MutationRecord[]): void => {
          for (const record of records) {
            if (record.type !== 'childList') {
              continue
            }

            childListMutationCount += 1
            const target = record.target
            if (!(target instanceof Element)) {
              continue
            }

            const row = target.closest<HTMLElement>('[data-testid^="note-tree-row:"]')
            if (row?.dataset.testid) {
              mutationRowIds.add(row.dataset.testid)
            }
          }
        }

        const mutationObserver = new MutationObserver((records) => {
          if (isActive) {
            collectMutations(records)
          }
        })
        mutationObserver.observe(treeRoot, { childList: true, subtree: true })

        const longTaskObserver =
          typeof PerformanceObserver === 'undefined'
            ? null
            : new PerformanceObserver((list) => {
                if (isActive) {
                  longTaskCount += list.getEntries().length
                }
              })
        try {
          longTaskObserver?.observe({ type: 'longtask' })
        } catch {
          longTaskObserver?.disconnect()
        }

        const sampleFrame = (time: number): void => {
          if (!isActive) {
            return
          }

          if (lastFrameTime !== null) {
            frameGaps.push(time - lastFrameTime)
          }
          lastFrameTime = time
          frameId = window.requestAnimationFrame(sampleFrame)
        }

        const profile = {
          start: (): void => {
            mutationObserver.takeRecords()
            isActive = true
            frameGaps = []
            lastFrameTime = null
            longTaskCount = 0
            childListMutationCount = 0
            mutationRowIds.clear()
            frameId = window.requestAnimationFrame(sampleFrame)
          },
          stop: async (): Promise<void> => {
            await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()))
            isActive = false
            if (frameId !== null) {
              window.cancelAnimationFrame(frameId)
              frameId = null
            }
            collectMutations(mutationObserver.takeRecords())
            longTaskObserver?.disconnect()
          },
          read: (): {
            rowCount: number
            frameCount: number
            averageFrameGap: number
            longTaskCount: number
            childListMutationCount: number
            mutationRowIds: string[]
          } => ({
            rowCount: treeRoot.querySelectorAll('[data-testid^="note-tree-row:"]').length,
            frameCount: frameGaps.length,
            averageFrameGap:
              frameGaps.length > 0
                ? frameGaps.reduce((total, gap) => total + gap, 0) / frameGaps.length
                : Number.POSITIVE_INFINITY,
            longTaskCount,
            childListMutationCount,
            mutationRowIds: [...mutationRowIds]
          })
        }

        Object.defineProperty(window, '__XINGULARITY_NOTE_TREE_PROFILE__', {
          configurable: true,
          value: profile
        })
      })

      await page.waitForTimeout(250)
      await page.evaluate(() => {
        const profile = (
          window as typeof window & {
            __XINGULARITY_NOTE_TREE_PROFILE__?: { start: () => void }
          }
        ).__XINGULARITY_NOTE_TREE_PROFILE__
        profile?.start()
      })

      await source.dragTo(target, { steps: 120 })

      await page.evaluate(async () => {
        const profile = (
          window as typeof window & {
            __XINGULARITY_NOTE_TREE_PROFILE__?: {
              stop: () => Promise<void>
              read: () => unknown
            }
          }
        ).__XINGULARITY_NOTE_TREE_PROFILE__
        await profile?.stop()
      })
      const metrics = await page.evaluate(() => {
        const profile = (
          window as typeof window & {
            __XINGULARITY_NOTE_TREE_PROFILE__?: { read: () => unknown }
          }
        ).__XINGULARITY_NOTE_TREE_PROFILE__
        return profile?.read() as {
          rowCount: number
          frameCount: number
          averageFrameGap: number
          longTaskCount: number
          childListMutationCount: number
          mutationRowIds: string[]
        }
      })

      expect(metrics.rowCount).toBeGreaterThanOrEqual(400)
      expect(metrics.frameCount).toBeGreaterThan(10)
      expect(metrics.averageFrameGap).toBeLessThanOrEqual(22)
      expect(metrics.longTaskCount).toBe(0)
      expect(metrics.childListMutationCount).toBeLessThanOrEqual(100)
      expect(metrics.mutationRowIds.length).toBeLessThanOrEqual(2)
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('opens the note export dialog and selects PDF', async () => {
    const vaultRoot = await createFixtureVault('Export me\n')
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')
      await expect(page.getByTestId('note-block-editor')).toBeVisible()
      await page.getByTestId('workspace-page-context-menu-trigger').click()
      await expect(page.getByTestId('workspace-page-context-menu')).toBeVisible()
      await page.getByTestId('workspace-page-context-menu-item:export-note').click()
      const dialog = page.getByTestId('note-export-dialog')
      await expect(dialog).toBeVisible()
      await expect(
        page.getByTestId('note-export-format:markdown').locator('input[type="radio"]')
      ).toBeChecked()

      await page.getByTestId('note-export-format:pdf').click()
      await expect(
        page.getByTestId('note-export-format:pdf').locator('input[type="radio"]')
      ).toBeChecked()
      await expect(
        dialog.getByRole('button', { name: 'Close export dialog', exact: true })
      ).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Export PDF' })).toBeVisible()
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('does not render duplicate editor content while opening a note', async () => {
    const uniqueContent = 'Unique opening content\nSecond line\n'
    const vaultRoot = await createFixtureVault(uniqueContent)
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      const treeRow = page.getByTestId('note-tree-row:alpha.md')
      await expect(treeRow).toBeVisible({ timeout: 20_000 })
      await treeRow.click()
      await expect(page.getByTestId('note-block-editor')).toBeVisible({ timeout: 20_000 })

      const samples = await sampleEditorInstanceCounts(page, 1200)
      const maxEditorCount = Math.max(...samples.map((sample) => sample.proseMirrorCount))
      const duplicatedSample = samples.find(
        (sample) => sample.text.split('Unique opening content').length - 1 > 1
      )

      expect(maxEditorCount).toBeLessThanOrEqual(1)
      expect(duplicatedSample).toBeUndefined()
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain('Unique opening content')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('keeps large raw notes scrollable and flushes the latest edit', async () => {
    const largeContent = Array.from(
      { length: 5000 },
      (_, index) => `## Section ${index}\nThis is a long raw markdown line for profiling.`
    ).join('\n')
    const vaultRoot = await createFixtureVault(largeContent)
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')
      await page.getByTestId('note-editor-mode-tab:raw').click()

      const rawSurface = page.getByTestId('note-raw-editor-surface')
      const rawEditor = page.getByTestId('note-raw-editor')
      await expect(rawSurface).toBeVisible()
      await expect(rawSurface).toHaveAttribute('data-note-raw-scroll', 'bounded')
      await expect
        .poll(() =>
          rawEditor.evaluate((element) => {
            const textarea = element as HTMLTextAreaElement
            return {
              scrollable: textarea.scrollHeight > textarea.clientHeight,
              overflowY: window.getComputedStyle(textarea).overflowY
            }
          })
        )
        .toMatchObject({ scrollable: true, overflowY: 'auto' })

      await rawEditor.click()
      await rawEditor.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End')
      await page.keyboard.type('\nraw latency marker')

      await page.getByTestId('note-editor-mode-tab:preview').click()
      await expect(
        page.locator('[data-testid="note-block-editor"] .ProseMirror').first()
      ).toContainText('raw latency marker', { timeout: 15_000 })
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain('raw latency marker')

      await page.getByTestId('sidebar-page:projects').click()
      await expect(page.getByTestId('sidebar-page:projects')).toHaveAttribute('data-active', 'true')
      await expect
        .poll(() => readNoteFromDisk(page, 'alpha.md'), { timeout: 15_000 })
        .toContain('raw latency marker')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('does not mirror preview edits into the hidden raw textarea', async () => {
    const largeContent = Array.from(
      { length: 5000 },
      (_, index) => `## Section ${index}\nThis is a long preview markdown line for profiling.`
    ).join('\n')
    const vaultRoot = await createFixtureVault(largeContent)
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')
      const editor = page.locator('[data-testid="note-block-editor"] [contenteditable="true"]')
      await editor.click()
      await editor.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End')

      await page.evaluate(() => {
        const descriptor = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')
        if (!descriptor?.get || !descriptor.set) {
          throw new Error('Could not instrument textarea value writes')
        }

        const target = window as Window & {
          __XINGULARITY_RAW_VALUE_AUDIT__?: {
            descriptor: PropertyDescriptor
            writes: number
          }
        }
        target.__XINGULARITY_RAW_VALUE_AUDIT__ = { descriptor, writes: 0 }

        Object.defineProperty(HTMLTextAreaElement.prototype, 'value', {
          configurable: descriptor.configurable,
          enumerable: descriptor.enumerable,
          get: descriptor.get,
          set(value: string) {
            if (this.matches('[data-note-raw-editor="true"]')) {
              target.__XINGULARITY_RAW_VALUE_AUDIT__!.writes += 1
            }
            descriptor.set!.call(this, value)
          }
        })
      })

      await page.keyboard.type('\npreview latency marker')
      await page.waitForTimeout(350)

      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain('preview latency marker')

      const rawValueWrites = await page.evaluate(() => {
        const target = window as Window & {
          __XINGULARITY_RAW_VALUE_AUDIT__?: {
            descriptor: PropertyDescriptor
            writes: number
          }
        }
        const audit = target.__XINGULARITY_RAW_VALUE_AUDIT__
        if (!audit) {
          throw new Error('Textarea value audit was not installed')
        }

        Object.defineProperty(HTMLTextAreaElement.prototype, 'value', audit.descriptor)
        delete target.__XINGULARITY_RAW_VALUE_AUDIT__
        return audit.writes
      })

      expect(rawValueWrites).toBe(0)
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('keeps large preview typing within the editor frame budget', async () => {
    const largeContent = Array.from(
      { length: 5000 },
      (_, index) => `## Section ${index}\nThis is a long preview markdown line for profiling.`
    ).join('\n')
    const vaultRoot = await createFixtureVault(largeContent)
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')
      const editor = page.locator('[data-testid="note-block-editor"] [contenteditable="true"]')
      await editor.click()
      await editor.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End')
      await page.waitForTimeout(3000)

      await page.evaluate(() => {
        const target = window as Window & {
          __XINGULARITY_FRAME_AUDIT__?: {
            frameGaps: number[]
            frameTimes: number[]
            longTasks: Array<{ startTime: number; duration: number }>
            observer: PerformanceObserver
            frameId: number
            previousFrame: number | null
            startedAt: number | null
          }
        }
        const frameGaps: number[] = []
        const frameTimes: number[] = []
        const longTasks: Array<{ startTime: number; duration: number }> = []
        const observer = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            longTasks.push({ startTime: entry.startTime, duration: entry.duration })
          }
        })
        observer.observe({ type: 'longtask' })

        const audit = {
          frameGaps,
          frameTimes,
          longTasks,
          observer,
          frameId: 0,
          previousFrame: null,
          startedAt: null
        }
        const sampleFrame = (timestamp: number): void => {
          if (audit.startedAt !== null && audit.previousFrame !== null) {
            audit.frameGaps.push(timestamp - audit.previousFrame)
          }
          if (audit.startedAt !== null) {
            audit.frameTimes.push(timestamp)
          }
          audit.previousFrame = timestamp
          audit.frameId = window.requestAnimationFrame(sampleFrame)
        }
        audit.frameId = window.requestAnimationFrame(sampleFrame)
        target.__XINGULARITY_FRAME_AUDIT__ = audit
      })

      await page.evaluate(() => {
        const target = window as Window & {
          __XINGULARITY_FRAME_AUDIT__?: {
            startedAt: number | null
          }
        }
        const audit = target.__XINGULARITY_FRAME_AUDIT__
        if (!audit) {
          throw new Error('Editor performance audit was not installed')
        }
        audit.startedAt = performance.now()
        audit.previousFrame = null
      })
      await page.keyboard.type('\npreview performance marker')
      await page.waitForTimeout(500)

      const metrics = await page.evaluate(() => {
        const target = window as Window & {
          __XINGULARITY_FRAME_AUDIT__?: {
            frameGaps: number[]
            frameTimes: number[]
            longTasks: Array<{ startTime: number; duration: number }>
            observer: PerformanceObserver
            frameId: number
            previousFrame: number | null
            startedAt: number | null
          }
        }
        const audit = target.__XINGULARITY_FRAME_AUDIT__
        if (!audit) {
          throw new Error('Editor performance audit was not installed')
        }

        window.cancelAnimationFrame(audit.frameId)
        audit.observer.disconnect()
        const startedAt = audit.startedAt ?? performance.now()
        const relevantLongTasks = audit.longTasks.filter((task) => task.startTime >= startedAt)
        const frameGapDetails = audit.frameGaps
          .map((gap, index) => ({
            gap,
            timestamp: audit.frameTimes[index + 1] ?? null
          }))
          .sort((left, right) => right.gap - left.gap)
        return {
          maxFrameGap: Math.max(0, ...audit.frameGaps),
          maxLongTask: Math.max(0, ...relevantLongTasks.map((task) => task.duration)),
          frameSamples: audit.frameTimes.length,
          longTaskSamples: relevantLongTasks.length,
          worstFrameGaps: frameGapDetails.slice(0, 5),
          relevantLongTasks: relevantLongTasks.slice(-10)
        }
      })

      console.log(`Large preview typing metrics: ${JSON.stringify(metrics)}`)
      expect(metrics.frameSamples).toBeGreaterThan(10)
      expect(metrics.maxFrameGap).toBeLessThan(200)
      expect(metrics.maxLongTask).toBeLessThan(200)
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('keeps preview tables separate from the raw markdown editor', async () => {
    const vaultRoot = await createFixtureVault(
      '| Header one | Header two |\n| --- | --- |\n| Cell one | Cell two |'
    )
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')
      const previewRoot = page.getByTestId('note-milkdown-root')
      const rawSurface = page.getByTestId('note-raw-editor-surface')
      const rawEditor = page.getByTestId('note-raw-editor')
      const previewTable = page
        .locator('[data-testid="note-block-editor"] .milkdown-table-block')
        .first()

      await expect(previewRoot).toBeVisible()
      await expect(previewTable).toBeVisible()
      await expect(rawSurface).toBeHidden()

      await page.getByTestId('note-editor-mode-tab:raw').click()
      await expect(rawSurface).toBeVisible()
      await expect(rawSurface).toHaveCSS('padding-bottom', '0px')
      await expect(rawEditor).toHaveCSS('line-height', '24px')
      await expect(previewRoot).toBeHidden()

      await page.getByTestId('note-editor-mode-tab:preview').click()
      await expect(previewRoot).toBeVisible()
      await expect(previewTable).toBeVisible()
      await expect(rawSurface).toBeHidden()
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('continues and exits Markdown bullets in raw mode', async () => {
    const vaultRoot = await createFixtureVault('- first item')
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')
      await page.getByTestId('note-editor-mode-tab:raw').click()

      const rawEditor = page.getByTestId('note-raw-editor')
      await expect(rawEditor).toBeVisible()
      await rawEditor.click()
      await rawEditor.press('End')
      await rawEditor.press('Enter')
      await expect(rawEditor).toHaveValue('- first item\n- ')

      await rawEditor.press('Enter')
      await expect(rawEditor).toHaveValue('- first item\n')
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toBe('- first item\n')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('continues and exits Markdown bullets in preview mode', async () => {
    const vaultRoot = await createFixtureVault('- first item')
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      const editor = page
        .locator('[data-testid="note-block-editor"] [contenteditable="true"]')
        .first()
      await editor.click()
      await editor.press('End')
      await editor.press('Enter')

      const editable = page.locator('[data-testid="note-block-editor"] [contenteditable="true"]')
      const bulletList = editable.locator('ul').first()
      await expect(bulletList.locator('li')).toHaveCount(2)
      await expect(bulletList.locator('li').first()).toContainText('first item')

      await editor.press('Enter')

      await expect(bulletList.locator('li')).toHaveCount(1)
      await expect(editable.locator('ul + p')).toHaveCount(1)
      await expect
        .poll(
          async () => getPersistedVisibleBlocks(await readNoteDocumentFromDisk(page, 'alpha.md')),
          {
            timeout: 15_000
          }
        )
        .toEqual([{ type: 'bulletListItem', text: 'first item' }])
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('isolates notebook state across workspace tabs', async () => {
    const vaultRoot = await createFixtureVault('Alpha note\n')
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await expect
        .poll(async () =>
          page.evaluate(() => {
            const tab = document.querySelector<HTMLElement>(
              '[data-toggle-group-indicator-target="true"][data-active="true"]'
            )
            const indicator = document.querySelector<HTMLElement>(
              '[data-toggle-group-indicator="true"]'
            )

            if (!tab || !indicator) {
              return null
            }

            return {
              tabRadius: window.getComputedStyle(tab).borderRadius,
              indicatorRadius: window.getComputedStyle(indicator).borderRadius,
              tabOverflow: window.getComputedStyle(tab).overflow
            }
          })
        )
        .toEqual({
          tabRadius: '8px',
          indicatorRadius: '8px',
          tabOverflow: 'hidden'
        })

      const readTabAffordanceState = async (): Promise<{
        closeOpacity: string
        shortcutOpacity: string
        hasMaskImage: boolean
      }> =>
        page.evaluate(() => {
          const close = document.querySelector<HTMLElement>(
            '[data-testid="workspace-tab-close:workspace-tab-1"]'
          )
          const shortcut = document.querySelector<HTMLElement>(
            '[data-testid="workspace-tab-shortcut:workspace-tab-1"]'
          )
          const label = document.querySelector<HTMLElement>(
            '[data-testid="workspace-tab-label:workspace-tab-1"]'
          )
          if (!close || !shortcut || !label) {
            throw new Error('Expected workspace tab affordances')
          }
          const labelStyles = window.getComputedStyle(label)
          return {
            closeOpacity: window.getComputedStyle(close).opacity,
            shortcutOpacity: window.getComputedStyle(shortcut).opacity,
            hasMaskImage: labelStyles.maskImage !== 'none' || labelStyles.webkitMaskImage !== 'none'
          }
        })

      await expect.poll(readTabAffordanceState).toEqual({
        closeOpacity: '0',
        shortcutOpacity: '0',
        hasMaskImage: true
      })
      await page.getByTestId('workspace-tab:workspace-tab-1').focus()
      await expect.poll(readTabAffordanceState).toEqual({
        closeOpacity: '1',
        shortcutOpacity: '1',
        hasMaskImage: true
      })

      await openNote(page, 'alpha.md')
      await replaceEditorContent(page, ['Tab one draft'])

      await page.getByTestId('workspace-tab-add').click()
      await expect(page.getByTestId('workspace-tab:workspace-tab-2')).toBeVisible()
      await expect
        .poll(async () => getCurrentNoteSnapshot(page), { timeout: 15_000 })
        .toMatchObject({ path: null, content: '' })

      await openNote(page, 'beta.md')
      await replaceEditorContent(page, ['Tab two draft'])

      await page.getByTestId('workspace-tab:workspace-tab-1').click()
      await expect
        .poll(async () => getCurrentNoteSnapshot(page), { timeout: 15_000 })
        .toMatchObject({ path: 'alpha.md', content: expect.stringContaining('Tab one draft') })
      const firstTab = page.getByTestId('workspace-tab:workspace-tab-1')
      await expect(firstTab).toContainText('alpha')
      await expect(firstTab).not.toContainText('Notebooks')

      await page.getByTestId('workspace-tab:workspace-tab-2').click()
      await expect
        .poll(async () => getCurrentNoteSnapshot(page), { timeout: 15_000 })
        .toMatchObject({ path: 'beta.md', content: expect.stringContaining('Tab two draft') })
      const secondTab = page.getByTestId('workspace-tab:workspace-tab-2')
      await expect(secondTab).toContainText('beta')
      await expect(secondTab).not.toContainText('Notebooks')

      await openNote(page, 'alpha.md')
      await replaceEditorContent(page, ['Duplicate note draft'])

      await page.getByTestId('workspace-tab:workspace-tab-1').click()
      await expect
        .poll(async () => getCurrentNoteSnapshot(page), { timeout: 15_000 })
        .toMatchObject({ path: 'alpha.md', content: expect.stringContaining('Tab one draft') })

      await page.getByTestId('workspace-tab:workspace-tab-2').click()
      await expect
        .poll(async () => getCurrentNoteSnapshot(page), { timeout: 15_000 })
        .toMatchObject({
          path: 'alpha.md',
          content: expect.stringContaining('Duplicate note draft')
        })
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('switches workspace tabs from the full tab card surface', async () => {
    const vaultRoot = await createFixtureVault('Alpha note\n')
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await page.getByTestId('workspace-tab-add').click()
      const firstTabCard = page.getByTestId('workspace-tab-card:workspace-tab-1')
      const secondTab = page.getByTestId('workspace-tab:workspace-tab-2')
      await expect(firstTabCard).toBeVisible()
      await expect(secondTab).toHaveAttribute('aria-selected', 'true')

      await firstTabCard.click({ position: { x: 156, y: 16 } })

      await expect(page.getByTestId('workspace-tab:workspace-tab-1')).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await expect(secondTab).toHaveAttribute('aria-selected', 'false')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('opens note targets in fresh tabs with modified or middle click', async () => {
    const vaultRoot = await createFixtureVault('Alpha note\n', [], 'Beta note\n')
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      const modifier = process.platform === 'darwin' ? 'Meta' : 'Control'
      await page.getByTestId('note-tree-row:alpha.md').click({ modifiers: [modifier] })

      const secondTab = page.getByTestId('workspace-tab:workspace-tab-2')
      await expect(secondTab).toBeVisible()
      await expect(secondTab).toHaveAttribute('aria-selected', 'false')
      await expect(page.getByTestId('workspace-tab:workspace-tab-1')).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).path, { timeout: 15_000 })
        .toBe(null)

      await secondTab.click()
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).path, { timeout: 15_000 })
        .toBe('alpha.md')

      await page.getByTestId('workspace-tab:workspace-tab-1').click()
      await page.getByTestId('note-tree-row:beta.md').click({ button: 'middle' })

      const thirdTab = page.getByTestId('workspace-tab:workspace-tab-3')
      await expect(thirdTab).toBeVisible()
      await expect(thirdTab).toHaveAttribute('aria-selected', 'false')
      await expect(page.getByTestId('workspace-tab:workspace-tab-1')).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).path, { timeout: 15_000 })
        .toBe(null)

      await thirdTab.click()
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).path, { timeout: 15_000 })
        .toBe('beta.md')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('restores note scroll positions independently per workspace tab and note', async () => {
    const filler = Array.from({ length: 80 }, (_, index) => `Paragraph ${index + 1}`).join('\n\n')
    const vaultRoot = await createFixtureVault(`# Alpha\n\n${filler}`, [], `# Beta\n\n${filler}`)
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')
      await expect(page.getByTestId('note-block-editor')).toBeVisible({ timeout: 20_000 })

      await setNoteScrollTop(page, 260)
      await expect.poll(() => getNoteScrollTop(page), { timeout: 15_000 }).toBe(260)

      await page.getByTestId('workspace-tab-add').click()
      const secondTab = page.getByTestId('workspace-tab:workspace-tab-2')
      await expect(secondTab).toBeVisible()
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).path, { timeout: 15_000 })
        .toBe('alpha.md')
      await expect.poll(() => getNoteScrollTop(page), { timeout: 15_000 }).toBe(0)

      await setNoteScrollTop(page, 520)
      await expect.poll(() => getNoteScrollTop(page), { timeout: 15_000 }).toBe(520)

      await page.getByTestId('workspace-tab:workspace-tab-1').click()
      await expect.poll(() => getNoteScrollTop(page), { timeout: 15_000 }).toBe(260)

      await openNote(page, 'beta.md')
      await expect.poll(() => getNoteScrollTop(page), { timeout: 15_000 }).toBe(0)
      await setNoteScrollTop(page, 180)
      await expect.poll(() => getNoteScrollTop(page), { timeout: 15_000 }).toBe(180)

      await openNote(page, 'alpha.md')
      await expect.poll(() => getNoteScrollTop(page), { timeout: 15_000 }).toBe(260)

      await page.getByTestId('sidebar-page:projects').click()
      await expect(page.getByTestId('sidebar-page:projects')).toHaveAttribute('data-active', 'true')
      await page.getByTestId('sidebar-page:notes').click()
      await openNote(page, 'alpha.md')
      await expect.poll(() => getNoteScrollTop(page), { timeout: 15_000 }).toBe(260)

      await secondTab.click()
      await expect.poll(() => getNoteScrollTop(page), { timeout: 15_000 }).toBe(520)
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('closes workspace tabs with middle click', async () => {
    const vaultRoot = await createFixtureVault('Alpha note\n')
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      const firstTab = page.getByTestId('workspace-tab:workspace-tab-1')
      await expect(firstTab).toBeVisible()

      await page.getByTestId('workspace-tab-add').click()
      const secondTab = page.getByTestId('workspace-tab:workspace-tab-2')
      await expect(secondTab).toBeVisible()
      await expect(secondTab).toHaveAttribute('aria-selected', 'true')

      await firstTab.click({ button: 'middle' })
      await expect(firstTab).toHaveCount(0)
      await expect(secondTab).toHaveAttribute('aria-selected', 'true')

      await secondTab.click({ button: 'middle' })
      await expect(secondTab).toHaveCount(0)
      const replacementTab = page.getByTestId('workspace-tab:workspace-tab-3')
      await expect(replacementTab).toBeVisible()
      await expect(replacementTab).toHaveAttribute('aria-selected', 'true')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('converts typed ASCII arrows into connected arrow characters', async () => {
    const vaultRoot = await createFixtureVault('')
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')
      await replaceEditorContent(page, ['Flow -> <- => <= <-> <=> != >= === !=='])

      await expect
        .poll(() => getVisibleNoteBlocks(page), { timeout: 15_000 })
        .toEqual([{ type: 'paragraph', text: 'Flow → ← ⇒ ⇐ ↔ ⇔ ≠ ≥ ≡ ≢' }])

      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain('Flow → ← ⇒ ⇐ ↔ ⇔ ≠ ≥ ≡ ≢')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('saves the current note when switching to another page after waiting', async () => {
    const vaultRoot = await createFixtureVault('')
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')
      await replaceEditorContent(page, ['Switch page save'])
      await page.keyboard.type(' latest')
      await page.waitForTimeout(2200)

      await page.getByTestId('sidebar-page:projects').click()
      await expect(page.getByTestId('sidebar-page:projects')).toHaveAttribute('data-active', 'true')

      await expect
        .poll(() => getLastPageLeaveSaveDebug(page), { timeout: 15_000 })
        .toMatchObject({
          requestedPage: 'projects',
          notePath: 'alpha.md',
          attempted: true,
          writeCompleted: true,
          lastError: null
        })
      await expect
        .poll(async () => (await getLastPageLeaveSaveDebug(page)).snapshotContent, {
          timeout: 15_000
        })
        .toContain('Switch page save latest')

      await expect
        .poll(() => readNoteFromDisk(page, 'alpha.md'), { timeout: 15_000 })
        .toContain('Switch page save latest')

      await page.getByTestId('sidebar-page:notes').click()
      await expectNotePanelReady(page)
      await openNote(page, 'alpha.md')
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain('Switch page save latest')

      await openNote(page, 'beta.md')
      await openNote(page, 'alpha.md')
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain('Switch page save latest')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('keeps the editor focused after autosave', async () => {
    const vaultRoot = await createFixtureVault('')
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')
      const editor = page
        .locator('[data-testid="note-block-editor"] [contenteditable="true"]')
        .first()
      await editor.click()
      await page.keyboard.type('Focus stays after autosave')

      await expect
        .poll(() =>
          page.evaluate(() => {
            const activeElement = document.activeElement
            return Boolean(activeElement?.closest('[data-testid="note-block-editor"]'))
          })
        )
        .toBe(true)

      await page.waitForTimeout(1800)
      await expect
        .poll(
          () =>
            page.evaluate(() => {
              const activeElement = document.activeElement
              return Boolean(activeElement?.closest('[data-testid="note-block-editor"]'))
            }),
          { timeout: 5_000 }
        )
        .toBe(true)

      await page.keyboard.type(' and still accepts typing')
      await expect
        .poll(async () => readNoteFromDisk(page, 'alpha.md'), { timeout: 10_000 })
        .toContain('Focus stays after autosave and still accepts typing')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('keeps the latest editor blocks after switching to projects and back before a forced flush', async () => {
    const vaultRoot = await createFixtureVault('')
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')
      await replaceEditorContent(page, ['Projects return keeps body'])
      await page.keyboard.type(' latest')
      await page.waitForTimeout(2200)

      await page.getByTestId('sidebar-page:projects').click()
      await expect(page.getByTestId('sidebar-page:projects')).toHaveAttribute('data-active', 'true')

      await page.getByTestId('sidebar-page:notes').click()
      await expectNotePanelReady(page)

      await expect
        .poll(() => getVisibleNoteBlocks(page), { timeout: 15_000 })
        .toEqual([{ type: 'paragraph', text: 'Projects return keeps body latest' }])

      await dispatchPageHide(page)

      await expect
        .poll(() => readNoteFromDisk(page, 'alpha.md'), { timeout: 15_000 })
        .toContain('Projects return keeps body latest')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('saves the current note when switching pages with a shortcut from the editor', async () => {
    const vaultRoot = await createFixtureVault('')
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')
      await replaceEditorContent(page, ['Shortcut page save'])
      await page.keyboard.type(' latest')
      await page.waitForTimeout(2200)

      await pressAppShortcut(page, '2')
      await expect(page.getByTestId('sidebar-page:projects')).toHaveAttribute('data-active', 'true')

      await expect
        .poll(() => getLastPageLeaveSaveDebug(page), { timeout: 15_000 })
        .toMatchObject({
          requestedPage: 'projects',
          notePath: 'alpha.md',
          attempted: true,
          writeCompleted: true,
          lastError: null
        })
      await expect
        .poll(async () => (await getLastPageLeaveSaveDebug(page)).snapshotContent, {
          timeout: 15_000
        })
        .toContain('Shortcut page save latest')

      await expect
        .poll(() => readNoteFromDisk(page, 'alpha.md'), { timeout: 15_000 })
        .toContain('Shortcut page save latest')

      await pressAppShortcut(page, '1')
      await expectNotePanelReady(page)
      await openNote(page, 'alpha.md')
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain('Shortcut page save latest')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('saves the latest edit when switching pages immediately after typing', async () => {
    const vaultRoot = await createFixtureVault('')
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')
      await replaceEditorContent(page, ['Immediate page save'])
      await page.keyboard.type(' latest')

      await page.getByTestId('sidebar-page:projects').click()
      await expect(page.getByTestId('sidebar-page:projects')).toHaveAttribute('data-active', 'true')

      await expect
        .poll(() => getLastPageLeaveSaveDebug(page), { timeout: 15_000 })
        .toMatchObject({
          requestedPage: 'projects',
          notePath: 'alpha.md',
          attempted: true,
          writeCompleted: true,
          lastError: null
        })
      await expect
        .poll(async () => (await getLastPageLeaveSaveDebug(page)).snapshotContent, {
          timeout: 15_000
        })
        .toContain('Immediate page save latest')

      await expect
        .poll(() => readNoteFromDisk(page, 'alpha.md'), { timeout: 15_000 })
        .toContain('Immediate page save latest')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('saves callout edits before tag search unmounts the editor', async () => {
    const vaultRoot = await createFixtureVault('', ['alpha'])
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')
      await replaceEditorContent(page, ['> [!NOTE] Tag search keeps callout save'])

      await page.getByRole('button', { name: 'Note tags selection', exact: true }).click()
      const tagPopover = page.getByTestId('note-tags-editor-popover')
      await tagPopover.getByRole('button', { name: 'Search tag alpha', exact: true }).click()
      await expect(page.getByText('alpha.md')).toBeVisible({ timeout: 15_000 })

      await page
        .getByRole('button', { name: /alpha\.md/ })
        .first()
        .click()
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain('Tag search keeps callout save')

      await expect
        .poll(() => readNoteFromDisk(page, 'alpha.md'), { timeout: 15_000 })
        .toContain('Tag search keeps callout save')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('does not reload the current note from cache when selecting it again', async () => {
    const vaultRoot = await createFixtureVault('')
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')
      await replaceEditorContent(page, ['Same note click keeps body'])
      await page.keyboard.type(' latest')

      await page.getByTestId('note-tree-row:alpha.md').click()

      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain('Same note click keeps body latest')

      await dispatchPageHide(page)
      await expect
        .poll(() => readNoteFromDisk(page, 'alpha.md'), { timeout: 15_000 })
        .toContain('Same note click keeps body latest')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('keeps latest edit when switching pages back and forth quickly', async () => {
    const vaultRoot = await createFixtureVault('')
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')
      await replaceEditorContent(page, ['Back and forth save'])
      await page.keyboard.type(' latest')

      await pressAppShortcut(page, '2')
      await pressAppShortcut(page, '1')
      await pressAppShortcut(page, '2')

      await expect(page.getByTestId('sidebar-page:projects')).toHaveAttribute('data-active', 'true')

      await expect
        .poll(() => readNoteFromDisk(page, 'alpha.md'), { timeout: 20_000 })
        .toContain('Back and forth save latest')

      await pressAppShortcut(page, '1')
      await expectNotePanelReady(page)
      await openNote(page, 'alpha.md')
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain('Back and forth save latest')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('saves the current note when switching to knowledge after waiting', async () => {
    const vaultRoot = await createFixtureVault('')
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')
      await replaceEditorContent(page, ['Knowledge page save'])
      await page.keyboard.type(' latest')
      await page.waitForTimeout(2200)

      await page.getByTestId('sidebar-page:knowledge').click()
      await expect(page.getByTestId('sidebar-page:knowledge')).toHaveAttribute(
        'data-active',
        'true'
      )

      await expect
        .poll(() => getLastPageLeaveSaveDebug(page), { timeout: 15_000 })
        .toMatchObject({
          requestedPage: 'knowledge',
          notePath: 'alpha.md',
          attempted: true,
          writeCompleted: true,
          lastError: null
        })
      await expect
        .poll(async () => (await getLastPageLeaveSaveDebug(page)).snapshotContent, {
          timeout: 15_000
        })
        .toContain('Knowledge page save latest')
      await expect
        .poll(() => readNoteFromDisk(page, 'alpha.md'), { timeout: 15_000 })
        .toContain('Knowledge page save latest')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('saves the latest edit when switching pages during an in-flight autosave', async () => {
    const vaultRoot = await createFixtureVault('')
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await delayNoteDocumentWrites(page, 800)
      await openNote(page, 'alpha.md')
      await replaceEditorContent(page, ['Before autosave'])

      await page.waitForTimeout(1300)
      await page.keyboard.type(' latest')
      await page.getByTestId('sidebar-page:projects').click()
      await expect(page.getByTestId('sidebar-page:projects')).toHaveAttribute('data-active', 'true')

      await expect
        .poll(() => getLastPageLeaveSaveDebug(page), { timeout: 15_000 })
        .toMatchObject({
          requestedPage: 'projects',
          notePath: 'alpha.md',
          attempted: true,
          writeCompleted: true,
          lastError: null
        })
      await expect
        .poll(async () => (await getLastPageLeaveSaveDebug(page)).snapshotContent, {
          timeout: 15_000
        })
        .toContain('Before autosave latest')

      await expect
        .poll(() => readNoteFromDisk(page, 'alpha.md'), { timeout: 15_000 })
        .toContain('Before autosave latest')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('preserves the current note body when renaming after unsaved edits', async () => {
    const vaultRoot = await createFixtureVault('')
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')
      await replaceEditorContent(page, ['Rename keeps body'])
      await page.keyboard.type(' latest')

      await renameCurrentOpenNote(page, 'alpha-renamed')

      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).path, { timeout: 15_000 })
        .toBe('alpha-renamed.md')
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain('Rename keeps body latest')
      await expect
        .poll(() => readNoteFromDisk(page, 'alpha-renamed.md'), { timeout: 15_000 })
        .toContain('Rename keeps body latest')

      await openNote(page, 'beta.md')
      await openNote(page, 'alpha-renamed.md')

      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain('Rename keeps body latest')
      await expect
        .poll(
          async () =>
            JSON.stringify(
              getPersistedVisibleBlocks(await readNoteDocumentFromDisk(page, 'alpha-renamed.md'))
            ),
          { timeout: 15_000 }
        )
        .toContain('Rename keeps body latest')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('preserves heading and list markdown when switching notes', async () => {
    const vaultRoot = await createFixtureVault('')
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')
      await replaceEditorContent(page, ['# Heading', '- Bullet item', '1. Numbered item'])

      await expect
        .poll(() => readNoteFromDisk(page, 'alpha.md'), { timeout: 15_000 })
        .toContain('# Heading')
      await expect
        .poll(() => readNoteFromDisk(page, 'alpha.md'), { timeout: 15_000 })
        .toContain('Bullet item')
      await expect
        .poll(() => readNoteFromDisk(page, 'alpha.md'), { timeout: 15_000 })
        .toContain('Numbered item')

      await openNote(page, 'beta.md')
      await openNote(page, 'alpha.md')

      await expect
        .poll(() => readNoteFromDisk(page, 'alpha.md'), { timeout: 15_000 })
        .toContain('# Heading')
      await expect
        .poll(() => readNoteFromDisk(page, 'alpha.md'), { timeout: 15_000 })
        .toContain('Bullet item')
      await expect
        .poll(() => readNoteFromDisk(page, 'alpha.md'), { timeout: 15_000 })
        .toContain('Numbered item')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('uses a compact heading hierarchy in the Milkdown editor', async () => {
    const vaultRoot = await createFixtureVault(
      [
        '# Heading 1',
        'Body text',
        '## Heading 2',
        '### Heading 3',
        '#### Heading 4',
        '##### Heading 5',
        '###### Heading 6'
      ].join('\n\n')
    )
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')
      const typography = await page
        .locator('[data-testid="note-block-editor"] .ProseMirror')
        .evaluate((editor) => {
          const readStyle = (
            selector: string
          ): { fontSize: string; lineHeight: string; marginTop: string } => {
            const element = editor.querySelector<HTMLElement>(selector)
            if (!element) {
              throw new Error(`Missing editor element: ${selector}`)
            }

            const styles = window.getComputedStyle(element)
            return {
              fontSize: styles.fontSize,
              lineHeight: styles.lineHeight,
              marginTop: styles.marginTop
            }
          }

          return {
            paragraph: readStyle('p'),
            h1: readStyle('h1'),
            h2: readStyle('h2'),
            h3: readStyle('h3'),
            h4: readStyle('h4'),
            h5: readStyle('h5'),
            h6: readStyle('h6')
          }
        })

      expect(typography).toEqual({
        paragraph: { fontSize: '15px', lineHeight: '22px', marginTop: '0px' },
        h1: { fontSize: '26px', lineHeight: '32px', marginTop: '24px' },
        h2: { fontSize: '23px', lineHeight: '29px', marginTop: '20px' },
        h3: { fontSize: '20px', lineHeight: '26px', marginTop: '16px' },
        h4: { fontSize: '18px', lineHeight: '24px', marginTop: '14px' },
        h5: { fontSize: '17px', lineHeight: '22px', marginTop: '12px' },
        h6: { fontSize: '16px', lineHeight: '21px', marginTop: '10px' }
      })
      expect(Number.parseFloat(typography.h6.fontSize)).toBeGreaterThan(
        Number.parseFloat(typography.paragraph.fontSize)
      )
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('renders and preserves inline LaTeX markdown when switching notes', async () => {
    const inlineLatex = '2^{x}=e^{2s}'
    const markdown = `Inline math $${inlineLatex}$ works\n`
    const vaultRoot = await createFixtureVault(markdown)
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      const mathPreview = page.locator(
        `[data-testid="note-block-editor"] .note-inline-latex-preview[data-latex="${inlineLatex}"]`
      )
      await expect(mathPreview.locator('.katex')).toBeVisible({ timeout: 15_000 })
      await expect(
        page.locator('[data-testid="note-block-editor"] .note-inline-latex-source-hidden')
      ).toBeHidden()

      const editorText = await page
        .locator('[data-testid="note-block-editor"] [contenteditable="true"]')
        .first()
        .textContent()
      expect(editorText).toContain('Inline math')
      expect(editorText).toContain('works')

      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain(markdown.trim())
      await expect
        .poll(() => readNoteFromDisk(page, 'alpha.md'), { timeout: 15_000 })
        .toContain(markdown.trim())

      await openNote(page, 'beta.md')
      await openNote(page, 'alpha.md')

      await expect(mathPreview.locator('.katex')).toBeVisible({ timeout: 15_000 })
      await expect(
        page.locator('[data-testid="note-block-editor"] .note-inline-latex-source-hidden')
      ).toBeHidden()
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain(markdown.trim())
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('renders LaTeX only on logical lines outside the cursor line', async () => {
    const vaultRoot = await createFixtureVault('')
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      const editor = page.locator('[data-testid="note-block-editor"] [contenteditable="true"]')
      await editor.click()
      await page.keyboard.type('First line $x^2$')
      await page.keyboard.press('Shift+Enter')
      await page.keyboard.type('Second line $y^2$')

      const firstPreview = page.locator(
        '[data-testid="note-block-editor"] .note-inline-latex-preview[data-latex="x^2"]'
      )
      const secondPreview = page.locator(
        '[data-testid="note-block-editor"] .note-inline-latex-preview[data-latex="y^2"]'
      )
      const firstSource = page.locator(
        '[data-testid="note-block-editor"] .note-inline-latex-source[data-latex-source="true"]'
      )

      await expect(firstPreview.locator('.katex')).toBeVisible({ timeout: 15_000 })
      await expect(secondPreview).toHaveCount(0)
      await expect(firstSource).toBeHidden()
      await expect(
        page.locator('[data-testid="note-block-editor"] .note-inline-latex-source')
      ).toContainText('$y^2$')

      await editor.press('ArrowUp')

      await expect(firstPreview).toHaveCount(0)
      await expect(
        page.locator('[data-testid="note-block-editor"] .note-inline-latex-source')
      ).toContainText('$x^2$')
      await expect(secondPreview.locator('.katex')).toBeVisible({ timeout: 15_000 })
      await expect(
        page.locator(
          '[data-testid="note-block-editor"] .note-inline-latex-source-hidden[data-latex-source="true"]'
        )
      ).toBeHidden()
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('creates inline LaTeX from typed dollar delimiters', async () => {
    const inlineLatex = '2^{x}=e^{2s}'
    const vaultRoot = await createFixtureVault('')
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')
      await replaceEditorContent(page, [`Inline math $${inlineLatex}$ works`])

      const rawSource = page.locator('[data-testid="note-block-editor"] .note-inline-latex-source')
      await expect(rawSource).toContainText(`$${inlineLatex}$`, { timeout: 15_000 })
      await expect(
        page.locator(
          `[data-testid="note-block-editor"] .note-inline-latex-preview[data-latex="${inlineLatex}"]`
        )
      ).toHaveCount(0)

      const editor = page.locator('[data-testid="note-block-editor"] [contenteditable="true"]')
      await editor.press('Enter')
      await editor.pressSequentially('Next line')

      const mathPreview = page.locator(
        `[data-testid="note-block-editor"] .note-inline-latex-preview[data-latex="${inlineLatex}"]`
      )
      await expect(mathPreview.locator('.katex')).toBeVisible({ timeout: 15_000 })
      await expect(page.locator('.milkdown-latex-inline-edit')).toBeHidden()

      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain(`Inline math $${inlineLatex}$ works`)
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .not.toContain(`\\$${inlineLatex}\\$`)

      const cursorState = await page.evaluate(() => {
        const selection = window.getSelection()
        const editorRoot = document.querySelector('[data-testid="note-block-editor"]')
        const editable = editorRoot?.querySelector('[contenteditable="true"]')
        const math = editorRoot?.querySelector('.note-inline-latex-preview')

        return {
          anchorInEditor: Boolean(
            selection?.anchorNode && editable?.contains(selection.anchorNode)
          ),
          paragraphText: editable?.textContent ?? '',
          mathTop: math?.getBoundingClientRect().top ?? null,
          anchorTop:
            selection && selection.rangeCount > 0
              ? selection.getRangeAt(0).getBoundingClientRect().top
              : null
        }
      })

      expect(cursorState.anchorInEditor).toBe(true)
      expect(cursorState.paragraphText).toContain('Inline math')
      expect(cursorState.paragraphText).toContain('Next line')
      expect(cursorState.paragraphText).toContain('works')
      expect(cursorState.anchorTop).not.toBeNull()
      expect(cursorState.mathTop).not.toBeNull()
      expect(Math.abs((cursorState.anchorTop ?? 0) - (cursorState.mathTop ?? 0))).toBeGreaterThan(8)
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('renders raw double-dollar LaTeX while editing its line', async () => {
    const displayLatex = '2^{x}=e^{2s}'
    const vaultRoot = await createFixtureVault('')
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')
      await replaceEditorContent(page, [`Display math $$${displayLatex}$$ works`])

      const rawSource = page.locator('[data-testid="note-block-editor"] .note-inline-latex-source')
      await expect(rawSource).toContainText(`$$${displayLatex}$$`, { timeout: 15_000 })
      await expect(page.locator('.note-inline-latex-source-hidden')).toHaveCount(0)
      await expect(page.locator('.note-inline-latex-preview')).toHaveCount(0)

      const editor = page.locator('[data-testid="note-block-editor"] [contenteditable="true"]')
      await editor.press('Enter')
      await editor.pressSequentially('Next line')

      const mathPreview = page.locator(
        `[data-testid="note-block-editor"] .note-inline-latex-preview-display[data-latex="${displayLatex}"]`
      )
      await expect(mathPreview.locator('.katex-display')).toBeVisible({ timeout: 15_000 })
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain(`Display math $$${displayLatex}$$ works`)
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('creates inline LaTeX from escaped typed dollar delimiters', async () => {
    const inlineLatex = '2^{x}=e^{2s}'
    const vaultRoot = await createFixtureVault(`Inline math \\$${inlineLatex}\\$ works\n`)
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      const mathPreview = page.locator(
        `[data-testid="note-block-editor"] .note-inline-latex-preview[data-latex="${inlineLatex}"]`
      )
      await expect(mathPreview.locator('.katex')).toBeVisible({ timeout: 15_000 })

      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain(`Inline math $${inlineLatex}$ works`)
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .not.toContain(`\\$${inlineLatex}\\$`)
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('edits invalid inline LaTeX in place and renders when completed', async () => {
    const vaultRoot = await createFixtureVault('')
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')
      await replaceEditorContent(page, ['Broken inline $2^{'])

      const editor = page.locator('[data-testid="note-block-editor"] [contenteditable="true"]')
      const invalidSource = page.locator(
        '[data-testid="note-block-editor"] .note-inline-latex-error'
      )
      await expect(invalidSource).toContainText('$2^{', { timeout: 15_000 })
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain('Broken inline $2^{')
      await expect(page.locator('.milkdown-latex-inline-edit')).toBeHidden()

      await editor.press('Enter')
      await editor.pressSequentially('Away from the error')
      await expect(invalidSource).toBeVisible()

      await editor.press('ArrowUp')
      await editor.press('End')
      await editor.pressSequentially('x}$')

      const completedSource = page.locator(
        '[data-testid="note-block-editor"] .note-inline-latex-source'
      )
      await expect(completedSource).toContainText('$2^{x}$', { timeout: 15_000 })
      await expect(page.locator('.note-inline-latex-preview[data-latex="2^{x}"]')).toHaveCount(0)

      await editor.press('Enter')
      await editor.pressSequentially('Done')

      const mathPreview = page.locator(
        '[data-testid="note-block-editor"] .note-inline-latex-preview[data-latex="2^{x}"]'
      )
      await expect(mathPreview.locator('.katex')).toBeVisible({ timeout: 15_000 })
      await expect(invalidSource).toHaveCount(0)
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain('Broken inline $2^{x}$')
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .not.toContain('\\$2^{x}\\$')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('renders list markers in a centered tab-width slot', async () => {
    const initialContent = [
      '- Bullet item',
      '\tBullet continuation',
      '* Asterisk item',
      '+ Plus item',
      '  * Nested item',
      '3) Numbered item',
      '4. Second item',
      '',
      '* * *'
    ].join('\n')
    const vaultRoot = await createFixtureVault(initialContent)
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      const editor = page.getByTestId('note-block-editor')
      const editable = editor.locator('[contenteditable="true"]').first()
      const lines = editor.locator('.cm-line')
      const markerWidgets = editor.locator(
        '.note-live-list-marker:not(.note-live-list-marker-source)'
      )
      const sourceMarkers = editor.locator('.note-live-list-marker-source')
      const bulletLine = lines.filter({ hasText: 'Bullet item' }).first()
      const tabContinuationLine = lines.filter({ hasText: 'Bullet continuation' }).first()
      const nestedLine = lines.filter({ hasText: 'Nested item' }).first()
      const orderedLine = lines.filter({ hasText: 'Numbered item' }).first()
      const getMarkerGeometry = async (
        line: Locator,
        sourceText: string,
        markerSelector: string
      ): Promise<{
        markerWidth: number
        markerRight: number
        textLeft: number
        markerCenter: number
        glyphCenter: number
      }> =>
        line.evaluate(
          (element, { markerSelector, sourceText }) => {
            const marker = element.querySelector<HTMLElement>(markerSelector)
            if (!marker) throw new Error(`List marker was not found: ${markerSelector}`)

            const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
            let textNode: Text | null = null
            while (walker.nextNode()) {
              const candidate = walker.currentNode as Text
              if (candidate.data.includes(sourceText)) {
                textNode = candidate
                break
              }
            }
            if (!textNode) throw new Error(`List text was not found: ${sourceText}`)

            const textStart = textNode.data.indexOf(sourceText)
            const textRange = document.createRange()
            textRange.setStart(textNode, textStart)
            textRange.setEnd(textNode, textStart + 1)
            const markerBounds = marker.getBoundingClientRect()
            const glyphBounds = document.createRange()
            glyphBounds.selectNodeContents(marker)
            const glyphRect = glyphBounds.getBoundingClientRect()
            const textBounds = textRange.getBoundingClientRect()

            return {
              markerWidth: markerBounds.width,
              markerRight: markerBounds.right,
              textLeft: textBounds.left,
              markerCenter: markerBounds.left + markerBounds.width / 2,
              glyphCenter: glyphRect.left + glyphRect.width / 2
            }
          },
          { markerSelector, sourceText }
        )
      const getTextLeft = async (line: Locator, sourceText: string): Promise<number> =>
        line.evaluate((element, text) => {
          const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
          while (walker.nextNode()) {
            const node = walker.currentNode as Text
            const index = node.data.indexOf(text)
            if (index < 0) continue
            const range = document.createRange()
            range.setStart(node, index)
            range.setEnd(node, index + 1)
            return range.getBoundingClientRect().left
          }
          throw new Error(`List text was not found: ${text}`)
        }, sourceText)

      await orderedLine.click({ position: { x: 80, y: 8 } })
      await expect(markerWidgets).toHaveCount(6)
      await expect(sourceMarkers).toHaveCount(0)
      await expect(markerWidgets.nth(0)).toHaveText('•')
      await expect(markerWidgets.nth(1)).toHaveText('•')
      await expect(markerWidgets.nth(2)).toHaveText('•')
      await expect(markerWidgets.nth(3)).toHaveText('•')
      await expect(markerWidgets.nth(4)).toHaveText('3.')
      await expect(markerWidgets.nth(5)).toHaveText('4.')
      await expect(bulletLine).not.toContainText('- Bullet item')
      await expect(nestedLine).not.toContainText('* Nested item')
      await expect(editor.locator('.note-live-horizontal-rule')).toHaveCount(1)
      const renderedBulletGeometry = await getMarkerGeometry(
        bulletLine,
        'Bullet item',
        '.note-live-list-marker:not(.note-live-list-marker-source)'
      )
      const renderedNestedGeometry = await getMarkerGeometry(
        nestedLine,
        'Nested item',
        '.note-live-list-marker:not(.note-live-list-marker-source)'
      )
      const renderedOrderedGeometry = await getMarkerGeometry(
        orderedLine,
        'Numbered item',
        '.note-live-list-marker:not(.note-live-list-marker-source)'
      )
      const tabContinuationTextLeft = await getTextLeft(tabContinuationLine, 'Bullet continuation')
      expect(Math.abs(renderedBulletGeometry.textLeft - tabContinuationTextLeft)).toBeLessThan(1)
      expect(
        Math.abs(renderedBulletGeometry.markerRight - renderedBulletGeometry.textLeft)
      ).toBeLessThan(1)
      expect(
        Math.abs(renderedBulletGeometry.markerCenter - renderedBulletGeometry.glyphCenter)
      ).toBeLessThan(1)
      expect(
        Math.abs(renderedOrderedGeometry.markerRight - renderedOrderedGeometry.textLeft)
      ).toBeLessThan(1)
      expect(
        Math.abs(renderedOrderedGeometry.markerCenter - renderedOrderedGeometry.glyphCenter)
      ).toBeLessThan(1)

      await bulletLine.click({ position: { x: 80, y: 8 } })
      await editable.press('Home')
      await expect(markerWidgets).toHaveCount(5)
      await expect(sourceMarkers).toHaveCount(1)
      await expect(sourceMarkers).toHaveText('-')
      await expect(bulletLine).toContainText('- Bullet item')
      const rawBulletGeometry = await getMarkerGeometry(
        bulletLine,
        'Bullet item',
        '.note-live-list-marker-source'
      )
      expect(
        Math.abs(rawBulletGeometry.markerWidth - renderedBulletGeometry.markerWidth)
      ).toBeLessThan(1)
      expect(Math.abs(rawBulletGeometry.textLeft - renderedBulletGeometry.textLeft)).toBeLessThan(1)
      expect(Math.abs(rawBulletGeometry.markerRight - rawBulletGeometry.textLeft)).toBeLessThan(1)
      expect(Math.abs(rawBulletGeometry.markerCenter - rawBulletGeometry.glyphCenter)).toBeLessThan(
        1
      )

      await editable.press('ArrowRight')
      await expect(markerWidgets).toHaveCount(5)
      await expect(sourceMarkers).toHaveCount(1)
      await expect(bulletLine).toContainText('- Bullet item')

      await editable.press('ArrowRight')
      await expect(markerWidgets).toHaveCount(6)
      await expect(sourceMarkers).toHaveCount(0)
      await expect(bulletLine).not.toContainText('- Bullet item')

      await nestedLine.click({ position: { x: 80, y: 8 } })
      await editable.press('Home')
      await expect(markerWidgets).toHaveCount(5)
      await expect(sourceMarkers).toHaveCount(1)
      await expect(sourceMarkers).toHaveText('*')
      await expect(nestedLine).toContainText('* Nested item')
      const rawNestedGeometry = await getMarkerGeometry(
        nestedLine,
        'Nested item',
        '.note-live-list-marker-source'
      )
      expect(
        Math.abs(rawNestedGeometry.markerWidth - renderedNestedGeometry.markerWidth)
      ).toBeLessThan(1)
      expect(Math.abs(rawNestedGeometry.textLeft - renderedNestedGeometry.textLeft)).toBeLessThan(1)
      expect(Math.abs(rawNestedGeometry.markerRight - rawNestedGeometry.textLeft)).toBeLessThan(1)
      expect(Math.abs(rawNestedGeometry.markerCenter - rawNestedGeometry.glyphCenter)).toBeLessThan(
        1
      )

      await orderedLine.click({ position: { x: 80, y: 8 } })
      await editable.press('Home')
      await expect(markerWidgets).toHaveCount(5)
      await expect(sourceMarkers).toHaveCount(1)
      await expect(sourceMarkers).toHaveText('3)')
      await expect(orderedLine).toContainText('3) Numbered item')
      const rawOrderedGeometry = await getMarkerGeometry(
        orderedLine,
        'Numbered item',
        '.note-live-list-marker-source'
      )
      expect(
        Math.abs(rawOrderedGeometry.markerWidth - renderedOrderedGeometry.markerWidth)
      ).toBeLessThan(1)
      expect(Math.abs(rawOrderedGeometry.textLeft - renderedOrderedGeometry.textLeft)).toBeLessThan(
        1
      )
      expect(Math.abs(rawOrderedGeometry.markerRight - rawOrderedGeometry.textLeft)).toBeLessThan(1)
      expect(
        Math.abs(rawOrderedGeometry.markerCenter - rawOrderedGeometry.glyphCenter)
      ).toBeLessThan(1)
      await editable.press('ArrowRight')
      await editable.press('ArrowRight')
      await editable.press('ArrowRight')
      await expect(markerWidgets).toHaveCount(6)
      await expect(sourceMarkers).toHaveCount(0)
      await expect(markerWidgets.nth(4)).toHaveText('3.')
      await expect(orderedLine).not.toContainText('3) Numbered item')
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content)
        .toBe(initialContent)
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('uses normal color for raw Markdown syntax and muted list prefixes', async () => {
    const initialContent = [
      '# Heading',
      '**bold** __double__ *italic* _under_ `code` ~~strike~~ **** ____',
      '> quote',
      '---',
      '- bullet',
      '3) ordered',
      '- [ ] task',
      '```ts',
      'const value = 1',
      '```'
    ].join('\n')
    const vaultRoot = await createFixtureVault(initialContent)
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      const editor = page.getByTestId('note-block-editor')
      const editable = editor.locator('[contenteditable="true"]').first()
      const lines = editor.locator('.cm-line')
      const bodyColor = await editor.locator('.cm-content').evaluate((element) => {
        return getComputedStyle(element).color
      })
      const getColors = async (locator: Locator): Promise<string[]> =>
        locator.evaluateAll((elements) =>
          elements.map((element) => getComputedStyle(element).color)
        )

      const expectNormalSourceColor = async (line: Locator): Promise<void> => {
        await line.click({ position: { x: 80, y: 8 } })
        const sourceSyntax = line.locator('.note-live-source-syntax')
        await expect(sourceSyntax).not.toHaveCount(0)
        const colors = await getColors(sourceSyntax)
        expect(colors.every((color) => color === bodyColor)).toBe(true)
      }

      await expectNormalSourceColor(lines.filter({ hasText: 'Heading' }).first())
      await expectNormalSourceColor(lines.filter({ hasText: 'bold' }).first())

      const renderedMarker = editor
        .locator('.note-live-list-marker:not(.note-live-list-marker-source)')
        .first()
      const renderedMarkerColor = await renderedMarker.evaluate((element) => {
        return getComputedStyle(element).color
      })
      expect(renderedMarkerColor).not.toBe(bodyColor)

      const bulletLine = lines.filter({ hasText: 'bullet' }).first()
      await bulletLine.click({ position: { x: 80, y: 8 } })
      await editable.press('Home')
      const bulletSource = bulletLine.locator('.note-live-list-marker-source')
      await expect(bulletSource).toHaveText('- ')
      expect(await getColors(bulletSource)).toEqual([renderedMarkerColor])

      const taskLine = lines.filter({ hasText: 'task' }).first()
      await taskLine.click({ position: { x: 80, y: 8 } })
      await editable.press('Home')
      const taskSource = taskLine.locator('.note-live-list-marker-source')
      await expect(taskSource).toHaveText('- [ ] ')
      expect(await getColors(taskSource)).toEqual([renderedMarkerColor])

      await editor.getByTestId('note-live-code-preview').click({ position: { x: 8, y: 8 } })
      const fenceSource = editor.locator('.note-live-source-syntax')
      await expect(fenceSource).toHaveCount(2)
      expect((await getColors(fenceSource)).every((color) => color === bodyColor)).toBe(true)
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('keeps list marker rendering stable across Vim modes', async () => {
    const initialContent = '- bullet item\n3) numbered item'
    const vaultRoot = await createFixtureVault(initialContent)
    await fs.writeFile(
      path.join(vaultRoot, 'settings.json'),
      JSON.stringify({ editorVimModeEnabled: true }, null, 2),
      'utf-8'
    )
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      const editor = page.getByTestId('note-block-editor')
      const editable = editor.locator('[contenteditable="true"]').first()
      const lines = editor.locator('.cm-line')
      const markerWidgets = editor.locator(
        '.note-live-list-marker:not(.note-live-list-marker-source)'
      )
      const sourceMarkers = editor.locator('.note-live-list-marker-source')

      await lines.nth(0).click({ position: { x: 80, y: 8 } })
      await page.keyboard.press('Escape')
      await expect(editor).toHaveAttribute('data-vim-mode', 'normal')

      await page.keyboard.press('0')
      await expect(markerWidgets).toHaveCount(1)
      await expect(sourceMarkers).toHaveCount(1)
      await expect(lines.nth(0)).toContainText('- bullet item')

      await page.keyboard.press('l')
      await expect(markerWidgets).toHaveCount(1)
      await expect(sourceMarkers).toHaveCount(1)
      await page.keyboard.press('l')
      await expect(markerWidgets).toHaveCount(2)
      await expect(sourceMarkers).toHaveCount(0)
      await expect(lines.nth(0)).not.toContainText('- bullet item')

      await page.keyboard.press('v')
      await expect(editor).toHaveAttribute('data-vim-mode', 'visual')
      await page.keyboard.press('h')
      await expect(markerWidgets).toHaveCount(1)
      await expect(sourceMarkers).toHaveCount(1)
      await expect(lines.nth(0)).toContainText('- bullet item')
      await page.keyboard.press('Escape')

      await page.keyboard.press('i')
      await expect(editor).toHaveAttribute('data-vim-mode', 'insert')
      await expect(markerWidgets).toHaveCount(1)
      await expect(sourceMarkers).toHaveCount(1)
      await editable.press('ArrowRight')
      await expect(markerWidgets).toHaveCount(2)
      await expect(sourceMarkers).toHaveCount(0)
      await page.keyboard.press('Escape')

      await page.keyboard.press('l')
      await expect(markerWidgets).toHaveCount(2)
      await expect(sourceMarkers).toHaveCount(0)
      await expect(markerWidgets.nth(1)).toHaveText('3.')
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content)
        .toBe(initialContent)
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('opens slash completion and applies block commands', async () => {
    const vaultRoot = await createFixtureVault('')
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      const editor = page
        .locator('[data-testid="note-block-editor"] [contenteditable="true"]')
        .first()
      await editor.click()

      await page.keyboard.type('/h2')
      await expect(page.getByTestId('note-slash-completion')).toBeVisible({ timeout: 10_000 })
      await expect(page.getByPlaceholder('Search commands')).toBeVisible()
      await expect(page.getByTestId('note-slash-completion').getByText('Heading 2')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('note-slash-completion')).toBeHidden()
      await expect.poll(async () => (await getCurrentNoteSnapshot(page)).content).toBe('')

      await page.keyboard.type('/h2')
      await expect(page.getByTestId('note-slash-completion')).toBeVisible({ timeout: 10_000 })
      await page.keyboard.press('Enter')
      await page.keyboard.type('Heading from slash')
      await page.keyboard.press('Enter')

      await page.keyboard.type('/bullet')
      await expect(page.getByTestId('note-slash-completion')).toBeVisible({ timeout: 10_000 })
      await page.keyboard.press('Enter')
      await page.keyboard.type('Bullet from slash')

      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain('## Heading from slash')
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain('- Bullet from slash')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('keeps slash and note-link popovers navigable and dismissible', async () => {
    const vaultRoot = await createFixtureVault('')
    await fs.writeFile(
      path.join(vaultRoot, 'notes', 'gamma.md'),
      serializeStoredNoteDocument(createStoredNoteDocumentFromText('Third note\n')),
      'utf-8'
    )
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      const editor = page
        .locator('[data-testid="note-block-editor"] [contenteditable="true"]')
        .first()
      await editor.click()

      await page.keyboard.type('/')
      const slashPopover = page.getByTestId('note-slash-completion')
      await expect(slashPopover).toBeVisible({ timeout: 10_000 })
      const slashItems = slashPopover.locator('[cmdk-item]')
      await expect(slashItems.first()).toHaveAttribute('data-selected', 'true')
      await page.keyboard.press('ArrowDown')
      await expect(slashItems.nth(1)).toHaveAttribute('data-selected', 'true')
      await page.keyboard.press('ArrowUp')
      await expect(slashItems.first()).toHaveAttribute('data-selected', 'true')
      await page.keyboard.press('Escape')
      await expect(slashPopover).toBeHidden()

      await editor.click()
      await page.keyboard.type('[[')
      const notePopover = page.getByTestId('note-link-completion')
      await expect(notePopover).toBeVisible({ timeout: 10_000 })
      const noteItems = notePopover.locator('[cmdk-item]')
      await expect(noteItems).toHaveCount(2)
      await expect(noteItems.first()).toHaveAttribute('data-selected', 'true')
      await page.keyboard.press('ArrowDown')
      await expect(noteItems.nth(1)).toHaveAttribute('data-selected', 'true')
      await page.keyboard.press('ArrowUp')
      await expect(noteItems.first()).toHaveAttribute('data-selected', 'true')
      await page.keyboard.press('Escape')
      await expect(notePopover).toBeHidden()
      await expect
        .poll(async () =>
          page.evaluate(() => document.activeElement?.closest('[contenteditable="true"]') !== null)
        )
        .toBe(true)

      await page.keyboard.type('x')
      await expect(notePopover).toBeVisible({ timeout: 10_000 })
      await editor.click()
      await expect(notePopover).toBeHidden()
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('preserves the selected nested note path when following a note link', async () => {
    const vaultRoot = await createNestedNoteLinkFixtureVault()
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'map.md')
      await replaceEditorContent(page, ['[['])

      const notePopover = page.getByTestId('note-link-completion')
      await expect(notePopover).toBeVisible({ timeout: 10_000 })
      const nestedOption = notePopover.locator('[cmdk-item]').filter({ hasText: 'f1/master' })
      await expect(nestedOption).toBeVisible()
      await nestedOption.click()

      const canonicalHref = noteMentionHref('f1/master')
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain(canonicalHref)

      const selectedLink = page
        .getByTestId('note-block-editor')
        .locator('a[href]')
        .filter({ hasText: 'master' })
        .first()
      await expect(selectedLink).toHaveAttribute('href', canonicalHref)
      await selectedLink.click()

      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).path, { timeout: 15_000 })
        .toBe('f1/master.md')
      await expect(readNoteFromDisk(page, 'master.md')).resolves.toContain('Root master')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('does not create a note when a note link target cannot be resolved', async () => {
    const vaultRoot = await createUnresolvedNoteLinkFixtureVault()
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'map.md')
      const missingLink = page
        .getByTestId('note-block-editor')
        .locator('a[href]')
        .filter({ hasText: 'Missing' })
        .first()
      await expect(missingLink).toBeVisible()
      await missingLink.click()

      await expect(
        page.getByText('Could not resolve note link: missing', { exact: true })
      ).toBeVisible({ timeout: 10_000 })
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).path, { timeout: 10_000 })
        .toBe('map.md')
      await expect(
        fs.access(path.join(vaultRoot, 'notes', 'missing.md')).then(
          () => true,
          () => false
        )
      ).resolves.toBe(false)
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('keeps note selection popovers open while an autosave settles', async () => {
    const vaultRoot = await createFixtureVault('', ['alpha'])
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await delayNoteDocumentWrites(page, 800)
      await openNote(page, 'alpha.md')
      const editor = page
        .locator('[data-testid="note-block-editor"] [contenteditable="true"]')
        .first()

      await editor.click()
      await page.keyboard.type('Draft before slash')
      await page.keyboard.press('Enter')
      await page.waitForTimeout(1_300)
      await page.keyboard.type('/')
      const slashPopover = page.getByTestId('note-slash-completion')
      await expect(slashPopover).toBeVisible({ timeout: 10_000 })
      await page.waitForTimeout(1_600)
      await expect(slashPopover).toBeVisible()

      await page.keyboard.press('Escape')
      await expect(slashPopover).toBeHidden()
      await page.keyboard.type('Draft before link')
      await page.keyboard.press('Enter')
      await page.keyboard.type('[[')
      const linkPopover = page.getByTestId('note-link-completion')
      await expect(linkPopover).toBeVisible({ timeout: 10_000 })
      await page.waitForTimeout(1_600)
      await expect(linkPopover).toBeVisible()

      await page.keyboard.press('Escape')
      await expect(linkPopover).toBeHidden()
      await editor.click()
      await page.keyboard.type('Draft before tags')
      const tagTrigger = page.getByRole('button', { name: 'Note tags selection', exact: true })
      await tagTrigger.click()
      const tagPopover = page.getByTestId('note-tags-editor-popover')
      await expect(tagPopover).toBeVisible({ timeout: 10_000 })
      await page.waitForTimeout(1_600)
      await expect(tagPopover).toBeVisible()
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('creates slash code blocks that preserve fenced markdown and copy text', async () => {
    const vaultRoot = await createFixtureVault('')
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')
      await insertCodeBlockFromSlash(page)
      await page.keyboard.type('const value = 42')
      await page.keyboard.press('Enter')
      await page.keyboard.type('console.log(value)')

      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain('```\nconst value = 42\nconsole.log(value)\n```')

      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('End')
      await page.keyboard.press('Enter')

      const codeBlockRoot = page
        .locator('[data-testid="note-block-editor"] .note-live-code-block')
        .first()
      const codeBlock = codeBlockRoot.getByTestId('note-live-code-preview')
      const expectedBorderWidth = await codeBlockRoot.evaluate((element) =>
        getComputedStyle(element).getPropertyValue('--border-width').trim()
      )
      await expect(codeBlockRoot).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      await expect(codeBlockRoot).toHaveCSS('border-top-style', 'solid')
      await expect(codeBlockRoot).toHaveCSS('border-top-width', expectedBorderWidth)
      await expect(codeBlock).toHaveCSS('font-family', /JetBrains Mono/)

      const copyButton = codeBlockRoot.getByTestId('note-live-code-copy-button')
      await expect(copyButton).toHaveCSS('position', 'absolute')
      await expect(copyButton).toHaveCSS('width', '28px')
      await expect(copyButton).toHaveCSS('height', '28px')

      await expect(copyButton).toBeVisible()
      await expect(copyButton).toHaveAttribute('aria-label', 'Copy code block')
      await expect(copyButton).toHaveAttribute('title', 'Copy code block')
      await expect(copyButton).not.toContainText('Copy')
      await copyButton.click()

      await expect(copyButton).toHaveAttribute('data-state', 'copied')

      await expect(codeBlock).toHaveText('const value = 42\nconsole.log(value)')

      await focusFirstCodeBlock(page)
      await page.keyboard.press('End')
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('End')
      await page.keyboard.press('Enter')
      await page.keyboard.type('return value')

      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain('```\nconst value = 42\nconsole.log(value)\nreturn value\n```')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('highlights Python and JavaScript fenced code blocks', async () => {
    const initialMarkdown = [
      'Before',
      '',
      '```py',
      '# python comment',
      'def greet(name):',
      '    return "hello"',
      '```',
      '',
      '```js',
      '// javascript comment',
      'function greet(name) {',
      '  const message = "hello " + name',
      '  return message',
      '}',
      '```',
      '',
      'After'
    ].join('\n')
    const vaultRoot = await createFixtureVault(initialMarkdown)
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      const editor = page.getByTestId('note-block-editor')
      const pythonBlock = editor.locator('.note-live-code-block[data-language="py"]')
      const javascriptBlock = editor.locator('.note-live-code-block[data-language="js"]')

      await expect(pythonBlock).toBeVisible({ timeout: 15_000 })
      await expect(javascriptBlock).toBeVisible({ timeout: 15_000 })
      await expect(pythonBlock.locator('.code-token-comment')).toContainText('python comment')
      await expect(pythonBlock.getByText('def', { exact: true })).toBeVisible()
      await expect(pythonBlock.locator('.code-token-string')).toContainText('"hello"')
      await expect(javascriptBlock.locator('.code-token-comment')).toContainText(
        'javascript comment'
      )
      await expect(javascriptBlock.getByText('const', { exact: true })).toBeVisible()
      await expect(javascriptBlock.getByText('greet', { exact: true })).toBeVisible()
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('leaves fenced code blocks with vertical arrow keys at their boundaries', async () => {
    const initialMarkdown = ['Before', '', '```ts', 'alpha', 'beta', '```', '', 'After'].join('\n')
    const vaultRoot = await createFixtureVault(initialMarkdown)
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      const editorRoot = page.getByTestId('note-block-editor')
      const codeBlock = editorRoot.locator('.milkdown-code-block').first()
      await expect(codeBlock).toBeVisible({ timeout: 15_000 })

      await codeBlock.getByText('alpha', { exact: true }).click({ position: { x: 4, y: 8 } })
      await page.keyboard.press('Home')
      await page.keyboard.press('ArrowUp')

      let selection = await getEditorSelectionState(page)
      expect(selection.anchorText).toBe('Before')

      await codeBlock.getByText('beta', { exact: true }).click({ position: { x: 4, y: 8 } })
      await page.keyboard.press('End')
      await page.keyboard.press('ArrowDown')

      selection = await getEditorSelectionState(page)
      expect(selection.anchorText).toBe('After')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('leaves fenced code blocks with horizontal arrow keys at their boundaries', async () => {
    const initialMarkdown = ['Before', '', '```ts', 'alpha', '```', '', 'After'].join('\n')
    const vaultRoot = await createFixtureVault(initialMarkdown)
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      const editorRoot = page.getByTestId('note-block-editor')
      const codeBlock = editorRoot.locator('.milkdown-code-block').first()
      await expect(codeBlock).toBeVisible({ timeout: 15_000 })

      await codeBlock.getByText('alpha', { exact: true }).click({ position: { x: 4, y: 8 } })
      await page.keyboard.press('Home')
      await page.keyboard.press('ArrowLeft')

      let selection = await getEditorSelectionState(page)
      expect(selection.anchorText).toBe('Before')

      await codeBlock.getByText('alpha', { exact: true }).click({ position: { x: 4, y: 8 } })
      await page.keyboard.press('End')
      await page.keyboard.press('ArrowRight')

      selection = await getEditorSelectionState(page)
      expect(selection.anchorText).toBe('After')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('leaves fenced code blocks with vertical arrow keys in Vim normal mode', async () => {
    const initialMarkdown = ['Before', '', '```ts', 'alpha', 'beta', '```', '', 'After'].join('\n')
    const vaultRoot = await createFixtureVault(initialMarkdown)
    await fs.writeFile(
      path.join(vaultRoot, 'settings.json'),
      JSON.stringify({ editorVimModeEnabled: true }, null, 2),
      'utf-8'
    )
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      const editorRoot = page.getByTestId('note-block-editor')
      const codeBlock = editorRoot.locator('.milkdown-code-block').first()
      await expect(codeBlock).toBeVisible({ timeout: 15_000 })

      await codeBlock.getByText('alpha', { exact: true }).click({ position: { x: 4, y: 8 } })
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('normal')
      await page.keyboard.press('0')
      await page.keyboard.press('ArrowUp')

      expect(await getCurrentVimCursorChar(page)).toBe('B')

      await codeBlock.getByText('beta', { exact: true }).click({ position: { x: 4, y: 8 } })
      await page.keyboard.press('$')
      await page.keyboard.press('ArrowDown')

      expect(await getCurrentVimCursorChar(page)).toBe('A')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('supports Vim motions and edits inside code blocks', async () => {
    const initialMarkdown = ['Before', '', '```ts', 'alpha', '```', '', 'After'].join('\n')
    const vaultRoot = await createFixtureVault(initialMarkdown)
    await fs.writeFile(
      path.join(vaultRoot, 'settings.json'),
      JSON.stringify({ editorVimModeEnabled: true }, null, 2),
      'utf-8'
    )
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      await page.getByText('Before', { exact: true }).click({ position: { x: 4, y: 8 } })
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('normal')

      await page.keyboard.press('j')
      await page.keyboard.press('0')
      await page.keyboard.press('i')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('insert')
      await page.keyboard.type('z')
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('normal')
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain('```ts\nzalpha\n```')

      await page.keyboard.press('x')
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain('```ts\nzlpha\n```')

      await page.keyboard.press('j')
      await page.keyboard.press('i')
      await page.keyboard.type('!')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('insert')
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain('!After')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('supports core Vim mode without intercepting slash completion', async () => {
    const vaultRoot = await createFixtureVault('')
    await fs.writeFile(
      path.join(vaultRoot, 'settings.json'),
      JSON.stringify(
        {
          editorVimModeEnabled: true,
          editorVimKeyMappings: [
            {
              id: 'escape-ij',
              mode: 'insert',
              sequence: 'ij',
              action: 'enterNormalMode'
            }
          ]
        },
        null,
        2
      ),
      'utf-8'
    )
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      const editor = page
        .locator('[data-testid="note-block-editor"] [contenteditable="true"]')
        .first()
      await editor.click()

      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('insert')
      await page.keyboard.type('abc')
      await expect.poll(async () => (await getCurrentNoteSnapshot(page)).content).toBe('abc')

      await page.keyboard.press('Escape')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('normal')
      await expect(page.getByTestId('note-vim-mode-badge-icon')).toHaveCount(0)
      await expect(page.getByTestId('note-block-editor')).toHaveAttribute('data-vim-mode', 'normal')
      await expect(
        page.locator(
          '[data-testid="note-block-editor"] .note-vim-block-cursor-char, [data-testid="note-block-editor"] .note-vim-block-cursor-empty'
        )
      ).toHaveCount(1)
      const badgeMetrics = await page.getByTestId('note-vim-mode-badge').evaluate((node) => {
        const element = node as HTMLElement
        const rect = element.getBoundingClientRect()
        return {
          width: rect.width,
          height: rect.height,
          scrollWidth: element.scrollWidth,
          clientWidth: element.clientWidth,
          scrollHeight: element.scrollHeight,
          clientHeight: element.clientHeight,
          whiteSpace: window.getComputedStyle(element).whiteSpace
        }
      })
      expect(badgeMetrics.width).toBeGreaterThan(20)
      expect(badgeMetrics.height).toBeGreaterThan(10)
      expect(badgeMetrics.scrollWidth).toBeLessThanOrEqual(badgeMetrics.clientWidth + 1)
      expect(badgeMetrics.scrollHeight).toBeLessThanOrEqual(badgeMetrics.clientHeight + 1)
      expect(badgeMetrics.whiteSpace).toBe('nowrap')
      await page.keyboard.press('h')
      await page.keyboard.press('j')
      await page.keyboard.press('k')
      await page.keyboard.press('l')
      await expect.poll(async () => (await getCurrentNoteSnapshot(page)).content).toBe('abc')

      await page.keyboard.press('i')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('insert')
      await expect(page.getByTestId('note-block-editor')).toHaveAttribute('data-vim-mode', 'insert')
      await expect(
        page.locator(
          '[data-testid="note-block-editor"] .note-vim-block-cursor-char, [data-testid="note-block-editor"] .note-vim-block-cursor-empty'
        )
      ).toHaveCount(0)
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A')
      await page.keyboard.press('Backspace')
      await page.keyboard.type('xyij')
      await expect.poll(async () => (await getCurrentNoteSnapshot(page)).content).toBe('xy')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('normal')

      await page.keyboard.press('i')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('insert')
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A')
      await page.keyboard.press('Backspace')

      await page.keyboard.type('/h2')
      await expect(page.getByTestId('note-slash-completion')).toBeVisible({ timeout: 10_000 })
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('note-slash-completion')).toBeHidden()
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('insert')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('shows a rectangular block cursor in Vim normal mode', async () => {
    const vaultRoot = await createFixtureVault('abc\n')
    await fs.writeFile(
      path.join(vaultRoot, 'settings.json'),
      JSON.stringify({ editorVimModeEnabled: true }, null, 2),
      'utf-8'
    )
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')
      await page.getByText('abc', { exact: true }).click({ position: { x: 4, y: 8 } })
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('normal')

      const cursor = page.locator('[data-testid="note-block-editor"] .note-vim-block-cursor-char')
      await expect(cursor).toHaveCount(1)

      const cursorMetrics = await cursor.evaluate((node) => {
        const element = node as HTMLElement
        const rect = element.getBoundingClientRect()
        const styles = window.getComputedStyle(element)
        const editor = element.closest('.ProseMirror')
        const resolveColor = (property: 'backgroundColor' | 'color', token: string): string => {
          const probe = document.createElement('span')
          probe.style[property] = `var(${token})`
          document.body.append(probe)
          const value = window.getComputedStyle(probe)[property]
          probe.remove()
          return value
        }

        return {
          display: styles.display,
          backgroundColor: styles.backgroundColor,
          color: styles.color,
          expectedBackgroundColor: resolveColor('backgroundColor', '--primary'),
          expectedColor: resolveColor('color', '--primary-foreground'),
          borderRadius: styles.borderRadius,
          width: rect.width,
          height: rect.height,
          caretColor: editor ? window.getComputedStyle(editor).caretColor : null
        }
      })

      expect(cursorMetrics.display).toBe('inline-block')
      expect(cursorMetrics.backgroundColor).toBe(cursorMetrics.expectedBackgroundColor)
      expect(cursorMetrics.color).toBe(cursorMetrics.expectedColor)
      expect(cursorMetrics.borderRadius).toBe('0px')
      expect(cursorMetrics.width).toBeGreaterThan(0)
      expect(cursorMetrics.height).toBeGreaterThan(cursorMetrics.width)
      expect(cursorMetrics.caretColor).toBe('rgba(0, 0, 0, 0)')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('keeps normal-mode h and l inside the current logical line', async () => {
    const vaultRoot = await createFixtureVault('Alpha\nBeta\n')
    await fs.writeFile(
      path.join(vaultRoot, 'settings.json'),
      JSON.stringify({ editorVimModeEnabled: true }, null, 2),
      'utf-8'
    )
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      const editorRoot = page.getByTestId('note-block-editor')

      await editorRoot.getByText('Alpha', { exact: true }).click()
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('normal')

      await page.keyboard.press('$')
      await page.keyboard.press('l')
      const alphaCursor = await getEditorSelectionState(page)
      expect(alphaCursor.anchorInEditor).toBe(true)
      expect(alphaCursor.anchorText).toBe('Alpha')
      expect(alphaCursor.anchorTextLength).not.toBeNull()
      expect(alphaCursor.anchorOffset).toBe((alphaCursor.anchorTextLength ?? 1) - 1)

      await page.keyboard.press('a')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('insert')
      await page.keyboard.type('!')
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('normal')
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain('Alpha!\nBeta')

      await editorRoot.getByText('Beta', { exact: true }).click()
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('normal')

      await page.keyboard.press('0')
      await page.keyboard.press('h')
      const betaCursor = await getEditorSelectionState(page)
      expect(betaCursor.anchorInEditor).toBe(true)
      expect(betaCursor.anchorText).toBe('Beta')
      expect(betaCursor.anchorOffset).toBe(0)

      await page.keyboard.press('i')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('insert')
      await page.keyboard.type('?')
      await page.keyboard.press('Escape')
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain('Alpha!\n?Beta')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('moves j and k symmetrically through plain blockquotes', async () => {
    const vaultRoot = await createFixtureVault(
      'Above paragraph\n\n> Quoted middle\n\nBelow paragraph\n'
    )
    await fs.writeFile(
      path.join(vaultRoot, 'settings.json'),
      JSON.stringify({ editorVimModeEnabled: true }, null, 2),
      'utf-8'
    )
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      const editorRoot = page.getByTestId('note-block-editor')
      await editorRoot.getByText('Quoted middle', { exact: true }).click()
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('normal')

      await page.keyboard.press('j')
      let cursor = await getEditorSelectionState(page)
      expect(cursor.anchorInEditor).toBe(true)
      expect(cursor.anchorText).toBe('Below paragraph')

      await page.keyboard.press('k')
      cursor = await getEditorSelectionState(page)
      expect(cursor.anchorText).toBe('Quoted middle')

      await page.keyboard.press('k')
      cursor = await getEditorSelectionState(page)
      expect(cursor.anchorText).toBe('Above paragraph')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('moves j and k symmetrically through styled callouts', async () => {
    const vaultRoot = await createFixtureVault(
      'Above paragraph\n\n> [!NOTE] Callout title\n\nBelow paragraph\n'
    )
    await fs.writeFile(
      path.join(vaultRoot, 'settings.json'),
      JSON.stringify({ editorVimModeEnabled: true }, null, 2),
      'utf-8'
    )
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      const editorRoot = page.getByTestId('note-block-editor')
      await editorRoot.getByText('Callout title').click()
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('normal')

      await page.keyboard.press('j')
      let cursor = await getEditorSelectionState(page)
      expect(cursor.anchorInEditor).toBe(true)
      expect(cursor.anchorText).toBe('Below paragraph')

      await page.keyboard.press('k')
      cursor = await getEditorSelectionState(page)
      expect(cursor.anchorText).toContain('Callout title')

      await page.keyboard.press('k')
      cursor = await getEditorSelectionState(page)
      expect(cursor.anchorText).toBe('Above paragraph')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('preserves a sticky column across repeated j and k moves', async () => {
    const vaultRoot = await createFixtureVault(
      'Alpha target zone\n\n> Short\n\nWider paragraph ending\n'
    )
    await fs.writeFile(
      path.join(vaultRoot, 'settings.json'),
      JSON.stringify({ editorVimModeEnabled: true }, null, 2),
      'utf-8'
    )
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      const editorRoot = page.getByTestId('note-block-editor')
      await editorRoot.getByText('Alpha target zone', { exact: true }).click()
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('normal')

      await page.keyboard.press('0')
      for (let index = 0; index < 10; index += 1) {
        await page.keyboard.press('l')
      }

      const initialCursor = await getEditorSelectionState(page)
      expect(initialCursor.anchorText).toBe('Alpha target zone')
      expect(initialCursor.anchorOffset).toBe(10)

      await page.keyboard.press('j')
      await page.keyboard.press('j')
      await page.keyboard.press('k')
      await page.keyboard.press('k')

      const finalCursor = await getEditorSelectionState(page)
      expect(finalCursor.anchorText).toBe('Alpha target zone')
      expect(finalCursor.anchorOffset).toBe(initialCursor.anchorOffset)
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('treats wrapped content as one logical line for j and k', async () => {
    const wrappedLine =
      'This wrapped logical line is intentionally long so the note editor has to render it across multiple visual rows before the next real line begins. '.repeat(
        4
      )
    const vaultRoot = await createFixtureVault(`${wrappedLine}\nBelow logical line\n`)
    await fs.writeFile(
      path.join(vaultRoot, 'settings.json'),
      JSON.stringify({ editorVimModeEnabled: true }, null, 2),
      'utf-8'
    )
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      const editorRoot = page.getByTestId('note-block-editor')
      const wrappedLineLocator = editorRoot.getByText(wrappedLine, { exact: true })
      const wrappedMetrics = await wrappedLineLocator.evaluate((node) => {
        const rect = (node as HTMLElement).getBoundingClientRect()
        return {
          height: rect.height
        }
      })
      expect(wrappedMetrics.height).toBeGreaterThan(30)

      await wrappedLineLocator.click()
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('normal')

      await page.keyboard.press('j')
      let cursor = await getEditorSelectionState(page)
      expect(cursor.anchorInEditor).toBe(true)
      expect(cursor.anchorText).toBe('Below logical line')

      await page.keyboard.press('k')
      cursor = await getEditorSelectionState(page)
      expect(cursor.anchorText).toContain('This wrapped logical line is intentionally long')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('supports Vim visual character and line selections', async () => {
    const vaultRoot = await createFixtureVault('')
    await fs.writeFile(
      path.join(vaultRoot, 'settings.json'),
      JSON.stringify({ editorVimModeEnabled: true }, null, 2),
      'utf-8'
    )
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      const editor = page
        .locator('[data-testid="note-block-editor"] [contenteditable="true"]')
        .first()
      await editor.click()

      await page.keyboard.type('abc')
      await expect.poll(async () => (await getCurrentNoteSnapshot(page)).content).toBe('abc')

      await page.keyboard.press('Escape')
      await page.keyboard.press('g')
      await page.keyboard.press('g')
      await page.keyboard.press('v')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('visual')
      await expect(page.getByTestId('note-block-editor')).toHaveAttribute('data-vim-mode', 'visual')
      await page.keyboard.press('l')
      await page.keyboard.press('l')
      await page.keyboard.press('d')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('normal')
      await expect.poll(async () => (await getCurrentNoteSnapshot(page)).content).toBe('')

      await page.keyboard.press('i')
      await page.keyboard.type('one')
      await page.keyboard.press('Enter')
      await page.keyboard.type('two')
      await expect.poll(async () => (await getCurrentNoteSnapshot(page)).content).toContain('two')

      await page.keyboard.press('Escape')
      await page.keyboard.press('g')
      await page.keyboard.press('g')
      await page.keyboard.press('V')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('visualLine')
      await expect(page.getByTestId('note-block-editor')).toHaveAttribute(
        'data-vim-mode',
        'visualLine'
      )
      await page.keyboard.press('j')
      await page.keyboard.press('y')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('normal')
      await expect.poll(async () => (await getCurrentNoteSnapshot(page)).content).toContain('one')
      await expect
        .poll(async () => page.evaluate(() => navigator.clipboard.readText()))
        .toContain('one')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('supports Vim change operators in plain text', async () => {
    const vaultRoot = await createFixtureVault('alpha beta gamma\n')
    await fs.writeFile(
      path.join(vaultRoot, 'settings.json'),
      JSON.stringify({ editorVimModeEnabled: true }, null, 2),
      'utf-8'
    )
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      await page.getByText('alpha beta gamma', { exact: true }).click({ position: { x: 4, y: 8 } })
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('normal')

      await page.keyboard.press('c')
      await page.keyboard.press('e')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('insert')
      await page.keyboard.type('omega')
      await page.keyboard.press('Escape')
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain('omega beta gamma')

      await page.keyboard.press('w')
      await page.keyboard.press('d')
      await page.keyboard.press('e')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('normal')
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain('omega  gamma')

      await page.keyboard.press('w')
      await page.keyboard.press('C')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('insert')
      await page.keyboard.type('delta')
      await page.keyboard.press('Escape')
      await expect
        .poll(
          async () => (await getCurrentNoteSnapshot(page)).content.replace(/\r\n/g, '\n').trim(),
          {
            timeout: 15_000
          }
        )
        .toBe('omega  delta')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('supports Vim word motions in plain text', async () => {
    const vaultRoot = await createFixtureVault('map sun wax\n')
    await fs.writeFile(
      path.join(vaultRoot, 'settings.json'),
      JSON.stringify({ editorVimModeEnabled: true }, null, 2),
      'utf-8'
    )
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      await page.getByText('map sun wax', { exact: true }).click({ position: { x: 4, y: 8 } })
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('normal')

      await page.keyboard.press('0')
      await expect.poll(async () => getCurrentVimCursorChar(page)).toBe('m')

      await page.keyboard.press('e')
      await expect.poll(async () => getCurrentVimCursorChar(page)).toBe('p')
      await page.keyboard.press('e')
      await expect.poll(async () => getCurrentVimCursorChar(page)).toBe('n')
      await page.keyboard.press('e')
      await expect.poll(async () => getCurrentVimCursorChar(page)).toBe('x')

      await page.keyboard.press('0')
      await expect.poll(async () => getCurrentVimCursorChar(page)).toBe('m')
      await page.keyboard.press('w')
      await expect.poll(async () => getCurrentVimCursorChar(page)).toBe('s')
      await page.keyboard.press('w')
      await expect.poll(async () => getCurrentVimCursorChar(page)).toBe('w')
      await page.keyboard.press('b')
      await expect.poll(async () => getCurrentVimCursorChar(page)).toBe('s')
      await page.keyboard.press('b')
      await expect.poll(async () => getCurrentVimCursorChar(page)).toBe('m')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('supports Vim change operators inside code blocks', async () => {
    const initialMarkdown = ['Before', '', '```ts', 'alpha beta', '```'].join('\n')
    const vaultRoot = await createFixtureVault(initialMarkdown)
    await fs.writeFile(
      path.join(vaultRoot, 'settings.json'),
      JSON.stringify({ editorVimModeEnabled: true }, null, 2),
      'utf-8'
    )
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      await page.getByText('alpha beta', { exact: true }).click({ position: { x: 6, y: 10 } })
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('normal')

      await page.keyboard.press('c')
      await page.keyboard.press('e')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('insert')
      await page.keyboard.type('omega')
      await page.keyboard.press('Escape')
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain('```ts\nomega beta\n```')

      await page.keyboard.press('w')
      await page.keyboard.press('C')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('insert')
      await page.keyboard.type('tail')
      await page.keyboard.press('Escape')
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain('```ts\nomega tail\n```')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('supports Vim change in visual character and line modes', async () => {
    const vaultRoot = await createFixtureVault('')
    await fs.writeFile(
      path.join(vaultRoot, 'settings.json'),
      JSON.stringify({ editorVimModeEnabled: true }, null, 2),
      'utf-8'
    )
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      const editor = page
        .locator('[data-testid="note-block-editor"] [contenteditable="true"]')
        .first()
      await editor.click()

      await page.keyboard.type('abc')
      await expect.poll(async () => (await getCurrentNoteSnapshot(page)).content).toBe('abc')

      await page.keyboard.press('Escape')
      await page.keyboard.press('g')
      await page.keyboard.press('g')
      await page.keyboard.press('v')
      await page.keyboard.press('l')
      await page.keyboard.press('l')
      await page.keyboard.press('c')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('insert')
      await page.keyboard.type('Z')
      await page.keyboard.press('Escape')
      await expect.poll(async () => (await getCurrentNoteSnapshot(page)).content).toBe('Z')

      await page.keyboard.press('i')
      await page.keyboard.type('one')
      await page.keyboard.press('Enter')
      await page.keyboard.type('two')
      await page.keyboard.press('Enter')
      await page.keyboard.type('three')
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toContain('three')

      await page.keyboard.press('Escape')
      await page.keyboard.press('g')
      await page.keyboard.press('g')
      await page.keyboard.press('V')
      await page.keyboard.press('j')
      await page.keyboard.press('c')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('insert')
      await page.keyboard.type('replacement')
      await page.keyboard.press('Escape')
      await expect
        .poll(
          async () => (await getCurrentNoteSnapshot(page)).content.replace(/\r\n/g, '\n').trim(),
          {
            timeout: 15_000
          }
        )
        .toBe('replacement\nthree')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('dd removes the current line instead of leaving an empty block', async () => {
    const vaultRoot = await createFixtureVault('Alpha\nBeta\n')
    await fs.writeFile(
      path.join(vaultRoot, 'settings.json'),
      JSON.stringify({ editorVimModeEnabled: true }, null, 2),
      'utf-8'
    )
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      await page.getByText('Alpha', { exact: true }).click()
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('normal')

      await page.keyboard.press('d')
      await page.keyboard.press('d')

      await expect
        .poll(async () => {
          const snapshot = await getCurrentNoteSnapshot(page)
          return snapshot.content.replace(/\r\n/g, '\n').trim()
        })
        .toBe('Beta')

      await expect
        .poll(() => getVisibleNoteBlocks(page))
        .toEqual([
          {
            type: 'paragraph',
            text: 'Beta'
          }
        ])
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('O opens a new line above and places the cursor in the inserted line', async () => {
    const vaultRoot = await createFixtureVault('Alpha\nBeta\n')
    await fs.writeFile(
      path.join(vaultRoot, 'settings.json'),
      JSON.stringify({ editorVimModeEnabled: true }, null, 2),
      'utf-8'
    )
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      await page.getByText('Beta', { exact: true }).click()
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('normal')

      await page.keyboard.press('O')
      await expect(page.getByTestId('note-vim-mode-badge')).toHaveText('insert')

      let cursor = await getEditorSelectionState(page)
      expect(cursor.anchorInEditor).toBe(true)
      expect(cursor.anchorText).toBe('')
      expect(cursor.anchorOffset).toBe(0)

      await page.keyboard.type('Inserted above')
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content.replace(/\r\n/g, '\n'), {
          timeout: 15_000
        })
        .toBe('Alpha\nInserted above\nBeta')

      cursor = await getEditorSelectionState(page)
      expect(cursor.anchorText).toBe('Inserted above')
      expect(cursor.anchorOffset).toBe('Inserted above'.length)
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('keeps inserted blank lines when switching notes', async () => {
    const vaultRoot = await createFixtureVault('')
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')
      await replaceEditorContent(page, ['Alpha', '', 'Beta'])

      const visibleBlocksBeforeSwitch = await getVisibleNoteBlocks(page)
      expect(visibleBlocksBeforeSwitch.some((block) => block.text === 'Alpha')).toBe(true)
      expect(visibleBlocksBeforeSwitch.some((block) => block.text === 'Beta')).toBe(true)

      await openNote(page, 'beta.md')
      await openNote(page, 'alpha.md')

      const visibleBlocksAfterSwitch = await getVisibleNoteBlocks(page)
      const afterSwitch = await getCurrentNoteSnapshot(page)
      expect(visibleBlocksAfterSwitch).toEqual(visibleBlocksBeforeSwitch)
      expect(afterSwitch.path).toBe('alpha.md')
      expect(afterSwitch.content).toContain('Alpha')
      expect(afterSwitch.content).toContain('Beta')

      await expect
        .poll(() => readNoteFromDisk(page, 'alpha.md'), { timeout: 15_000 })
        .toBe(afterSwitch.content)
      await expect
        .poll(
          async () =>
            JSON.stringify(
              getPersistedVisibleBlocks(await readNoteDocumentFromDisk(page, 'alpha.md'))
            ),
          { timeout: 15_000 }
        )
        .toBe(JSON.stringify(visibleBlocksBeforeSwitch))
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('keeps paragraph spacing stable when switching notes', async () => {
    const vaultRoot = await createFixtureVault('Alpha\n\nBeta\n')
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')
      const editor = page
        .locator('[data-testid="note-block-editor"] [contenteditable="true"]')
        .first()
      await editor.click()
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A')
      await page.keyboard.press('Backspace')
      await page.keyboard.type('Alpha')
      await page.keyboard.press('Enter')
      await page.keyboard.type('Beta')

      const visibleBlocksBeforeSwitch = await getVisibleNoteBlocks(page)
      expect(visibleBlocksBeforeSwitch.some((block) => block.text === 'Alpha')).toBe(true)
      expect(visibleBlocksBeforeSwitch.some((block) => block.text === 'Beta')).toBe(true)

      await openNote(page, 'beta.md')
      await openNote(page, 'alpha.md')

      const visibleBlocksAfterSwitch = await getVisibleNoteBlocks(page)
      const afterSwitch = await getCurrentNoteSnapshot(page)
      expect(visibleBlocksAfterSwitch).toEqual(visibleBlocksBeforeSwitch)
      expect(afterSwitch.path).toBe('alpha.md')
      expect(afterSwitch.content).toContain('Alpha')
      expect(afterSwitch.content).toContain('Beta')

      await expect
        .poll(() => readNoteFromDisk(page, 'alpha.md'), { timeout: 15_000 })
        .toBe(afterSwitch.content)
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('does not rewrite blank spacer lines when reopening the app', async () => {
    const vaultRoot = await createFixtureVault('')
    let electronApp: ElectronApplication | null = null
    let page: Page

    try {
      ;({ electronApp, page } = await launchWithFixture(vaultRoot))

      await openNote(page, 'alpha.md')
      await replaceEditorContent(page, ['Alpha', '', 'Beta'])

      const visibleBlocksBeforeRestart = await getVisibleNoteBlocks(page)
      expect(visibleBlocksBeforeRestart.some((block) => block.text === 'Alpha')).toBe(true)
      expect(visibleBlocksBeforeRestart.some((block) => block.text === 'Beta')).toBe(true)
      const gapBeforeRestart = await getEditorTextGap(page, 'Alpha', 'Beta')
      expect(gapBeforeRestart).toBeGreaterThan(0)

      const snapshotBeforeRestart = await getCurrentNoteSnapshot(page)
      expect(snapshotBeforeRestart.content).toContain('Alpha')
      expect(snapshotBeforeRestart.content).toContain('Beta')
      await expect
        .poll(() => readNoteFromDisk(page, 'alpha.md'), { timeout: 15_000 })
        .toBe(snapshotBeforeRestart.content)
      expect(
        getPersistedVisibleBlocks(await readNoteDocumentFromVault(vaultRoot, 'alpha.md'))
      ).toEqual(visibleBlocksBeforeRestart)

      await electronApp.close()
      electronApp = null

      expect(
        getPersistedVisibleBlocks(await readNoteDocumentFromVault(vaultRoot, 'alpha.md'))
      ).toEqual(visibleBlocksBeforeRestart)
      ;({ electronApp, page } = await launchWithFixture(vaultRoot))
      expect(
        getPersistedVisibleBlocks(await readNoteDocumentFromVault(vaultRoot, 'alpha.md'))
      ).toEqual(visibleBlocksBeforeRestart)

      try {
        await expect
          .poll(async () => (await getCurrentNoteSnapshot(page)).path, { timeout: 5_000 })
          .toBe('alpha.md')
      } catch {
        await openNote(page, 'alpha.md')
      }

      await page.waitForTimeout(1000)
      expect(
        getPersistedVisibleBlocks(await readNoteDocumentFromVault(vaultRoot, 'alpha.md'))
      ).toEqual(visibleBlocksBeforeRestart)

      await expect
        .poll(async () => JSON.stringify(await getCurrentNoteSnapshot(page)), { timeout: 15_000 })
        .toBe(
          JSON.stringify({
            path: 'alpha.md',
            content: snapshotBeforeRestart.content
          })
        )
      await expect
        .poll(async () => (await getCurrentNoteSnapshot(page)).content, { timeout: 15_000 })
        .toBe(snapshotBeforeRestart.content)
      const gapAfterRestart = await getEditorTextGap(page, 'Alpha', 'Beta')
      expect(gapAfterRestart).toBe(gapBeforeRestart)

      await page.waitForTimeout(1000)
      const stableGapAfterRestart = await getEditorTextGap(page, 'Alpha', 'Beta')
      expect(stableGapAfterRestart).toBe(gapBeforeRestart)

      await expect
        .poll(() => readNoteFromDisk(page, 'alpha.md'), { timeout: 15_000 })
        .toBe(snapshotBeforeRestart.content)
      await expect
        .poll(
          async () =>
            JSON.stringify(
              getPersistedVisibleBlocks(await readNoteDocumentFromDisk(page, 'alpha.md'))
            ),
          { timeout: 15_000 }
        )
        .toBe(JSON.stringify(visibleBlocksBeforeRestart))
    } finally {
      await electronApp?.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('matches project title styling while renaming a notebook title', async () => {
    const vaultRoot = await createFixtureVault('Alpha note\n')
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')

      const titleArea = page.getByTestId('note-title-area')
      await titleArea.getByRole('button', { name: 'alpha', exact: true }).click()
      const titleInput = titleArea.locator('input[type="text"]')
      await expect(titleInput).toBeFocused()
      await expect
        .poll(() =>
          titleInput.evaluate((element) => {
            const styles = window.getComputedStyle(element)
            return {
              backgroundColor: styles.backgroundColor,
              borderTopWidth: styles.borderTopWidth,
              fontSize: styles.fontSize,
              fontWeight: styles.fontWeight
            }
          })
        )
        .toEqual({
          backgroundColor: 'rgba(0, 0, 0, 0)',
          borderTopWidth: '0px',
          fontSize: '30px',
          fontWeight: '700'
        })

      const titleSelectionStyles = await titleInput.evaluate((element) => {
        const probe = document.createElement('span')
        probe.style.backgroundColor = 'var(--selection-background)'
        probe.style.color = 'var(--selection-foreground)'
        document.body.append(probe)
        const expectedBackgroundColor = getComputedStyle(probe).backgroundColor
        const expectedColor = getComputedStyle(probe).color
        probe.remove()

        const selectionStyles = getComputedStyle(element, '::selection')
        return {
          backgroundColor: selectionStyles.backgroundColor,
          color: selectionStyles.color,
          expectedBackgroundColor,
          expectedColor
        }
      })

      expect(titleSelectionStyles.backgroundColor).toBe(
        titleSelectionStyles.expectedBackgroundColor
      )
      expect(titleSelectionStyles.color).toBe(titleSelectionStyles.expectedColor)
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('lets the note title and tags scroll with note content', async () => {
    const filler = Array.from({ length: 80 }, (_, index) => `Paragraph ${index + 1}`).join('\n\n')
    const vaultRoot = await createFixtureVault(`# Alpha\n\n${filler}`, ['focus'])
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    const readTitleMetrics = async (): Promise<{
      clientHeight: number
      position: string
      scrollHeight: number
      scrollTop: number
      surfaceTop: number
      titleHeight: number
      titleTop: number
    }> =>
      page.evaluate(() => {
        const surface = document.querySelector<HTMLElement>('.note-editor-surface')
        const title = document.querySelector<HTMLElement>('[data-testid="note-title-area"]')
        const scrollContainer = document.querySelector<HTMLElement>(
          '[data-testid="note-editor-scroll"]'
        )
        if (!surface || !title || !scrollContainer) {
          throw new Error('Note title area is not mounted')
        }

        const surfaceRect = surface.getBoundingClientRect()
        const titleRect = title.getBoundingClientRect()

        return {
          clientHeight: scrollContainer.clientHeight,
          position: window.getComputedStyle(title).position,
          scrollHeight: scrollContainer.scrollHeight,
          scrollTop: scrollContainer.scrollTop,
          surfaceTop: surfaceRect.top,
          titleHeight: titleRect.height,
          titleTop: titleRect.top
        }
      })

    try {
      await openNote(page, 'alpha.md')
      await expect(page.getByTestId('note-block-editor')).toBeVisible({ timeout: 20_000 })

      const titleArea = page.getByTestId('note-title-area')
      await expect(titleArea).toHaveAttribute('data-scroll-state', 'visible')

      const initialMetrics = await readTitleMetrics()
      expect(initialMetrics.scrollHeight).toBeGreaterThan(initialMetrics.clientHeight)
      expect(initialMetrics.position).toBe('static')
      expect(initialMetrics.titleHeight).toBeGreaterThan(0)
      expect(Math.abs(initialMetrics.titleTop - initialMetrics.surfaceTop)).toBeLessThanOrEqual(1)

      await page.getByRole('button', { name: 'Note tags selection', exact: true }).click()
      const tagPopover = page.getByTestId('note-tags-editor-popover')
      await expect(tagPopover).toBeVisible()
      await tagPopover
        .getByRole('combobox', { name: 'Search or add tags', exact: true })
        .press('Escape')
      await expect(tagPopover).toBeHidden()

      await setNoteScrollTop(page, 260)
      await expect.poll(() => getNoteScrollTop(page), { timeout: 15_000 }).toBe(260)
      await expect(titleArea).toHaveAttribute('data-scroll-state', 'visible')
      await expect(titleArea).toHaveAttribute('data-scroll-position', 'flow')

      const scrolledMetrics = await readTitleMetrics()
      expect(scrolledMetrics.position).toBe('static')
      expect(scrolledMetrics.scrollTop).toBe(260)
      expect(scrolledMetrics.titleTop).toBeLessThan(scrolledMetrics.surfaceTop - 100)
      expect(scrolledMetrics.titleHeight).toBe(initialMetrics.titleHeight)

      await setNoteScrollTop(page, 420)
      await expect.poll(() => getNoteScrollTop(page), { timeout: 15_000 }).toBe(420)
      await expect(titleArea).toHaveAttribute('data-scroll-state', 'visible')

      await setNoteScrollTop(page, 520)
      await expect.poll(() => getNoteScrollTop(page), { timeout: 15_000 }).toBe(520)
      await expect(titleArea).toHaveAttribute('data-scroll-state', 'visible')

      await openNote(page, 'beta.md')
      await expect(page.getByTestId('note-title-area')).toHaveAttribute(
        'data-scroll-state',
        'visible'
      )
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })

  test('keeps the title and tags visible while raw markdown scrolls', async () => {
    const filler = Array.from({ length: 160 }, (_, index) => `Raw paragraph ${index + 1}`).join(
      '\n\n'
    )
    const vaultRoot = await createFixtureVault(`# Alpha\n\n${filler}`)
    const { electronApp, page } = await launchWithFixture(vaultRoot)

    try {
      await openNote(page, 'alpha.md')
      await page.getByTestId('note-editor-mode-tab:raw').click()

      const titleArea = page.getByTestId('note-title-area')
      const rawEditor = page.getByTestId('note-raw-editor')
      await expect(rawEditor).toBeVisible()
      await expect(titleArea).toHaveAttribute('data-scroll-state', 'visible')

      await rawEditor.evaluate((element) => {
        ;(element as HTMLTextAreaElement).scrollTop = 260
      })
      await expect(titleArea).toBeVisible()
      await expect(titleArea).toHaveAttribute('data-scroll-state', 'visible')
      await expect(titleArea).toHaveAttribute('data-scroll-position', 'flow')

      await rawEditor.evaluate((element) => {
        ;(element as HTMLTextAreaElement).scrollTop = 120
      })
      await expect(titleArea).toBeVisible()
      await expect(titleArea).toHaveAttribute('data-scroll-state', 'visible')

      await rawEditor.evaluate((element) => {
        ;(element as HTMLTextAreaElement).scrollTop = 0
      })
      await expect(titleArea).toHaveAttribute('data-scroll-state', 'visible')
      await expect(titleArea).toHaveAttribute('data-scroll-position', 'flow')
    } finally {
      await electronApp.close()
      await fs.rm(vaultRoot, { recursive: true, force: true })
    }
  })
})
