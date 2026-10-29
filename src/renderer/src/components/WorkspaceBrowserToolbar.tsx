import type { ReactElement } from 'react'
import type { WorkspaceBrowserView } from '@xingular/ui/workspace/object-browser'
import { Search } from '@xingular/ui/ui/icons'
import { Input } from '@xingular/ui/ui/input'
import { TabToggleGroup, TabToggleGroupItem } from '@xingular/ui/ui/tab-toggle-group'

interface WorkspaceBrowserToolbarProps {
  query: string
  onQueryChange: (query: string) => void
  view: WorkspaceBrowserView
  onViewChange: (view: WorkspaceBrowserView) => void
}

export function WorkspaceBrowserToolbar({
  query,
  onQueryChange,
  view,
  onViewChange
}: WorkspaceBrowserToolbarProps): ReactElement {
  return (
    <>
      <div className="relative w-64 max-w-[calc(100vw-1.5rem)] shrink-0 rounded-[var(--radius-button-pill)] border border-input bg-panel transition-[width] duration-[var(--motion-duration-content)] ease-[var(--motion-ease-standard)] focus-within:w-80">
        <Search
          size={14}
          aria-hidden="true"
          className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          variant="plain"
          radius="pill"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          aria-label="Search Workspace files"
          placeholder="Search Workspace…"
          data-testid="workspace-search-input"
          data-workspace-page-search="workspace"
          className="h-[var(--compact-control-height)] pl-8 pr-3 text-xs focus-visible:bg-transparent focus-visible:outline-none focus-visible:ring-0"
        />
      </div>
      <TabToggleGroup
        value={view}
        onValueChange={(next) => {
          if (next === 'cards' || next === 'list') onViewChange(next)
        }}
        aria-label="Workspace presentation"
      >
        <TabToggleGroupItem value="cards">Cards</TabToggleGroupItem>
        <TabToggleGroupItem value="list">List</TabToggleGroupItem>
      </TabToggleGroup>
    </>
  )
}
