import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import {
  createEmptyExcalidrawFileDocument,
  serializeStoredExcalidrawFileDocument
} from '../../shared/excalidrawFile'
import {
  ATTACHMENTS_DIR,
  DRAWING_EXTENSION,
  NOTE_EXTENSION,
  TRASH_DIR,
  type WorkspaceFileContent,
  type WorkspaceFileNode,
  type WorkspaceFileRef,
  type WorkspaceFolder,
  type WorkspaceNoteSummary,
  OPENED_FOLDER_PREFIX,
  formatFileRef,
  isNotePath,
  isOpenedFolderId,
  joinRelPath,
  relativeFromNote,
  workspaceFileKind
} from '../../shared/workspaceFiles'
import { CoreError } from '../errors'
import type { Actor, JournalEntry, WorkspaceStore } from '../store'
import { linkMatches, parseNote } from './noteParse'
import { normalizeRelPath, resolveInRoot, toRelPath } from './paths'

const MAX_TREE_ENTRIES = 20_000
const MAX_NOTE_BYTES = 5 * 1024 * 1024
const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024
/**
 * Dependency, cache and build output folders, never browsed or indexed. Hidden folders (.git,
 * .venv, .next, …) are skipped by their leading dot. A folder added at the top of a repository
 * tree must not drag its dependencies or build output into the tree and the note index.
 */
const SKIPPED_DIRS = new Set([
  'node_modules',
  'bower_components',
  'jspm_packages',
  'venv',
  '__pycache__',
  'dist',
  'build',
  'out',
  'target',
  'coverage',
  'Pods'
])

export interface WorkspaceFilesOptions {
  now?: () => Date
  /** Called before each write the service makes, so a file watcher can ignore its own echo. */
  onWrite?: (absolutePath: string) => void
}

export interface FilePlanPreview {
  kind: 'preview'
  approvalToken: string
  expiresAt: string
  operation: string
  summary: string
  changes: JournalEntry[]
  result: unknown
}

export interface FileOutcome {
  operation: string
  result: unknown
  changes: JournalEntry[]
}

const ref = { folderId: z.string().min(1).max(200), relPath: z.string().min(1).max(2000) }

export const fileOperationSchemas = {
  'file.create': z
    .object({
      ...ref,
      kind: z.enum(['note', 'drawing', 'folder']),
      content: z.string().max(MAX_NOTE_BYTES).optional()
    })
    .strict(),
  'file.write': z
    .object({
      ...ref,
      content: z.string().max(MAX_NOTE_BYTES),
      expectedRevision: z.string().max(200).optional()
    })
    .strict(),
  'file.move': z
    .object({
      ...ref,
      toFolderId: z.string().min(1).max(200).optional(),
      toRelPath: z.string().min(1).max(2000)
    })
    .strict(),
  'file.delete': z.object(ref).strict()
} as const

export type FileOperationName = keyof typeof fileOperationSchemas
export type FileOperationInput<N extends FileOperationName> = z.infer<
  (typeof fileOperationSchemas)[N]
>

export const FILE_OPERATION_NAMES = Object.keys(fileOperationSchemas) as FileOperationName[]

export function isFileOperation(name: string): name is FileOperationName {
  return name in fileOperationSchemas
}

export function parseFileOperation<N extends FileOperationName>(
  name: N,
  input: unknown
): FileOperationInput<N> {
  const parsed = fileOperationSchemas[name].safeParse(input ?? {})
  if (!parsed.success) {
    const issues = parsed.error.issues.map(
      (issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`
    )
    throw new CoreError('invalid-input', `Invalid input for ${name}: ${issues.join('; ')}`, {
      issues
    })
  }
  return parsed.data as FileOperationInput<N>
}

export function contentRevision(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex').slice(0, 32)
}

function compareNames(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
}

function isErrno(error: unknown, code: string): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === code
}

function withExtension(relPath: string, kind: 'note' | 'drawing' | 'folder'): string {
  if (kind === 'folder') return relPath
  const extension = kind === 'note' ? NOTE_EXTENSION : DRAWING_EXTENSION
  return relPath.toLowerCase().endsWith(extension) ? relPath : `${relPath}${extension}`
}

/** Whether a path lies inside a dependency, cache or build folder, or a hidden one. */
export function isIgnoredRelPath(relPath: string): boolean {
  return relPath.split('/').some((segment) => segment.startsWith('.') || SKIPPED_DIRS.has(segment))
}

/**
 * Markdown notes and drawings in the folders the user added. The only writer of those files
 * for the app, the CLI and the MCP server. Files stay plain files on disk; the note index in
 * the store is a cache for search, tags and backlinks.
 */
export class WorkspaceFiles {
  private readonly now: () => Date
  /** Parent folders of files opened from outside the Workspace folders, for this session. */
  private readonly openedRoots = new Map<string, string>()

  constructor(
    private readonly store: WorkspaceStore,
    private readonly options: WorkspaceFilesOptions = {}
  ) {
    this.now = options.now ?? (() => new Date())
  }

  // ---- folders ----------------------------------------------------------------------------

  listFolders(): WorkspaceFolder[] {
    return this.store.listFolders().map((folder) => ({
      ...folder,
      available: folder.path !== null && isDirectory(folder.path)
    }))
  }

  /**
   * Opens a markdown file anywhere on disk for editing. A file inside a Workspace folder gets
   * that folder's ref; any other file gets a session-only folder that is never stored,
   * listed or indexed.
   */
  openFile(absolutePath: string): WorkspaceFileRef {
    if (typeof absolutePath !== 'string' || !path.isAbsolute(absolutePath)) {
      throw new CoreError('invalid-input', 'An absolute file path is required')
    }
    const absolute = path.resolve(absolutePath)
    if (!isNotePath(absolute)) {
      throw new CoreError('invalid-input', `Only .md notes can be opened: ${absolutePath}`)
    }
    const stats = statOrNull(absolute)
    if (!stats || !stats.isFile()) {
      throw new CoreError('not-found', `File not found: ${absolutePath}`)
    }
    if (stats.size > MAX_NOTE_BYTES) {
      throw new CoreError('invalid-input', 'Notes are limited to 5 MB')
    }
    const real = fs.realpathSync(absolute)
    for (const folder of this.listFolders()) {
      if (!folder.available || !folder.path) continue
      const relative = path.relative(fs.realpathSync(folder.path), real)
      if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) {
        const relPath = relative.split(path.sep).join('/')
        if (relPath.split('/')[0] !== TRASH_DIR) return { folderId: folder.id, relPath }
      }
    }
    const dir = path.dirname(real)
    const folderId = `${OPENED_FOLDER_PREFIX}${createHash('sha256').update(dir).digest('hex').slice(0, 16)}`
    this.openedRoots.set(folderId, dir)
    return { folderId, relPath: path.basename(real) }
  }

  /** The folder on disk of a session-only folder, or null. */
  openedRoot(folderId: string): string | null {
    return this.openedRoots.get(folderId) ?? null
  }

  /** Forgets a session-only folder once no window edits its files. */
  closeOpened(folderId: string): void {
    this.openedRoots.delete(folderId)
  }

  root(folderId: string): string {
    if (isOpenedFolderId(folderId)) {
      const opened = this.openedRoots.get(folderId)
      if (!opened) throw new CoreError('not-found', 'This file is no longer open')
      if (!isDirectory(opened)) throw new CoreError('not-found', `Folder is unavailable: ${opened}`)
      return opened
    }
    const folder = this.store.getFolder(folderId)
    if (!folder.path) {
      throw new CoreError('not-found', `Folder ${folder.name} has no location on this device`)
    }
    if (!isDirectory(folder.path)) {
      throw new CoreError('not-found', `Folder ${folder.name} is unavailable: ${folder.path}`)
    }
    return folder.path
  }

  resolve(folderId: string, relPath: string): string {
    return resolveInRoot(this.root(folderId), relPath)
  }

  // ---- reading ----------------------------------------------------------------------------

  tree(folderId: string): WorkspaceFileNode[] {
    const root = this.root(folderId)
    let count = 0
    const walk = (dir: string): WorkspaceFileNode[] => {
      let entries: fs.Dirent[]
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true })
      } catch {
        return []
      }
      const folders: WorkspaceFileNode[] = []
      const files: WorkspaceFileNode[] = []
      for (const entry of entries) {
        if (count >= MAX_TREE_ENTRIES) break
        if (entry.name.startsWith('.')) continue
        const absolute = path.join(dir, entry.name)
        const relPath = toRelPath(root, absolute)
        if (entry.isDirectory()) {
          if (SKIPPED_DIRS.has(entry.name)) continue
          count += 1
          folders.push({ kind: 'folder', name: entry.name, relPath, children: walk(absolute) })
        } else if (entry.isFile()) {
          const kind = workspaceFileKind(entry.name)
          if (!kind) continue
          count += 1
          let updatedAt: string | undefined
          try {
            updatedAt = fs.statSync(absolute).mtime.toISOString()
          } catch {
            updatedAt = undefined
          }
          files.push({ kind, name: entry.name, relPath, updatedAt })
        }
      }
      folders.sort((a, b) => compareNames(a.name, b.name))
      files.sort((a, b) => compareNames(a.name, b.name))
      return [...folders, ...files]
    }
    return walk(root)
  }

  read(folderId: string, relPath: string): WorkspaceFileContent {
    const normalized = normalizeRelPath(relPath)
    this.assertEditable(normalized)
    const absolute = this.resolve(folderId, normalized)
    let content: Buffer
    try {
      content = fs.readFileSync(absolute)
    } catch (error) {
      if (isErrno(error, 'ENOENT')) throw new CoreError('not-found', `File not found: ${relPath}`)
      throw error
    }
    return {
      folderId,
      relPath: normalized,
      content: content.toString('utf8'),
      revision: contentRevision(content)
    }
  }

  /** The current revision, or null when the file does not exist. */
  revision(folderId: string, relPath: string): string | null {
    try {
      return contentRevision(fs.readFileSync(this.resolve(folderId, relPath)))
    } catch (error) {
      if (isErrno(error, 'ENOENT') || isErrno(error, 'EISDIR')) return null
      throw error
    }
  }

  exists(folderId: string, relPath: string): boolean {
    return fs.existsSync(this.resolve(folderId, relPath))
  }

  /** A path in `dir` named `baseName` (or `baseName 2`, …) that does not exist yet. */
  availablePath(
    folderId: string,
    dir: string,
    baseName: string,
    kind: 'note' | 'drawing' | 'folder'
  ): string {
    const cleanDir = dir ? normalizeRelPath(dir) : ''
    const cleanName = baseName.replace(/[\\/:*?"<>|]/g, '-').trim() || 'Untitled'
    for (let index = 1; index < 10_000; index += 1) {
      const name = withExtension(index === 1 ? cleanName : `${cleanName} ${index}`, kind)
      const candidate = joinRelPath(cleanDir, name)
      if (!this.exists(folderId, candidate)) return candidate
    }
    throw new CoreError('conflict', `No free name for ${baseName}`)
  }

  notes(folderId?: string): WorkspaceNoteSummary[] {
    return this.store.listNoteIndex(folderId).map((entry) => ({
      folderId: entry.folderId,
      relPath: entry.relPath,
      title: entry.title,
      tags: entry.tags,
      links: entry.links,
      updatedAt: entry.updatedAt
    }))
  }

  /** Notes in the same folder that link or mention `relPath`. */
  backlinks(folderId: string, relPath: string): WorkspaceNoteSummary[] {
    const target = normalizeRelPath(relPath)
    return this.notes(folderId).filter(
      (note) => note.relPath !== target && note.links.some((link) => linkMatches(link, target))
    )
  }

  // ---- writing ----------------------------------------------------------------------------

  write(input: FileOperationInput<'file.write'>, actor: Actor): FileOutcome {
    const relPath = normalizeRelPath(input.relPath)
    this.assertEditable(relPath)
    const absolute = this.resolve(input.folderId, relPath)
    const current = this.revision(input.folderId, relPath)
    if (current === null) throw new CoreError('not-found', `File not found: ${relPath}`)
    if (input.expectedRevision && input.expectedRevision !== current) {
      throw new CoreError('conflict', `${relPath} changed on disk since it was read`, {
        revision: current
      })
    }
    this.options.onWrite?.(absolute)
    writeFileAtomicallySync(absolute, input.content)
    const revision = contentRevision(input.content)
    return this.record('file.write', actor, { folderId: input.folderId, relPath, revision }, () => {
      this.indexFile(input.folderId, relPath)
      return [
        { entity: 'note', id: formatFileRef({ ...input, relPath }), op: 'update', summary: relPath }
      ]
    })
  }

  create(input: FileOperationInput<'file.create'>, actor: Actor): FileOutcome {
    const relPath = withExtension(normalizeRelPath(input.relPath), input.kind)
    const absolute = this.resolve(input.folderId, relPath)
    if (fs.existsSync(absolute)) throw new CoreError('conflict', `Already exists: ${relPath}`)
    this.options.onWrite?.(absolute)
    if (input.kind === 'folder') {
      fs.mkdirSync(absolute, { recursive: true })
    } else {
      const content =
        input.content ??
        (input.kind === 'drawing'
          ? serializeStoredExcalidrawFileDocument(createEmptyExcalidrawFileDocument())
          : '')
      fs.mkdirSync(path.dirname(absolute), { recursive: true })
      try {
        fs.writeFileSync(absolute, content, { flag: 'wx' })
      } catch (error) {
        if (isErrno(error, 'EEXIST')) throw new CoreError('conflict', `Already exists: ${relPath}`)
        throw error
      }
    }
    const result = {
      folderId: input.folderId,
      relPath,
      kind: input.kind,
      ...(input.kind === 'folder' ? {} : { revision: this.revision(input.folderId, relPath) })
    }
    return this.record('file.create', actor, result, () => {
      if (input.kind === 'note') this.indexFile(input.folderId, relPath)
      return [{ entity: 'note', id: formatFileRef(result), op: 'create', summary: relPath }]
    })
  }

  move(input: FileOperationInput<'file.move'>, actor: Actor): FileOutcome {
    const fromRel = normalizeRelPath(input.relPath)
    const toFolderId = input.toFolderId ?? input.folderId
    const toRel = normalizeRelPath(input.toRelPath)
    const from = this.resolve(input.folderId, fromRel)
    const to = this.resolve(toFolderId, toRel)
    if (!fs.existsSync(from)) throw new CoreError('not-found', `File not found: ${fromRel}`)
    if (fs.existsSync(to) && from.toLowerCase() !== to.toLowerCase()) {
      throw new CoreError('conflict', `Already exists: ${toRel}`)
    }
    if (to.startsWith(`${from}${path.sep}`)) {
      throw new CoreError('invalid-input', 'A folder cannot be moved into itself')
    }
    const isDir = fs.statSync(from).isDirectory()
    if (!isDir && workspaceFileKind(fromRel) !== workspaceFileKind(toRel)) {
      throw new CoreError('invalid-input', 'Moving a file cannot change its type')
    }
    this.options.onWrite?.(from)
    this.options.onWrite?.(to)
    fs.mkdirSync(path.dirname(to), { recursive: true })
    try {
      fs.renameSync(from, to)
    } catch (error) {
      if (!isErrno(error, 'EXDEV')) throw error
      fs.cpSync(from, to, { recursive: true, errorOnExist: true })
      fs.rmSync(from, { recursive: true, force: true })
    }
    const result = {
      folderId: toFolderId,
      relPath: toRel,
      from: { folderId: input.folderId, relPath: fromRel }
    }
    return this.record('file.move', actor, result, () => {
      this.forgetPath(input.folderId, fromRel)
      this.indexPath(toFolderId, toRel)
      return [
        {
          entity: 'note',
          id: formatFileRef(result),
          op: 'update',
          summary: `${fromRel} → ${toRel}`
        }
      ]
    })
  }

  /** Moves a file or folder into `<root>/.trash/`. The app uses the system trash instead. */
  delete(input: FileOperationInput<'file.delete'>, actor: Actor): FileOutcome {
    const relPath = normalizeRelPath(input.relPath)
    const absolute = this.resolve(input.folderId, relPath)
    if (!fs.existsSync(absolute)) throw new CoreError('not-found', `File not found: ${relPath}`)
    const stamp = this.now().toISOString().replace(/[:.]/g, '-')
    const target = path.join(this.root(input.folderId), TRASH_DIR, stamp, ...relPath.split('/'))
    this.options.onWrite?.(absolute)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.renameSync(absolute, target)
    return this.markDeleted(input.folderId, relPath, actor, {
      trashedTo: toRelPath(this.root(input.folderId), target)
    })
  }

  /** Records a deletion done outside the service (the app moves files to the system trash). */
  markDeleted(
    folderId: string,
    relPath: string,
    actor: Actor,
    extra: Record<string, unknown> = {}
  ): FileOutcome {
    const result = { folderId, relPath, deleted: true, ...extra }
    return this.record('file.delete', actor, result, () => {
      this.forgetPath(folderId, relPath)
      return [
        { entity: 'note', id: formatFileRef({ folderId, relPath }), op: 'delete', summary: relPath }
      ]
    })
  }

  /**
   * Copies an image or file into `<root>/attachments/` and returns the markdown path to it
   * from `noteRelPath`.
   */
  saveAttachment(input: {
    folderId: string
    noteRelPath: string
    data?: Uint8Array
    sourcePath?: string
    extension?: string
  }): WorkspaceFileRef & { markdownPath: string } {
    const noteRelPath = normalizeRelPath(input.noteRelPath)
    let data: Uint8Array
    let baseName = 'pasted'
    let extension = input.extension ?? ''
    if (input.sourcePath) {
      const stats = fs.statSync(input.sourcePath)
      if (!stats.isFile()) throw new CoreError('invalid-input', 'Attachments must be files')
      if (stats.size > MAX_ATTACHMENT_BYTES) {
        throw new CoreError('invalid-input', 'Attachments are limited to 25 MB')
      }
      data = fs.readFileSync(input.sourcePath)
      extension = path.extname(input.sourcePath)
      baseName = path.basename(input.sourcePath, extension)
    } else if (input.data) {
      data = input.data
    } else {
      throw new CoreError('invalid-input', 'An attachment needs data or a source path')
    }
    if (data.byteLength > MAX_ATTACHMENT_BYTES) {
      throw new CoreError('invalid-input', 'Attachments are limited to 25 MB')
    }
    const cleanExtension = extension
      ? `.${extension
          .replace(/^\./, '')
          .toLowerCase()
          .replace(/[^a-z0-9]/g, '')}`
      : ''
    const cleanBase =
      baseName
        .trim()
        .replace(/[^a-zA-Z0-9-_]/g, '-')
        .slice(0, 80) || 'attachment'
    const relPath = `${ATTACHMENTS_DIR}/${this.now().getTime()}-${cleanBase}${cleanExtension}`
    const absolute = this.resolve(input.folderId, relPath)
    this.options.onWrite?.(absolute)
    writeFileAtomicallySync(absolute, data)
    return {
      folderId: input.folderId,
      relPath,
      markdownPath: relativeFromNote(noteRelPath, relPath)
    }
  }

  // ---- index ------------------------------------------------------------------------------

  /** Brings the note index of one folder up to date with what is on disk. */
  indexFolder(folderId: string): { indexed: number; removed: number } {
    const root = this.root(folderId)
    const known = new Map(this.store.listNoteIndex(folderId).map((entry) => [entry.relPath, entry]))
    const seen = new Set<string>()
    const walk = this.walkIndex(root)
    let indexed = 0
    let removed = 0
    let filesComplete = true
    try {
      this.store.transact(() => {
        let step = walk.next()
        while (!step.done) {
          if (step.value) {
            const result = this.indexScannedFile(folderId, root, step.value, known, seen)
            if (result === 'indexed') indexed += 1
            if (result === 'incomplete') filesComplete = false
          }
          step = walk.next()
        }
        if (step.value && filesComplete && this.folderAtRoot(folderId, root)) {
          removed = this.removeUnseen(folderId, root, known, seen)
        }
      }, 'system')
    } finally {
      walk.return(false)
    }
    return { indexed, removed }
  }

  /**
   * The same catch-up in small batches, yielding to the event loop between them, so a folder of
   * thousands of notes can be indexed while the app stays responsive. Stops early, leaving the
   * rest of the index stale, when `shouldStop` returns true (the store is closing).
   */
  async indexFolderInBatches(
    folderId: string,
    options: { batchSize?: number; shouldStop?: () => boolean } = {}
  ): Promise<{ indexed: number; removed: number }> {
    const root = this.root(folderId)
    const known = new Map(this.store.listNoteIndex(folderId).map((entry) => [entry.relPath, entry]))
    const seen = new Set<string>()
    const walk = this.walkIndexAsync(root)
    const batchSize = Number.isFinite(options.batchSize)
      ? Math.max(1, Math.floor(options.batchSize!))
      : 25
    let indexed = 0
    let filesComplete = true
    try {
      while (true) {
        if (options.shouldStop?.() || !this.folderAtRoot(folderId, root)) {
          return { indexed, removed: 0 }
        }
        let complete: boolean | undefined
        const batch: string[] = []
        for (let count = 0; count < batchSize; count += 1) {
          const step = await walk.next()
          if (step.done) {
            complete = step.value
            break
          }
          if (step.value) batch.push(step.value)
        }
        if (options.shouldStop?.() || !this.folderAtRoot(folderId, root)) {
          return { indexed, removed: 0 }
        }
        if (batch.length) {
          this.store.transact(() => {
            for (const relPath of batch) {
              const result = this.indexScannedFile(folderId, root, relPath, known, seen)
              if (result === 'indexed') indexed += 1
              if (result === 'incomplete') filesComplete = false
            }
          }, 'system')
        }
        if (complete !== undefined) {
          if (
            !complete ||
            !filesComplete ||
            options.shouldStop?.() ||
            !this.folderAtRoot(folderId, root)
          ) {
            return { indexed, removed: 0 }
          }
          let removed = 0
          this.store.transact(() => {
            removed = this.removeUnseen(folderId, root, known, seen)
          }, 'system')
          return { indexed, removed }
        }
        await new Promise<void>((resolve) => setImmediate(resolve))
      }
    } finally {
      await walk.return(false)
    }
  }

  indexAll(): void {
    for (const folder of this.listFolders()) {
      if (folder.available) this.indexFolder(folder.id)
    }
  }

  /** Yield for every directory entry, including entries that cannot be indexed. */
  private *walkIndex(root: string): Generator<string | null, boolean> {
    let count = 0
    let complete = true
    const walk = function* (dir: string): Generator<string | null> {
      let handle: fs.Dir
      try {
        handle = fs.opendirSync(dir)
      } catch {
        complete = false
        return
      }
      try {
        while (true) {
          let entry: fs.Dirent | null
          try {
            entry = handle.readSync()
          } catch {
            complete = false
            return
          }
          if (!entry) break
          if (entry.name.startsWith('.') || SKIPPED_DIRS.has(entry.name)) {
            yield null
            continue
          }
          const kind = entry.isFile() ? workspaceFileKind(entry.name) : null
          if (entry.isDirectory() || kind) {
            if (count >= MAX_TREE_ENTRIES) {
              complete = false
              return
            }
            count += 1
          }
          const absolute = path.join(dir, entry.name)
          yield kind === 'note' ? toRelPath(root, absolute) : null
          if (entry.isDirectory()) yield* walk(absolute)
        }
      } finally {
        handle.closeSync()
      }
    }
    yield* walk(root)
    return complete
  }

  /** Asynchronous directory reads keep slow folders off Electron's main loop. */
  private async *walkIndexAsync(root: string): AsyncGenerator<string | null, boolean> {
    let count = 0
    let complete = true
    const walk = async function* (dir: string): AsyncGenerator<string | null> {
      let handle: fs.Dir
      try {
        handle = await fs.promises.opendir(dir)
      } catch {
        complete = false
        return
      }
      try {
        while (true) {
          let entry: fs.Dirent | null
          try {
            entry = await handle.read()
          } catch {
            complete = false
            return
          }
          if (!entry) break
          if (entry.name.startsWith('.') || SKIPPED_DIRS.has(entry.name)) {
            yield null
            continue
          }
          const kind = entry.isFile() ? workspaceFileKind(entry.name) : null
          if (entry.isDirectory() || kind) {
            if (count >= MAX_TREE_ENTRIES) {
              complete = false
              return
            }
            count += 1
          }
          const absolute = path.join(dir, entry.name)
          yield kind === 'note' ? toRelPath(root, absolute) : null
          if (entry.isDirectory()) yield* walk(absolute)
        }
      } finally {
        await handle.close()
      }
    }
    yield* walk(root)
    return complete
  }

  private folderAtRoot(folderId: string, root: string): boolean {
    return (
      this.store.listFolders().some((folder) => folder.id === folderId && folder.path === root) &&
      isDirectory(root)
    )
  }

  private indexScannedFile(
    folderId: string,
    root: string,
    relPath: string,
    known: Map<string, ReturnType<WorkspaceStore['listNoteIndex']>[number]>,
    seen: Set<string>
  ): 'indexed' | 'unchanged' | 'incomplete' {
    seen.add(relPath)
    const stats = statOrNull(path.join(root, ...relPath.split('/')))
    if (!stats) return 'incomplete'
    const entry = known.get(relPath)
    if (entry && entry.mtimeMs === stats.mtimeMs && entry.size === stats.size) return 'unchanged'
    try {
      this.indexFile(folderId, relPath)
      return 'indexed'
    } catch (error) {
      if (isErrno(error, 'ENOENT') || isErrno(error, 'EISDIR')) return 'incomplete'
      throw error
    }
  }

  private removeUnseen(
    folderId: string,
    root: string,
    known: Map<string, ReturnType<WorkspaceStore['listNoteIndex']>[number]>,
    seen: Set<string>
  ): number {
    const current = new Map(
      this.store.listNoteIndex(folderId).map((entry) => [entry.relPath, entry])
    )
    let removed = 0
    for (const [relPath, old] of known) {
      if (seen.has(relPath) || JSON.stringify(current.get(relPath)) !== JSON.stringify(old))
        continue
      if (!isIgnoredRelPath(relPath) && !this.passesThroughLink(folderId, relPath)) {
        try {
          fs.lstatSync(path.join(root, ...relPath.split('/')))
          continue
        } catch (error) {
          if (!isErrno(error, 'ENOENT') && !isErrno(error, 'ENOTDIR')) continue
        }
      }
      this.store.deleteNoteIndex(folderId, relPath)
      removed += 1
    }
    return removed
  }

  /**
   * Whether a path only reaches its file through a symbolic link. The tree lists neither links
   * nor their targets, so indexing such a path would index the same note twice under two names.
   * A folder added through a link is unaffected: both sides are compared from its real path.
   */
  private passesThroughLink(folderId: string, relPath: string): boolean {
    let root: string
    try {
      root = this.root(folderId)
    } catch {
      return false
    }
    const absolute = path.resolve(root, ...relPath.split('/'))
    let existing = absolute
    while (!fs.existsSync(existing)) {
      const parent = path.dirname(existing)
      if (parent === existing) return false
      existing = parent
    }
    try {
      const real = fs.realpathSync(existing)
      return real !== path.join(fs.realpathSync(root), path.relative(root, existing))
    } catch {
      return false
    }
  }

  /** Re-reads one note, or every note under a folder path, after a change on disk. */
  indexPath(folderId: string, relPath: string): void {
    if (isOpenedFolderId(folderId)) return
    if (isIgnoredRelPath(relPath) || this.passesThroughLink(folderId, relPath)) {
      this.forgetPath(folderId, relPath)
      return
    }
    const absolute = this.resolve(folderId, relPath)
    const stats = statOrNull(absolute)
    if (!stats) {
      this.forgetPath(folderId, relPath)
      return
    }
    if (stats.isDirectory()) {
      this.store.transact(() => {
        this.forgetPath(folderId, relPath)
        const walk = (dir: string): void => {
          for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            if (entry.name.startsWith('.') || SKIPPED_DIRS.has(entry.name)) continue
            const child = path.join(dir, entry.name)
            if (entry.isDirectory()) walk(child)
            else if (entry.isFile() && isNotePath(entry.name)) {
              this.indexFile(folderId, toRelPath(this.root(folderId), child))
            }
          }
        }
        walk(absolute)
      }, 'system')
      return
    }
    if (isNotePath(relPath)) this.indexFile(folderId, relPath)
  }

  /** Drops index rows for a file or for everything under a folder path. */
  forgetPath(folderId: string, relPath: string): void {
    if (isOpenedFolderId(folderId)) return
    this.store.deleteNoteIndexUnder(folderId, relPath)
  }

  private indexFile(folderId: string, relPath: string): void {
    if (isOpenedFolderId(folderId)) return
    if (isIgnoredRelPath(relPath) || this.passesThroughLink(folderId, relPath)) {
      this.store.deleteNoteIndex(folderId, relPath)
      return
    }
    const absolute = this.resolve(folderId, relPath)
    const stats = statOrNull(absolute)
    if (!stats || !stats.isFile() || stats.size > MAX_NOTE_BYTES) {
      this.store.deleteNoteIndex(folderId, relPath)
      return
    }
    const markdown = fs.readFileSync(absolute, 'utf8')
    const parsed = parseNote(relPath, markdown)
    this.store.putNoteIndex(
      {
        folderId,
        relPath,
        title: parsed.title,
        tags: parsed.tags,
        links: parsed.links,
        mtimeMs: stats.mtimeMs,
        size: stats.size,
        updatedAt: stats.mtime.toISOString()
      },
      parsed.body
    )
  }

  // ---- approval plans (MCP) ----------------------------------------------------------------

  /** Checks a file operation without touching disk and lists the files it would change. */
  preview(
    name: FileOperationName,
    rawInput: unknown
  ): { input: unknown; changes: JournalEntry[]; touched: FileRevisionCheck[]; result: unknown } {
    const input = parseFileOperation(name, rawInput)
    const relPath = normalizeRelPath(input.relPath)
    const id = formatFileRef({ folderId: input.folderId, relPath })
    const exists = this.exists(input.folderId, relPath)
    const check = (folderId: string, rel: string): FileRevisionCheck => ({
      folderId,
      relPath: rel,
      revision: this.revision(folderId, rel),
      exists: this.exists(folderId, rel)
    })
    switch (name) {
      case 'file.create': {
        const created = withExtension(relPath, (input as FileOperationInput<'file.create'>).kind)
        if (this.exists(input.folderId, created)) {
          throw new CoreError('conflict', `Already exists: ${created}`)
        }
        return {
          input,
          changes: [
            entry('create', formatFileRef({ folderId: input.folderId, relPath: created }), created)
          ],
          touched: [check(input.folderId, created)],
          result: { folderId: input.folderId, relPath: created }
        }
      }
      case 'file.write': {
        this.assertEditable(relPath)
        if (!exists) throw new CoreError('not-found', `File not found: ${relPath}`)
        const expected = (input as FileOperationInput<'file.write'>).expectedRevision
        const current = this.revision(input.folderId, relPath)
        if (expected && expected !== current) {
          throw new CoreError('conflict', `${relPath} changed on disk since it was read`, {
            revision: current
          })
        }
        return {
          input,
          changes: [entry('update', id, relPath)],
          touched: [check(input.folderId, relPath)],
          result: { folderId: input.folderId, relPath, previousRevision: current }
        }
      }
      case 'file.move': {
        const move = input as FileOperationInput<'file.move'>
        const toFolderId = move.toFolderId ?? move.folderId
        const toRel = normalizeRelPath(move.toRelPath)
        if (!exists) throw new CoreError('not-found', `File not found: ${relPath}`)
        if (this.exists(toFolderId, toRel))
          throw new CoreError('conflict', `Already exists: ${toRel}`)
        return {
          input,
          changes: [entry('update', id, `${relPath} → ${toRel}`)],
          touched: [check(input.folderId, relPath), check(toFolderId, toRel)],
          result: { folderId: toFolderId, relPath: toRel }
        }
      }
      case 'file.delete': {
        if (!exists) throw new CoreError('not-found', `File not found: ${relPath}`)
        return {
          input,
          changes: [entry('delete', id, relPath)],
          touched: [check(input.folderId, relPath)],
          result: { folderId: input.folderId, relPath, deleted: true }
        }
      }
    }
  }

  /** Applies a previewed file operation after confirming no touched file changed. */
  applyChecked(
    name: FileOperationName,
    rawInput: unknown,
    touched: FileRevisionCheck[],
    actor: Actor
  ): FileOutcome {
    for (const item of touched) {
      const exists = this.exists(item.folderId, item.relPath)
      const revision = this.revision(item.folderId, item.relPath)
      if (exists !== item.exists || revision !== item.revision) {
        throw new CoreError(
          'plan-stale',
          `${item.relPath} changed since the preview; preview the change again`,
          { folderId: item.folderId, relPath: item.relPath }
        )
      }
    }
    return this.run(name, rawInput, actor)
  }

  run(name: FileOperationName, rawInput: unknown, actor: Actor): FileOutcome {
    switch (name) {
      case 'file.create':
        return this.create(parseFileOperation(name, rawInput), actor)
      case 'file.write':
        return this.write(parseFileOperation(name, rawInput), actor)
      case 'file.move':
        return this.move(parseFileOperation(name, rawInput), actor)
      case 'file.delete':
        return this.delete(parseFileOperation(name, rawInput), actor)
    }
  }

  // ---- helpers ----------------------------------------------------------------------------

  private assertEditable(relPath: string): void {
    if (!workspaceFileKind(relPath)) {
      throw new CoreError(
        'invalid-input',
        `Only .md notes and .excalidraw drawings can be edited: ${relPath}`
      )
    }
  }

  private record(
    operation: string,
    actor: Actor,
    result: unknown,
    fn: () => Array<Omit<JournalEntry, 'before'>>
  ): FileOutcome {
    const { journal } = this.store.transact(() => {
      for (const item of fn()) this.store.journalFile(item)
    }, actor)
    return { operation, result, changes: journal }
  }
}

export interface FileRevisionCheck {
  folderId: string
  relPath: string
  revision: string | null
  exists: boolean
}

function entry(op: JournalEntry['op'], id: string, summary: string): JournalEntry {
  return { entity: 'note', id, op, before: null, summary }
}

function isDirectory(target: string): boolean {
  try {
    return fs.statSync(target).isDirectory()
  } catch {
    return false
  }
}

function statOrNull(target: string): fs.Stats | null {
  try {
    return fs.statSync(target)
  } catch {
    return null
  }
}

function writeFileAtomicallySync(target: string, content: string | Uint8Array): void {
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const temporary = `${target}.tmp-${process.pid}-${Date.now()}`
  try {
    fs.writeFileSync(temporary, content)
    fs.renameSync(temporary, target)
  } catch (error) {
    fs.rmSync(temporary, { force: true })
    throw error
  }
}
