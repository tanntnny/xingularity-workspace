/** Folders the user adds to the Workspace page and the files shown inside them. */

export interface WorkspaceFolder {
  id: string
  name: string
  /** Absolute path on this device; null when the folder was added on another device. */
  path: string | null
  /** False when the path is missing or not a directory. */
  available: boolean
  createdAt: string
  updatedAt: string
}

export type WorkspaceFileKind = 'note' | 'drawing'

export interface WorkspaceFileNode {
  kind: 'folder' | WorkspaceFileKind
  name: string
  /** Posix path relative to the folder root. */
  relPath: string
  updatedAt?: string
  children?: WorkspaceFileNode[]
}

export interface WorkspaceNoteSummary {
  folderId: string
  relPath: string
  title: string
  tags: string[]
  /** Lower-cased mention and link targets, without extension. */
  links: string[]
  updatedAt: string
}

export interface WorkspaceFileContent {
  folderId: string
  relPath: string
  content: string
  revision: string
}

export interface WorkspaceFileRef {
  folderId: string
  relPath: string
}

export type WorkspaceFileChangeType = 'add' | 'change' | 'unlink' | 'addDir' | 'unlinkDir'

export interface WorkspaceFileChange extends WorkspaceFileRef {
  type: WorkspaceFileChangeType
}

export const NOTE_EXTENSION = '.md'
export const DRAWING_EXTENSION = '.excalidraw'
export const ATTACHMENTS_DIR = 'attachments'
export const TRASH_DIR = '.trash'
export const WORKSPACE_FILE_SCHEME = 'workspace-file'
/** Prefix of the folder ids given to files opened from outside the Workspace folders. */
export const OPENED_FOLDER_PREFIX = 'opened_'

/** True for the session-only folder of a file opened from Finder or the command line. */
export function isOpenedFolderId(folderId: string): boolean {
  return folderId.startsWith(OPENED_FOLDER_PREFIX)
}

export function isNotePath(relPath: string): boolean {
  return relPath.toLowerCase().endsWith(NOTE_EXTENSION)
}

export function isDrawingPath(relPath: string): boolean {
  return relPath.toLowerCase().endsWith(DRAWING_EXTENSION)
}

export function workspaceFileKind(relPath: string): WorkspaceFileKind | null {
  if (isNotePath(relPath)) return 'note'
  if (isDrawingPath(relPath)) return 'drawing'
  return null
}

export function stripFileExtension(relPath: string): string {
  return relPath.replace(/\.(md|excalidraw)$/i, '')
}

export function fileDisplayName(relPath: string): string {
  const segments = stripFileExtension(relPath).split('/')
  return segments[segments.length - 1] || relPath
}

export function parentDir(relPath: string): string {
  const index = relPath.lastIndexOf('/')
  return index < 0 ? '' : relPath.slice(0, index)
}

export function joinRelPath(dir: string, name: string): string {
  return dir ? `${dir}/${name}` : name
}

/** `<folderId>:<relPath>`: the id used for notes in search hits and CLI arguments. */
export function formatFileRef(ref: WorkspaceFileRef): string {
  return `${ref.folderId}:${ref.relPath}`
}

export function parseFileRef(value: string): WorkspaceFileRef | null {
  const index = value.indexOf(':')
  if (index <= 0 || index === value.length - 1) return null
  return { folderId: value.slice(0, index), relPath: value.slice(index + 1) }
}

/** URL the renderer uses to display an image stored in a workspace folder. */
export function workspaceFileUrl(folderId: string, relPath: string): string {
  const encoded = relPath.split('/').map(encodeURIComponent).join('/')
  return `${WORKSPACE_FILE_SCHEME}://${encodeURIComponent(folderId)}/${encoded}`
}

/** Resolves a markdown image source written relative to a note into a displayable URL. */
export function resolveNoteImageSource(
  folderId: string,
  noteRelPath: string,
  source: string
): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(source) || source.startsWith('//')) return source
  const segments = (source.startsWith('/') ? [] : parentDir(noteRelPath).split('/')).filter(Boolean)
  for (const part of decodeURI(source).split('/')) {
    if (!part || part === '.') continue
    if (part === '..') segments.pop()
    else segments.push(part)
  }
  return workspaceFileUrl(folderId, segments.join('/'))
}

/** Markdown path from a note to a file in the same folder root. */
export function relativeFromNote(noteRelPath: string, targetRelPath: string): string {
  const from = parentDir(noteRelPath).split('/').filter(Boolean)
  const to = targetRelPath.split('/')
  let shared = 0
  while (shared < from.length && shared < to.length - 1 && from[shared] === to[shared]) shared += 1
  const up = from.slice(shared).map(() => '..')
  return encodeURI([...up, ...to.slice(shared)].join('/'))
}

/** The note a `[[link]]` points to: an exact path, or a unique file name. */
export function resolveNoteLink(
  notes: readonly Pick<WorkspaceNoteSummary, 'relPath'>[],
  target: string
): string | null {
  const wanted = stripFileExtension(target.trim()).replace(/^\/+/, '').toLowerCase()
  const exact = notes.find((note) => stripFileExtension(note.relPath).toLowerCase() === wanted)
  if (exact) return exact.relPath
  const byName = notes.filter((note) => fileDisplayName(note.relPath).toLowerCase() === wanted)
  return byName.length === 1 ? byName[0].relPath : null
}
