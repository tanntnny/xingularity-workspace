import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { XWorkspaceBindingStore, manifestFingerprint, workspaceContentFingerprint } from '../cli/xWorkspaceBinding'
import { XWorkspaceError, isXWorkspaceError } from '../cli/xWorkspaceErrors'
import { WorkspaceService, type WorkspaceOperationInput } from './workspaceService'

export interface WorkspacePlanOptions { configDir?: string; now?: () => Date; lockWaitMs?: number }

interface PendingPlan {
  version: 1
  id: string
  tokenHash: string
  operation: WorkspaceOperationInput['operation']
  input: unknown
  rootPath: string
  vaultId: string
  manifestChecksum: string
  contentFingerprint: string
  createdAt: string
  expiresAt: string
}

const PLAN_TTL_MS = 5 * 60 * 1000

export async function createPlan(
  operation: WorkspaceOperationInput['operation'],
  input: unknown,
  service: WorkspaceService,
  bindingStore: XWorkspaceBindingStore,
  binding: Awaited<ReturnType<XWorkspaceBindingStore['require']>>
): Promise<unknown> {
  const preview = await service.previewOperation(operation, input)
  const token = randomBytes(24).toString('base64url')
  const now = bindingStore.currentTime()
  const plan: PendingPlan = {
    version: 1,
    id: randomBytes(12).toString('hex'),
    tokenHash: hashToken(token),
    operation,
    input,
    rootPath: binding.rootPath,
    vaultId: binding.vaultId,
    manifestChecksum: binding.manifestChecksum,
    contentFingerprint: await workspaceContentFingerprint(binding.rootPath),
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + PLAN_TTL_MS).toISOString()
  }
  await fs.mkdir(bindingStore.plansDir, { recursive: true, mode: 0o700 })
  await fs.writeFile(planPath(bindingStore, plan.id), `${JSON.stringify(plan, null, 2)}\n`, {
    mode: 0o600
  })
  return {
    kind: 'preview',
    approvalToken: token,
    expiresAt: plan.expiresAt,
    vaultId: binding.vaultId,
    ...preview
  }
}

export async function applyPlan(
  token: string | undefined,
  bindingStore: XWorkspaceBindingStore,
  options: WorkspacePlanOptions
): Promise<unknown> {
  if (!token) throw new XWorkspaceError('invalid-input', 'apply requires an approval token')
  const binding = await bindingStore.require()
  const plan = await findPlan(bindingStore, token)
  if (new Date(plan.expiresAt).getTime() <= (options.now ?? (() => new Date()))().getTime()) {
    await fs.rm(planPath(bindingStore, plan.id), { force: true })
    throw new XWorkspaceError('plan-expired', 'The approval token has expired')
  }
  const assertPlanFresh = async (): Promise<void> => {
    const currentBinding = await bindingStore.require()
    if (
      plan.rootPath !== currentBinding.rootPath ||
      plan.vaultId !== currentBinding.vaultId ||
      plan.manifestChecksum !== (await manifestFingerprint(currentBinding.rootPath)) ||
      plan.contentFingerprint !== (await workspaceContentFingerprint(currentBinding.rootPath))
    ) {
      throw new XWorkspaceError(
        'plan-stale',
        'The approval token belongs to a different vault state'
      )
    }
  }
  try {
    await assertPlanFresh()
    const service = new WorkspaceService({
      rootPath: binding.rootPath,
      now: options.now,
      lockWaitMs: options.lockWaitMs
    })
    await service.previewOperation(plan.operation, plan.input)
    const committed = await service.applyOperation(plan.operation, plan.input, {
      beforeApply: assertPlanFresh
    })
    await fs.rm(planPath(bindingStore, plan.id), { force: true })
    return {
      kind: 'commit',
      operation: plan.operation,
      transactionId: committed.transactionId,
      result: committed.result
    }
  } catch (error) {
    if (isXWorkspaceError(error) && error.code === 'plan-stale') {
      await fs.rm(planPath(bindingStore, plan.id), { force: true })
    }
    throw error
  }
}

async function findPlan(bindingStore: XWorkspaceBindingStore, token: string): Promise<PendingPlan> {
  let entries: string[]
  try {
    entries = await fs.readdir(bindingStore.plansDir)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new XWorkspaceError('plan-invalid', 'Approval token was not found')
    }
    throw error
  }
  const tokenHash = hashToken(token)
  for (const entry of entries) {
    if (!entry.endsWith('.json')) continue
    try {
      const plan = JSON.parse(
        await fs.readFile(path.join(bindingStore.plansDir, entry), 'utf8')
      ) as PendingPlan
      if (plan.version === 1 && plan.tokenHash === tokenHash) return plan
    } catch {
      // Ignore malformed abandoned plans; they cannot be applied.
    }
  }
  throw new XWorkspaceError('plan-invalid', 'Approval token was not found')
}

function planPath(bindingStore: XWorkspaceBindingStore, id: string): string {
  return path.join(bindingStore.plansDir, `${id}.json`)
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

