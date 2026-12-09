import fs from 'node:fs'
import path from 'node:path'
import { isIgnoredRelPath } from '../core/files/workspaceFiles'
import { workspaceFileKind, type WorkspaceFileChange } from '../shared/workspaceFiles'

const DEBOUNCE_MS = 150
const OWN_WRITE_WINDOW_MS = 1500

/** A macOS bundle (`Example.app`): one item in Finder, thousands of files to a watcher, never notes. */
function insideAppBundle(relPath: string): boolean {
  return relPath.split('/').some((segment) => /\.app$/i.test(segment))
}

export interface WatchedFolder {
  id: string
  path: string
  /** Watch only the folder itself, not its subfolders. Defaults to recursive. */
  recursive?: boolean
}

/**
 * Watches the Workspace folders (recursive fs.watch) and reports settled changes by relative
 * path. Changes the app made itself are announced with `expectWrite` and not reported again.
 */
export class FolderWatcher {
  private readonly watchers = new Map<string, { root: string; watcher: fs.FSWatcher }>()
  private readonly timers = new Map<string, NodeJS.Timeout>()
  private readonly ownWrites = new Map<string, number>()

  constructor(private readonly onChange: (change: WorkspaceFileChange) => void) {}

  /** Starts and stops watchers so exactly `folders` are watched. */
  sync(folders: WatchedFolder[]): void {
    const wanted = new Map(folders.map((folder) => [folder.id, folder.path]))
    const recursive = new Map(folders.map((folder) => [folder.id, folder.recursive !== false]))
    for (const [id, entry] of this.watchers) {
      if (wanted.get(id) !== entry.root) {
        entry.watcher.close()
        this.watchers.delete(id)
      }
    }
    for (const [id, root] of wanted) {
      if (this.watchers.has(id)) continue
      try {
        const watcher = fs.watch(root, { recursive: recursive.get(id) }, (_event, filename) => {
          if (filename) this.schedule(id, root, filename.toString())
        })
        watcher.on('error', (error) => {
          console.warn('[workspace] folder watcher stopped', root, error)
          watcher.close()
          this.watchers.delete(id)
        })
        this.watchers.set(id, { root, watcher })
      } catch (error) {
        console.warn('[workspace] cannot watch folder', root, error)
      }
    }
  }

  expectWrite(absolutePath: string): void {
    this.ownWrites.set(path.resolve(absolutePath), Date.now())
  }

  close(): void {
    for (const { watcher } of this.watchers.values()) watcher.close()
    this.watchers.clear()
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
  }

  private schedule(folderId: string, root: string, filename: string): void {
    const relPath = filename.split(path.sep).join('/')
    // Dependency, build and hidden folders are never browsed or indexed, so their churn (an npm
    // install, a build) must not reach the indexer one event at a time.
    if (isIgnoredRelPath(relPath) || insideAppBundle(relPath) || relPath.includes('.tmp-')) return
    const key = `${folderId}\0${relPath}`
    const pending = this.timers.get(key)
    if (pending) clearTimeout(pending)
    this.timers.set(
      key,
      setTimeout(() => {
        this.timers.delete(key)
        this.settle(folderId, root, relPath)
      }, DEBOUNCE_MS)
    )
  }

  private settle(folderId: string, root: string, relPath: string): void {
    const absolute = path.join(root, ...relPath.split('/'))
    const ownWrite = this.ownWrites.get(absolute)
    if (ownWrite !== undefined) {
      if (Date.now() - ownWrite < OWN_WRITE_WINDOW_MS) return
      this.ownWrites.delete(absolute)
    }
    let type: WorkspaceFileChange['type']
    try {
      const stats = fs.statSync(absolute)
      // The tree and the index hold notes, drawings and folders; any other file changing (a log,
      // a build artifact) changes neither, so it is not worth a refresh.
      if (stats.isFile() && !workspaceFileKind(relPath)) return
      type = stats.isDirectory() ? 'addDir' : 'change'
    } catch {
      type = 'unlink'
    }
    this.onChange({ folderId, relPath, type })
  }
}
