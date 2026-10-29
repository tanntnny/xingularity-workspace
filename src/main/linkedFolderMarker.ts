import type { Dirent } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  LINKED_FOLDER_IGNORE_CONTENT,
  LINKED_FOLDER_IGNORE_FILE,
  LINKED_FOLDER_MARKER_DIR,
  LINKED_FOLDER_MARKER_FILE,
  createLinkedFolderMarker,
  parseLinkedFolderMarker,
  serializeLinkedFolderMarker,
  type LinkedFolderMarker,
  type LinkedFolderMarkerInput
} from '../shared/linkedFolders'
import { createFileAtomically } from './atomicFile'
import { compareAndSwapWriteFile, hashVaultBytes } from './vaultRevision'

export type LinkedFolderErrorCode =
  | 'not-a-directory'
  | 'unsafe-folder'
  | 'inside-vault'
  | 'contains-vault'
  | 'unsafe-marker-dir'
  | 'foreign-marker'
  | 'claimed-by-another-project'

export class LinkedFolderError extends Error {
  readonly code: LinkedFolderErrorCode

  constructor(code: LinkedFolderErrorCode, message: string) {
    super(message)
    this.name = 'LinkedFolderError'
    this.code = code
  }
}

export interface LinkableFolderContext {
  vaultRoot: string
  /** Defaults to the current user's home; tests pass a temporary one. */
  homeDir?: string
}

export type LinkedFolderMarkerRead =
  | { status: 'absent' }
  | { status: 'invalid' }
  | { status: 'present'; marker: LinkedFolderMarker }

export interface LinkedFolderMarkerWrite {
  status: 'created' | 'updated' | 'unchanged'
  folder: string
  markerPath: string
  marker: LinkedFolderMarker
  gitignore: 'created' | 'kept'
}

const REPO_SEARCH_MAX_DEPTH = 3
const REPO_SEARCH_MAX_DIRECTORIES = 2000
const SKIPPED_DIRECTORY_NAMES = new Set(['node_modules', 'dist', 'out', 'build', 'target'])

function isInside(parent: string, child: string): boolean {
  const relative = path.relative(parent, child)
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

async function realpathOrResolve(target: string): Promise<string> {
  try {
    return await fs.realpath(target)
  } catch {
    return path.resolve(target)
  }
}

/** Resolves symlinks first, then refuses folders that are not a safe home for a marker. */
export async function resolveLinkableFolder(
  folder: string,
  context: LinkableFolderContext
): Promise<string> {
  let real: string
  try {
    real = await fs.realpath(folder)
  } catch {
    throw new LinkedFolderError('not-a-directory', `The folder does not exist: ${folder}`)
  }
  if (!(await fs.stat(real)).isDirectory()) {
    throw new LinkedFolderError('not-a-directory', `Not a folder: ${folder}`)
  }

  const home = await realpathOrResolve(context.homeDir ?? os.homedir())
  if (isInside(real, home)) {
    throw new LinkedFolderError(
      'unsafe-folder',
      'Choose a project folder, not your home folder or one of its parents.'
    )
  }

  const vaultRoot = await realpathOrResolve(context.vaultRoot)
  if (isInside(vaultRoot, real)) {
    throw new LinkedFolderError('inside-vault', 'A linked folder cannot be inside the vault.')
  }
  if (isInside(real, vaultRoot)) {
    throw new LinkedFolderError('contains-vault', 'A linked folder cannot contain the vault.')
  }
  return real
}

async function lstatOrNull(target: string): Promise<Awaited<ReturnType<typeof fs.lstat>> | null> {
  try {
    return await fs.lstat(target)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

/** Reads `.xingular/project.json` without following symlinks out of the folder. */
export async function readLinkedFolderMarker(folder: string): Promise<LinkedFolderMarkerRead> {
  const dir = path.join(folder, LINKED_FOLDER_MARKER_DIR)
  const dirStat = await lstatOrNull(dir)
  if (!dirStat) return { status: 'absent' }
  if (!dirStat.isDirectory()) {
    throw new LinkedFolderError('unsafe-marker-dir', `${dir} is not a regular folder.`)
  }

  const file = path.join(dir, LINKED_FOLDER_MARKER_FILE)
  const fileStat = await lstatOrNull(file)
  if (!fileStat) return { status: 'absent' }
  if (!fileStat.isFile()) return { status: 'invalid' }

  const marker = parseLinkedFolderMarker(await fs.readFile(file, 'utf8'))
  return marker ? { status: 'present', marker } : { status: 'invalid' }
}

/**
 * Creates or refreshes the marker. It never replaces a marker that belongs to another project or vault,
 * one it cannot parse (including a newer schema), or an existing `.gitignore` in `.xingular/`.
 */
export async function writeLinkedFolderMarker(
  folder: string,
  input: LinkedFolderMarkerInput,
  context: LinkableFolderContext
): Promise<LinkedFolderMarkerWrite> {
  const root = await resolveLinkableFolder(folder, context)
  const marker = createLinkedFolderMarker(input)
  const dir = path.join(root, LINKED_FOLDER_MARKER_DIR)
  const markerPath = path.join(dir, LINKED_FOLDER_MARKER_FILE)

  const existing = await readLinkedFolderMarker(root)
  if (existing.status === 'invalid') {
    throw new LinkedFolderError(
      'foreign-marker',
      `${markerPath} exists but is not a marker this version can read; it was left untouched.`
    )
  }
  if (
    existing.status === 'present' &&
    (existing.marker.projectId !== marker.projectId || existing.marker.vaultId !== marker.vaultId)
  ) {
    throw new LinkedFolderError(
      'claimed-by-another-project',
      `${root} is already linked to a different project.`
    )
  }

  await fs.mkdir(dir, { recursive: true })
  const gitignore = await createIgnoreFile(path.join(dir, LINKED_FOLDER_IGNORE_FILE))

  const content = serializeLinkedFolderMarker(marker)
  if (existing.status === 'absent') {
    await compareAndSwapWriteFile(markerPath, content, null)
    return { status: 'created', folder: root, markerPath, marker, gitignore }
  }

  const current = await fs.readFile(markerPath)
  if (current.equals(Buffer.from(content, 'utf8'))) {
    return { status: 'unchanged', folder: root, markerPath, marker, gitignore }
  }
  await compareAndSwapWriteFile(markerPath, content, hashVaultBytes(current))
  return { status: 'updated', folder: root, markerPath, marker, gitignore }
}

async function createIgnoreFile(filePath: string): Promise<'created' | 'kept'> {
  try {
    await createFileAtomically(filePath, LINKED_FOLDER_IGNORE_CONTENT)
    return 'created'
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return 'kept'
    throw error
  }
}

export interface LinkedFolderMarkerOwner {
  projectId: string
  vaultId: string
}

/** Removes a marker only when it still belongs to `owner`; files the user edited are left in place. */
export async function removeLinkedFolderMarker(
  folder: string,
  owner: LinkedFolderMarkerOwner
): Promise<'removed' | 'absent' | 'kept'> {
  let root: string
  try {
    root = await fs.realpath(folder)
  } catch {
    return 'absent'
  }

  const existing = await readLinkedFolderMarker(root)
  if (existing.status === 'absent') return 'absent'
  if (
    existing.status === 'invalid' ||
    existing.marker.projectId !== owner.projectId ||
    existing.marker.vaultId !== owner.vaultId
  ) {
    return 'kept'
  }

  const dir = path.join(root, LINKED_FOLDER_MARKER_DIR)
  await fs.rm(path.join(dir, LINKED_FOLDER_MARKER_FILE), { force: true })
  const ignorePath = path.join(dir, LINKED_FOLDER_IGNORE_FILE)
  const ignore = await fs.readFile(ignorePath, 'utf8').catch(() => null)
  if (ignore === LINKED_FOLDER_IGNORE_CONTENT) await fs.rm(ignorePath, { force: true })
  await fs.rmdir(dir).catch(() => undefined)
  return 'removed'
}

export interface FindRepositoriesOptions {
  maxDepth?: number
  maxDirectories?: number
}

/** Git roots under `folder` as relative POSIX paths (`.` is the folder itself). Symlinks and dot folders are skipped. */
export async function findRepositories(
  folder: string,
  options: FindRepositoriesOptions = {}
): Promise<string[]> {
  const maxDepth = options.maxDepth ?? REPO_SEARCH_MAX_DEPTH
  const maxDirectories = options.maxDirectories ?? REPO_SEARCH_MAX_DIRECTORIES
  const root = await fs.realpath(folder)
  const found: string[] = []
  let visited = 0

  const walk = async (directory: string, depth: number): Promise<void> => {
    if (visited >= maxDirectories) return
    visited += 1

    let entries: Dirent[]
    try {
      entries = await fs.readdir(directory, { withFileTypes: true })
    } catch {
      return
    }

    if (entries.some((entry) => entry.name === '.git')) {
      found.push(path.relative(root, directory).split(path.sep).join('/') || '.')
      return
    }
    if (depth >= maxDepth) return

    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      if (entry.name.startsWith('.') || SKIPPED_DIRECTORY_NAMES.has(entry.name)) continue
      await walk(path.join(directory, entry.name), depth + 1)
    }
  }

  await walk(root, 0)
  return found.sort()
}
