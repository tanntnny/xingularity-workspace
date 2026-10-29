import { describe, expect, it } from 'vitest'
import {
  applyLinkedFolderStatus,
  resourceProductLabel
} from '../src/renderer/src/lib/projectResources'
import { linkedFolderUri, type LinkedFolderStatus } from '../src/shared/linkedFolders'
import type { ResourceRef } from '../src/shared/types'

const linkId = 'link-0001-abcd'

function resource(overrides: Partial<ResourceRef> = {}): ResourceRef {
  return {
    id: 'resource-1',
    type: 'external',
    provider: 'filesystem',
    kind: 'linked-folder',
    title: 'Harness2',
    canonicalUri: linkedFolderUri(linkId),
    sourceOfTruth: 'external',
    access: 'read-write',
    state: 'available',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides
  }
}

const status: LinkedFolderStatus = {
  resourceId: 'resource-1',
  projectId: 'project-1',
  linkId,
  title: 'Harness2',
  path: '/Users/me/Projects/Harness2',
  state: 'conflict',
  linkState: 'mismatch'
}

describe('linked folder rows', () => {
  it('shows this device path and health instead of the portable record', () => {
    const row = applyLinkedFolderStatus({ resource: resource() }, new Map([['resource-1', status]]))

    expect(row.resource.canonicalUri).toBe('/Users/me/Projects/Harness2')
    expect(row.resource.state).toBe('conflict')
  })

  it('says so when the link has no path on this device', () => {
    const row = applyLinkedFolderStatus(
      { resource: resource() },
      new Map([
        [
          'resource-1',
          { ...status, path: null, state: 'offline' as const, linkState: 'unbound' as const }
        ]
      ])
    )

    expect(row.resource.canonicalUri).toBe('Not linked on this device')
    expect(row.resource.state).toBe('offline')
  })

  it('leaves other resources untouched and labels the kind', () => {
    const plain = { resource: resource({ kind: 'local-folder', canonicalUri: 'file:///tmp/x/' }) }

    expect(applyLinkedFolderStatus(plain, new Map([['resource-1', status]]))).toBe(plain)
    expect(resourceProductLabel(resource())).toBe('Project folder')
    expect(resourceProductLabel(plain.resource)).toBe('Local folder')
  })
})
