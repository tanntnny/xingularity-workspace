import { describe, expect, it } from 'vitest'
import {
  createLinkedFolderMarker,
  isLinkedFolderUri,
  isSafeRepoPath,
  linkIdFromLinkedFolderUri,
  linkedFolderUri,
  parseLinkedFolderMarker,
  serializeLinkedFolderMarker
} from '../src/shared/linkedFolders'

const linkId = 'a1b2c3d4-e5f6-4789-8abc-0123456789ab'

describe('linked folder marker', () => {
  it('round-trips a marker and keeps a stable key order', () => {
    const marker = createLinkedFolderMarker({
      projectId: 'project-1',
      linkId,
      vaultId: 'vault-1',
      repos: ['b/repo', 'a/repo', 'a/repo']
    })

    const text = serializeLinkedFolderMarker(marker)

    expect(text.endsWith('\n')).toBe(true)
    expect(Object.keys(JSON.parse(text))).toEqual([
      'schema',
      'projectId',
      'linkId',
      'vaultId',
      'repos'
    ])
    expect(parseLinkedFolderMarker(text)).toEqual({ ...marker, repos: ['a/repo', 'b/repo'] })
  })

  it('drops repo paths that could point outside the folder', () => {
    const marker = createLinkedFolderMarker({
      projectId: 'p',
      linkId,
      vaultId: 'v',
      repos: ['.', 'ok/repo', '../escape', '/abs', 'a//b', 'a\\b']
    })

    expect(marker.repos).toEqual(['.', 'ok/repo'])
    expect(isSafeRepoPath('..')).toBe(false)
  })

  it('refuses markers it cannot read, including newer schemas', () => {
    const valid = { schema: 1, projectId: 'p', linkId, vaultId: 'v', repos: [] }

    expect(parseLinkedFolderMarker('not json')).toBeNull()
    expect(parseLinkedFolderMarker('[]')).toBeNull()
    expect(parseLinkedFolderMarker(JSON.stringify({ ...valid, schema: 2 }))).toBeNull()
    expect(parseLinkedFolderMarker(JSON.stringify({ ...valid, projectId: '' }))).toBeNull()
    expect(parseLinkedFolderMarker(JSON.stringify({ ...valid, linkId: 'short' }))).toBeNull()
    expect(parseLinkedFolderMarker(JSON.stringify({ ...valid, repos: ['../x'] }))).toBeNull()
    expect(parseLinkedFolderMarker(JSON.stringify(valid))).not.toBeNull()
  })

  it('treats a missing repos list as empty', () => {
    const { repos, ...rest } = { schema: 1, projectId: 'p', linkId, vaultId: 'v', repos: [] }
    void repos

    expect(parseLinkedFolderMarker(JSON.stringify(rest))?.repos).toEqual([])
  })

  it('builds and reads the opaque vault URI without any path in it', () => {
    const uri = linkedFolderUri(linkId)

    expect(uri).toBe(`xingular-folder://${linkId}`)
    expect(isLinkedFolderUri(uri)).toBe(true)
    expect(linkIdFromLinkedFolderUri(uri)).toBe(linkId)
    expect(linkIdFromLinkedFolderUri('xingular-folder://../etc')).toBeNull()
    expect(isLinkedFolderUri('file:///Users/me/project')).toBe(false)
  })
})
