import { useState, type DragEvent, type ReactElement } from 'react'
import { cn } from '@xingular/ui/lib/utils'
import type { TaskStatus } from '../../../shared/types'
import { TASK_STATUS_VALUES } from '../../../shared/types'
import type { TaskPageRow } from '../lib/taskRows'
import { TASK_STATUS_META } from '../lib/taskStatus'
import type { TaskOpenOptions } from '../lib/taskOpenOptions'
import { getWorkspaceOpenOptions } from '../lib/workspaceOpen'
import { TaskStatusIcon } from './TaskStatusIcon'

const DRAG_TYPE = 'application/x-xingular-task'
/** Columns in the order work normally moves through them. */
const COLUMN_ORDER: readonly TaskStatus[] = [
  'backlog',
  'pending',
  'in-progress',
  'blocked',
  'completed',
  'canceled'
]

export interface TaskBoardProps {
  rows: readonly TaskPageRow[]
  onOpenTask: (taskId: string, options?: TaskOpenOptions) => void
  onChangeStatus: (taskId: string, status: TaskStatus) => void
}

export function TaskBoard({ rows, onOpenTask, onChangeStatus }: TaskBoardProps): ReactElement {
  const [overStatus, setOverStatus] = useState<TaskStatus | null>(null)
  const byStatus = new Map<TaskStatus, TaskPageRow[]>(COLUMN_ORDER.map((status) => [status, []]))
  for (const row of rows) byStatus.get(row.status)?.push(row)

  const handleDrop = (event: DragEvent<HTMLElement>, status: TaskStatus): void => {
    event.preventDefault()
    setOverStatus(null)
    const taskId = event.dataTransfer.getData(DRAG_TYPE)
    const row = rows.find((candidate) => candidate.task.id === taskId)
    if (taskId && row && row.status !== status) onChangeStatus(taskId, status)
  }

  return (
    <div
      className="flex min-h-0 flex-1 gap-3 overflow-x-auto pb-2"
      data-testid="task-board"
      role="list"
      aria-label="Task board"
    >
      {COLUMN_ORDER.filter((status) => TASK_STATUS_VALUES.includes(status)).map((status) => {
        const column = byStatus.get(status) ?? []
        const meta = TASK_STATUS_META[status]
        return (
          <section
            key={status}
            role="listitem"
            aria-label={`${meta.label}, ${column.length} tasks`}
            data-testid={`task-board-column:${status}`}
            onDragOver={(event) => {
              if (!event.dataTransfer.types.includes(DRAG_TYPE)) return
              event.preventDefault()
              setOverStatus(status)
            }}
            onDragLeave={() => setOverStatus((current) => (current === status ? null : current))}
            onDrop={(event) => handleDrop(event, status)}
            className={cn(
              'flex w-72 shrink-0 flex-col gap-2 rounded-lg border border-border bg-panel p-2',
              overStatus === status && 'ring-2 ring-ring'
            )}
          >
            <header className="flex items-center gap-2 px-1 py-0.5 text-sm font-medium">
              <TaskStatusIcon status={status} size={16} />
              <span className="min-w-0 flex-1 truncate">{meta.label}</span>
              <span className="text-xs text-muted-foreground">{column.length}</span>
            </header>
            <div className="flex min-h-12 flex-col gap-2 overflow-y-auto">
              {column.map(({ task, projectLabel, priority }) => (
                <button
                  key={task.id}
                  type="button"
                  draggable
                  data-testid={`task-board-card:${task.id}`}
                  onDragStart={(event) => {
                    event.dataTransfer.setData(DRAG_TYPE, task.id)
                    event.dataTransfer.effectAllowed = 'move'
                  }}
                  onClick={(event) => onOpenTask(task.id, getWorkspaceOpenOptions(event))}
                  className="flex flex-col gap-1 rounded-md border border-border bg-background p-2 text-left text-sm transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="line-clamp-2 font-medium">{task.title}</span>
                  <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                    {projectLabel ? <span className="truncate">{projectLabel}</span> : null}
                    {task.date ? <span>{task.date}</span> : null}
                    {priority !== 'medium' ? <span>{priority}</span> : null}
                  </span>
                </button>
              ))}
            </div>
          </section>
        )
      })}
    </div>
  )
}
