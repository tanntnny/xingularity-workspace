import type { Dirent } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import type {
  LinkedFolderCandidate,
  LinkedFolderMatch,
  LinkedFolderProposal,
  LinkedFolderScanReport,
  LinkedFolderStatus
} from '../shared/linkedFolders'
import { findRepositories, readLinkedFolderMarker } from './linkedFolderMarker'

const SCAN_MAX_DEPTH = 2
const SCAN_MAX_DIRECTORIES = 2000
const SKIPPED_DIRECTORY_NAMES = new Set(['node_modules', 'dist', 'out', 'build', 'target'])
const MIN_SIMILAR_NAME_LENGTH = 4
const SELECTABLE_MATCHES: ReadonlySet<LinkedFolderMatch> = new Set(['marker', 'legacy', 'name'])
const MATCH_RANK: Record<LinkedFolderMatch, number> = {
  marker: 0,
  legacy: 1,
  name: 2,
  'similar-name': 3
}

export interface ScanProjectInput {
  id: string
  name: string
}

/** A plain `local-folder` resource a project already carries; the scan offers to replace it with a link. */
export interface LegacyFolderInput {
  projectId: string
  resourceId: string
  path: string
}

export interface ScanInput {
  root: string
  vaultRoot: string
  vaultId: string | null
  projects: readonly ScanProjectInput[]
  /** Every link in the vault, with this device's path where there is one. */
  links: readonly LinkedFolderStatus[]
  legacyFolders: readonly LegacyFolderInput[]
}

interface ScannedDirectory {
  absolute: string
  relative: string
  name: string
  markerProjectId: string | null
  markerLinkId: string | null
}

function normalizeName(value: string): string {
  return value
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')
}

function isInside(parent: string, child: string): boolean {
  const relative = path.relative(parent, child)
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

function nameMatch(projectName: string, folderName: string): LinkedFolderMatch | null {
  const project = normalizeName(projectName)
  const folder = normalizeName(folderName)
  if (!project || !folder) return null
  if (project === folder) return 'name'
  const shorter = Math.min(project.length, folder.length)
  if (
    shorter >= MIN_SIMILAR_NAME_LENGTH &&
    (project.includes(folder) || folder.includes(project))
  ) {
    return 'similar-name'
  }
  return null
}

async function listDirectories(
  root: string,
  vaultRoot: string,
  vaultId: string | null
): Promise<{ directories: ScannedDirectory[]; truncated: boolean }> {
  const directories: ScannedDirectory[] = []
  let truncated = false

  const walk = async (directory: string, depth: number): Promise<void> => {
    let entries: Dirent[]
    try {
      entries = await fs.readdir(directory, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory()) continue
      if (entry.name.startsWith('.') || SKIPPED_DIRECTORY_NAMES.has(entry.name)) continue
      if (directories.length >= SCAN_MAX_DIRECTORIES) {
        truncated = true
        return
      }
      const absolute = path.join(directory, entry.name)
      if (isInside(vaultRoot, absolute) || isInside(absolute, vaultRoot)) continue

      const marker = await readLinkedFolderMarker(absolute).catch(
        () => ({ status: 'invalid' }) as const
      )
      const owned =
        marker.status === 'present' && vaultId !== null && marker.marker.vaultId === vaultId
      directories.push({
        absolute,
        relative: path.relative(root, absolute).split(path.sep).join('/'),
        name: entry.name,
        markerProjectId: owned ? marker.marker.projectId : null,
        markerLinkId: owned ? marker.marker.linkId : null
      })
      if (depth + 1 < SCAN_MAX_DEPTH) await walk(absolute, depth + 1)
    }
  }

  await walk(root, 0)
  return { directories, truncated }
}

/** Proposes folders for projects without one on this device. It reads the tree and writes nothing. */
export async function scanForLinkedFolders(input: ScanInput): Promise<LinkedFolderScanReport> {
  const root = await fs.realpath(input.root)
  if (!(await fs.stat(root)).isDirectory()) throw new Error('Choose a folder to scan')
  const vaultRoot = await fs.realpath(input.vaultRoot).catch(() => path.resolve(input.vaultRoot))

  const { directories, truncated } = await listDirectories(root, vaultRoot, input.vaultId)
  const takenBy = new Map(
    input.links.flatMap((link) => (link.path ? [[link.path, link.projectId] as const] : []))
  )
  const linkResource = new Map(input.links.map((link) => [link.linkId, link.resourceId]))
  const linkedProjectIds = new Set(
    input.links.filter((link) => link.path).map((link) => link.projectId)
  )

  const proposals: LinkedFolderProposal[] = []
  for (const project of input.projects) {
    if (linkedProjectIds.has(project.id)) continue

    const found = new Map<string, LinkedFolderCandidate & { rank: number }>()
    const add = (
      folderPath: string,
      relativePath: string,
      match: LinkedFolderMatch,
      extra: Partial<LinkedFolderCandidate> = {}
    ): void => {
      const rank = MATCH_RANK[match]
      const existing = found.get(folderPath)
      if (existing && existing.rank <= rank) return
      found.set(folderPath, {
        folderPath,
        relativePath,
        match,
        repos: [],
        ...(takenBy.get(folderPath) && takenBy.get(folderPath) !== project.id
          ? { takenByProjectId: takenBy.get(folderPath) }
          : {}),
        ...extra,
        rank
      })
    }

    for (const legacy of input.legacyFolders) {
      if (legacy.projectId !== project.id) continue
      const legacyPath = await fs.realpath(legacy.path).catch(() => null)
      if (!legacyPath || !(await fs.stat(legacyPath)).isDirectory()) continue
      add(legacyPath, path.relative(root, legacyPath) || '.', 'legacy', {
        replacesResourceId: legacy.resourceId
      })
    }
    for (const directory of directories) {
      if (directory.markerProjectId === project.id) {
        const linkedResource = directory.markerLinkId
          ? linkResource.get(directory.markerLinkId)
          : null
        add(directory.absolute, directory.relative, 'marker', {
          ...(linkedResource ? { relinkResourceId: linkedResource } : {})
        })
        continue
      }
      const match = nameMatch(project.name, directory.name)
      if (match) add(directory.absolute, directory.relative, match)
    }

    const ranked = [...found.values()].sort(
      (a, b) => a.rank - b.rank || a.relativePath.localeCompare(b.relativePath)
    )
    if (ranked.length === 0) continue
    for (const candidate of ranked.slice(0, 8)) {
      candidate.repos = await findRepositories(candidate.folderPath).catch(() => [])
    }

    const top = ranked[0]
    const tied = ranked.filter((candidate) => candidate.rank === top.rank).length > 1
    const selectable = SELECTABLE_MATCHES.has(top.match) && !top.takenByProjectId && !tied
    proposals.push({
      projectId: project.id,
      projectName: project.name,
      candidates: ranked.slice(0, 8).map(({ rank, ...candidate }) => {
        void rank
        return candidate
      }),
      selectedFolderPath: selectable ? top.folderPath : null
    })
  }

  return {
    root,
    scannedAt: new Date().toISOString(),
    truncated,
    proposals: resolveSelectionCollisions(proposals),
    linkedProjectIds: [...linkedProjectIds]
  }
}

/** One folder can belong to one project, so a folder pre-selected twice is left to the user. */
function resolveSelectionCollisions(proposals: LinkedFolderProposal[]): LinkedFolderProposal[] {
  const counts = new Map<string, number>()
  for (const proposal of proposals) {
    if (proposal.selectedFolderPath) {
      counts.set(proposal.selectedFolderPath, (counts.get(proposal.selectedFolderPath) ?? 0) + 1)
    }
  }
  return proposals.map((proposal) =>
    proposal.selectedFolderPath && (counts.get(proposal.selectedFolderPath) ?? 0) > 1
      ? { ...proposal, selectedFolderPath: null }
      : proposal
  )
}
