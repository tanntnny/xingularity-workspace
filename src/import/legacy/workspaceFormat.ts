import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { WORKSPACE_FORMAT_VERSION } from '../../shared/workspaceObjects'

export const WORKSPACE_FORMAT_PATH = '.xingularity/workspace-format.json'
export const WORKSPACE_MIGRATION_REPORT_PATH = '.xingularity/object-migration.json'

export class WorkspaceMigrationError extends Error {}

export function assertWorkspaceMigrationComplete(root: string): void {
  const reportPath = path.join(root, WORKSPACE_MIGRATION_REPORT_PATH)
  if (!existsSync(reportPath)) return
  let report: { version?: number; status?: string; errors?: unknown }
  try {
    report = JSON.parse(readFileSync(reportPath, 'utf8'))
  } catch {
    throw new WorkspaceMigrationError(
      'Migration report is unreadable. Repair or retry the migration before opening this vault.'
    )
  }
  if (
    report?.version !== 1 ||
    report.status !== 'ready' ||
    !Array.isArray(report.errors) ||
    report.errors.length
  )
    throw new WorkspaceMigrationError(
      'Workspace migration is incomplete. Retry from the source vault before opening this destination.'
    )
}

export function isObjectWorkspace(root: string): boolean {
  const marker = path.join(root, WORKSPACE_FORMAT_PATH)
  if (!existsSync(marker)) return false
  const value = JSON.parse(readFileSync(marker, 'utf8')) as { version?: number }
  if (value.version !== WORKSPACE_FORMAT_VERSION)
    throw new Error('Unsupported Workspace object format')
  return true
}
