import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type {
  Project,
  ResourceHealth,
  ResourceLocator,
  ResourceInput,
  ResourceLabel,
  ResourcePreview,
  ResourceProjectLinksInput,
  ResourceRef,
  ResourceRelation,
  ResourceRelationType
} from '../shared/types'
import {
  inferExternalProduct,
  inferProviderFromUri,
  inferResourceKind,
  normalizeResourceInput,
  resourceHealthFromError
} from '../shared/resourceDomain'
import {
  isLinkedFolderState,
  linkedFolderUri,
  resourceStateForLinkState,
  type LinkedFolderState
} from '../shared/linkedFolders'
import { ResourceStore } from './resourceStore'
import type { ResourceStoreSnapshot } from './resourceStore'
import { withWorkspaceMutationLock } from './workspaceMutationLock'

export interface ResourceServiceOptions {
  mutationLock?: boolean
  lockWaitMs?: number
  /** Overrides the hostname-derived device id; tests use it to simulate a renamed machine. */
  deviceId?: string
}

export interface LinkedFolderResourceInput {
  projectId: string
  linkId: string
  title: string
  folderPath: string
}

const TEXT_MIME_TYPES = new Set([
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/json',
  'application/xml',
  'text/xml'
])
const MAX_PREVIEW_BYTES = 200_000

export class ResourceService {
  private readonly vaultRoot: string
  private readonly deviceId: string
  private readonly store: ResourceStore
  private readonly mutationLockEnabled: boolean
  private readonly lockWaitMs: number

  constructor(vaultRoot: string, options: ResourceServiceOptions = {}) {
    this.vaultRoot = path.resolve(vaultRoot)
    this.deviceId = options.deviceId ?? `mac-${os.hostname()}`
    this.store = new ResourceStore(vaultRoot)
    this.mutationLockEnabled = options.mutationLock ?? true
    this.lockWaitMs = options.lockWaitMs ?? 5_000
  }

  list(): Promise<ResourceStoreSnapshot> {
    return this.store.read()
  }

  async migrateProjects(
    projects: readonly Project[]
  ): Promise<import('../shared/resourceDomain').ResourceMigrationResult> {
    return this.withMutationLock(() => this.store.migrateProjects(projects))
  }

  async add(input: ResourceInput): Promise<ResourceRef> {
    return this.withMutationLock(() => this.addUnlocked(input))
  }

  private async addUnlocked(input: ResourceInput): Promise<ResourceRef> {
    const resource = normalizeResourceInput(input)
    if (resource.provider === 'filesystem') {
      const filePath = filePathFromUri(resource.canonicalUri)
      if (!filePath) throw new Error('A filesystem resource requires a valid local path')
      const now = new Date().toISOString()
      let updated: ResourceRef
      try {
        const stats = await fs.stat(filePath)
        updated = {
          ...resource,
          kind: stats.isDirectory() ? 'local-folder' : 'local-file',
          state: 'available' as const,
          lastSeenAt: now,
          sourceModifiedAt: stats.mtime.toISOString(),
          metadata: {
            ...(resource.metadata ?? {}),
            sizeBytes: stats.size,
            isDirectory: stats.isDirectory()
          }
        }
      } catch (error) {
        const state = resourceHealthFromError(error)
        updated = {
          ...resource,
          state,
          lastSeenAt: now,
          metadata: {
            ...(resource.metadata ?? {}),
            unavailableReason: error instanceof Error ? error.message : String(error)
          }
        }
      }
      await this.store.upsert(updated)
      await this.store.setLocator({
        resourceId: updated.id,
        deviceId: this.deviceId,
        provider: 'filesystem',
        path: filePath,
        observedName: path.basename(filePath),
        observedParent: path.dirname(filePath),
        updatedAt: now
      })
      return updated
    }
    return this.store.upsert(resource)
  }

  /** Vault side of a folder link: an opaque resource, the project relation, and this device's path. */
  async addLinkedFolder(input: LinkedFolderResourceInput): Promise<ResourceRef> {
    return this.withMutationLock(() => this.addLinkedFolderUnlocked(input))
  }

  private async addLinkedFolderUnlocked(input: LinkedFolderResourceInput): Promise<ResourceRef> {
    const now = new Date().toISOString()
    const resource = normalizeResourceInput(
      {
        type: 'external',
        provider: 'filesystem',
        kind: 'linked-folder',
        canonicalUri: linkedFolderUri(input.linkId),
        title: input.title,
        sourceOfTruth: 'external',
        access: 'read-write',
        projectId: input.projectId
      },
      now
    )
    // The record is portable, so its state stays neutral; health is per device and lives on the locator.
    const record: ResourceRef = { ...resource, state: 'available', lastSeenAt: now }
    const stored = await this.store.upsert(record)
    await this.setLinkedFolderLocatorUnlocked(stored.id, input.folderPath, 'unverified')
    await this.relateUnlocked({
      type: 'project_contains_resource',
      fromId: input.projectId,
      fromKind: 'project',
      toId: stored.id,
      toKind: 'resource'
    })
    const snapshot = await this.store.read()
    return snapshot.resources.find((candidate) => candidate.id === stored.id) ?? stored
  }

  /** This device's locator for a linked folder, or null when it was linked on another machine. */
  async linkedFolderLocator(resourceId: string): Promise<ResourceLocator | null> {
    const snapshot = await this.store.read()
    return this.locatorFor(snapshot, resourceId)
  }

  async linkedFolderPath(resourceId: string): Promise<string | null> {
    return (await this.linkedFolderLocator(resourceId))?.path ?? null
  }

  async setLinkedFolderPath(resourceId: string, folderPath: string): Promise<ResourceRef> {
    return this.withMutationLock(async () => {
      const resource = await this.requireLinkedFolderUnlocked(resourceId)
      await this.setLinkedFolderLocatorUnlocked(resourceId, folderPath, 'unverified')
      return resource
    })
  }

  /** Records the outcome of a marker check on this device's locator; an unchanged result is not rewritten. */
  async setLinkedFolderHealth(resourceId: string, linkState: LinkedFolderState): Promise<void> {
    return this.withMutationLock(async () => {
      await this.requireLinkedFolderUnlocked(resourceId)
      await this.setLinkedFolderHealthUnlocked(resourceId, linkState)
    })
  }

  private async setLinkedFolderHealthUnlocked(
    resourceId: string,
    linkState: LinkedFolderState
  ): Promise<void> {
    const locator = this.locatorFor(await this.store.read(), resourceId)
    if (!locator || locator.linkState === linkState) return
    await this.store.setLocator({
      ...locator,
      linkState,
      checkedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    })
  }

  private async requireLinkedFolderUnlocked(resourceId: string): Promise<ResourceRef> {
    const snapshot = await this.store.read()
    const resource = snapshot.resources.find((candidate) => candidate.id === resourceId)
    if (!resource) throw new Error(`Resource not found: ${resourceId}`)
    if (resource.kind !== 'linked-folder') throw new Error('This resource is not a linked folder')
    return resource
  }

  private async setLinkedFolderLocatorUnlocked(
    resourceId: string,
    folderPath: string,
    linkState: LinkedFolderState
  ): Promise<void> {
    const resolved = path.resolve(folderPath)
    const now = new Date().toISOString()
    await this.store.setLocator({
      resourceId,
      deviceId: this.deviceId,
      provider: 'filesystem',
      path: resolved,
      observedName: path.basename(resolved),
      observedParent: path.dirname(resolved),
      linkState,
      checkedAt: now,
      updatedAt: now
    })
  }

  private locatorFor(snapshot: ResourceStoreSnapshot, resourceId: string): ResourceLocator | null {
    return (
      snapshot.locators.find(
        (locator) => locator.resourceId === resourceId && locator.deviceId === this.deviceId
      ) ?? null
    )
  }

  async update(
    resourceId: string,
    input: {
      canonicalUri?: string
      title?: string
      labels?: ResourceLabel[]
      projectIds?: string[]
    }
  ): Promise<ResourceRef> {
    return this.withMutationLock(() => this.updateUnlocked(resourceId, input))
  }

  private async updateUnlocked(
    resourceId: string,
    input: {
      canonicalUri?: string
      title?: string
      labels?: ResourceLabel[]
      projectIds?: string[]
    }
  ): Promise<ResourceRef> {
    const snapshot = await this.store.read()
    const existing = snapshot.resources.find((resource) => resource.id === resourceId)
    if (!existing) throw new Error(`Resource not found: ${resourceId}`)

    const canonicalUri =
      existing.kind === 'linked-folder'
        ? existing.canonicalUri
        : input.canonicalUri?.trim() || existing.canonicalUri
    const provider =
      existing.type === 'notebook' ? 'xingularity' : inferProviderFromUri(canonicalUri)
    const normalized = normalizeResourceInput({
      type: existing.type,
      provider,
      kind: existing.type === 'notebook' ? 'notebook' : inferResourceKind(provider, canonicalUri),
      canonicalUri,
      title: input.title?.trim() || existing.title,
      externalProduct:
        existing.type === 'external'
          ? inferExternalProduct(canonicalUri, existing.mimeType)
          : undefined,
      mimeType: existing.mimeType,
      sourceOfTruth: existing.sourceOfTruth,
      access: existing.access,
      projectId: undefined,
      projectIds: input.projectIds ?? existing.projectIds,
      labels: input.labels ?? existing.labels,
      metadata: existing.metadata
    })

    return this.store.update(resourceId, {
      ...normalized,
      id: resourceId,
      createdAt: existing.createdAt,
      state: existing.kind === 'linked-folder' ? existing.state : 'unindexed',
      labels: input.labels ?? existing.labels,
      projectIds: input.projectIds ?? existing.projectIds
    })
  }

  async setProjectLinks(input: ResourceProjectLinksInput): Promise<ResourceRef> {
    return this.withMutationLock(() => this.setProjectLinksUnlocked(input))
  }

  private async setProjectLinksUnlocked(input: ResourceProjectLinksInput): Promise<ResourceRef> {
    const snapshot = await this.store.read()
    const existing = snapshot.resources.find((resource) => resource.id === input.resourceId)
    if (!existing) throw new Error(`Resource not found: ${input.resourceId}`)
    if (existing.kind === 'linked-folder') {
      throw new Error('A linked folder belongs to one project; unlink it and link it again instead')
    }

    const projectIds = Array.from(new Set(input.projectIds.map((projectId) => projectId.trim())))
    const relationIds = new Set(
      snapshot.relations
        .filter(
          (relation) =>
            relation.type === 'project_contains_resource' && relation.toId === input.resourceId
        )
        .map((relation) => relation.fromId)
    )

    for (const projectId of relationIds) {
      if (projectIds.includes(projectId)) continue
      await this.detachFromProjectUnlocked(projectId, input.resourceId)
    }

    for (const projectId of projectIds) {
      if (relationIds.has(projectId)) continue
      await this.relateUnlocked({
        type: 'project_contains_resource',
        fromId: projectId,
        fromKind: 'project',
        toId: input.resourceId,
        toKind: 'resource'
      })
    }

    return this.store.update(input.resourceId, { projectIds })
  }

  async refresh(resourceId: string): Promise<ResourceHealth> {
    return this.withMutationLock(() => this.refreshUnlocked(resourceId))
  }

  private async refreshUnlocked(resourceId: string): Promise<ResourceHealth> {
    const snapshot = await this.store.read()
    const resource = snapshot.resources.find((candidate) => candidate.id === resourceId)
    if (!resource) throw new Error(`Resource not found: ${resourceId}`)
    const checkedAt = new Date().toISOString()
    if (resource.kind === 'linked-folder') {
      return this.refreshLinkedFolderUnlocked(resource, snapshot, checkedAt)
    }
    if (resource.provider === 'google-drive') {
      const next = await this.store.update(resourceId, {
        lastSeenAt: checkedAt,
        state: 'reauthorization-required'
      })
      return {
        resourceId: next.id,
        state: next.state,
        checkedAt,
        message: 'Connect Google Drive to refresh this resource'
      }
    }
    if (resource.provider === 'web') {
      try {
        const response = await fetch(resource.canonicalUri, { method: 'HEAD' })
        const next = await this.store.update(resourceId, {
          lastSeenAt: checkedAt,
          state: response.ok ? 'available' : 'stale'
        })
        return { resourceId: next.id, state: next.state, checkedAt }
      } catch (error) {
        const state = resourceHealthFromError(error)
        await this.store.update(resourceId, { lastSeenAt: checkedAt, state })
        return {
          resourceId,
          state,
          checkedAt,
          message: error instanceof Error ? error.message : String(error)
        }
      }
    }
    if (resource.provider !== 'filesystem') {
      const next = await this.store.update(resourceId, {
        lastSeenAt: checkedAt,
        state: 'available'
      })
      return { resourceId: next.id, state: next.state, checkedAt }
    }
    try {
      const filePath = filePathFromUri(resource.canonicalUri)
      if (!filePath) throw new Error('Invalid file URI')
      const stats = await fs.stat(filePath)
      const next = await this.store.update(resourceId, {
        lastSeenAt: checkedAt,
        sourceModifiedAt: stats.mtime.toISOString(),
        kind: stats.isDirectory() ? 'local-folder' : 'local-file',
        state: 'available',
        metadata: {
          ...(resource.metadata ?? {}),
          sizeBytes: stats.size,
          isDirectory: stats.isDirectory()
        }
      })
      return {
        resourceId: next.id,
        state: next.state,
        checkedAt,
        locator: snapshot.locators.find((item) => item.resourceId === resourceId)
      }
    } catch (error) {
      const state = resourceHealthFromError(error)
      await this.store.update(resourceId, { lastSeenAt: checkedAt, state })
      return {
        resourceId,
        state,
        checkedAt,
        message: error instanceof Error ? error.message : String(error),
        locator: snapshot.locators.find((item) => item.resourceId === resourceId)
      }
    }
  }

  /** Presence check only: the marker is verified by LinkedFolderService, which owns the handshake. */
  private async refreshLinkedFolderUnlocked(
    resource: ResourceRef,
    snapshot: ResourceStoreSnapshot,
    checkedAt: string
  ): Promise<ResourceHealth> {
    const locator = this.locatorFor(snapshot, resource.id)
    let linkState: LinkedFolderState = 'unbound'
    let message: string | undefined

    if (locator?.path) {
      const previous = isLinkedFolderState(locator.linkState) ? locator.linkState : 'unverified'
      try {
        if (!(await fs.stat(locator.path)).isDirectory()) throw new Error('Not a folder')
        linkState = previous === 'missing' || previous === 'unbound' ? 'unverified' : previous
      } catch (error) {
        linkState = 'missing'
        message = error instanceof Error ? error.message : String(error)
      }
      await this.setLinkedFolderHealthUnlocked(resource.id, linkState)
    } else {
      message = 'This folder is not linked on this device'
    }

    return {
      resourceId: resource.id,
      state: resourceStateForLinkState(linkState),
      checkedAt,
      message,
      locator: locator ?? undefined
    }
  }

  async locate(resourceId: string, nextPath: string): Promise<ResourceRef> {
    return this.withMutationLock(() => this.locateUnlocked(resourceId, nextPath))
  }

  private async locateUnlocked(resourceId: string, nextPath: string): Promise<ResourceRef> {
    const snapshot = await this.store.read()
    const existing = snapshot.resources.find((resource) => resource.id === resourceId)
    if (!existing) throw new Error(`Resource not found: ${resourceId}`)
    if (existing.kind === 'linked-folder') {
      await this.setLinkedFolderLocatorUnlocked(
        resourceId,
        filePathFromUri(nextPath) ?? nextPath,
        'unverified'
      )
      return existing
    }
    const canonicalUri = nextPath.startsWith('file://')
      ? nextPath
      : `file://${encodeURI(path.resolve(nextPath))}`
    let kind: ResourceRef['kind'] = existing.kind
    try {
      kind = (await fs.stat(filePathFromUri(canonicalUri) ?? path.resolve(nextPath))).isDirectory()
        ? 'local-folder'
        : 'local-file'
    } catch {
      // Keep the existing kind until the next health refresh resolves the target.
    }
    const resource = await this.store.update(resourceId, {
      canonicalUri,
      provider: 'filesystem',
      kind,
      state: 'unindexed',
      updatedAt: new Date().toISOString()
    })
    await this.store.setLocator({
      resourceId,
      deviceId: this.deviceId,
      provider: 'filesystem',
      path: filePathFromUri(canonicalUri) ?? path.resolve(nextPath),
      observedName: path.basename(nextPath),
      observedParent: path.dirname(nextPath),
      updatedAt: new Date().toISOString()
    })
    return resource
  }

  async preview(resourceId: string, allowContent = false): Promise<ResourcePreview> {
    const snapshot = await this.store.read()
    const resource = snapshot.resources.find((candidate) => candidate.id === resourceId)
    if (!resource) throw new Error(`Resource not found: ${resourceId}`)
    if (resource.provider !== 'filesystem' || resource.kind === 'linked-folder') {
      return { resourceId, kind: resource.kind, mimeType: resource.mimeType, truncated: false }
    }
    const filePath = filePathFromUri(resource.canonicalUri)
    if (!filePath)
      return {
        resourceId,
        kind: resource.kind,
        mimeType: resource.mimeType,
        truncated: false,
        error: 'Invalid file URI'
      }
    try {
      const stats = await fs.stat(filePath)
      const result: ResourcePreview = {
        resourceId,
        kind: resource.kind,
        mimeType: resource.mimeType,
        sizeBytes: stats.size,
        modifiedAt: stats.mtime.toISOString(),
        truncated: false
      }
      if (
        !allowContent ||
        stats.isDirectory() ||
        stats.size > MAX_PREVIEW_BYTES ||
        !isTextResource(resource)
      )
        return result
      result.text = await fs.readFile(filePath, 'utf-8')
      result.truncated = result.text.length >= MAX_PREVIEW_BYTES
      if (result.truncated) result.text = result.text.slice(0, MAX_PREVIEW_BYTES)
      return result
    } catch (error) {
      return {
        resourceId,
        kind: resource.kind,
        mimeType: resource.mimeType,
        truncated: false,
        error: error instanceof Error ? error.message : String(error)
      }
    }
  }

  async relate(input: {
    type: ResourceRelationType
    fromId: string
    fromKind: string
    toId: string
    toKind: string
    confidence?: ResourceRelation['confidence']
    createdBy?: ResourceRelation['createdBy']
    note?: string
  }): Promise<ResourceRelation> {
    return this.withMutationLock(() => this.relateUnlocked(input))
  }

  private async relateUnlocked(input: {
    type: ResourceRelationType
    fromId: string
    fromKind: string
    toId: string
    toKind: string
    confidence?: ResourceRelation['confidence']
    createdBy?: ResourceRelation['createdBy']
    note?: string
  }): Promise<ResourceRelation> {
    const relation = await this.store.relate({
      ...input,
      id: `${input.type}:${input.fromKind}:${input.fromId}:${input.toKind}:${input.toId}`,
      fromKind: input.fromKind as ResourceRelation['fromKind'],
      toKind: input.toKind as ResourceRelation['toKind'],
      createdAt: new Date().toISOString(),
      createdBy: input.createdBy ?? 'user',
      confidence: input.confidence ?? 'confirmed'
    })
    if (input.type === 'project_contains_resource' && input.toKind === 'resource') {
      const snapshot = await this.store.read()
      const resource = snapshot.resources.find((candidate) => candidate.id === input.toId)
      if (resource) {
        await this.store.update(resource.id, {
          projectIds: Array.from(new Set([...(resource.projectIds ?? []), input.fromId]))
        })
      }
    }
    return relation
  }

  async detachFromProject(projectId: string, resourceId: string): Promise<void> {
    return this.withMutationLock(() => this.detachFromProjectUnlocked(projectId, resourceId))
  }

  private async detachFromProjectUnlocked(projectId: string, resourceId: string): Promise<void> {
    const snapshot = await this.store.read()
    const relationIds = snapshot.relations
      .filter(
        (relation) =>
          relation.type === 'project_contains_resource' &&
          relation.fromId === projectId &&
          relation.toId === resourceId
      )
      .map((relation) => relation.id)

    for (const relationId of relationIds) {
      await this.store.unrelate(relationId)
    }

    const resource = snapshot.resources.find((candidate) => candidate.id === resourceId)
    if (resource) {
      await this.store.update(resourceId, {
        projectIds: resource.projectIds?.filter((id) => id !== projectId)
      })
    }
  }

  async remove(resourceId: string): Promise<void> {
    return this.withMutationLock(() => this.store.remove(resourceId))
  }

  async contextForProject(
    projectId: string
  ): Promise<import('../shared/types').ResourceContextBundle> {
    const snapshot = await this.store.read()
    const resourceIds = new Set(
      snapshot.relations
        .filter(
          (relation) =>
            relation.fromId === projectId && relation.type === 'project_contains_resource'
        )
        .map((relation) => relation.toId)
    )
    const resources = snapshot.resources.filter(
      (resource) => resource.projectIds?.includes(projectId) || resourceIds.has(resource.id)
    )
    return {
      projectId,
      generatedAt: new Date().toISOString(),
      resources,
      relations: snapshot.relations.filter(
        (relation) =>
          resourceIds.has(relation.fromId) ||
          resourceIds.has(relation.toId) ||
          relation.fromId === projectId
      ),
      citations: resources.map((resource) => ({
        resourceId: resource.id,
        uri: resource.canonicalUri,
        title: resource.title,
        observedAt: resource.lastSeenAt
      })),
      allowedActions: ['open', 'reveal', 'refresh', 'create-task', 'create-note']
    }
  }

  private withMutationLock<T>(action: () => Promise<T>): Promise<T> {
    if (!this.mutationLockEnabled) return action()
    return withWorkspaceMutationLock(this.vaultRoot, () => action(), {
      waitMs: this.lockWaitMs
    })
  }
}

function filePathFromUri(value: string): string | null {
  if (!value.startsWith('file://')) return null
  try {
    return decodeURIComponent(new URL(value).pathname)
  } catch {
    return null
  }
}

function isTextResource(resource: ResourceRef): boolean {
  if (resource.mimeType && TEXT_MIME_TYPES.has(resource.mimeType)) return true
  return /\.(md|markdown|txt|json|csv|xml)$/i.test(resource.canonicalUri)
}
