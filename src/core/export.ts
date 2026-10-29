import fs from 'node:fs'
import path from 'node:path'
import type { CalendarTask, Project } from '../shared/types'
import type { WorkspaceCore } from './index'

export interface ExportResult {
  directory: string
  files: string[]
}

function slug(value: string): string {
  const base = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return base.slice(0, 48) || 'project'
}

function taskLine(task: CalendarTask): string {
  const done = task.status === 'completed' || task.status === 'canceled'
  const when = task.date ? ` (${task.date}${task.endDate ? ` → ${task.endDate}` : ''})` : ''
  const status = task.status && task.status !== 'pending' && !done ? ` [${task.status}]` : ''
  return `- [${task.status === 'completed' ? 'x' : ' '}] ${task.title}${when}${status}`
}

function projectMarkdown(project: Project, tasks: CalendarTask[]): string {
  const lines = [
    '---',
    `id: ${project.id}`,
    `name: ${JSON.stringify(project.name)}`,
    `state: ${project.state}`,
    ...(project.startDate ? [`startDate: ${project.startDate}`] : []),
    ...(project.endDate ? [`endDate: ${project.endDate}`] : []),
    ...(project.tags?.length ? [`tags: [${project.tags.join(', ')}]`] : []),
    '---',
    '',
    `# ${project.name}`,
    '',
    project.description?.trim() ?? ''
  ]
  const milestones = project.milestones ?? []
  if (milestones.length) {
    lines.push('', '## Milestones', '')
    for (const milestone of milestones) {
      lines.push(`### ${milestone.title}${milestone.endDate ? ` (${milestone.endDate})` : ''}`, '')
      lines.push(...tasks.filter((task) => task.milestoneId === milestone.id).map(taskLine), '')
    }
  }
  const loose = tasks.filter((task) => !task.milestoneId)
  if (loose.length) lines.push('', '## Tasks', '', ...loose.map(taskLine))
  const updates = [...(project.updates ?? [])].reverse()
  if (updates.length) {
    lines.push('', '## Updates', '')
    for (const update of updates) {
      lines.push(
        `### ${update.createdAt.slice(0, 10)} · ${update.status}`,
        '',
        update.markdown.trim(),
        ''
      )
    }
  }
  const resources = project.resourceRefs ?? []
  if (resources.length) {
    lines.push('', '## Resources', '', ...resources.map((r) => `- ${r.title}: ${r.canonicalUri}`))
  }
  return `${lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()}\n`
}

/**
 * Writes everything as plain files: workspace.json (complete, machine-readable) and one
 * Markdown file per project. The store stays the source of truth; this is for leaving, backup
 * and reading in other tools.
 */
export function exportWorkspace(core: WorkspaceCore, directory: string): ExportResult {
  const target = path.resolve(directory)
  fs.mkdirSync(path.join(target, 'projects'), { recursive: true })
  const projects = core.store.listProjects()
  const tasks = core.store.listTasks()
  const files: string[] = []
  const write = (relative: string, content: string): void => {
    fs.writeFileSync(path.join(target, relative), content)
    files.push(relative)
  }

  write(
    'workspace.json',
    `${JSON.stringify(
      {
        exportedAt: core.ctx.now().toISOString(),
        storeId: core.store.storeId,
        projects,
        tasks,
        resources: core.store.listResources(),
        relations: core.store.listRelations(),
        views: core.store.listViews()
      },
      null,
      2
    )}\n`
  )
  const used = new Set<string>()
  for (const project of projects) {
    let name = slug(project.name)
    if (used.has(name)) name = `${name}-${project.id.slice(-6)}`
    used.add(name)
    write(
      path.join('projects', `${name}.md`),
      projectMarkdown(
        project,
        tasks.filter((task) => task.projectId === project.id)
      )
    )
  }
  const inbox = tasks.filter((task) => !task.projectId)
  if (inbox.length)
    write('inbox.md', `# Tasks without a project\n\n${inbox.map(taskLine).join('\n')}\n`)
  return { directory: target, files }
}
