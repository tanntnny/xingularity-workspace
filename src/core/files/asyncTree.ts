import fs from 'node:fs'
import path from 'node:path'
import { type WorkspaceFileNode, workspaceFileKind } from '../../shared/workspaceFiles'
import { isIgnoredRelPath } from './workspaceFiles'
import { toRelPath } from './paths'

const MAX_TREE_ENTRIES = 20_000
const YIELD_EVERY = 128

/** Builds the same bounded tree as WorkspaceFiles.tree without blocking the main process on disk IO. */
export async function asyncWorkspaceTree(root: string): Promise<WorkspaceFileNode[]> {
  let count = 0
  let visited = 0
  const walk = async (dir: string): Promise<WorkspaceFileNode[]> => {
    let entries: fs.Dirent[]
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true })
    } catch {
      return []
    }
    const folders: WorkspaceFileNode[] = []
    const files: WorkspaceFileNode[] = []
    for (const entry of entries) {
      if (count >= MAX_TREE_ENTRIES) break
      if (++visited % YIELD_EVERY === 0) await new Promise<void>((resolve) => setImmediate(resolve))
      const absolute = path.join(dir, entry.name)
      const relPath = toRelPath(root, absolute)
      if (isIgnoredRelPath(relPath)) continue
      if (entry.isDirectory()) {
        count += 1
        folders.push({ kind: 'folder', name: entry.name, relPath, children: await walk(absolute) })
      } else if (entry.isFile()) {
        const kind = workspaceFileKind(entry.name)
        if (!kind) continue
        count += 1
        let updatedAt: string | undefined
        try {
          updatedAt = (await fs.promises.stat(absolute)).mtime.toISOString()
        } catch {
          updatedAt = undefined
        }
        files.push({ kind, name: entry.name, relPath, updatedAt })
      }
    }
    const compare = (a: WorkspaceFileNode, b: WorkspaceFileNode): number =>
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
    folders.sort(compare)
    files.sort(compare)
    return [...folders, ...files]
  }
  return walk(root)
}
