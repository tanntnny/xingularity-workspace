import { useEffect, useState, type ReactElement } from 'react'
import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@xingular/ui'
import type { WorkspaceViewCollectionConfig } from '../../../shared/types'
import type { WorkspaceObject, WorkspaceObjectsApi } from '../../../shared/workspaceObjects'

export function CollectionViewControls({
  name,
  source,
  config,
  api,
  onChange,
  onRename
}: {
  name: string
  source: string
  config: WorkspaceViewCollectionConfig
  api?: WorkspaceObjectsApi
  onChange: (config: WorkspaceViewCollectionConfig) => void
  onRename?: (name: string) => void
}): ReactElement {
  const [objects, setObjects] = useState<WorkspaceObject[]>([])
  const [error, setError] = useState('')
  const [nameDraft, setNameDraft] = useState<{ base: string; value: string } | null>(null)
  useEffect(() => {
    if (api)
      void api
        .list()
        .then(setObjects)
        .catch((error) => setError(String(error)))
  }, [api])
  const sources = objects.filter((item) =>
    source === 'projects' ? item.kind === 'project' : item.kind === 'sheet'
  )
  const patch = (value: Partial<WorkspaceViewCollectionConfig>): void =>
    onChange({ ...config, ...value })
  return (
    <div
      className="flex flex-col gap-3 rounded-md border bg-background px-3 py-3"
      aria-label="Saved view configuration"
    >
      <div className="flex flex-wrap items-center gap-2">
        {onRename ? (
          <Input
            value={nameDraft?.base === name ? nameDraft.value : name}
            aria-label="View name"
            onChange={(event) => setNameDraft({ base: name, value: event.target.value })}
            onBlur={(event) => {
              if (event.target.value.trim() && event.target.value !== name)
                onRename(event.target.value.trim())
              setNameDraft(null)
            }}
            className="max-w-xs"
          />
        ) : null}
        <Input
          value={config.searchQuery}
          onChange={(event) => patch({ searchQuery: event.target.value })}
          placeholder="Filter this view…"
          aria-label="Saved view search"
          className="max-w-xs"
        />
        <Input
          value={config.states.join(', ')}
          onChange={(event) =>
            patch({
              states: event.target.value
                .split(',')
                .map((value) => value.trim())
                .filter(Boolean)
            })
          }
          aria-label="Filter states"
          placeholder="States, separated by commas"
          className="max-w-xs"
        />
        <Input
          value={config.tags.join(', ')}
          onChange={(event) =>
            patch({
              tags: event.target.value
                .split(',')
                .map((value) => value.trim())
                .filter(Boolean)
            })
          }
          aria-label="Filter tags"
          placeholder="Tags, separated by commas"
          className="max-w-xs"
        />
        {source === 'projects' ? (
          <>
            <Select
              value={config.groupBy}
              onValueChange={(value) =>
                patch({ groupBy: value as WorkspaceViewCollectionConfig['groupBy'] })
              }
            >
              <SelectTrigger aria-label="Group projects" className="w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No grouping</SelectItem>
                <SelectItem value="state">Group by state</SelectItem>
              </SelectContent>
            </Select>
            <Input
              value={config.columns.join(', ')}
              onChange={(event) =>
                patch({
                  columns: event.target.value
                    .split(',')
                    .map((value) => value.trim())
                    .filter((value) =>
                      ['name', 'state', 'startDate', 'endDate', 'tags', 'updatedAt'].includes(value)
                    )
                })
              }
              aria-label="Project list columns"
              className="max-w-sm"
            />
          </>
        ) : null}
        {source === 'calendar' ? (
          <Select
            value={config.calendarMode}
            onValueChange={(value) =>
              patch({ calendarMode: value as WorkspaceViewCollectionConfig['calendarMode'] })
            }
          >
            <SelectTrigger aria-label="Saved calendar presentation" className="w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="month">Month</SelectItem>
              <SelectItem value="week">Week</SelectItem>
              <SelectItem value="day">Day</SelectItem>
            </SelectContent>
          </Select>
        ) : null}
      </div>
      {(source === 'calendar' || source === 'projects') && sources.length ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">Sources</span>
          <Button
            size="sm"
            variant={config.sourceIds.length ? 'outline' : 'secondary'}
            onClick={() => patch({ sourceIds: [] })}
          >
            All compatible sources
          </Button>
          {sources.map((item) => (
            <Button
              key={item.id}
              size="sm"
              variant={config.sourceIds.includes(item.id) ? 'secondary' : 'outline'}
              aria-pressed={config.sourceIds.includes(item.id)}
              onClick={() =>
                patch({
                  sourceIds: config.sourceIds.includes(item.id)
                    ? config.sourceIds.filter((id) => id !== item.id)
                    : [...config.sourceIds, item.id]
                })
              }
            >
              {item.name}
            </Button>
          ))}
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}
