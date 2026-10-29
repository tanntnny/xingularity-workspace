import type { ReactElement } from 'react'
import {
  Button,
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableRow,
  SortableTableHead
} from '@xingular/ui'
import type { Project, WorkspaceViewCollectionConfig } from '../../../shared/types'

export function ProjectListViewPage({
  projects,
  config,
  onChange,
  onOpen
}: {
  projects: Project[]
  config: WorkspaceViewCollectionConfig
  onChange: (config: WorkspaceViewCollectionConfig) => void
  onOpen: (id: string) => void
}): ReactElement {
  const columns = config.columns.length ? config.columns : ['name']
  const filtered = projects.filter(
    (project) =>
      (!config.sourceIds.length || config.sourceIds.includes(project.id)) &&
      (!config.states.length || config.states.includes(project.state)) &&
      (!config.tags.length || config.tags.every((tag) => project.tags?.includes(tag))) &&
      `${project.name} ${project.description ?? ''}`
        .toLowerCase()
        .includes(config.searchQuery.toLowerCase())
  )
  const sort = config.sortState
  filtered.sort(
    (a, b) =>
      String(a[(sort?.columnId ?? 'name') as keyof Project] ?? '').localeCompare(
        String(b[(sort?.columnId ?? 'name') as keyof Project] ?? ''),
        undefined,
        { numeric: true }
      ) * (sort?.direction === 'desc' ? -1 : 1)
  )
  const groups =
    config.groupBy === 'state'
      ? ['active', 'archived'].map((state) => ({
          name: state,
          projects: filtered.filter((project) => project.state === state)
        }))
      : [{ name: '', projects: filtered }]
  return (
    <div className="flex flex-col gap-4" aria-label="Project list view">
      {groups.map((group) => (
        <section key={group.name} className="rounded-md border bg-background">
          {group.name ? (
            <h2 className="px-4 py-3 text-sm font-medium capitalize">{group.name}</h2>
          ) : null}
          <Table>
            <TableHeader>
              <TableRow>
                {columns.map((column) => (
                  <SortableTableHead
                    key={column}
                    isActive={sort?.columnId === column}
                    sortDirection={sort?.direction}
                    onToggleSort={() =>
                      onChange({
                        ...config,
                        sortState: {
                          columnId: column,
                          direction:
                            sort?.columnId === column && sort.direction === 'asc' ? 'desc' : 'asc'
                        }
                      })
                    }
                  >
                    {column.replace(/([a-z])([A-Z])/g, '$1 $2')}
                  </SortableTableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {group.projects.map((project) => (
                <TableRow key={project.id}>
                  {columns.map((column) => (
                    <TableCell key={column}>
                      {column === 'name' ? (
                        <Button variant="ghost" onClick={() => onOpen(project.id)}>
                          {project.name}
                        </Button>
                      ) : column === 'tags' ? (
                        project.tags?.join(', ')
                      ) : (
                        String(project[column as keyof Project] ?? '')
                      )}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {!group.projects.length ? (
            <p className="px-4 py-4 text-sm text-muted-foreground">No projects match this view.</p>
          ) : null}
        </section>
      ))}
    </div>
  )
}
