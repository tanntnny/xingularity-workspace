import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import matter from 'gray-matter'
import { WorkspaceObjectStore } from './workspaceObjectStore'
import { commitObjectFiles, withObjectOperation } from './workspaceObjectTransaction'
import { withWorkspaceMutationLock } from './workspaceMutationLock'
import { isSheetPath, sheetDocumentSchema, type SheetDocument } from '../shared/workspaceObjects'
import { normalizeProjectIcon } from '../shared/projectIcons'
import type { ProjectIconInput } from '../shared/types'
import { createEmptyExcalidrawFileDocument } from '../shared/excalidrawFile'
import { joinSafe } from '../shared/pathSafety'

interface ProjectTemplate {
  version: 1
  id: string
  name: string
  files: Array<{ path: string; kind: 'doc' | 'sheet' | 'drawing'; sheet?: SheetDocument }>
}

export async function listProjectTemplates(
  root: string
): Promise<Array<{ id: string; name: string }>> {
  const directory = path.join(root, 'templates')
  const names = await fs.readdir(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  const templates: Array<{ id: string; name: string }> = []
  for (const name of names.filter((name) => name.endsWith('.project-template.json'))) {
    const template = JSON.parse(
      await fs.readFile(path.join(directory, name), 'utf8')
    ) as ProjectTemplate
    templates.push({ id: template.id, name: template.name })
  }
  return templates
}

export async function saveProjectTemplate(
  root: string,
  projectId: string,
  name: string
): Promise<{ id: string; name: string }> {
  return withWorkspaceMutationLock(root, async () => {
    const store = new WorkspaceObjectStore(root)
    const project = (await store.readProjects()).find((project) => project.id === projectId)
    if (!project?.folderPath) throw new Error('Project not found')
    const template: ProjectTemplate = { version: 1, id: randomUUID(), name, files: [] }
    for (const file of (await store.files()).filter((file) =>
      file.startsWith(`${project.folderPath}/`)
    )) {
      const relative = file.slice(project.folderPath.length + 1)
      if (relative === 'project.md') continue
      if (isSheetPath(file)) {
        const { document } = await store.readSheet(file)
        template.files.push({
          path: relative,
          kind: 'sheet',
          sheet: { ...document, id: '', tabs: document.tabs.map((tab) => ({ ...tab, rows: [] })) }
        })
      } else if (file.endsWith('.md')) template.files.push({ path: relative, kind: 'doc' })
      else if (file.endsWith('.excalidraw'))
        template.files.push({ path: relative, kind: 'drawing' })
    }
    await commitObjectFiles(root, {
      [`templates/${template.id}.project-template.json`]: JSON.stringify(template, null, 2)
    })
    return { id: template.id, name }
  })
}

export async function createProjectFromTemplate(
  root: string,
  templateId: string,
  name: string,
  parent = 'Projects',
  icon?: ProjectIconInput
): Promise<{ projectId: string; folderPath: string }> {
  return withObjectOperation(root, async () => {
    if (!/^[a-zA-Z0-9_-]+$/.test(templateId)) throw new Error('Invalid template identity')
    const template = JSON.parse(
      await fs.readFile(path.join(root, 'templates', `${templateId}.project-template.json`), 'utf8')
    ) as ProjectTemplate
    if (template.version !== 1 || !Array.isArray(template.files))
      throw new Error('Unsupported template')
    const store = new WorkspaceObjectStore(root)
    const projectId = `project-${randomUUID()}`
    const folderPath = `${parent}/${name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').trim() || 'Untitled Project'}-${projectId.slice(-8)}`
    joinSafe(store.contentPath, folderPath)
    const projects = await store.readProjects()
    await store.writeProjects([
      ...projects,
      {
        id: projectId,
        name,
        description: '',
        summary: '',
        state: 'active',
        icon: normalizeProjectIcon(icon, projectId),
        folderPath,
        updatedAt: new Date().toISOString()
      }
    ])
    const createdProject = (await store.readProjects()).find((project) => project.id === projectId)!
    const changes: Record<string, string> = {}
    for (const file of template.files) {
      const relative = `${folderPath}/${file.path}`
      joinSafe(store.contentPath, relative)
      if (file.kind === 'sheet' && file.sheet) {
        const role = file.sheet.tabs[0]?.role
        const document = {
          ...file.sheet,
          id:
            role === 'tasks'
              ? createdProject.tasksSheetId!
              : role === 'milestones'
                ? createdProject.milestonesSheetId!
                : randomUUID(),
          tabs: file.sheet.tabs.map((tab) => ({ ...tab, id: randomUUID(), rows: [] })),
          updatedAt: new Date().toISOString()
        }
        sheetDocumentSchema.parse(document)
        changes[`workspace/${relative}`] = JSON.stringify(document, null, 2)
      } else if (file.kind === 'doc')
        changes[`workspace/${relative}`] = matter.stringify('', { id: randomUUID(), type: 'doc' })
      else if (file.kind === 'drawing')
        changes[`workspace/${relative}`] = JSON.stringify(
          { ...createEmptyExcalidrawFileDocument(), id: randomUUID() },
          null,
          2
        )
    }
    await commitObjectFiles(root, changes)
    return { projectId, folderPath }
  })
}
