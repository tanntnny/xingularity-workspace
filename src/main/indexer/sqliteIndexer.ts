import Database from 'better-sqlite3'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createDirectoryAncestors, getDirectoryTraversal } from '../directoryTraversal'
import { sha256 } from '../../shared/hash'
import { isNotePath } from '../../shared/noteDocument'
import { joinSafe } from '../../shared/pathSafety'
import { tokenizeSearchQuery } from '../../shared/searchText'
import { FileMap, SearchResult } from '../../shared/types'
import { ParsedNote, parseNoteContent } from './noteParser'

interface IndexableNote {
  id: string
  relPath: string
  content: string
  updatedAt: string
}

interface SqliteRow {
  id: string
  rel_path: string
  title: string
  tags_json: string
  tags_text: string
  updated_at: string
  body_text: string
}

interface NoteFileRevision {
  relPath: string
  contentHash: string
}

interface IndexedNoteRow {
  id: string
  rel_path: string
}

export class SqliteIndexer {
  private readonly dbPath: string
  private readonly fileMapPath: string
  private db: Database.Database
  private fileMap: FileMap = {}

  constructor(dbPath: string, fileMapPath: string) {
    this.dbPath = dbPath
    this.fileMapPath = fileMapPath
    this.db = new Database(dbPath)
    this.setup()
  }

  async init(): Promise<void> {
    await fs.mkdir(path.dirname(this.dbPath), { recursive: true })
    await this.loadFileMap()
  }

  close(): void {
    this.db.close()
  }

  async rebuild(notesRoot: string): Promise<void> {
    await this.resetIndexTables()

    const files = await listNoteFiles(notesRoot)
    const nextFileMap: FileMap = {}
    const indexedNotes: Array<{
      id: string
      relPath: string
      parsed: ParsedNote
      updatedAt: string
    }> = []

    for (const absolutePath of files) {
      const relPath = path.relative(notesRoot, absolutePath).replace(/\\/g, '/')
      const content = await fs.readFile(absolutePath, 'utf-8')
      const id = cryptoId()
      const updatedAt = new Date().toISOString()
      indexedNotes.push({
        id,
        relPath,
        parsed: parseNoteContent(content, relPath),
        updatedAt
      })
      nextFileMap[relPath] = {
        id,
        hash: sha256(content),
        lastIndexedAt: updatedAt
      }
    }

    const indexBatch = this.db.transaction(() => {
      for (const note of indexedNotes) {
        this.upsertParsed(note)
      }
    })
    indexBatch()
    this.fileMap = nextFileMap
    await this.saveFileMap()
  }

  async synchronizeFromSnapshot(
    notesRoot: string,
    revisions: readonly NoteFileRevision[]
  ): Promise<void> {
    const currentRevisions = new Map<string, NoteFileRevision>()
    for (const revision of revisions) {
      const relPath = revision.relPath.replace(/\\/g, '/')
      if (isNotePath(relPath)) {
        currentRevisions.set(relPath, { ...revision, relPath })
      }
    }

    let indexedRows: IndexedNoteRow[]
    try {
      indexedRows = this.db.prepare('SELECT id, rel_path FROM notes').all() as IndexedNoteRow[]
    } catch (error) {
      if (!isCorruptionError(error)) {
        throw error
      }
      await this.recoverFromCorruption()
      indexedRows = []
    }

    const indexedByPath = new Map(indexedRows.map((row) => [row.rel_path, row]))
    const indexedIds = new Set(indexedRows.map((row) => row.id))
    const usedIds = new Set(indexedIds)
    const notesToIndex: Array<{
      id: string
      relPath: string
      parsed: ParsedNote
      updatedAt: string
    }> = []
    const nextFileMap: FileMap = {}

    for (const [relPath, revision] of currentRevisions) {
      const fileMapEntry = this.fileMap[relPath]
      const indexedRow = indexedByPath.get(relPath)
      if (
        fileMapEntry &&
        indexedRow &&
        fileMapEntry.id === indexedRow.id &&
        fileMapEntry.hash === revision.contentHash
      ) {
        nextFileMap[relPath] = fileMapEntry
        continue
      }

      let content: string
      try {
        content = await fs.readFile(joinSafe(notesRoot, relPath), 'utf-8')
      } catch (error) {
        if (isMissingFileError(error)) {
          currentRevisions.delete(relPath)
          continue
        }
        throw error
      }
      const contentHash = sha256(content)
      let id: string | undefined = indexedRow?.id ?? fileMapEntry?.id
      if (!indexedRow && id && usedIds.has(id)) {
        id = undefined
      }
      id ??= cryptoId()
      usedIds.add(id)

      const updatedAt = new Date().toISOString()
      notesToIndex.push({
        id,
        relPath,
        parsed: parseNoteContent(content, relPath),
        updatedAt
      })
      nextFileMap[relPath] = {
        id,
        hash: contentHash,
        lastIndexedAt: updatedAt
      }
    }

    const rowsToDelete = indexedRows.filter((row) => !currentRevisions.has(row.rel_path))
    const mapChanged =
      Object.keys(this.fileMap).length !== Object.keys(nextFileMap).length ||
      Object.entries(nextFileMap).some(([relPath, entry]) => {
        const previous = this.fileMap[relPath]
        return !previous || previous.id !== entry.id || previous.hash !== entry.hash
      })

    if (notesToIndex.length > 0 || rowsToDelete.length > 0) {
      const applyBatch = this.db.transaction(() => {
        const deleteNote = this.db.prepare('DELETE FROM notes WHERE id = ?')
        for (const row of rowsToDelete) {
          deleteNote.run(row.id)
        }
        for (const note of notesToIndex) {
          this.upsertParsed(note)
        }
      })
      try {
        applyBatch()
      } catch (error) {
        if (!isCorruptionError(error)) {
          throw error
        }
        await this.recoverFromCorruption()
        await this.synchronizeFromSnapshot(notesRoot, revisions)
        return
      }
    }

    this.fileMap = nextFileMap
    if (mapChanged || notesToIndex.length > 0 || rowsToDelete.length > 0) {
      await this.saveFileMap()
    }
  }

  async upsertFromRaw(note: IndexableNote): Promise<void> {
    const contentHash = sha256(note.content)
    const existing = this.fileMap[note.relPath]
    if (existing && existing.hash === contentHash) {
      return
    }

    const parsed = parseNoteContent(note.content, note.relPath)
    const id = existing?.id ?? note.id
    this.upsertParsed({
      id,
      relPath: note.relPath,
      parsed,
      updatedAt: note.updatedAt
    })

    this.fileMap[note.relPath] = {
      id,
      hash: contentHash,
      lastIndexedAt: new Date().toISOString()
    }
    await this.saveFileMap()
  }

  async deleteByRelPath(relPath: string): Promise<void> {
    const existing = this.fileMap[relPath]
    if (!existing) {
      return
    }

    this.db
      .prepare(
        `
        DELETE FROM notes
        WHERE id = ?
      `
      )
      .run(existing.id)

    delete this.fileMap[relPath]
    await this.saveFileMap()
  }

  query(queryText: string, limit = 50): SearchResult[] {
    const searchInput = parseSearchInput(queryText)
    const safeQuery = toFtsQuery(searchInput.query, searchInput.scope)
    if (!safeQuery) {
      return []
    }

    const rows = this.db
      .prepare(
        `
        SELECT
          notes.id,
          notes.rel_path,
          notes.title,
          notes.tags_json,
          notes.updated_at,
          snippet(notes_fts, 1, '', '', ' ... ', 16) AS snippet
        FROM notes_fts
        JOIN notes ON notes_fts.rowid = notes.rowid
        WHERE notes_fts MATCH ?
        ORDER BY bm25(notes_fts)
        LIMIT ?
      `
      )
      .all(safeQuery, limit) as Array<{
      id: string
      rel_path: string
      title: string
      tags_json: string
      updated_at: string
      snippet: string
    }>

    return rows.map((row) => ({
      id: row.id,
      relPath: row.rel_path,
      title: row.title,
      tags: JSON.parse(row.tags_json) as string[],
      updated: row.updated_at,
      snippet: row.snippet,
      entityType: 'note' as const,
      target: {
        kind: 'note' as const,
        id: row.id,
        relPath: row.rel_path
      }
    }))
  }

  private setup(): void {
    this.db.pragma('journal_mode = WAL')
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS notes (
        rowid INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT UNIQUE NOT NULL,
        rel_path TEXT UNIQUE NOT NULL,
        title TEXT NOT NULL,
        tags_json TEXT NOT NULL,
        tags_text TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        body_text TEXT NOT NULL
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
        title,
        body_text,
        tags_text,
        content='notes',
        content_rowid='rowid'
      );

      CREATE TRIGGER IF NOT EXISTS notes_ai AFTER INSERT ON notes BEGIN
        INSERT INTO notes_fts(rowid, title, body_text, tags_text)
        VALUES (new.rowid, new.title, new.body_text, new.tags_text);
      END;

      CREATE TRIGGER IF NOT EXISTS notes_ad AFTER DELETE ON notes BEGIN
        INSERT INTO notes_fts(notes_fts, rowid, title, body_text, tags_text)
        VALUES('delete', old.rowid, old.title, old.body_text, old.tags_text);
      END;

      CREATE TRIGGER IF NOT EXISTS notes_au AFTER UPDATE ON notes BEGIN
        INSERT INTO notes_fts(notes_fts, rowid, title, body_text, tags_text)
        VALUES('delete', old.rowid, old.title, old.body_text, old.tags_text);
        INSERT INTO notes_fts(rowid, title, body_text, tags_text)
        VALUES (new.rowid, new.title, new.body_text, new.tags_text);
      END;
    `)
  }

  private upsertParsed(input: {
    id: string
    relPath: string
    parsed: ParsedNote
    updatedAt: string
  }): void {
    this.db
      .prepare(
        `
        INSERT INTO notes (id, rel_path, title, tags_json, tags_text, updated_at, body_text)
        VALUES (@id, @rel_path, @title, @tags_json, @tags_text, @updated_at, @body_text)
        ON CONFLICT(rel_path)
        DO UPDATE SET
          title = excluded.title,
          tags_json = excluded.tags_json,
          tags_text = excluded.tags_text,
          updated_at = excluded.updated_at,
          body_text = excluded.body_text
      `
      )
      .run({
        id: input.id,
        rel_path: input.relPath,
        title: input.parsed.metadata.title,
        tags_json: JSON.stringify(input.parsed.metadata.tags),
        tags_text: input.parsed.metadata.tags.join(' '),
        updated_at: input.updatedAt,
        body_text: input.parsed.bodyText
      } satisfies SqliteRow)
  }

  private async loadFileMap(): Promise<void> {
    try {
      const raw = await fs.readFile(this.fileMapPath, 'utf-8')
      const parsed: unknown = JSON.parse(raw)
      if (!isRecord(parsed)) {
        this.fileMap = {}
        return
      }

      this.fileMap = Object.fromEntries(
        Object.entries(parsed).filter(
          ([relPath, entry]) => isNotePath(relPath) && isFileMapEntry(entry)
        )
      ) as FileMap
    } catch {
      this.fileMap = {}
    }
  }

  private async saveFileMap(): Promise<void> {
    await fs.writeFile(this.fileMapPath, JSON.stringify(this.fileMap, null, 2), 'utf-8')
  }

  private async resetIndexTables(): Promise<void> {
    try {
      this.db.exec('DELETE FROM notes_fts; DELETE FROM notes;')
      return
    } catch (error) {
      if (!isCorruptionError(error)) {
        throw error
      }
    }

    await this.recoverFromCorruption()
  }

  private async recoverFromCorruption(): Promise<void> {
    try {
      this.db.close()
    } catch {
      // Ignore close failures while recreating the index database.
    }

    await fs.mkdir(path.dirname(this.dbPath), { recursive: true })
    await removeSqliteArtifacts(this.dbPath)
    this.db = new Database(this.dbPath)
    this.setup()
  }
}

function isCorruptionError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false
  }

  const sqliteCode = (error as Error & { code?: string }).code
  if (typeof sqliteCode === 'string' && sqliteCode.startsWith('SQLITE_CORRUPT')) {
    return true
  }

  return /database disk image is malformed/i.test(error.message)
}

async function removeSqliteArtifacts(dbPath: string): Promise<void> {
  const files = [dbPath, `${dbPath}-wal`, `${dbPath}-shm`, `${dbPath}-journal`]
  for (const file of files) {
    await fs.rm(file, { force: true })
  }
}

function parseSearchInput(input: string): {
  scope: 'all' | 'body'
  query: string
} {
  const trimmedInput = input.trim()
  if (trimmedInput.startsWith('@')) {
    return {
      scope: 'body',
      query: trimmedInput.slice(1).trim()
    }
  }

  return {
    scope: 'all',
    query: trimmedInput
  }
}

function toFtsQuery(input: string, scope: 'all' | 'body'): string {
  const terms = tokenizeSearchQuery(input)
    .filter((term) => term.length > 1)
    .map((term) => {
      const safeTerm = `"${term.replaceAll('"', '""')}"`
      return scope === 'body' ? `body_text:${safeTerm}*` : `${safeTerm}*`
    })

  return terms.join(' AND ')
}

async function listNoteFiles(root: string, ancestors?: ReadonlySet<string>): Promise<string[]> {
  const currentAncestors = ancestors ?? (await createDirectoryAncestors(root))
  const entries = await fs.readdir(root, { withFileTypes: true })
  const files: string[] = []
  for (const entry of entries) {
    const absolutePath = path.join(root, entry.name)
    const directory = await getDirectoryTraversal(entry, absolutePath, currentAncestors)
    if (directory.nextAncestors) {
      files.push(...(await listNoteFiles(absolutePath, directory.nextAncestors)))
      continue
    }
    if (entry.isFile() && isNotePath(entry.name)) {
      files.push(absolutePath)
    }
  }
  return files
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFileMapEntry(value: unknown): value is FileMap[string] {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.hash === 'string' &&
    typeof value.lastIndexedAt === 'string'
  )
}

function isMissingFileError(error: unknown): boolean {
  return Boolean(
    error &&
    typeof error === 'object' &&
    'code' in error &&
    (error as NodeJS.ErrnoException).code === 'ENOENT'
  )
}

function cryptoId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}
