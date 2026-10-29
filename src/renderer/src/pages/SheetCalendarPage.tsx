import { useCallback, useEffect, useMemo, useState, type ReactElement } from 'react'
import { Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@xingular/ui'
import type {
  CalendarTask,
  Project,
  RendererVaultApi,
  TaskScheduleOverride,
  WorkspaceViewCollectionConfig
} from '../../../shared/types'
import {
  sheetRowRecord,
  type SheetDocument,
  type SheetReadResult,
  type SheetTab
} from '../../../shared/workspaceObjects'
import { CalendarMonthView } from '../components/CalendarMonthView'
import { CalendarWeekView } from '../components/CalendarWeekView'
import { CalendarDayView } from '../components/CalendarDayView'
import { SheetEditor } from '../components/SheetEditor'

interface SourceRow {
  path: string
  read: SheetReadResult
  tab: SheetTab
  rowId: string
  mapping: Record<string, string>
  readOnly: boolean
  taskRole: boolean
}

export function SheetCalendarPage({
  api,
  root,
  config,
  onConfigChange,
  selectedDate,
  onSelectDate,
  mode,
  projects,
  onOpenTask,
  onSaved
}: {
  api: RendererVaultApi
  root: string
  config: WorkspaceViewCollectionConfig
  onConfigChange: (config: WorkspaceViewCollectionConfig) => void
  selectedDate: string
  onSelectDate: (date: string) => void
  mode: 'month' | 'week' | 'day'
  projects: Project[]
  onOpenTask: (id: string) => void
  onSaved: () => Promise<void>
}): ReactElement {
  const [sheets, setSheets] = useState<Array<{ path: string; read: SheetReadResult }>>([])
  const [error, setError] = useState('')
  const [openSheet, setOpenSheet] = useState<string | null>(null)
  const [sourceMapping, setSourceMapping] = useState('')
  const [hourHeight, setHourHeight] = useState(64)
  const objects = api.objects!
  const refresh = useCallback(async (): Promise<void> => {
    try {
      const files = (await objects.list()).filter(
        (item) =>
          item.kind === 'sheet' && (!config.sourceIds.length || config.sourceIds.includes(item.id))
      )
      const reads = await Promise.all(
        files.map(async (file) => ({ path: file.path, read: await objects.readSheet(file.path) }))
      )
      setSheets(reads)
      setError('')
    } catch (error) {
      setError(String(error))
    }
  }, [config.sourceIds, objects])
  useEffect(() => {
    void refresh()
    return api.files.onTreeChanged(() => {
      void refresh()
    })
  }, [api, refresh])
  const { tasks, sources } = useMemo(() => {
    const tasks: CalendarTask[] = [],
      sources = new Map<string, SourceRow>()
    const canonicalTaskIds = new Set(
      sheets.flatMap((sheet) =>
        sheet.read.document.tabs
          .filter((tab) => tab.role === 'tasks')
          .flatMap((tab) => tab.rows.map((row) => row.id))
      )
    )
    for (const sheet of sheets)
      for (const tab of sheet.read.document.tabs) {
        if (!['tasks', 'events', 'table'].includes(tab.role)) continue
        const mapping = Object.fromEntries(
          ['title', 'date', 'endDate', 'time', 'endTime', 'projectId', 'status', 'tags'].map(
            (key) => [
              key,
              config.fieldMapping[`${sheet.read.document.id}:${tab.id}:${key}`] ??
                tab.columns.find(
                  (column) => column.key === key || (key === 'title' && column.key === 'name')
                )?.id ??
                ''
            ]
          )
        )
        for (const row of tab.rows) {
          const record = sheetRowRecord(tab, row)
          if (
            tab.role === 'events' &&
            typeof record.taskId === 'string' &&
            canonicalTaskIds.has(record.taskId)
          )
            continue
          const mapped = (key: string): unknown => row.cells[mapping[key]]?.value
          const id = tab.role === 'tasks' ? row.id : `sheet-row:${sheet.read.document.id}:${row.id}`
          const title = String(mapped('title') ?? record.title ?? 'Untitled')
          if (!title.toLowerCase().includes(config.searchQuery.toLowerCase())) continue
          if (
            config.states.length &&
            !config.states.includes(String(mapped('status') ?? record.status ?? 'pending'))
          )
            continue
          const tags = Array.isArray(mapped('tags')) ? (mapped('tags') as string[]) : []
          if (config.tags.length && !config.tags.every((tag) => tags.includes(tag))) continue
          let date = typeof mapped('date') === 'string' ? (mapped('date') as string) : undefined
          let endDate =
            typeof mapped('endDate') === 'string' ? (mapped('endDate') as string) : undefined
          let time = typeof mapped('time') === 'string' ? (mapped('time') as string) : undefined
          let endTime =
            typeof mapped('endTime') === 'string' ? (mapped('endTime') as string) : undefined
          if (tab.role === 'events' && typeof record.start === 'string') {
            const zoned = (instant: string): { date: string; time: string } => {
              const parts = new Intl.DateTimeFormat('en-CA', {
                timeZone: typeof record.timezone === 'string' ? record.timezone : undefined,
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
                hourCycle: 'h23'
              }).formatToParts(new Date(instant))
              const part = (type: string): string =>
                parts.find((part) => part.type === type)?.value ?? ''
              return {
                date: `${part('year')}-${part('month')}-${part('day')}`,
                time: `${part('hour')}:${part('minute')}`
              }
            }
            if (record.allDay) {
              date = record.start.slice(0, 10)
              if (typeof record.end === 'string')
                endDate = new Date(Date.parse(`${record.end.slice(0, 10)}T00:00:00Z`) - 86400000)
                  .toISOString()
                  .slice(0, 10)
            } else {
              const start = zoned(record.start)
              date = start.date
              time = start.time
              if (typeof record.end === 'string') {
                const end = zoned(record.end)
                endDate = end.date
                endTime = end.time
              }
            }
          }
          const task: CalendarTask = {
            ...record,
            id,
            title,
            date,
            endDate,
            time,
            endTime,
            projectId:
              typeof mapped('projectId') === 'string' ? (mapped('projectId') as string) : undefined,
            tags,
            completed: record.completed === true,
            status: (mapped('status') ?? record.status ?? 'pending') as CalendarTask['status'],
            priority: (record.priority ?? 'medium') as CalendarTask['priority'],
            reminders: Array.isArray(record.reminders)
              ? (record.reminders as CalendarTask['reminders'])
              : [],
            createdAt: String(record.createdAt ?? record.updatedAt ?? new Date().toISOString())
          }
          tasks.push(task)
          sources.set(id, {
            path: sheet.path,
            read: sheet.read,
            tab,
            rowId: row.id,
            mapping,
            readOnly: record.source === 'google' || record.access === 'read-only',
            taskRole: tab.role === 'tasks'
          })
        }
      }
    return { tasks, sources }
  }, [config, sheets])

  const update = async (id: string, patch: Partial<CalendarTask>): Promise<void> => {
    const source = sources.get(id)
    if (!source) return
    if (source.readOnly) {
      setError('This imported event is read-only. Open its source Sheet to inspect it.')
      await refresh()
      return
    }
    if (source.tab.role === 'events') {
      setError(
        'Edit event times in the source Sheet; its time zone and exclusive end are preserved there.'
      )
      setOpenSheet(source.path)
      return
    }
    try {
      const fresh = await objects.readSheet(source.path)
      const document: SheetDocument = {
        ...fresh.document,
        tabs: fresh.document.tabs.map((tab) =>
          tab.id !== source.tab.id
            ? tab
            : {
                ...tab,
                rows: tab.rows.map((row) => {
                  if (row.id !== source.rowId) return row
                  const cells = { ...row.cells }
                  for (const [key, value] of Object.entries(patch)) {
                    const column =
                      source.mapping[key] || tab.columns.find((column) => column.key === key)?.id
                    if (!column) continue
                    if (cells[column]?.formula)
                      throw new Error('Calculated fields must be edited in the source Sheet')
                    cells[column] = {
                      value: value === undefined ? null : JSON.parse(JSON.stringify(value))
                    }
                  }
                  return { ...row, cells }
                })
              }
        )
      }
      await objects.writeSheet(source.path, document, fresh.revision)
      await refresh()
      await onSaved()
    } catch (error) {
      setError(String(error))
    }
  }
  const mappingTab = sheets
    .flatMap((sheet) =>
      sheet.read.document.tabs.map((tab) => ({
        sheet,
        tab,
        id: `${sheet.read.document.id}:${tab.id}`
      }))
    )
    .find((item) => item.id === sourceMapping)
  const open = (id: string): void => {
    const source = sources.get(id)
    if (source?.taskRole) onOpenTask(id)
    else if (source) setOpenSheet(source.path)
  }
  const schedule = (id: string, value: TaskScheduleOverride): void => {
    void update(id, value as Partial<CalendarTask>)
  }
  if (openSheet)
    return (
      <SheetEditor
        api={objects}
        path={openSheet}
        vaultRoot={root}
        onBack={() => {
          setOpenSheet(null)
          void refresh()
        }}
        onSaved={onSaved}
      />
    )
  return (
    <section className="flex min-h-full flex-col gap-3" aria-label="Calendar Sheet view">
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Select value={sourceMapping} onValueChange={setSourceMapping}>
          <SelectTrigger aria-label="Map calendar source fields" className="w-56">
            <SelectValue placeholder="Map source fields" />
          </SelectTrigger>
          <SelectContent>
            {sheets.flatMap((sheet) =>
              sheet.read.document.tabs
                .filter((tab) => ['tasks', 'table'].includes(tab.role))
                .map((tab) => (
                  <SelectItem
                    key={`${sheet.read.document.id}:${tab.id}`}
                    value={`${sheet.read.document.id}:${tab.id}`}
                  >
                    {sheet.read.document.title} / {tab.name}
                  </SelectItem>
                ))
            )}
          </SelectContent>
        </Select>
        {mappingTab
          ? ['title', 'date', 'endDate', 'time', 'endTime'].map((key) => (
              <Select
                key={key}
                value={
                  config.fieldMapping[`${sourceMapping}:${key}`] ??
                  mappingTab.tab.columns.find((column) => column.key === key)?.id ??
                  '__none'
                }
                onValueChange={(value) =>
                  onConfigChange({
                    ...config,
                    fieldMapping: {
                      ...config.fieldMapping,
                      [`${sourceMapping}:${key}`]: value === '__none' ? '' : value
                    }
                  })
                }
              >
                <SelectTrigger aria-label={`Calendar ${key} field`} className="w-40">
                  <SelectValue placeholder={key} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none">{key}: unmapped</SelectItem>
                  {mappingTab.tab.columns.map((column) => (
                    <SelectItem key={column.id} value={column.id}>
                      {key}: {column.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ))
          : null}
        <Input
          type="date"
          value={selectedDate}
          onChange={(event) => {
            if (event.target.value) onSelectDate(event.target.value)
          }}
          aria-label="Calendar date"
          className="w-44"
        />
      </div>
      {mode === 'week' ? (
        <CalendarWeekView
          selectedDate={selectedDate}
          tasks={tasks}
          projects={projects}
          weeklyHourHeightPx={hourHeight}
          onWeeklyHourHeightChange={setHourHeight}
          onSelectDate={onSelectDate}
          onOpenTask={open}
          onUpdateTask={(id, patch) => {
            void update(id, patch)
          }}
          onRescheduleTask={(id, date) => {
            void update(id, { date })
          }}
          onUpdateTaskSchedule={schedule}
        />
      ) : mode === 'day' ? (
        <CalendarDayView
          selectedDate={selectedDate}
          tasks={tasks.filter(
            (task) => task.date === selectedDate || (!task.date && task.endDate === selectedDate)
          )}
          onSelectDate={onSelectDate}
          onOpenTask={open}
          onRescheduleTask={(id, date) => {
            void update(id, { date })
          }}
          onUpdateTask={(id, patch) => {
            void update(id, patch)
          }}
        />
      ) : (
        <CalendarMonthView
          selectedDate={selectedDate}
          tasks={tasks}
          projects={projects}
          onSelectDate={onSelectDate}
          onOpenTask={open}
          onRescheduleTask={(id, date) => {
            void update(id, { date })
          }}
          onUpdateTask={(id, patch) => {
            void update(id, patch)
          }}
        />
      )}
    </section>
  )
}
