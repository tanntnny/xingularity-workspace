import { create } from 'zustand'
import {
  type WorkspaceFileNode,
  type WorkspaceNoteSummary,
  workspaceFileKind
} from '../../../shared/workspaceFiles'
import type { FileSelection } from './navigation'
import { requireWorkspaceApi } from '../platform'
import { reportError } from './workspaceStore'

interface FilesState {
  /** File tree of each available folder, by folder id. */
  trees: Record<string, WorkspaceFileNode[]>
  /** Titles, tags and links of every indexed note; drives mentions, tags and backlinks. */
  notes: WorkspaceNoteSummary[]
}

export const useFilesStore = create<FilesState>(() => ({ trees: {}, notes: [] }))

const pendingTrees = new Map<string, Promise<void>>()
const dirtyTrees = new Set<string>()

export function loadTree(folderId: string): Promise<void> {
  const pending = pendingTrees.get(folderId)
  if (pending) {
    dirtyTrees.add(folderId)
    return pending
  }
  const request = (async () => {
    try {
      do {
        dirtyTrees.delete(folderId)
        const tree = await requireWorkspaceApi().files.tree(folderId)
        useFilesStore.setState((state) => ({ trees: { ...state.trees, [folderId]: tree } }))
      } while (dirtyTrees.has(folderId))
    } catch (error) {
      useFilesStore.setState((state) => {
        const trees = { ...state.trees }
        delete trees[folderId]
        return { trees }
      })
      reportError(error)
    } finally {
      dirtyTrees.delete(folderId)
      pendingTrees.delete(folderId)
    }
  })()
  pendingTrees.set(folderId, request)
  return request
}

let notesRequest: Promise<void> | null = null
let notesDirty = false

export function loadNotes(): Promise<void> {
  if (notesRequest) {
    notesDirty = true
    return notesRequest
  }
  notesRequest = (async () => {
    try {
      do {
        notesDirty = false
        useFilesStore.setState({ notes: await requireWorkspaceApi().files.notes() })
      } while (notesDirty)
    } catch (error) {
      reportError(error)
    } finally {
      notesDirty = false
      notesRequest = null
    }
  })()
  return notesRequest
}

const timers = new Map<string, number>()

/** Reloads a folder's tree and the note list once changes have settled. */
export function scheduleFolderRefresh(folderId: string, delayMs = 200): void {
  const existing = timers.get(folderId)
  if (existing) window.clearTimeout(existing)
  timers.set(
    folderId,
    window.setTimeout(() => {
      timers.delete(folderId)
      void loadTree(folderId)
      void loadNotes()
    }, delayMs)
  )
}

export function findNode(
  nodes: readonly WorkspaceFileNode[] | undefined,
  relPath: string
): WorkspaceFileNode | null {
  for (const node of nodes ?? []) {
    if (node.relPath === relPath) return node
    if (node.children && relPath.startsWith(`${node.relPath}/`)) {
      const found = findNode(node.children, relPath)
      if (found) return found
    }
  }
  return null
}

/** Whether the details panel (outline, backlinks) applies to this selection. */
export function filesPageHasPanel(selection: FileSelection | null): boolean {
  return selection?.kind === 'file' && workspaceFileKind(selection.relPath) === 'note'
}
