import fs from 'node:fs/promises'
import { AsyncLocalStorage } from 'node:async_hooks'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { joinSafe } from '../../shared/pathSafety'
import { writeFileAtomically } from './atomicFile'
import { withWorkspaceMutationLock } from './workspaceMutationLock'

interface FileChange {
  path: string
  before: string | null
  after: string | null
  intermediate?: Array<string | null>
}
interface ObjectTransaction {
  version: 1
  id: string
  state: 'open' | 'prepared' | 'committed' | 'rolled-back'
  changes: FileChange[]
}

const operations = new AsyncLocalStorage<{
  root: string
  transactionPath: string
  transaction: ObjectTransaction
}>()

export async function readOptionalFile(filePath: string): Promise<string | null> {
  try {
    return await fs.readFile(filePath, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

export function contentRevision(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

async function finish(
  root: string,
  transactionPath: string,
  transaction: ObjectTransaction
): Promise<void> {
  for (const change of transaction.changes) {
    const target = joinSafe(root, change.path)
    const current = await readOptionalFile(target)
    if (
      current !== change.after &&
      current !== change.before &&
      !change.intermediate?.includes(current)
    )
      throw new Error(
        `Recovery conflict: ${change.path}; both versions remain in ${transactionPath}`
      )
    if (current === change.after) continue
    if (change.after === null) await fs.rm(target, { force: true })
    else await writeFileAtomically(target, change.after)
  }
  await writeFileAtomically(transactionPath, JSON.stringify({ ...transaction, state: 'committed' }))
  const history = path.join(root, '.xingularity', 'object-history')
  await fs.mkdir(history, { recursive: true })
  await fs.rename(transactionPath, path.join(history, path.basename(transactionPath)))
}

export async function recoverObjectTransactions(root: string): Promise<void> {
  const directory = path.join(root, '.xingularity', 'object-transactions')
  let names: string[]
  try {
    names = await fs.readdir(directory)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
  for (const name of names.filter((name) => name.endsWith('.json')).sort()) {
    const transactionPath = path.join(directory, name)
    const transaction = JSON.parse(await fs.readFile(transactionPath, 'utf8')) as ObjectTransaction
    if (transaction.version !== 1 || !Array.isArray(transaction.changes))
      throw new Error('Invalid object transaction')
    if (operations.getStore()?.transaction.id === transaction.id) continue
    if (transaction.state === 'open') await rollback(root, transactionPath, transaction)
    else if (transaction.state === 'prepared') await finish(root, transactionPath, transaction)
    else {
      const history = path.join(root, '.xingularity', 'object-history')
      await fs.mkdir(history, { recursive: true })
      await fs.rename(transactionPath, path.join(history, name))
    }
  }
}

export async function commitObjectFiles(
  root: string,
  contents: Record<string, string | null>
): Promise<void> {
  await withWorkspaceMutationLock(root, async () => {
    await recoverObjectTransactions(root)
    const changes: FileChange[] = []
    for (const [relativePath, after] of Object.entries(contents)) {
      const before = await readOptionalFile(joinSafe(root, relativePath))
      if (before !== after) changes.push({ path: relativePath, before, after })
    }
    if (!changes.length) return
    const operation = operations.getStore()
    if (operation?.root === path.resolve(root)) {
      for (const change of changes) {
        const existing = operation.transaction.changes.find((entry) => entry.path === change.path)
        if (existing) {
          existing.intermediate = [...(existing.intermediate ?? []), existing.after]
          existing.after = change.after
        } else operation.transaction.changes.push(change)
      }
      await writeFileAtomically(operation.transactionPath, JSON.stringify(operation.transaction))
      for (const change of changes) {
        const target = joinSafe(root, change.path)
        if (change.after === null) await fs.rm(target, { force: true })
        else await writeFileAtomically(target, change.after)
      }
      return
    }
    const transaction: ObjectTransaction = {
      version: 1,
      id: randomUUID(),
      state: 'prepared',
      changes
    }
    const transactionPath = path.join(
      root,
      '.xingularity',
      'object-transactions',
      `${Date.now()}-${transaction.id}.json`
    )
    await writeFileAtomically(transactionPath, JSON.stringify(transaction))
    await finish(root, transactionPath, transaction)
  })
}

async function rollback(
  root: string,
  transactionPath: string,
  transaction: ObjectTransaction
): Promise<void> {
  for (const change of [...transaction.changes].reverse()) {
    const target = joinSafe(root, change.path)
    const current = await readOptionalFile(target)
    if (
      current !== change.after &&
      current !== change.before &&
      !change.intermediate?.includes(current)
    )
      throw new Error(`Rollback conflict: ${change.path}; recovery is preserved`)
    if (current === change.before) continue
    if (change.before === null) await fs.rm(target, { force: true })
    else await writeFileAtomically(target, change.before)
  }
  await writeFileAtomically(
    transactionPath,
    JSON.stringify({ ...transaction, state: 'rolled-back' })
  )
  const history = path.join(root, '.xingularity', 'object-history')
  await fs.mkdir(history, { recursive: true })
  await fs.rename(transactionPath, path.join(history, path.basename(transactionPath)))
}

export async function withObjectOperation<T>(root: string, action: () => Promise<T>): Promise<T> {
  return withWorkspaceMutationLock(root, async () => {
    if (operations.getStore()?.root === path.resolve(root)) return action()
    await recoverObjectTransactions(root)
    const transaction: ObjectTransaction = {
      version: 1,
      id: randomUUID(),
      state: 'open',
      changes: []
    }
    const transactionPath = path.join(
      root,
      '.xingularity',
      'object-transactions',
      `${Date.now()}-${transaction.id}.json`
    )
    await writeFileAtomically(transactionPath, JSON.stringify(transaction))
    return operations.run({ root: path.resolve(root), transactionPath, transaction }, async () => {
      try {
        const result = await action()
        transaction.state = 'prepared'
        await writeFileAtomically(transactionPath, JSON.stringify(transaction))
        await finish(root, transactionPath, transaction)
        return result
      } catch (error) {
        if (transaction.state === 'open') await rollback(root, transactionPath, transaction)
        throw error
      }
    })
  })
}
