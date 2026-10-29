import type { WorkspaceObject } from '../../../shared/workspaceObjects'

export type WorkspaceBrowserView = 'cards' | 'list'
export interface WorkspaceBrowserNode extends WorkspaceObject {
  children?: WorkspaceBrowserNode[]
}

export function readBrowserView(value: string | null): WorkspaceBrowserView {
  return value === 'list' ? 'list' : 'cards'
}

export function readBrowserFilter(value: string | null): string {
  return value && ['all', 'doc', 'sheet', 'drawing', 'project', 'starred', 'recent'].includes(value)
    ? value
    : 'all'
}

export function readBrowserStrings(value: string | null): string[] {
  try {
    const parsed: unknown = JSON.parse(value ?? '[]')
    return Array.isArray(parsed)
      ? [...new Set(parsed.filter((item): item is string => typeof item === 'string'))]
      : []
  } catch {
    return []
  }
}

export function workspaceBrowserItems(
  items: WorkspaceObject[],
  {
    folder,
    query,
    filter,
    stars,
    recent,
    view
  }: {
    folder: string
    query: string
    filter: string
    stars: string[]
    recent: string[]
    view: WorkspaceBrowserView
  }
): WorkspaceBrowserNode[] {
  const search = query.trim().toLocaleLowerCase()
  const global = Boolean(search) || filter === 'starred' || filter === 'recent'
  const base = global ? '' : folder
  const matches = items.filter((item) => {
    if (search && !`${item.name} ${item.path}`.toLocaleLowerCase().includes(search)) return false
    if (filter === 'starred' && !stars.includes(item.id)) return false
    if (filter === 'recent' && !recent.includes(item.id)) return false
    if (!['all', 'starred', 'recent'].includes(filter) && item.kind !== filter) return false
    if (global) return true
    return view === 'cards'
      ? parent(item.path) === folder
      : !folder || item.path.startsWith(`${folder}/`)
  })
  const sort = (a: WorkspaceObject, b: WorkspaceObject): number =>
    filter === 'recent'
      ? recent.indexOf(a.id) - recent.indexOf(b.id)
      : Number(isContainer(b)) - Number(isContainer(a)) || a.name.localeCompare(b.name)
  if (view === 'cards' || filter === 'recent' || filter === 'starred') return matches.sort(sort)
  const included = new Map(matches.map((item) => [item.path, { ...item } as WorkspaceBrowserNode]))
  const byPath = new Map(items.map((item) => [item.path, item]))
  for (const item of matches) {
    let ancestor = parent(item.path)
    while (ancestor && ancestor !== base && (!base || ancestor.startsWith(`${base}/`))) {
      const folderItem = byPath.get(ancestor)
      if (folderItem && !included.has(ancestor)) included.set(ancestor, { ...folderItem })
      ancestor = parent(ancestor)
    }
  }
  const roots: WorkspaceBrowserNode[] = []
  for (const item of [...included.values()].sort(sort)) {
    const owner = included.get(parent(item.path))
    if (owner && isContainer(owner)) (owner.children ??= []).push(item)
    else roots.push(item)
  }
  return roots
}

function parent(relative: string): string {
  return relative.split('/').slice(0, -1).join('/')
}

function isContainer(item: WorkspaceObject): boolean {
  return item.kind === 'folder' || item.kind === 'project'
}
