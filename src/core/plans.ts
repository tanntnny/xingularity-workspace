import { createHash, randomBytes } from 'node:crypto'
import { CoreError } from './errors'
import {
  type OperationContext,
  type OperationOutcome,
  applyOperation,
  parseOperation,
  previewOperation
} from './operations'
import type { Actor, EntityKind, JournalEntry } from './store'

export const PLAN_TTL_MS = 5 * 60 * 1000

export interface PlanPreview {
  kind: 'preview'
  approvalToken: string
  expiresAt: string
  operation: string
  summary: string
  changes: JournalEntry[]
  result: unknown
}

const VERSIONED: ReadonlySet<EntityKind> = new Set([
  'project',
  'milestone',
  'update',
  'task',
  'view',
  'resource'
])

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export function summarizeChanges(changes: JournalEntry[]): string {
  if (changes.length === 0) return 'No changes'
  const counts = new Map<string, number>()
  for (const change of changes) {
    const key = `${change.op === 'create' ? 'create' : change.op === 'delete' ? 'delete' : 'update'} ${change.entity}`
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return [...counts].map(([key, count]) => (count > 1 ? `${key} ×${count}` : key)).join(', ')
}

/**
 * Validates an operation by running it and rolling back, then stores a single-use token that
 * records the version of every row the operation would modify.
 */
export function createPlan(
  ctx: OperationContext,
  name: string,
  rawInput: unknown,
  actor: Actor,
  ttlMs = PLAN_TTL_MS
): PlanPreview {
  const parsed = parseOperation(name, rawInput)
  const outcome = previewOperation(ctx, parsed)
  const now = ctx.now()
  const token = randomBytes(24).toString('base64url')
  const expiresAt = new Date(now.getTime() + ttlMs).toISOString()
  const touched = outcome.changes
    .filter((change) => change.before !== null && VERSIONED.has(change.entity))
    .map((change) => ({ entity: change.entity, id: change.id, version: change.before }))
  ctx.store.transact(() => {
    ctx.store.pruneExpiredPlans(now.toISOString())
    ctx.store.putPlan(hashToken(token), {
      operation: parsed.operation,
      input: JSON.stringify(parsed.input),
      actor,
      expiresAt,
      touched: JSON.stringify(touched)
    })
  }, 'system')
  return {
    kind: 'preview',
    approvalToken: token,
    expiresAt,
    operation: parsed.operation,
    summary: summarizeChanges(outcome.changes),
    changes: outcome.changes,
    result: outcome.result
  }
}

/**
 * Consumes a token and applies its operation. The token is spent even when the plan turns out
 * to be expired or stale, so the caller has to preview again.
 */
export function applyPlan(ctx: OperationContext, token: string, actor: Actor): OperationOutcome {
  const key = hashToken(token)
  const plan = ctx.store.takePlan(key)
  if (!plan) throw new CoreError('plan-invalid', 'Unknown or already used approval token')
  if (Date.parse(plan.expiresAt) <= ctx.now().getTime()) {
    throw new CoreError('plan-expired', 'The approval token has expired; preview the change again')
  }
  const parsed = parseOperation(plan.operation, JSON.parse(plan.input))
  const touched = JSON.parse(plan.touched) as Array<{
    entity: Exclude<EntityKind, 'relation'>
    id: string
    version: number
  }>
  return ctx.store.transact(() => {
    for (const entry of touched) {
      const current = ctx.store.versionOf(entry.entity, entry.id)
      if (current !== entry.version) {
        throw new CoreError(
          'plan-stale',
          `${entry.entity} ${entry.id} changed since the preview; preview the change again`,
          { entity: entry.entity, id: entry.id }
        )
      }
    }
    return applyOperation(ctx, parsed, actor)
  }, actor).result
}
