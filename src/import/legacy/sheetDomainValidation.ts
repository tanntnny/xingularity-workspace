import { z } from 'zod'
import type { CalendarTask, Project } from '../../shared/types'
import { TASK_STATUS_VALUES } from '../../shared/types'
import { normalizeCalendarEvent } from '../../shared/calendarDomain'
import { validateTaskRelationships } from '../../shared/projectPlanning'
import {
  sheetDocumentSchema,
  sheetRowRecord,
  type SheetDocument
} from '../../shared/workspaceObjects'
import type { SheetCalculation } from './sheetCalculation'

const taskSchema = z
  .object({
    id: z.string().min(1),
    title: z.string().trim().min(1),
    createdAt: z.string().min(1),
    tags: z.array(z.string()),
    reminders: z.array(
      z.object({
        id: z.string(),
        type: z.enum(['minutes', 'hours', 'days']),
        value: z.number().nonnegative(),
        enabled: z.boolean()
      })
    ),
    priority: z.enum(['low', 'medium', 'high']),
    status: z.enum(TASK_STATUS_VALUES as [string, ...string[]]).optional(),
    completed: z.boolean(),
    projectId: z.string().optional(),
    milestoneId: z.string().optional(),
    dependencyIds: z.array(z.string()).optional(),
    parentTaskId: z.string().optional()
  })
  .passthrough()

export function validateSheetDomains(
  document: SheetDocument,
  calculated: SheetCalculation,
  projects: Project[],
  allOtherTasks: CalendarTask[]
): void {
  const connectedTabs = document.tabs.filter((tab) => tab.role !== 'table')
  if (connectedTabs.length)
    sheetDocumentSchema.parse({
      ...document,
      tabs: connectedTabs.map((tab) => ({
        ...tab,
        rows: tab.rows.map((row) => ({
          ...row,
          cells: Object.fromEntries(
            Object.entries(row.cells).map(([columnId, cell]) => [
              columnId,
              cell.formula ? { value: calculated[tab.id]?.[row.id]?.[columnId] ?? null } : cell
            ])
          )
        }))
      }))
    })
  const nextTasks: CalendarTask[] = []
  for (const tab of document.tabs)
    for (const row of tab.rows) {
      const record = sheetRowRecord(tab, row, calculated[tab.id]?.[row.id])
      for (const column of tab.columns)
        if (row.cells[column.id]?.formula) {
          const value = calculated[tab.id]?.[row.id]?.[column.id]
          if (
            column.required &&
            (value === undefined || value === null || String(value).startsWith('#'))
          )
            throw new Error(`Calculated field ${column.name} has an error`)
          record[column.key] = value
        }
      if (tab.role === 'tasks') nextTasks.push(taskSchema.parse(record) as CalendarTask)
      if (tab.role === 'events')
        normalizeCalendarEvent(record as unknown as Parameters<typeof normalizeCalendarEvent>[0])
      if (tab.role === 'milestones' && (!record.title || !record.createdAt || !record.updatedAt))
        throw new Error('Milestones require a title and creation/update timestamps')
      if (
        tab.role === 'resources' &&
        (!record.title || !record.canonicalUri || !record.provider || !record.kind)
      )
        throw new Error('Resources require a title, source URI, provider, and kind')
      if (
        tab.role === 'subscriptions' &&
        (!record.name ||
          typeof record.amount !== 'number' ||
          !record.currency ||
          !record.billingCycle ||
          !record.status)
      )
        throw new Error('Subscriptions require a name, amount, currency, billing cycle, and status')
    }
  const ids = new Set(nextTasks.map((task) => task.id))
  const allTasks = [...allOtherTasks.filter((task) => !ids.has(task.id)), ...nextTasks]
  for (const task of nextTasks) {
    if (task.projectId && !projects.some((project) => project.id === task.projectId))
      throw new Error(`Project not found: ${task.projectId}`)
    if (
      task.milestoneId &&
      !projects
        .find((project) => project.id === task.projectId)
        ?.milestones?.some((milestone) => milestone.id === task.milestoneId)
    )
      throw new Error(`Milestone not found: ${task.milestoneId}`)
  }
  const relationshipErrors = document.tabs.some((tab) => tab.role === 'tasks')
    ? validateTaskRelationships(allTasks)
    : []
  if (relationshipErrors.length) throw new Error(relationshipErrors.join('; '))
}
