import { useMemo, useState, type ReactElement } from 'react'
import type {
  NoteTreeNode,
  Project,
  ResourceInput,
  ResourcePreview,
  ResourceRef,
  ResourceRelation,
  ResourceUpdateInput
} from '../../../shared/types'
import type { FolderColorMap } from '../../../shared/folderColors'
import { ProjectResourcesTable } from '../components/ProjectResourcesPanel'
import { ResourceFiltersPopover } from '../components/ResourceFiltersPopover'
import {
  getResourceFilterOptions,
  getResourcePageRows,
  filterResourceRows,
  type ResourceFilterState
} from '../lib/resourceRows'
import type { ResourceWorkspaceViewState } from '../lib/workspaceViewState'
import type { TableSortState } from '@xingular/ui/lib/tableSort'
import type { WorkspaceOpenOptions } from '../lib/workspaceOpen'
import { Search } from '@xingular/ui/ui/icons'
import { WorkspaceHeaderSecondaryActions } from '@xingular/ui/ui/document-workspace'
import { Input } from '@xingular/ui/ui/input'
import { useRegisterAssistantSurface } from '../hooks/assistantSurface'
import { makeAssistantSource } from '../lib/assistantSources'

export interface ResourceSearchInputProps {
  value: string
  onChange: (value: string) => void
}

export function ResourceSearchInput({ value, onChange }: ResourceSearchInputProps): ReactElement {
  return (
    <div className="relative w-64 max-w-[calc(100vw-1.5rem)] shrink-0 rounded-[var(--radius-button-pill)] border border-input bg-panel transition-[width] duration-[var(--motion-duration-content)] ease-[var(--motion-ease-standard)] focus-within:w-80">
      <Search
        size={14}
        aria-hidden="true"
        className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        variant="plain"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Search resources"
        aria-label="Search resources"
        data-testid="resource-search-input"
        data-workspace-page-search="resources"
        radius="pill"
        className="h-[var(--compact-control-height)] pl-8 pr-3 text-xs focus-visible:bg-transparent focus-visible:outline-none focus-visible:ring-0"
      />
    </div>
  )
}

export interface ResourcesPageProps {
  assistantOrigin?: string
  assistantTitle?: string
  projects: Project[]
  noteTree: NoteTreeNode[]
  folderColors?: FolderColorMap
  resources: ResourceRef[]
  relations: ResourceRelation[]
  addResourceRequest?: boolean
  onAddResourceRequestHandled?: () => void
  onCreateResource: (input: ResourceInput) => Promise<void>
  onUpdateResource: (input: ResourceUpdateInput) => Promise<void>
  onSetResourceProjectLinks: (input: { resourceId: string; projectIds: string[] }) => Promise<void>
  onRemoveResource: (resourceId: string) => Promise<void>
  onOpenResource: (resourceId: string) => Promise<void>
  onOpenNotebookResource: (resourceId: string, options?: WorkspaceOpenOptions) => void
  onLocateResource?: (resourceId: string) => Promise<void>
  onRevealResource?: (resourceId: string) => Promise<void>
  onRefreshResource?: (resourceId: string) => Promise<void>
  onPreviewResource?: (resourceId: string) => Promise<ResourcePreview>
  viewState?: ResourceWorkspaceViewState
  onViewStateChange?: (state: ResourceWorkspaceViewState) => void
}

export function ResourcesPage({
  assistantOrigin = 'view:resources',
  assistantTitle = 'Resources',
  projects,
  noteTree,
  folderColors = {},
  resources,
  relations,
  addResourceRequest = false,
  onAddResourceRequestHandled,
  onCreateResource,
  onUpdateResource,
  onSetResourceProjectLinks,
  onRemoveResource,
  onOpenResource,
  onOpenNotebookResource,
  onLocateResource,
  onRevealResource,
  onRefreshResource,
  onPreviewResource,
  viewState,
  onViewStateChange
}: ResourcesPageProps): ReactElement {
  const [localResourceFilters, setLocalResourceFilters] = useState<ResourceFilterState>({})
  const resourceFilters = viewState?.filters ?? localResourceFilters
  const resourceRows = useMemo(
    () => getResourcePageRows(resources, projects, relations),
    [projects, relations, resources]
  )
  const resourceFilterOptions = useMemo(
    () => getResourceFilterOptions(resourceRows, projects),
    [projects, resourceRows]
  )
  useRegisterAssistantSurface({
    origin: assistantOrigin,
    title: assistantTitle,
    capture: async () => {
      const visible = filterResourceRows(resourceRows, resourceFilters)
      return [await makeAssistantSource({ id: assistantOrigin, path: '', title: assistantTitle, kind: 'view', scope: `${visible.length} filtered resource rows · visible metadata only`, content: JSON.stringify(visible.map(({ resource, projectNames }) => ({ title: resource.title, type: resource.type, provider: resource.provider, state: resource.state, projects: projectNames, labels: resource.labels }))) })]
    }
  })
  const updateResourceFilters = (nextFilters: ResourceFilterState): void => {
    if (viewState && onViewStateChange) {
      onViewStateChange({ ...viewState, filters: nextFilters })
      return
    }
    setLocalResourceFilters(nextFilters)
  }
  const updateResourceSort = (sortState: TableSortState): void => {
    if (viewState && onViewStateChange) {
      onViewStateChange({ ...viewState, sortState })
    }
  }

  return (
    <>
      <WorkspaceHeaderSecondaryActions>
        <ResourceSearchInput
          value={resourceFilters.searchQuery ?? ''}
          onChange={(searchQuery) => updateResourceFilters({ ...resourceFilters, searchQuery })}
        />
        <ResourceFiltersPopover
          options={resourceFilterOptions}
          value={resourceFilters}
          onChange={updateResourceFilters}
        />
      </WorkspaceHeaderSecondaryActions>
      <ProjectResourcesTable
        scope="global"
        projects={projects}
        noteTree={noteTree}
        folderColors={folderColors}
        resources={resources}
        relations={relations}
        resourceFilters={resourceFilters}
        sortState={viewState ? viewState.sortState : undefined}
        onSortChange={viewState && onViewStateChange ? updateResourceSort : undefined}
        onAddResource={async () => undefined}
        onCreateResource={onCreateResource}
        addResourceRequest={addResourceRequest}
        onAddResourceRequestHandled={onAddResourceRequestHandled}
        onUpdateResource={onUpdateResource}
        onSetResourceProjectLinks={onSetResourceProjectLinks}
        onDetachResource={async () => undefined}
        onRemoveResource={onRemoveResource}
        onOpenResource={onOpenResource}
        onOpenNotebookResource={onOpenNotebookResource}
        onLocateResource={onLocateResource}
        onRevealResource={onRevealResource}
        onRefreshResource={onRefreshResource}
        onPreviewResource={onPreviewResource}
      />
    </>
  )
}
