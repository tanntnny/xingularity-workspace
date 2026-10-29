import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { ResourceRef } from '../shared/types'
import {
  isLinkedFolderState,
  linkIdFromLinkedFolderUri,
  resourceStateForLinkState,
  type LinkedFolderApplyOutcome,
  type LinkedFolderApproval,
  type LinkedFolderScanReport,
  type LinkedFolderState,
  type LinkedFolderStatus
} from '../shared/linkedFolders'
import {
  LinkedFolderError,
  findRepositories,
  readLinkedFolderMarker,
  removeLinkedFolderMarker,
  resolveLinkableFolder,
  writeLinkedFolderMarker,
  type LinkableFolderContext,
  type LinkedFolderMarkerWrite
} from './linkedFolderMarker'
import {
  scanForLinkedFolders,
  type LegacyFolderInput,
  type ScanProjectInput
} from './linkedFolderScan'
import type { ResourceService } from './resourceService'
import { ensureVaultManifest, readVaultManifest } from './vaultManifest'
import { withWorkspaceMutationLock } from './workspaceMutationLock'

export interface LinkedFolderServiceOptions {
  vaultRoot: string
  resources: ResourceService
  homeDir?: string
  newLinkId?: () => string
}

export interface LinkFolderInput {
  projectId: string
  folderPath: string
}

export interface LinkFolderResult {
  resource: ResourceRef
  status: LinkedFolderStatus
  marker: LinkedFolderMarkerWrite
  /** False when this project was already linked to the folder and nothing new was created. */
  created: boolean
}

export interface ScanRequest {
  root: string
  projects: readonly ScanProjectInput[]
}

export interface UnlinkResult {
  marker: 'removed' | 'absent' | 'kept' | 'skipped'
}

/**
 * Owns the handshake between a vault project (an opaque resource), this device's path (a locator),
 * and the `.xingular/` marker in the real folder. It writes nothing outside the folder's `.xingular/`.
 */
export class LinkedFolderService {
  private readonly vaultRoot: string
  private readonly resources: ResourceService
  private readonly context: LinkableFolderContext
  private readonly newLinkId: () => string

  constructor(options: LinkedFolderServiceOptions) {
    this.vaultRoot = options.vaultRoot
    this.resources = options.resources
    this.context = { vaultRoot: options.vaultRoot, homeDir: options.homeDir }
    this.newLinkId = options.newLinkId ?? randomUUID
  }

  async list(projectId?: string): Promise<LinkedFolderStatus[]> {
    const snapshot = await this.resources.list()
    const statuses: LinkedFolderStatus[] = []
    for (const resource of snapshot.resources) {
      const status = await this.statusOf(resource)
      if (status && (!projectId || status.projectId === projectId)) statuses.push(status)
    }
    return statuses
  }

  async link(input: LinkFolderInput): Promise<LinkFolderResult> {
    return withWorkspaceMutationLock(this.vaultRoot, async () => {
      const folder = await resolveLinkableFolder(input.folderPath, this.context)
      const vaultId = (await ensureVaultManifest(this.vaultRoot)).vaultId
      const existing = await this.list()

      const claimed = existing.find((status) => status.path === folder)
      if (claimed && claimed.projectId !== input.projectId) {
        throw new LinkedFolderError(
          'claimed-by-another-project',
          'This folder is already linked to a different project.'
        )
      }

      const linkId = claimed?.linkId ?? this.newLinkId()
      const repos = await findRepositories(folder)
      const marker = await writeLinkedFolderMarker(
        folder,
        { projectId: input.projectId, linkId, vaultId, repos },
        this.context
      )
      if (claimed) {
        const status = await this.verify(claimed.resourceId)
        const resource = await this.requireResource(claimed.resourceId)
        return { resource, status, marker, created: false }
      }

      let resource: ResourceRef
      try {
        resource = await this.resources.addLinkedFolder({
          projectId: input.projectId,
          linkId,
          title: path.basename(folder) || folder,
          folderPath: folder
        })
      } catch (error) {
        if (marker.status === 'created') {
          await removeLinkedFolderMarker(folder, { projectId: input.projectId, vaultId }).catch(
            () => undefined
          )
        }
        throw error
      }
      const status = await this.verify(resource.id)
      return { resource: await this.requireResource(resource.id), status, marker, created: true }
    })
  }

  /** Proposes folders for projects that have none on this device. Reads only. */
  async scan(request: ScanRequest): Promise<LinkedFolderScanReport> {
    const snapshot = await this.resources.list()
    const legacyFolders: LegacyFolderInput[] = []
    for (const resource of snapshot.resources) {
      if (resource.provider !== 'filesystem' || resource.kind !== 'local-folder') continue
      const folderPath = decodeFileUri(resource.canonicalUri)
      if (!folderPath) continue
      for (const projectId of resource.projectIds ?? []) {
        legacyFolders.push({ projectId, resourceId: resource.id, path: folderPath })
      }
    }
    return scanForLinkedFolders({
      root: request.root,
      vaultRoot: this.vaultRoot,
      vaultId: (await readVaultManifest(this.vaultRoot))?.vaultId ?? null,
      projects: request.projects,
      links: await this.list(),
      legacyFolders
    })
  }

  /**
   * Links the folders the user approved. It scans again first and accepts only pairs that are still
   * proposed, so a stale review cannot write into a folder the scan would no longer offer.
   */
  async applyScan(
    request: ScanRequest,
    approvals: readonly LinkedFolderApproval[]
  ): Promise<LinkedFolderApplyOutcome[]> {
    return withWorkspaceMutationLock(this.vaultRoot, async () => {
      const report = await this.scan(request)
      const outcomes: LinkedFolderApplyOutcome[] = []

      for (const approval of approvals) {
        const folderPath = await fs.realpath(approval.folderPath).catch(() => approval.folderPath)
        const candidate = report.proposals
          .find((proposal) => proposal.projectId === approval.projectId)
          ?.candidates.find((item) => item.folderPath === folderPath)
        const failed = (message: string): void => {
          outcomes.push({ ...approval, result: 'failed', message })
        }

        if (!candidate) {
          failed('This folder is no longer proposed for the project. Scan again.')
          continue
        }
        if (candidate.takenByProjectId) {
          failed('This folder is already linked to another project.')
          continue
        }
        try {
          if (candidate.relinkResourceId) {
            await this.relink(candidate.relinkResourceId, folderPath)
            outcomes.push({
              ...approval,
              result: 'relinked',
              resourceId: candidate.relinkResourceId
            })
            continue
          }
          const linked = await this.link({ projectId: approval.projectId, folderPath })
          outcomes.push({
            ...approval,
            result: linked.created ? 'linked' : 'unchanged',
            resourceId: linked.resource.id,
            ...(candidate.replacesResourceId
              ? { replacedResourceId: candidate.replacesResourceId }
              : {})
          })
        } catch (error) {
          failed(error instanceof Error ? error.message : String(error))
        }
      }
      return outcomes
    })
  }

  /** Re-checks the handshake and records the outcome on the resource. Reads only; it never writes the folder. */
  async verify(resourceId: string): Promise<LinkedFolderStatus> {
    const snapshot = await this.resources.list()
    const resource = snapshot.resources.find((candidate) => candidate.id === resourceId)
    const linkId = resource ? linkIdFromLinkedFolderUri(resource.canonicalUri) : null
    if (!resource || resource.kind !== 'linked-folder' || !linkId) {
      throw new Error(`Linked folder not found: ${resourceId}`)
    }
    const projectId = resource.projectIds?.[0] ?? ''
    const folderPath = await this.resources.linkedFolderPath(resourceId)
    const vaultId = (await readVaultManifest(this.vaultRoot))?.vaultId ?? null

    let linkState: LinkedFolderState
    if (!folderPath) {
      linkState = 'unbound'
    } else if (!(await isDirectory(folderPath))) {
      linkState = 'missing'
    } else {
      const read = await readLinkedFolderMarker(folderPath).catch(
        () => ({ status: 'invalid' }) as const
      )
      if (read.status === 'absent') {
        linkState = 'no-marker'
      } else if (read.status === 'invalid') {
        linkState = 'mismatch'
      } else if (
        read.marker.vaultId === vaultId &&
        read.marker.projectId === projectId &&
        read.marker.linkId === linkId
      ) {
        linkState = 'ok'
      } else if (
        read.marker.vaultId === vaultId &&
        read.marker.linkId !== linkId &&
        snapshot.resources.some(
          (other) =>
            other.id !== resourceId &&
            linkIdFromLinkedFolderUri(other.canonicalUri) === read.marker.linkId
        )
      ) {
        linkState = 'duplicate-claim'
      } else {
        linkState = 'mismatch'
      }
    }

    if (folderPath) await this.resources.setLinkedFolderHealth(resourceId, linkState)
    return {
      resourceId,
      projectId,
      linkId,
      title: resource.title,
      path: folderPath,
      state: resourceStateForLinkState(linkState),
      linkState
    }
  }

  /** Points an existing link at a folder on this device and (re)writes the marker there. */
  async relink(resourceId: string, folderPath: string): Promise<LinkedFolderStatus> {
    return withWorkspaceMutationLock(this.vaultRoot, async () => {
      const resource = await this.requireResource(resourceId)
      const linkId = linkIdFromLinkedFolderUri(resource.canonicalUri)
      const projectId = resource.projectIds?.[0]
      if (!linkId || !projectId) throw new Error(`Linked folder not found: ${resourceId}`)

      const folder = await resolveLinkableFolder(folderPath, this.context)
      const vaultId = (await ensureVaultManifest(this.vaultRoot)).vaultId
      const claimed = (await this.list()).find(
        (status) => status.path === folder && status.resourceId !== resourceId
      )
      if (claimed) {
        throw new LinkedFolderError(
          'claimed-by-another-project',
          'This folder is already linked to another project.'
        )
      }

      await writeLinkedFolderMarker(
        folder,
        { projectId, linkId, vaultId, repos: await findRepositories(folder) },
        this.context
      )
      await this.resources.setLinkedFolderPath(resourceId, folder)
      return this.verify(resourceId)
    })
  }

  /** Removes the vault link and, when asked, the marker, but only if it still belongs to this project. */
  async unlink(
    resourceId: string,
    options: { removeMarker?: boolean } = {}
  ): Promise<UnlinkResult> {
    return withWorkspaceMutationLock(this.vaultRoot, async () => {
      const resource = await this.requireResource(resourceId)
      const projectId = resource.projectIds?.[0]
      const folderPath = await this.resources.linkedFolderPath(resourceId)
      let marker: UnlinkResult['marker'] = 'skipped'
      if (options.removeMarker && folderPath && projectId) {
        const vaultId = (await ensureVaultManifest(this.vaultRoot)).vaultId
        marker = await removeLinkedFolderMarker(folderPath, { projectId, vaultId })
      }
      await this.resources.remove(resourceId)
      return { marker }
    })
  }

  private async requireResource(resourceId: string): Promise<ResourceRef> {
    const snapshot = await this.resources.list()
    const resource = snapshot.resources.find((candidate) => candidate.id === resourceId)
    if (!resource || resource.kind !== 'linked-folder') {
      throw new Error(`Linked folder not found: ${resourceId}`)
    }
    return resource
  }

  private async statusOf(resource: ResourceRef): Promise<LinkedFolderStatus | null> {
    const linkId = linkIdFromLinkedFolderUri(resource.canonicalUri)
    if (resource.kind !== 'linked-folder' || !linkId) return null
    const locator = await this.resources.linkedFolderLocator(resource.id)
    const folderPath = locator?.path ?? null
    const linkState: LinkedFolderState = !folderPath
      ? 'unbound'
      : isLinkedFolderState(locator?.linkState)
        ? locator.linkState
        : 'unverified'
    return {
      resourceId: resource.id,
      projectId: resource.projectIds?.[0] ?? '',
      linkId,
      title: resource.title,
      path: folderPath,
      state: resourceStateForLinkState(linkState),
      linkState
    }
  }
}

function decodeFileUri(value: string): string | null {
  if (!value.startsWith('file://')) return null
  try {
    return decodeURIComponent(new URL(value).pathname)
  } catch {
    return null
  }
}

async function isDirectory(target: string): Promise<boolean> {
  try {
    return (await fs.stat(target)).isDirectory()
  } catch {
    return false
  }
}
