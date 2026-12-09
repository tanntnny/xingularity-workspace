import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { Pallete, PalleteInput, PalleteSearchBar } from '@xingular/ui/ui/pallete'
import { cn } from '@xingular/ui/lib/utils'
import { DialogTitle } from '@xingular/ui/ui/dialog'
import type { SearchHit } from '../../../shared/workspaceApi'
import { requireWorkspaceApi } from '../platform'
import { parseFileRef } from '../../../shared/workspaceFiles'
import { createProject, startNewTask } from './actions'
import { useNavigation, type AppPage } from './navigation'
import { useWorkspaceStore } from './workspaceStore'

interface PaletteItem {
  id: string
  group: 'Commands' | 'Results'
  label: string
  hint?: string
  run: () => void
}

const PAGE_COMMANDS: ReadonlyArray<{ page: AppPage; label: string }> = [
  { page: 'projects', label: 'Go to Projects' },
  { page: 'tasks', label: 'Go to Tasks' },
  { page: 'resources', label: 'Go to Resources' },
  { page: 'files', label: 'Go to Workspace' },
  { page: 'settings', label: 'Open Settings' }
]

const ENTITY_LABEL: Record<SearchHit['entity'], string> = {
  project: 'Project',
  task: 'Task',
  resource: 'Resource',
  milestone: 'Milestone',
  update: 'Update',
  note: 'Note'
}

export function SearchPalette(): ReactElement | null {
  const open = useNavigation((state) => state.searchOpen)
  // Mounted only while open, so the query and selection start fresh each time.
  return open ? <SearchPaletteDialog /> : null
}

function SearchPaletteDialog(): ReactElement {
  const nav = useNavigation()
  const snapshot = useWorkspaceStore((state) => state.snapshot)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<SearchHit[]>([])
  const [selected, setSelected] = useState(0)
  const listRef = useRef<HTMLUListElement>(null)

  useEffect(() => {
    const text = query.trim()
    if (text.length < 2) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      requireWorkspaceApi()
        .search(text)
        .then((result) => {
          if (!cancelled) setHits(result)
        })
        .catch(() => undefined)
    }, 120)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [query])

  const items = useMemo<PaletteItem[]>(() => {
    const close = (): void => nav.setSearchOpen(false)
    const text = query.trim().toLowerCase()
    const commands: PaletteItem[] = [
      {
        id: 'new-task',
        group: 'Commands' as const,
        label: 'New task',
        run: () => {
          close()
          void startNewTask()
        }
      },
      {
        id: 'new-project',
        group: 'Commands' as const,
        label: 'New project',
        run: () => {
          close()
          void createProject()
        }
      },
      {
        id: 'new-resource',
        group: 'Commands' as const,
        label: 'Add resource',
        run: () => {
          close()
          nav.goTo('resources')
          nav.requestAddResource(true)
        }
      },
      ...PAGE_COMMANDS.map(({ page, label }) => ({
        id: `go-${page}`,
        group: 'Commands' as const,
        label,
        run: () => {
          close()
          if (page === 'settings') nav.openSettings()
          else nav.goTo(page)
        }
      }))
    ].filter((item) => !text || item.label.toLowerCase().includes(text))

    const results = (query.trim().length < 2 ? [] : hits).map<PaletteItem>((hit) => ({
      id: `${hit.entity}:${hit.id}`,
      group: 'Results',
      label: hit.title,
      hint: ENTITY_LABEL[hit.entity],
      run: () => {
        close()
        const tasks = snapshot?.tasks
        if (hit.entity === 'task') {
          nav.openTask(hit.id)
        } else if (hit.entity === 'project') {
          nav.openProject(hit.id)
        } else if (hit.entity === 'resource') {
          nav.goTo('resources')
        } else if (hit.entity === 'note') {
          const ref = parseFileRef(hit.id)
          if (ref) nav.selectFile({ kind: 'file', ...ref })
        } else {
          // Milestones and updates belong to a project; find it from the snapshot.
          const project = snapshot?.projects.find(
            (candidate) =>
              candidate.milestones?.some((m) => m.id === hit.id) ||
              candidate.updates?.some((u) => u.id === hit.id)
          )
          if (project) nav.openProject(project.id, hit.entity === 'update' ? 'pulse' : 'home')
        }
        void tasks
      }
    }))
    return [...results, ...commands]
  }, [hits, nav, query, snapshot])

  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  return (
    <Pallete
      open
      onOpenChange={nav.setSearchOpen}
      aria-describedby={undefined}
      className="max-h-[70vh] flex-col pt-3"
      data-testid="search-palette"
    >
      <DialogTitle className="sr-only">Search workspace</DialogTitle>
      <PalleteSearchBar>
        <PalleteInput
          autoFocus
          value={query}
          placeholder="Search projects, tasks, resources and notes, or run a command"
          aria-label="Search workspace"
          data-testid="search-palette-input"
          onChange={(event) => {
            setQuery(event.target.value)
            setSelected(0)
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault()
              setSelected((current) => Math.min(current + 1, Math.max(0, items.length - 1)))
            } else if (event.key === 'ArrowUp') {
              event.preventDefault()
              setSelected((current) => Math.max(current - 1, 0))
            } else if (event.key === 'Enter') {
              event.preventDefault()
              items[selected]?.run()
            }
          }}
        />
      </PalleteSearchBar>
      <ul ref={listRef} role="listbox" className="flex flex-col overflow-y-auto p-1">
        {items.length === 0 ? (
          <li className="px-3 py-6 text-center text-sm text-muted-foreground">No results</li>
        ) : null}
        {items.map((item, index) => (
          <li
            key={item.id}
            role="option"
            aria-selected={index === selected}
            data-testid={`search-palette-item:${item.id}`}
            onMouseMove={() => setSelected(index)}
            onClick={item.run}
            className={cn(
              'flex cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-sm',
              index === selected && 'bg-accent text-accent-foreground'
            )}
          >
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
            <span className="shrink-0 text-xs text-muted-foreground">
              {item.hint ?? item.group}
            </span>
          </li>
        ))}
      </ul>
    </Pallete>
  )
}
