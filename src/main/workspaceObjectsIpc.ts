import { z } from 'zod'
import { handleIpc } from './errorReporting'
import type { VaultRuntime } from './runtime'
import { WorkspaceObjectStore } from './workspaceObjectStore'
import { isObjectWorkspace } from './workspaceFormat'
import { sheetDocumentSchema } from '../shared/workspaceObjects'
import { migrateWorkspaceCopy, previewWorkspaceMigration } from './workspaceMigration'
import { calculateSheet } from './sheetCalculation'
import {
  createProjectFromTemplate,
  listProjectTemplates,
  saveProjectTemplate
} from './projectTemplates'

const pathSchema = z.string().trim().min(1).max(512)
const nameSchema = z.string().trim().min(1).max(160)
const projectIconSchema = z.object({
  set: z.enum(['tabler', 'shape', 'lucide']).optional(),
  glyph: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .optional(),
  shape: z.enum(['circle', 'square', 'triangle', 'diamond', 'hex']).optional(),
  variant: z.enum(['filled', 'outlined']).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional()
})

export function registerWorkspaceObjectsIpc(runtime: VaultRuntime): void {
  const store = (write = false): WorkspaceObjectStore => {
    const root = runtime.getCurrentVaultRoot()
    if (write && !isObjectWorkspace(root))
      throw new Error('Migrate a copy of this vault to enable Sheets and Project folders')
    return new WorkspaceObjectStore(root, isObjectWorkspace(root) ? 'workspace' : 'notebooks')
  }
  handleIpc('objects:list', () => store().list())
  handleIpc('objects:sheet-read', (_event, relative: unknown) =>
    store().readSheet(pathSchema.parse(relative))
  )
  handleIpc('objects:sheet-create', async (_event, relative: unknown, title: unknown) => {
    const result = await store(true).createSheet(
      pathSchema.parse(relative),
      nameSchema.parse(title)
    )
    await runtime.refreshWorkspaceObjects(pathSchema.parse(relative))
    return result
  })
  handleIpc(
    'objects:sheet-write',
    async (_event, relative: unknown, document: unknown, revision: unknown) => {
      const result = await store(true).writeSheet(
        pathSchema.parse(relative),
        sheetDocumentSchema.parse(document),
        z.string().nullable().parse(revision)
      )
      await runtime.refreshWorkspaceObjects(pathSchema.parse(relative))
      return result
    }
  )
  handleIpc('objects:calculate', (_event, document: unknown) =>
    calculateSheet(sheetDocumentSchema.parse(document))
  )
  handleIpc('objects:migration-preview', (_event, destination: unknown) =>
    previewWorkspaceMigration(runtime.getCurrentVaultRoot(), pathSchema.parse(destination))
  )
  handleIpc('objects:migration-copy', (_event, destination: unknown, fingerprint: unknown) =>
    migrateWorkspaceCopy(
      runtime.getCurrentVaultRoot(),
      pathSchema.parse(destination),
      z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .parse(fingerprint)
    )
  )
  handleIpc('objects:templates-list', () => listProjectTemplates(runtime.getCurrentVaultRoot()))
  handleIpc('objects:template-save', (_event, projectId: unknown, name: unknown) =>
    saveProjectTemplate(store(true).root, nameSchema.parse(projectId), nameSchema.parse(name))
  )
  handleIpc(
    'objects:template-create',
    async (_event, templateId: unknown, name: unknown, parent: unknown, icon: unknown) => {
      const result = await createProjectFromTemplate(
        store(true).root,
        nameSchema.parse(templateId),
        nameSchema.parse(name),
        z.string().optional().parse(parent),
        projectIconSchema.optional().parse(icon)
      )
      await runtime.refreshWorkspaceObjects(`${result.folderPath}/project.md`)
      return result
    }
  )
}
