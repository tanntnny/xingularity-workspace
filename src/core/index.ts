import path from 'node:path'
import { type OperationName, OPERATION_NAMES } from './inputs'
import {
  type OperationContext,
  type OperationOutcome,
  applyOperation,
  parseOperation,
  previewOperation,
  reconcileRecurrences
} from './operations'
import { WorkspaceFiles, type WorkspaceFilesOptions } from './files/workspaceFiles'
import { type PlanOutcome, type PlanPreview, applyPlan, createPlan } from './plans'
import { type Actor, type StoreOptions, WorkspaceStore } from './store'

export { CoreError, isCoreError, type CoreErrorCode } from './errors'
export {
  OPERATION_NAMES,
  OPERATION_NAMES_WITH_ALIASES,
  resolveOperationName,
  type OperationName
} from './inputs'
export type { OperationOutcome } from './operations'
export type { PlanOutcome, PlanPreview } from './plans'
export {
  FILE_OPERATION_NAMES,
  WorkspaceFiles,
  contentRevision,
  isFileOperation,
  type FileOperationName,
  type FileOutcome,
  type WorkspaceFilesOptions
} from './files/workspaceFiles'
export * from './store'
export {
  WorkspaceFolderTransport,
  WorkspaceServerTransport,
  WorkspaceHlcClock,
  generateWorkspaceVaultKey,
  openWorkspaceBytes,
  sealWorkspaceBytes,
  type WorkspaceSyncTransport
} from './sync/envelope'
export {
  WorkspaceSyncService,
  type FolderSyncMode,
  type WorkspaceFileConflict,
  type WorkspaceSyncResult
} from './sync/workspaceSync'

export interface CoreOptions extends Omit<StoreOptions, 'path'> {
  /** Directory that holds workspace.db. */
  home: string
  files?: WorkspaceFilesOptions
}

export const DATABASE_FILE = 'workspace.db'

/** The one object the app, the CLI and the MCP server hold. */
export class WorkspaceCore {
  readonly ctx: OperationContext
  /** Notes and drawings in the folders added to the Workspace page. */
  readonly files: WorkspaceFiles

  private constructor(
    readonly store: WorkspaceStore,
    now: () => Date,
    filesOptions: WorkspaceFilesOptions = {}
  ) {
    this.ctx = { store, now }
    this.files = new WorkspaceFiles(store, { now, ...filesOptions })
  }

  static open(options: CoreOptions): WorkspaceCore {
    const store = WorkspaceStore.open({ ...options, path: path.join(options.home, DATABASE_FILE) })
    return new WorkspaceCore(store, options.now ?? (() => new Date()), options.files)
  }

  close(): void {
    this.store.close()
  }

  /** Applies an operation immediately (app and CLI). */
  execute(name: string, input: unknown, actor?: Actor): OperationOutcome {
    return applyOperation(this.ctx, parseOperation(name, input), actor)
  }

  /** Validates an operation and reports its effect without changing anything. */
  dryRun(name: string, input: unknown): OperationOutcome {
    return previewOperation(this.ctx, parseOperation(name, input))
  }

  /** Preview step of the approval flow used by MCP. */
  plan(name: string, input: unknown, actor: Actor): PlanPreview {
    return createPlan(this.ctx, name, input, actor, this.files)
  }

  /** Apply step of the approval flow; spends the token. */
  applyPlan(token: string, actor: Actor): PlanOutcome {
    return applyPlan(this.ctx, token, actor, this.files)
  }

  reconcileRecurrences(): number {
    return reconcileRecurrences(this.ctx)
  }

  get operations(): readonly OperationName[] {
    return OPERATION_NAMES
  }
}
