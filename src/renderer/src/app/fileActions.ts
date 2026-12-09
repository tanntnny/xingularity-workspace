import {
  type WorkspaceFileRef,
  fileDisplayName,
  joinRelPath,
  parentDir
} from '../../../shared/workspaceFiles'
import type { WorkspaceCreateKind, WorkspaceFilesApi } from '../../../shared/workspaceApi'
import { requireWorkspaceApi } from '../platform'
import { loadTree, scheduleFolderRefresh } from './filesStore'
import { useNavigation } from './navigation'
import { flushWorkspaceNote } from './notePanelStore'
import { reportError, runOperation } from './workspaceStore'

const api = (): WorkspaceFilesApi => requireWorkspaceApi().files

export async function addFolder(): Promise<void> {
  const folderPath = await api().chooseFolder()
  if (!folderPath) return
  const folder = await runOperation<{ id: string }>('folder.add', { path: folderPath }).catch(
    () => null
  )
  if (!folder) return
  await loadTree(folder.id)
  useNavigation.getState().selectFile({ kind: 'root', folderId: folder.id })
}

export async function relocateFolder(folderId: string): Promise<void> {
  const folderPath = await api().chooseFolder()
  if (!folderPath) return
  await runOperation('folder.relocate', { folderId, path: folderPath }).catch(() => undefined)
  await loadTree(folderId)
}

export async function renameFolder(folderId: string, name: string): Promise<void> {
  await runOperation('folder.rename', { folderId, name }).catch(() => undefined)
}

export async function removeFolder(folderId: string): Promise<void> {
  if (useNavigation.getState().fileSelection?.folderId === folderId) {
    try {
      await flushWorkspaceNote()
    } catch {
      return
    }
  }
  await runOperation('folder.remove', { folderId }).catch(() => undefined)
  useNavigation.getState().removeFolderSelections(folderId)
}

export async function createEntry(
  folderId: string,
  dir: string,
  kind: WorkspaceCreateKind
): Promise<WorkspaceFileRef | null> {
  try {
    const created = await api().createUntitled({ folderId, dir, kind })
    await loadTree(folderId)
    scheduleFolderRefresh(folderId, 0)
    useNavigation
      .getState()
      .selectFile(kind === 'folder' ? { kind: 'folder', ...created } : { kind: 'file', ...created })
    return created
  } catch (error) {
    reportError(error)
    return null
  }
}

function extensionOf(relPath: string): string {
  const name = relPath.split('/').pop() ?? ''
  const match = /\.(md|excalidraw)$/i.exec(name)
  return match ? match[0] : ''
}

/** Renames a file or folder in place, keeping its extension. Returns the new path. */
/** The path a file or folder gets when renamed to `nextName`, or null for no change. */
export function renamedPath(relPath: string, nextName: string): string | null {
  const clean = nextName.trim().replace(/[\\/:*?"<>|]/g, '-')
  if (!clean || clean === fileDisplayName(relPath)) return null
  return joinRelPath(parentDir(relPath), `${clean}${extensionOf(relPath)}`)
}

export async function renameEntry(ref: WorkspaceFileRef, nextName: string): Promise<string | null> {
  const toRelPath = renamedPath(ref.relPath, nextName)
  return toRelPath ? moveEntry(ref, ref.folderId, toRelPath) : null
}

/** Moves a file or folder; keeps the selection on it when it was selected. */
export async function moveEntry(
  ref: WorkspaceFileRef,
  toFolderId: string,
  toRelPath: string
): Promise<string | null> {
  if (ref.folderId === toFolderId && ref.relPath === toRelPath) return null
  try {
    await flushWorkspaceNote()
    await api().move({ ...ref, toFolderId, toRelPath })
    useNavigation.getState().moveFileSelections(ref, toFolderId, toRelPath)
    await Promise.all([loadTree(ref.folderId), toFolderId !== ref.folderId && loadTree(toFolderId)])
    scheduleFolderRefresh(toFolderId, 0)
    return toRelPath
  } catch (error) {
    reportError(error)
    return null
  }
}

export async function deleteEntry(ref: WorkspaceFileRef): Promise<void> {
  try {
    await flushWorkspaceNote()
    await api().delete(ref)
    useNavigation.getState().removeFileSelections(ref)
    await loadTree(ref.folderId)
    scheduleFolderRefresh(ref.folderId, 0)
  } catch (error) {
    reportError(error)
  }
}

export function revealEntry(folderId: string, relPath?: string): void {
  void api()
    .reveal(folderId, relPath)
    .catch((error: unknown) => reportError(error))
}
