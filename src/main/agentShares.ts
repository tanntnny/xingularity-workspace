import { lstatSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'

const grantSchema = z
  .object({
    id: z.string().regex(/^[a-f0-9]{32}$/),
    token: z.string().regex(/^[a-f0-9]{64}$/),
    url: z.string().url()
  })
  .strict()

const shareSchema = z
  .object({
    threadId: z.string().min(1).max(256),
    sessionId: z.string().min(1).max(256),
    title: z.string().min(1).max(200),
    sharedAt: z.string().max(64),
    live: z.boolean(),
    grant: grantSchema
  })
  .strict()
  .refine((share) => share.sessionId === share.threadId, 'A share belongs to its own conversation.')

const fileSchema = z.object({ version: z.number(), shares: z.array(shareSchema).max(50) }).strict()

export interface AgentGrant {
  id: string
  token: string
  url: string
}
export interface AgentShare {
  threadId: string
  title: string
  sharedAt: string
  live: boolean
}
export interface AgentShareWithGrant extends AgentShare {
  grant: AgentGrant
}

const MAX_BYTES = 128 * 1024

/** Where Agent keeps the conversations it shared; the environment may point a probe elsewhere. */
export function shareFilePaths(): string[] {
  const override = process.env.XAGENT_WORKSPACE_SHARES
  if (override) return [override]
  return [
    join(homedir(), '.xagent', 'workspace-shares.json'),
    join(homedir(), '.xingular-harness-dev', 'workspace-shares.json')
  ]
}

function isLocalEndpoint(url: string): boolean {
  try {
    const parsed = new URL(url)
    return (
      parsed.protocol === 'http:' &&
      parsed.hostname === '127.0.0.1' &&
      parsed.port !== '' &&
      parsed.pathname === '/session' &&
      !parsed.search &&
      !parsed.hash &&
      !parsed.username &&
      !parsed.password
    )
  } catch {
    return false
  }
}

function readOne(path: string): z.infer<typeof shareSchema>[] {
  let metadata
  try {
    metadata = lstatSync(path)
  } catch {
    return []
  }
  if (!metadata.isFile() || metadata.isSymbolicLink()) return []
  if (metadata.size > MAX_BYTES) return []
  // The credential is readable only by its owner; anything looser is not trusted.
  if ((metadata.mode & 0o077) !== 0) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return []
  }
  const file = fileSchema.safeParse(parsed)
  if (!file.success) return []
  return file.data.shares.filter((share) => isLocalEndpoint(share.grant.url))
}

/** Every conversation Agent has shared, newest first, without credentials. */
export function listAgentShares(paths: readonly string[] = shareFilePaths()): AgentShare[] {
  const seen = new Map<string, AgentShareWithGrant>()
  for (const path of paths) {
    for (const share of readOne(path)) {
      const previous = seen.get(share.threadId)
      if (previous && previous.live && !share.live) continue
      seen.set(share.threadId, share)
    }
  }
  return [...seen.values()]
    .sort((left, right) => right.sharedAt.localeCompare(left.sharedAt))
    .map(({ threadId, title, sharedAt, live }) => ({ threadId, title, sharedAt, live }))
}

/** The grant for one shared conversation, read again so a renewed credential is never stale. */
export function findAgentShare(
  threadId: string,
  paths: readonly string[] = shareFilePaths()
): AgentShareWithGrant | null {
  for (const path of paths) {
    const found = readOne(path).find((share) => share.threadId === threadId)
    if (found) return found
  }
  return null
}
