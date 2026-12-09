import type { SavedTaskView, SavedTaskViewKind } from '../../../shared/workspaceApi'
import type { TableSortState } from '@xingular/ui/lib/tableSort'
import { toIsoDate } from './calendarDate'
import type { TaskWorkspaceViewState } from './workspaceViewState'

export type CalendarMode = 'month' | 'week' | 'day'

/** Serializable state owned by one task tab. Persist it with the tab, not the saved view. */
export interface TasksPageViewState extends TaskWorkspaceViewState {
  kind: SavedTaskViewKind
  calendarMode: CalendarMode
  selectedDate: string
}

export interface TaskViewConfig extends TaskWorkspaceViewState {
  calendarMode?: CalendarMode
}

export function readTaskViewConfig(view: SavedTaskView | null): TaskViewConfig {
  const config = (view?.config ?? {}) as Partial<TaskViewConfig>
  return {
    filters: config.filters ?? {},
    groupBy: config.groupBy ?? 'none',
    sortState: config.sortState ?? null,
    calendarMode: config.calendarMode ?? 'month'
  }
}

/** Seed a tab once; subsequently restore the caller's persisted state. */
export function createTasksPageViewState(
  view: SavedTaskView | null,
  options: { selectedDate?: string; defaultSort?: TableSortState | null } = {}
): TasksPageViewState {
  const config = readTaskViewConfig(view)
  return {
    filters: config.filters,
    groupBy: config.groupBy,
    sortState: view
      ? config.sortState
      : options.defaultSort === undefined
        ? { columnId: 'start-date', direction: 'asc' }
        : options.defaultSort,
    kind: view?.kind ?? 'table',
    calendarMode: config.calendarMode ?? 'month',
    selectedDate: options.selectedDate ?? toIsoDate(new Date())
  }
}
