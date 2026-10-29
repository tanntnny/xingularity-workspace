import fs from 'node:fs'
import path from 'node:path'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import { CoreError } from './errors'
import { MIGRATIONS } from './schema'

export type SqlParam = SQLInputValue
export type Row = Record<string, unknown>

type SqliteModule = typeof import('node:sqlite')

let sqliteModule: SqliteModule | undefined

/**
 * Loads node:sqlite without the ExperimentalWarning. getBuiltinModule keeps bundlers
 * from rewriting the specifier, so Electron main, the CLI and tests load the same module.
 */
function loadSqlite(): SqliteModule {
  if (sqliteModule) return sqliteModule
  const emitWarning = process.emitWarning
  process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
    const text = typeof warning === 'string' ? warning : warning.message
    if (text.includes('SQLite')) return
    return (emitWarning as (...args: unknown[]) => void).call(process, warning, ...rest)
  }) as typeof process.emitWarning
  try {
    const loaded = process.getBuiltinModule?.('node:sqlite') as SqliteModule | undefined
    if (!loaded) throw new CoreError('operational-error', 'node:sqlite requires Node 22.5 or newer')
    sqliteModule = loaded
    return loaded
  } finally {
    process.emitWarning = emitWarning
  }
}

export const SCHEMA_VERSION = MIGRATIONS.length

export interface OpenOptions {
  readonly?: boolean
  busyTimeoutMs?: number
}

export function openDatabase(file: string, options: OpenOptions = {}): DatabaseSync {
  const { DatabaseSync: Database } = loadSqlite()
  const inMemory = file === ':memory:'
  if (!inMemory) fs.mkdirSync(path.dirname(file), { recursive: true })
  const db = new Database(file, { readOnly: options.readonly ?? false })
  db.exec(`PRAGMA busy_timeout = ${Math.max(0, Math.trunc(options.busyTimeoutMs ?? 5000))}`)
  db.exec('PRAGMA foreign_keys = ON')
  if (!options.readonly) {
    if (!inMemory) db.exec('PRAGMA journal_mode = WAL')
    db.exec('PRAGMA synchronous = NORMAL')
    migrate(db)
  }
  return db
}

export function schemaVersion(db: DatabaseSync): number {
  return (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
}

function migrate(db: DatabaseSync): void {
  const current = schemaVersion(db)
  if (current > SCHEMA_VERSION) {
    throw new CoreError(
      'operational-error',
      `The store schema (v${current}) is newer than this build supports (v${SCHEMA_VERSION}). Update Xingular Workspace.`
    )
  }
  for (let version = current; version < SCHEMA_VERSION; version += 1) {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(MIGRATIONS[version])
      db.exec(`PRAGMA user_version = ${version + 1}`)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
}

export function isBusyError(error: unknown): boolean {
  const code = (error as { errcode?: number } | null)?.errcode
  if (code === undefined) return false
  // SQLITE_BUSY (5) and SQLITE_LOCKED (6), including their extended result codes.
  const primary = code & 0xff
  return primary === 5 || primary === 6
}

export function toCoreError(error: unknown): unknown {
  if (isBusyError(error)) {
    return new CoreError('store-busy', 'The workspace store is busy. Try again.')
  }
  return error
}
