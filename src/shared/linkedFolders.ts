import type { ResourceState } from './types'

export const LINKED_FOLDER_MARKER_DIR = '.xingular'
export const LINKED_FOLDER_MARKER_FILE = 'project.json'
export const LINKED_FOLDER_IGNORE_FILE = '.gitignore'
export const LINKED_FOLDER_IGNORE_CONTENT = '*\n'
export const LINKED_FOLDER_MARKER_SCHEMA = 1
export const LINKED_FOLDER_URI_PREFIX = 'xingular-folder://'

const ID_MAX_LENGTH = 200
const LINK_ID_REGEX = /^[A-Za-z0-9][A-Za-z0-9-]{7,63}$/

/** Written into a real folder so any Xingular app started there can find its project. */
export interface LinkedFolderMarker {
  schema: typeof LINKED_FOLDER_MARKER_SCHEMA
  projectId: string
  linkId: string
  vaultId: string
  repos: string[]
}

export type LinkedFolderState =
  | 'ok'
  | 'unverified'
  | 'unbound'
  | 'missing'
  | 'no-marker'
  | 'mismatch'
  | 'duplicate-claim'

const RESOURCE_STATE_FOR_LINK: Record<LinkedFolderState, ResourceState> = {
  ok: 'available',
  unverified: 'unindexed',
  unbound: 'offline',
  missing: 'missing',
  'no-marker': 'stale',
  mismatch: 'conflict',
  'duplicate-claim': 'conflict'
}

export function resourceStateForLinkState(linkState: LinkedFolderState): ResourceState {
  return RESOURCE_STATE_FOR_LINK[linkState]
}

export function isLinkedFolderState(value: unknown): value is LinkedFolderState {
  return typeof value === 'string' && value in RESOURCE_STATE_FOR_LINK
}

/** What the UI and CLI show for one link. `path` is device-local and null when the link has no path on this device. */
export interface LinkedFolderStatus {
  resourceId: string
  projectId: string
  linkId: string
  title: string
  path: string | null
  state: ResourceState
  linkState: LinkedFolderState
}

export interface LinkedFolderMarkerInput {
  projectId: string
  linkId: string
  vaultId: string
  repos?: readonly string[]
}

export function isValidLinkId(value: unknown): value is string {
  return typeof value === 'string' && LINK_ID_REGEX.test(value)
}

export function linkedFolderUri(linkId: string): string {
  return `${LINKED_FOLDER_URI_PREFIX}${linkId}`
}

export function isLinkedFolderUri(value: string): boolean {
  return linkIdFromLinkedFolderUri(value) !== null
}

export function linkIdFromLinkedFolderUri(value: string): string | null {
  if (!value.startsWith(LINKED_FOLDER_URI_PREFIX)) return null
  const linkId = value.slice(LINKED_FOLDER_URI_PREFIX.length)
  return isValidLinkId(linkId) ? linkId : null
}

/** A repo entry is `.` (the folder itself) or a relative POSIX path that stays inside the folder. */
export function isSafeRepoPath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 1024) return false
  if (value === '.') return true
  if (value.includes('\\') || value.startsWith('/')) return false
  return value
    .split('/')
    .every((segment) => segment.length > 0 && segment !== '.' && segment !== '..')
}

function isUsableId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= ID_MAX_LENGTH
}

export function createLinkedFolderMarker(input: LinkedFolderMarkerInput): LinkedFolderMarker {
  if (!isUsableId(input.projectId)) throw new Error('A linked folder marker needs a project id.')
  if (!isValidLinkId(input.linkId)) throw new Error('A linked folder marker needs a valid link id.')
  if (!isUsableId(input.vaultId)) throw new Error('A linked folder marker needs a vault id.')
  const repos = [...new Set((input.repos ?? []).filter(isSafeRepoPath))].sort()
  return {
    schema: LINKED_FOLDER_MARKER_SCHEMA,
    projectId: input.projectId,
    linkId: input.linkId,
    vaultId: input.vaultId,
    repos
  }
}

export function serializeLinkedFolderMarker(marker: LinkedFolderMarker): string {
  return `${JSON.stringify(marker, null, 2)}\n`
}

/** Returns null for anything that is not a schema 1 marker, including newer schemas this build cannot read. */
export function parseLinkedFolderMarker(text: string): LinkedFolderMarker | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  if (record.schema !== LINKED_FOLDER_MARKER_SCHEMA) return null
  if (!isUsableId(record.projectId) || !isUsableId(record.vaultId)) return null
  if (!isValidLinkId(record.linkId)) return null
  const repos = record.repos === undefined ? [] : record.repos
  if (!Array.isArray(repos) || !repos.every(isSafeRepoPath)) return null
  return createLinkedFolderMarker({
    projectId: record.projectId,
    linkId: record.linkId,
    vaultId: record.vaultId,
    repos
  })
}

export interface LinkProjectFolderInput {
  projectId: string
  folderPath: string
}

export interface UnlinkLinkedFolderInput {
  resourceId: string
  removeMarker?: boolean
}

export interface UnlinkLinkedFolderResult {
  marker: 'removed' | 'absent' | 'kept' | 'skipped'
}

export type LinkedFolderMatch = 'marker' | 'legacy' | 'name' | 'similar-name'

/** A folder that could belong to a project. Paths are device-local and never stored in the vault. */
export interface LinkedFolderCandidate {
  folderPath: string
  relativePath: string
  match: LinkedFolderMatch
  repos: string[]
  /** Another project already holds this folder. */
  takenByProjectId?: string
  /** The marker belongs to an existing link that has no path on this device; applying relinks it. */
  relinkResourceId?: string
  /** A plain local-folder resource the new link replaces. */
  replacesResourceId?: string
}

export interface LinkedFolderProposal {
  projectId: string
  projectName: string
  candidates: LinkedFolderCandidate[]
  /** The candidate pre-selected for review; null when nothing is confident enough. */
  selectedFolderPath: string | null
}

export interface LinkedFolderScanReport {
  root: string
  scannedAt: string
  truncated: boolean
  proposals: LinkedFolderProposal[]
  /** Projects that already have a folder on this device. */
  linkedProjectIds: string[]
}

export interface LinkedFolderApproval {
  projectId: string
  folderPath: string
}

export interface LinkedFolderApplyOutcome extends LinkedFolderApproval {
  result: 'linked' | 'relinked' | 'unchanged' | 'failed'
  resourceId?: string
  /** A plain local-folder resource that was replaced by the new link. */
  replacedResourceId?: string
  message?: string
}

export interface LinkedFolderApplyScanInput {
  root: string
  approvals: LinkedFolderApproval[]
}
