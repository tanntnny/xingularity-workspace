import fs from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import matter from 'gray-matter'
import { WORKSPACE_FORMAT_VERSION, type WorkspaceMigrationReport } from '../shared/workspaceObjects'
import type { AppSettings, CalendarTask, Project, SubscriptionRecord } from '../shared/types'
import { createDefaultStickyNoteBoard } from '../shared/stickyNotes'
import { createEmptyExcalidrawFileDocument } from '../shared/excalidrawFile'
import { ensureVaultManifest, readVaultManifest, writeVaultManifest } from './vaultManifest'
import { WorkspaceObjectStore } from './workspaceObjectStore'
import {
  WORKSPACE_FORMAT_PATH,
  WORKSPACE_MIGRATION_REPORT_PATH,
  WorkspaceMigrationError,
  isObjectWorkspace
} from './workspaceFormat'
import { ProjectStore } from './projectStore'
import { TaskStore } from './taskStore'
import { ResourceStore } from './resourceStore'
import { CalendarStore } from './calendarStore'
import { writeFileAtomically } from './atomicFile'
import { readOptionalFile } from './workspaceObjectTransaction'
import { withWorkspaceMutationLock } from './workspaceMutationLock'
import { checksumFile, isSensitiveVaultPath } from './vaultDiagnostics'
import { getLegacyVaultSettingsPath, getLegacySystemVaultSubscriptionsPath } from './vaultData'
import { validateSheetDomains } from './sheetDomainValidation'
import { calculateSheet } from './sheetCalculation'

const REPORT_PATH = WORKSPACE_MIGRATION_REPORT_PATH
const DERIVED = new Set([
  'index.sqlite',
  'index.sqlite-shm',
  'index.sqlite-wal',
  'filemap.json',
  '.DS_Store'
])
const LEGACY_METADATA = new Set([
  'settings.json',
  'projects.json',
  'project-icons.json',
  'tasks.json',
  'subscriptions.json',
  'excalidraw-sessions.json'
])

async function firstSourceFile(root: string, files: string[]): Promise<string | null> {
  for (const file of files) {
    const raw = await readOptionalFile(path.join(root, file))
    if (raw !== null) return raw
  }
  return null
}

function migratedPath(relative: string): string {
  const [rootName, ...rest] = relative.split('/')
  return rootName === 'notebooks' || rootName === 'notes'
    ? `workspace/${rest.join('/')}`
    : ['attachments', 'fleeting', 'weekly-plan', 'schedules', 'agent'].includes(rootName)
      ? relative
      : `.xingularity/migration-source/${relative}`
}

function migrationObjectId(fingerprint: string, relative: string): string {
  const hex = createHash('sha256').update(`${fingerprint}:${relative}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

async function snapshot(root: string): Promise<{ fingerprint: string; files: string[] }> {
  const files: string[] = []
  const digest = createHash('sha256')
  const walk = async (directory: string): Promise<void> => {
    for (const item of (await fs.readdir(path.join(root, directory), { withFileTypes: true })).sort(
      (a, b) => a.name.localeCompare(b.name)
    )) {
      if (
        (item.name.startsWith('.') &&
          !['.xingularity', '.appmeta'].includes(item.name) &&
          !directory) ||
        (['.xingularity', '.appmeta'].includes(directory) && !LEGACY_METADATA.has(item.name)) ||
        DERIVED.has(item.name) ||
        item.name.includes('.tmp-') ||
        item.name.endsWith('.bak')
      )
        continue
      const relative = directory ? `${directory}/${item.name}` : item.name
      if (item.isSymbolicLink()) {
        files.push(relative)
        digest.update(relative).update(await fs.readlink(path.join(root, relative)))
        continue
      }
      if (item.isDirectory()) await walk(relative)
      else if (item.isFile()) {
        files.push(relative)
        digest.update(relative)
        for await (const chunk of createReadStream(path.join(root, relative)))
          digest.update(chunk as Buffer)
      }
    }
  }
  await walk('')
  const manifest = await readOptionalFile(path.join(root, '.xingularity', 'manifest.json'))
  if (manifest) digest.update(manifest)
  return { fingerprint: digest.digest('hex'), files }
}

export async function initializeObjectWorkspace(root: string): Promise<void> {
  const manifest = await ensureVaultManifest(root, {
    schemaVersion: 2,
    capabilities: ['markdown', 'sheets', 'drawings', 'views', 'project-folders', 'attachments'],
    migration: { legacyLayoutActive: false, rollbackAvailable: false }
  })
  if (manifest.schemaVersion !== 2)
    throw new WorkspaceMigrationError(
      'An existing vault must be migrated into a separate directory'
    )
  await writeFileAtomically(
    path.join(root, WORKSPACE_FORMAT_PATH),
    JSON.stringify({ version: WORKSPACE_FORMAT_VERSION })
  )
  await fs.mkdir(path.join(root, 'workspace'), { recursive: true })
  await fs.mkdir(path.join(root, 'attachments'), { recursive: true })
  await fs.mkdir(path.join(root, 'views'), { recursive: true })
  const store = new WorkspaceObjectStore(root)
  if (!(await store.readViews())) await store.writeViews([])
}

export async function previewWorkspaceMigration(
  sourceRoot: string,
  destinationRoot: string
): Promise<WorkspaceMigrationReport> {
  const source = await fs.realpath(sourceRoot)
  const destination = path.resolve(destinationRoot)
  const parent = await fs.realpath(path.dirname(destination))
  const resolvedDestination = await fs
    .realpath(destination)
    .catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return path.join(parent, path.basename(destination))
      throw error
    })
  if (
    source === resolvedDestination ||
    resolvedDestination.startsWith(`${source}${path.sep}`) ||
    source.startsWith(`${resolvedDestination}${path.sep}`)
  )
    throw new WorkspaceMigrationError(
      'Migration destination must be separate from the source vault'
    )
  if (isObjectWorkspace(source))
    throw new WorkspaceMigrationError('This vault already uses Workspace objects')
  const inventory = await snapshot(source)
  const report: WorkspaceMigrationReport = {
    version: 1,
    source,
    destination: resolvedDestination,
    sourceFingerprint: inventory.fingerprint,
    status: 'preview',
    counts: { files: inventory.files.length },
    errors: [],
    warnings: [],
    pathMap: {}
  }
  const targets = new Set<string>()
  for (const file of inventory.files) {
    const stat = await fs.lstat(path.join(source, file))
    if (stat.isSymbolicLink()) {
      report.errors.push(`Resolve linked path before migration: ${file}`)
      continue
    }
    if (isSensitiveVaultPath(file)) {
      if (file !== 'resources/locators.json')
        report.warnings.push(`Device credential material remains in the source vault: ${file}`)
      continue
    }
    const target = migratedPath(file)
    if (targets.has(target))
      report.errors.push(`Source paths map to the same destination: ${target}`)
    targets.add(target)
    if (file.endsWith('.json') && !file.startsWith('attachments/')) {
      try {
        const record = JSON.parse(await fs.readFile(path.join(source, file), 'utf8'))
        const domain = file.split('/')[0]
        if (/^(tasks|projects)\/[^/]+\.json$/.test(file) && file !== 'projects/index.json') {
          const label = domain === 'tasks' ? 'title' : 'name'
          if (
            !record ||
            typeof record.id !== 'string' ||
            !record.id.trim() ||
            typeof record[label] !== 'string' ||
            !record[label].trim()
          )
            report.errors.push(`Invalid ${domain} record: ${file}`)
        }
      } catch {
        report.errors.push(`Malformed JSON: ${file}`)
      }
    }
  }
  const existing = await fs.readdir(resolvedDestination).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  if (existing.length) {
    const prior = await readOptionalFile(path.join(resolvedDestination, REPORT_PATH))
    if (!prior)
      report.errors.push('Destination must be empty or an unfinished migration from this source')
    else {
      const previous = JSON.parse(prior) as WorkspaceMigrationReport
      if (
        previous.version !== 1 ||
        previous.destination !== resolvedDestination ||
        !['running', 'failed'].includes(previous.status)
      )
        report.errors.push(
          'Destination is not an unfinished migration; choose a new empty destination'
        )
      else if (previous.source !== source || previous.sourceFingerprint !== inventory.fingerprint)
        report.errors.push(
          'Source changed since the destination migration was started; choose a new empty destination'
        )
    }
    const checkLinks = async (directory: string): Promise<void> => {
      for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
        const file = path.join(directory, entry.name)
        if (entry.isSymbolicLink())
          report.errors.push(
            `Resolve linked destination path before retrying: ${path.relative(resolvedDestination, file)}`
          )
        else if (entry.isDirectory()) await checkLinks(file)
      }
    }
    await checkLinks(resolvedDestination)
  }
  return report
}

export async function migrateWorkspaceCopy(
  source: string,
  destination: string,
  expectedFingerprint: string
): Promise<WorkspaceMigrationReport> {
  const initial = await previewWorkspaceMigration(source, destination)
  if (initial.sourceFingerprint !== expectedFingerprint)
    throw new WorkspaceMigrationError('Source vault changed since the preview; preview again')
  if (initial.errors.length) return { ...initial, status: 'failed' }
  return withWorkspaceMutationLock(initial.source, async () => {
    const report = await previewWorkspaceMigration(source, destination)
    if (report.sourceFingerprint !== expectedFingerprint)
      throw new WorkspaceMigrationError('Source vault changed since the preview; preview again')
    if (report.errors.length) return { ...report, status: 'failed' }
    await fs.mkdir(report.destination, { recursive: true })
    const saveReport = (): Promise<void> =>
      writeFileAtomically(
        path.join(report.destination, REPORT_PATH),
        JSON.stringify(report, null, 2)
      )
    report.status = 'running'
    await saveReport()
    try {
      const inventory = await snapshot(report.source)
      const settingsRaw =
        (await readOptionalFile(path.join(report.source, 'settings.json'))) ??
        (await readOptionalFile(getLegacyVaultSettingsPath(report.source)))
      const settings = settingsRaw ? (JSON.parse(settingsRaw) as Partial<AppSettings>) : {}
      const projectSnapshot = await new ProjectStore(report.source).read()
      const projects: Project[] = projectSnapshot.projects.length
        ? projectSnapshot.projects
        : (settings.projects ?? [])
      const canonicalTasks = new TaskStore(report.source)
      const tasks = (await canonicalTasks.hasCanonicalStorage())
        ? await canonicalTasks.read()
        : (settings.tasks ??
          settings.calendarTasks ??
          (JSON.parse(
            (await firstSourceFile(report.source, [
              'tasks.json',
              'calendar/tasks.json',
              '.xingularity/tasks.json'
            ])) ?? '[]'
          ) as CalendarTask[]))
      const resources = await new ResourceStore(report.source).read()
      const calendar = await new CalendarStore(report.source).readState()
      const subscriptionRaw =
        (await readOptionalFile(path.join(report.source, 'subscriptions', 'data.json'))) ??
        (await readOptionalFile(path.join(report.source, 'subscriptions.json'))) ??
        (await readOptionalFile(getLegacySystemVaultSubscriptionsPath(report.source)))
      const subscriptions = subscriptionRaw
        ? (JSON.parse(subscriptionRaw) as SubscriptionRecord[])
        : []
      await initializeObjectWorkspace(report.destination)
      const store = new WorkspaceObjectStore(report.destination)
      for (const relative of inventory.files) {
        if (isSensitiveVaultPath(relative)) continue
        const targetRelative = migratedPath(relative)
        report.pathMap[relative] = targetRelative
        const sourcePath = path.join(report.source, relative)
        const target = path.join(report.destination, targetRelative)
        const stat = await fs.lstat(sourcePath)
        if (stat.isSymbolicLink())
          throw new Error(`Resolve linked path before migration: ${relative}`)
        await fs.mkdir(path.dirname(target), { recursive: true })
        if (
          relative === 'settings.json' ||
          relative === '.xingularity/settings.json' ||
          relative === '.appmeta/settings.json'
        ) {
          const safeSettings = Object.fromEntries(
            Object.entries(settings).filter(([key]) => key !== 'ai')
          )
          await writeFileAtomically(target, JSON.stringify(safeSettings, null, 2))
        } else await fs.copyFile(sourcePath, target)
        if (targetRelative.startsWith('workspace/') && relative.endsWith('.md')) {
          const parsed = matter(await fs.readFile(target, 'utf8'))
          await writeFileAtomically(
            target,
            matter.stringify(parsed.content, {
              ...parsed.data,
              id: parsed.data.id ?? migrationObjectId(expectedFingerprint, relative),
              type: parsed.data.type ?? 'doc'
            })
          )
        }
        if (targetRelative.startsWith('workspace/') && relative.endsWith('.excalidraw')) {
          const drawing = JSON.parse(await fs.readFile(target, 'utf8')) as {
            metadata?: Record<string, unknown>
          }
          await writeFileAtomically(
            target,
            JSON.stringify(
              {
                ...drawing,
                metadata: {
                  ...drawing.metadata,
                  id: drawing.metadata?.id ?? migrationObjectId(expectedFingerprint, relative)
                }
              },
              null,
              2
            )
          )
        }
      }
      for (const relative of inventory.files.filter(
        (file) => file.startsWith('attachments/') && !isSensitiveVaultPath(file)
      )) {
        if ((await fs.lstat(path.join(report.source, relative))).isSymbolicLink()) continue
        if (
          (await checksumFile(path.join(report.source, relative))) !==
          (await checksumFile(path.join(report.destination, relative)))
        )
          report.errors.push(`Attachment checksum mismatch: ${relative}`)
      }
      await store.writeProjects(projects.map((project) => ({ ...project, folderPath: undefined })))
      await store.writeRecords('tasks', tasks)
      await new ResourceStore(report.destination).write(resources)
      await store.writeRecords('subscriptions', subscriptions)
      await new CalendarStore(report.destination).writeState(calendar)
      await store.writeViews(settings.workspaceViews ?? [])
      await store.writeStickyNotes(settings.stickyNoteBoard ?? createDefaultStickyNoteBoard())
      const legacyDrawings = await firstSourceFile(report.source, [
        'excalidraw/sessions.json',
        'excalidraw-sessions.json',
        '.xingularity/excalidraw-sessions.json'
      ])
      if (legacyDrawings) {
        const parsed = JSON.parse(legacyDrawings) as unknown
        const sessions = Array.isArray(parsed)
          ? parsed
          : ((parsed as { sessions?: unknown[] }).sessions ?? [])
        for (const item of sessions) {
          const session = item as { id: string; title?: string; scene?: unknown }
          if (!session.id || !session.scene) {
            report.errors.push('Unsupported legacy drawing session')
            continue
          }
          await writeFileAtomically(
            path.join(
              store.contentPath,
              'Imported Drawings',
              `${encodeURIComponent(session.id)}.excalidraw`
            ),
            JSON.stringify(
              {
                ...createEmptyExcalidrawFileDocument(),
                id: session.id,
                scene: session.scene,
                metadata: { id: session.id, title: session.title }
              },
              null,
              2
            )
          )
        }
      }
      const core = Object.fromEntries(
        Object.entries(settings).filter(
          ([key]) =>
            ![
              'projects',
              'tasks',
              'calendarTasks',
              'projectIcons',
              'workspaceViews',
              'stickyNoteBoard',
              'ai'
            ].includes(key)
        )
      )
      await writeFileAtomically(
        path.join(report.destination, 'settings.json'),
        JSON.stringify({ ...core, lastVaultPath: report.destination, ai: {} }, null, 2)
      )
      const migratedProjects = await store.readProjects()
      const migratedTasks = await store.readRecords<CalendarTask>('tasks')
      report.counts = {
        ...report.counts,
        projects: projects.length,
        tasks: tasks.length,
        resources: resources.resources.length,
        subscriptions: subscriptions.length,
        events: calendar.events.length
      }
      if (migratedProjects.length !== projects.length || migratedTasks.length !== tasks.length)
        report.errors.push('Project/task record counts differ after migration')
      const taskIds = new Set(migratedTasks.map((task) => task.id))
      const projectIds = new Set(migratedProjects.map((project) => project.id))
      for (const task of tasks) {
        if (task.projectId && !projectIds.has(task.projectId))
          report.errors.push(`Task ${task.id} references missing Project ${task.projectId}`)
        for (const dependency of task.dependencyIds ?? [])
          if (!taskIds.has(dependency))
            report.errors.push(`Task ${task.id} references missing dependency ${dependency}`)
      }
      for (const object of await store.list()) {
        if (object.kind !== 'sheet') continue
        const { document } = await store.readSheet(object.path)
        validateSheetDomains(
          document,
          await calculateSheet(document),
          migratedProjects,
          migratedTasks
        )
      }
      const finalSource = await snapshot(report.source)
      if (finalSource.fingerprint !== expectedFingerprint)
        report.errors.push('Source vault changed during migration; repeat with a new destination')
      report.status = report.errors.length ? 'failed' : 'ready'
      if (report.status === 'ready') {
        const manifest = await readVaultManifest(report.destination)
        await writeVaultManifest(report.destination, {
          ...manifest!,
          migration: { legacyLayoutActive: false, rollbackAvailable: true }
        })
        report.completedAt = new Date().toISOString()
      }
    } catch (error) {
      report.errors.push(error instanceof Error ? error.message : String(error))
      report.status = 'failed'
    }
    await saveReport()
    return report
  })
}
