import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'

import type { CalendarTask, Project, TaskStatus } from '../../../shared/types'
import type { SavedTaskView, SavedTaskViewKind } from '../../../shared/workspaceApi'
import { TaskBoard } from '../components/TaskBoard'
import { TaskFiltersPopover } from '../components/TaskFiltersPopover'
import { TaskGroupByPopover } from '../components/TaskGroupByPopover'
import { TaskTable, TASK_TABLE_SORTABLE_COLUMNS } from '../components/TaskTable'
import { CalendarDayView } from '../components/CalendarDayView'
import { CalendarMonthView } from '../components/CalendarMonthView'
import { CalendarWeekView } from '../components/CalendarWeekView'
import { Button } from '@xingular/ui/ui/button'
import { EmptyState } from '@xingular/ui/ui/empty-state'
import { Input } from '@xingular/ui/ui/input'
import { ChevronLeft, ChevronRight, ListTodo, Search } from '@xingular/ui/ui/icons'
import { TabToggleGroup, TabToggleGroupItem } from '@xingular/ui/ui/tab-toggle-group'
import { WorkspaceHeaderSecondaryActions } from '@xingular/ui/ui/document-workspace'
import { usePersistentTableSort } from '../hooks/usePersistentTableSort'
import { parseIsoDate, toIsoDate } from '../lib/calendarDate'
import {
  filterTaskRows,
  getTaskFilterOptions,
  getTaskPageRows,
  type TaskFilterState,
  type TaskGroupBy
} from '../lib/taskRows'
import type { WeeklyTimedCreateSchedule } from '../lib/calendarWeekDrag'
import type { TableSortState } from '@xingular/ui/lib/tableSort'
import type { TaskWorkspaceViewState } from '../lib/workspaceViewState'
import type { TaskOpenOptions } from '../lib/taskOpenOptions'

export interface TaskSearchInputProps {
  value: string
  onChange: (value: string) => void
}

export function TaskSearchInput({ value, onChange }: TaskSearchInputProps): ReactElement {
  return (
    <div className="relative w-64 max-w-[calc(100vw-1.5rem)] shrink-0 rounded-[var(--radius-button-pill)] border border-input bg-panel transition-[width] duration-[var(--motion-duration-content)] ease-[var(--motion-ease-standard)] focus-within:w-80">
      <Search
        size={14}
        aria-hidden="true"
        className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        variant="plain"
        radius="pill"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Search tasks"
        aria-label="Search tasks"
        data-testid="task-search-input"
        data-workspace-page-search="tasks"
        className="h-[var(--compact-control-height)] pl-8 pr-3 text-xs focus-visible:bg-transparent focus-visible:outline-none focus-visible:ring-0"
      />
    </div>
  )
}

type CalendarMode = 'month' | 'week' | 'day'

/** What a saved view stores in its config, next to its kind. */
export interface TaskViewConfig extends TaskWorkspaceViewState {
  calendarMode?: CalendarMode
}

const DEFAULT_VIEW_STATE: TaskWorkspaceViewState = {
  filters: {},
  groupBy: 'none',
  sortState: null
}

function readConfig(view: SavedTaskView | null): TaskViewConfig {
  const config = (view?.config ?? {}) as Partial<TaskViewConfig>
  return {
    filters: config.filters ?? {},
    groupBy: config.groupBy ?? 'none',
    sortState: config.sortState ?? null,
    calendarMode: config.calendarMode ?? 'month'
  }
}

function shiftDate(isoDate: string, mode: CalendarMode, direction: -1 | 1): string {
  const date = parseIsoDate(isoDate)
  if (mode === 'month') date.setMonth(date.getMonth() + direction, 1)
  else date.setDate(date.getDate() + direction * (mode === 'week' ? 7 : 1))
  return toIsoDate(date)
}

function periodLabel(isoDate: string, mode: CalendarMode): string {
  const date = parseIsoDate(isoDate)
  return new Intl.DateTimeFormat(undefined, {
    month: 'long',
    year: 'numeric',
    ...(mode === 'month' ? {} : { day: 'numeric' })
  }).format(date)
}

export interface TasksPageProps {
  projects: Project[]
  tasks: CalendarTask[]
  /** The saved view in use, or null for the default table. */
  view: SavedTaskView | null
  weeklyHourHeightPx: number
  onWeeklyHourHeightChange: (heightPx: number) => void
  onOpenTask: (taskId: string, options?: TaskOpenOptions) => void
  onDuplicateTask?: (taskId: string) => void | Promise<void>
  onUpdateTask: (taskId: string, patch: Partial<CalendarTask>) => void
  onDeleteTask: (taskId: string) => void
  onCreateTaskOn: (schedule: {
    date: string
    endDate?: string
    time?: string
    endTime?: string
  }) => Promise<CalendarTask>
  /** Persist the state of the saved view in use. */
  onViewChange: (viewId: string, patch: { config: Record<string, unknown> }) => void
  /** Save the current state as a new view. */
  onSaveAsView: (input: { kind: SavedTaskViewKind; config: Record<string, unknown> }) => void
}

export function TasksPage({
  projects,
  tasks,
  view,
  weeklyHourHeightPx,
  onWeeklyHourHeightChange,
  onOpenTask,
  onDuplicateTask,
  onUpdateTask,
  onDeleteTask,
  onCreateTaskOn,
  onViewChange,
  onSaveAsView
}: TasksPageProps): ReactElement {
  const savedConfig = useMemo(() => readConfig(view), [view])
  const [kind, setKind] = useState<SavedTaskViewKind>(view?.kind ?? 'table')
  const [state, setState] = useState<TaskWorkspaceViewState>(savedConfig)
  const [calendarMode, setCalendarMode] = useState<CalendarMode>(
    savedConfig.calendarMode ?? 'month'
  )
  const [selectedDate, setSelectedDate] = useState(() => toIsoDate(new Date()))
  const [localSort, setLocalSort] = usePersistentTableSort(
    'xingularity:table-sort:tasks',
    { columnId: 'start-date', direction: 'asc' },
    TASK_TABLE_SORTABLE_COLUMNS
  )

  const viewId = view?.id ?? null

  // A saved view follows edits made while it is open.
  const persistTimer = useRef<number | null>(null)
  const persist = (next: TaskWorkspaceViewState, mode: CalendarMode): void => {
    if (!viewId) return
    if (persistTimer.current) window.clearTimeout(persistTimer.current)
    persistTimer.current = window.setTimeout(() => {
      onViewChange(viewId, { config: { ...next, calendarMode: mode } })
    }, 500)
  }
  useEffect(
    () => () => {
      if (persistTimer.current) window.clearTimeout(persistTimer.current)
    },
    []
  )

  const update = (patch: Partial<TaskWorkspaceViewState>): void => {
    const next = { ...state, ...patch }
    setState(next)
    persist(next, calendarMode)
  }

  const rows = useMemo(() => getTaskPageRows(tasks, projects), [projects, tasks])
  const filterOptions = useMemo(() => getTaskFilterOptions(rows, projects), [projects, rows])
  const filteredRows = useMemo(() => filterTaskRows(rows, state.filters), [rows, state.filters])
  const filteredTasks = useMemo(() => filteredRows.map((row) => row.task), [filteredRows])
  const sortState = view ? state.sortState : localSort

  const filters = state.filters
  const setFilters = (next: TaskFilterState): void => update({ filters: next })
  const setGroupBy = (groupBy: TaskGroupBy): void => update({ groupBy })
  const setSort = (next: TableSortState): void => {
    if (view) update({ sortState: next })
    else setLocalSort(next)
  }
  const changeCalendarMode = (mode: CalendarMode): void => {
    setCalendarMode(mode)
    persist(state, mode)
  }

  const reschedule = (taskId: string, date: string | undefined): void => {
    onUpdateTask(taskId, {
      date,
      ...(date ? {} : { endDate: undefined, time: undefined, endTime: undefined })
    })
  }
  const createOnWeek = (schedule: WeeklyTimedCreateSchedule): Promise<CalendarTask> =>
    onCreateTaskOn(schedule)

  const scheduled = kind === 'calendar'

  return (
    <>
      <WorkspaceHeaderSecondaryActions>
        <TaskSearchInput
          value={filters.searchQuery ?? ''}
          onChange={(searchQuery) => setFilters({ ...filters, searchQuery })}
        />
        {kind === 'table' ? (
          <TaskGroupByPopover value={state.groupBy} onChange={setGroupBy} />
        ) : null}
        <TaskFiltersPopover options={filterOptions} value={filters} onChange={setFilters} />
        <TabToggleGroup
          value={kind}
          onValueChange={(value) => {
            if (value === 'table' || value === 'board' || value === 'calendar') setKind(value)
          }}
          aria-label="Task view type"
        >
          <TabToggleGroupItem value="table" data-testid="task-view-kind:table">
            Table
          </TabToggleGroupItem>
          <TabToggleGroupItem value="board" data-testid="task-view-kind:board">
            Board
          </TabToggleGroupItem>
          <TabToggleGroupItem value="calendar" data-testid="task-view-kind:calendar">
            Calendar
          </TabToggleGroupItem>
        </TabToggleGroup>
        {!view ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="task-view-save"
            onClick={() => onSaveAsView({ kind, config: { ...state, calendarMode } })}
          >
            Save as view
          </Button>
        ) : null}
      </WorkspaceHeaderSecondaryActions>
      <section
        className="flex min-h-full min-w-0 flex-1 flex-col gap-4"
        data-testid="tasks-page"
        aria-labelledby="tasks-heading"
      >
        <h1 id="tasks-heading" className="sr-only">
          {view?.name ?? 'Tasks'}
        </h1>
        {scheduled ? (
          <div className="flex flex-wrap items-center gap-2" data-testid="calendar-controls">
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Previous"
              onClick={() => setSelectedDate((current) => shiftDate(current, calendarMode, -1))}
            >
              <ChevronLeft size={16} aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Next"
              onClick={() => setSelectedDate((current) => shiftDate(current, calendarMode, 1))}
            >
              <ChevronRight size={16} aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setSelectedDate(toIsoDate(new Date()))}
            >
              Today
            </Button>
            <span className="text-sm font-semibold" data-testid="calendar-current-period">
              {periodLabel(selectedDate, calendarMode)}
            </span>
            <div className="ml-auto">
              <TabToggleGroup
                value={calendarMode}
                onValueChange={(value) => {
                  if (value === 'month' || value === 'week' || value === 'day')
                    changeCalendarMode(value)
                }}
                aria-label="Calendar range"
              >
                <TabToggleGroupItem value="month">Month</TabToggleGroupItem>
                <TabToggleGroupItem value="week">Week</TabToggleGroupItem>
                <TabToggleGroupItem value="day">Day</TabToggleGroupItem>
              </TabToggleGroup>
            </div>
          </div>
        ) : null}

        {kind === 'calendar' ? (
          calendarMode === 'month' ? (
            <CalendarMonthView
              selectedDate={selectedDate}
              tasks={filteredTasks}
              projects={projects}
              onSelectDate={setSelectedDate}
              onCreateTask={(date) => onCreateTaskOn({ date })}
              onOpenTask={onOpenTask}
              onDuplicateTask={onDuplicateTask}
              onRescheduleTask={reschedule}
              onDeleteTask={onDeleteTask}
              onUpdateTask={onUpdateTask}
            />
          ) : calendarMode === 'week' ? (
            <CalendarWeekView
              selectedDate={selectedDate}
              tasks={filteredTasks}
              projects={projects}
              weeklyHourHeightPx={weeklyHourHeightPx}
              onWeeklyHourHeightChange={onWeeklyHourHeightChange}
              onSelectDate={setSelectedDate}
              onCreateTask={createOnWeek}
              onOpenTask={onOpenTask}
              onDuplicateTask={onDuplicateTask}
              onRescheduleTask={reschedule}
              onDeleteTask={onDeleteTask}
              onUpdateTask={onUpdateTask}
              onUpdateTaskSchedule={(taskId, schedule) => onUpdateTask(taskId, schedule)}
            />
          ) : (
            <CalendarDayView
              selectedDate={selectedDate}
              tasks={filteredTasks}
              onSelectDate={setSelectedDate}
              onRescheduleTask={reschedule}
              onOpenTask={onOpenTask}
              onDuplicateTask={onDuplicateTask}
              onDeleteTask={onDeleteTask}
              onUpdateTask={onUpdateTask}
            />
          )
        ) : filteredRows.length === 0 ? (
          <EmptyState
            icon={ListTodo}
            title={rows.length > 0 ? 'No matching tasks' : 'No tasks found'}
            description={
              rows.length > 0
                ? 'Try a different search term or filter.'
                : 'Use New task in the top bar to start organizing work.'
            }
          />
        ) : kind === 'board' ? (
          <TaskBoard
            rows={filteredRows}
            onOpenTask={onOpenTask}
            onChangeStatus={(taskId: string, status: TaskStatus) =>
              onUpdateTask(taskId, { status })
            }
          />
        ) : (
          <TaskTable
            rows={filteredRows}
            groupBy={state.groupBy}
            sortState={sortState}
            onSortChange={setSort}
            onOpenTask={onOpenTask}
            onDuplicateTask={onDuplicateTask}
          />
        )}
      </section>
    </>
  )
}

export { DEFAULT_VIEW_STATE }
