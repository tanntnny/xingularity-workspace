import { expect, test, _electron as electron } from '@playwright/test'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  createStoredNoteDocumentFromText,
  serializeStoredNoteDocument
} from '../src/shared/noteDocument'
import type { RendererVaultApi } from '../src/shared/types'
import type { AssistantConversation } from '../src/shared/assistant'
import { createSheetDocument, WORKSPACE_FORMAT_VERSION } from '../src/shared/workspaceObjects'

test('Assistant worker, source preview, review, insertion and undo use an isolated profile', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'workspace-assistant-desktop-'))
  const vault = path.join(directory, 'vault')
  const appData = path.join(directory, 'app-data')
  const userData = path.join(appData, 'xingularity')
  await fs.mkdir(path.join(vault, 'workspace'), { recursive: true })
  await fs.mkdir(path.join(vault, '.xingularity'), { recursive: true })
  await fs.writeFile(
    path.join(vault, '.xingularity', 'workspace-format.json'),
    JSON.stringify({ version: WORKSPACE_FORMAT_VERSION })
  )
  await fs.mkdir(userData, { recursive: true })
  const original = 'Original launch brief.\n'
  await fs.writeFile(
    path.join(vault, 'workspace', 'alpha.md'),
    serializeStoredNoteDocument(createStoredNoteDocumentFromText(original))
  )
  await fs.writeFile(
    path.join(vault, 'workspace', 'Tasks.sheet.json'),
    JSON.stringify(
      createSheetDocument('tasks', 'Tasks', [
        {
          id: 'tasks',
          name: 'Tasks',
          role: 'tasks',
          columns: [
            { id: 'title', key: 'title', name: 'Title', type: 'text', required: true },
            { id: 'status', key: 'status', name: 'Status', type: 'select' },
            { id: 'priority', key: 'priority', name: 'Priority', type: 'select' }
          ],
          rows: []
        }
      ])
    )
  )
  await fs.writeFile(path.join(userData, 'settings.json'), JSON.stringify({ lastVaultPath: vault }))
  // Set appData before the application's branding selects its profile. This cannot touch the real profile.
  const launcher = path.join(directory, 'launch.cjs')
  await fs.writeFile(
    launcher,
    `require('electron').app.setPath('appData', ${JSON.stringify(appData)}); require(${JSON.stringify(path.resolve('out/main/index.js'))})`
  )
  const application = await electron.launch({
    args: [launcher],
    cwd: process.cwd(),
    env: { ...process.env, CI: '1' }
  })
  try {
    const actualProfile = await application.evaluate(({ app }) => app.getPath('userData'))
    expect(actualProfile).toBe(userData)
    const page = await application.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    await page.waitForFunction(() =>
      Boolean((window as unknown as { vaultApi: RendererVaultApi }).vaultApi?.assistant)
    )
    await expect(page.getByTestId('sidebar-page:notes')).toBeVisible({ timeout: 30_000 })
    await page.getByText('alpha', { exact: true }).first().click()
    await expect(page.locator('[data-testid="note-block-editor"]')).toBeVisible()
    const source = await page.evaluate(async () => {
      const api = (window as unknown as { vaultApi: RendererVaultApi }).vaultApi
      const notes = await api.files.listNotes()
      const note = notes.find((note) => note.relPath.endsWith('alpha.md'))!
      return {
        path: note.relPath,
        content: (await api.files.readNoteDocument(note.relPath)).markdown
      }
    })
    const id = randomUUID()
    const conversation: AssistantConversation = {
      id,
      origin: `object:${source.path}`,
      title: 'Rewrite launch brief',
      updatedAt: new Date().toISOString(),
      status: 'completed',
      messages: [
        {
          id: randomUUID(),
          role: 'user',
          text: 'Improve the launch brief',
          sources: [
            {
              vaultRoot: vault,
              id: source.path,
              path: source.path,
              title: 'alpha',
              kind: 'doc',
              scope: 'Entire Doc',
              content: source.content,
              revision: createHash('sha256').update(source.content).digest('hex'),
              truncated: false
            }
          ]
        },
        {
          id: randomUUID(),
          role: 'assistant',
          text: 'Here is a revised draft.',
          reply: {
            answer: 'Here is a revised draft.',
            sources: [{ id: source.path, label: 'alpha' }],
            drafts: [
              { kind: 'text', title: 'Launch brief', content: 'Revised launch brief.' },
              {
                kind: 'grid',
                title: 'Action items',
                columns: ['Title', 'Status', 'Priority'],
                rows: [['Ship launch brief', 'pending', 'medium']]
              }
            ]
          }
        }
      ]
    }
    const history = path.join(
      userData,
      'assistant',
      createHash('sha256').update(vault).digest('hex'),
      'conversations'
    )
    await fs.mkdir(history, { recursive: true })
    await fs.writeFile(path.join(history, `${id}.json`), JSON.stringify(conversation))
    await page.getByRole('button', { name: 'Ask Assistant', exact: true }).click()
    const panel = page.getByTestId('workspace-assistant')
    await expect(panel).toBeVisible()
    await expect(panel.getByText('Here is a revised draft.')).toBeVisible({ timeout: 15_000 })
    // The live worker answers without a credential or external model call.
    const workerStatus = await page.evaluate(() =>
      (window as unknown as { vaultApi: RendererVaultApi }).vaultApi.assistant.status()
    )
    expect(workerStatus.configured).toBe(false)
    await panel.getByRole('button', { name: 'alpha · Entire Doc', exact: true }).click()
    await expect(
      page.getByRole('dialog').getByText(source.content.trim(), { exact: false })
    ).toBeVisible()
    await page.getByRole('button', { name: 'Done', exact: true }).click()
    await panel
      .getByRole('article', { name: 'Draft: Launch brief' })
      .getByRole('button', { name: 'Review', exact: true })
      .click()
    const review = page.getByRole('dialog')
    await expect(review.getByText('Revised launch brief.', { exact: true })).toBeVisible()
    await review.getByRole('button', { name: 'Insert at cursor', exact: true }).click()
    await expect(review).not.toBeVisible()
    const editor = page.locator('[data-testid="note-block-editor"] .cm-content')
    await expect(editor).toContainText('Revised launch brief.')
    await editor.click()
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
    await expect(editor).not.toContainText('Revised launch brief.')
    await expect(editor).toContainText(source.content.trim())
    await expect(
      panel
        .getByRole('article', { name: 'Draft: Launch brief' })
        .getByRole('button', { name: 'Review', exact: true })
    ).toBeDisabled()
    await panel
      .getByRole('article', { name: 'Draft: Action items' })
      .getByRole('button', { name: 'Review', exact: true })
      .click()
    await page.getByRole('combobox', { name: 'Choose draft destination' }).click()
    await page.getByRole('option', { name: 'Tasks', exact: true }).click()
    await expect(
      page.getByRole('dialog').getByRole('button', { name: 'Insert 1 rows', exact: true })
    ).toBeVisible()
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Insert 1 rows', exact: true })
      .click()
    await expect(page.getByRole('dialog')).not.toBeVisible()
    const taskCell = page.getByRole('textbox', { name: 'Title, row 1', exact: true })
    await expect(taskCell).toHaveValue('Ship launch brief')
    await page.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect(taskCell).not.toBeVisible()
    await page.screenshot({ path: path.join(directory, 'assistant-desktop.png') })
  } finally {
    await application.close()
    await fs.rm(directory, { recursive: true, force: true })
  }
})
