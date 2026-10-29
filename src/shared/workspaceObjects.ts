import { z } from 'zod'
import type { ProjectIconInput, ProjectIconStyle } from './types'

export const WORKSPACE_FORMAT_VERSION = 2 as const
export const SHEET_EXTENSION = '.sheet.json'
export const WORKSPACE_CONTENT_ROOT = 'workspace'
export const PROJECT_DOCUMENT_NAME = 'project.md'

export type SheetRole =
  | 'table'
  | 'tasks'
  | 'milestones'
  | 'events'
  | 'calendar-links'
  | 'resources'
  | 'relations'
  | 'subscriptions'
export type SheetColumnType =
  | 'text'
  | 'number'
  | 'checkbox'
  | 'date'
  | 'time'
  | 'select'
  | 'tags'
  | 'reference'
  | 'json'
export type CellValue =
  | string
  | number
  | boolean
  | null
  | CellValue[]
  | { [key: string]: CellValue }

export interface SheetColumn {
  id: string
  key: string
  name: string
  type: SheetColumnType
  required?: boolean
  options?: string[]
}

export interface SheetCell {
  value?: CellValue
  formula?: string
}

export interface SheetRow {
  id: string
  cells: Record<string, SheetCell>
}

export interface SheetTab {
  id: string
  name: string
  role: SheetRole
  columns: SheetColumn[]
  rows: SheetRow[]
}

export interface SheetDocument {
  kind: 'sheet'
  version: 1
  id: string
  title: string
  tabs: SheetTab[]
  updatedAt: string
}

export interface WorkspaceObject {
  id: string
  path: string
  name: string
  kind: 'doc' | 'sheet' | 'drawing' | 'folder' | 'project'
  updatedAt: string
  projectId?: string
  projectIcon?: ProjectIconStyle
  role?: string
}

export interface SheetReadResult {
  document: SheetDocument
  revision: string
}

export interface WorkspaceMigrationReport {
  version: 1
  source: string
  destination: string
  sourceFingerprint: string
  status: 'preview' | 'running' | 'ready' | 'failed'
  counts: Record<string, number>
  errors: string[]
  warnings: string[]
  pathMap: Record<string, string>
  completedAt?: string
}

export interface WorkspaceObjectsApi {
  list: () => Promise<WorkspaceObject[]>
  readSheet: (path: string) => Promise<SheetReadResult>
  writeSheet: (
    path: string,
    document: SheetDocument,
    revision: string | null
  ) => Promise<SheetReadResult>
  createSheet: (path: string, title: string) => Promise<SheetReadResult>
  calculate: (
    document: SheetDocument
  ) => Promise<Record<string, Record<string, Record<string, CellValue>>>>
  previewMigration: (destination: string) => Promise<WorkspaceMigrationReport>
  migrateCopy: (destination: string, fingerprint: string) => Promise<WorkspaceMigrationReport>
  listTemplates: () => Promise<Array<{ id: string; name: string }>>
  saveTemplate: (projectId: string, name: string) => Promise<{ id: string; name: string }>
  createFromTemplate: (
    templateId: string,
    name: string,
    parent?: string,
    icon?: ProjectIconInput
  ) => Promise<{ projectId: string; folderPath: string }>
}

const idSchema = z.string().min(1).max(200)
const cellValueSchema: z.ZodType<CellValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number().finite(),
    z.boolean(),
    z.null(),
    z.array(cellValueSchema),
    z.record(z.string(), cellValueSchema)
  ])
)
export const sheetDocumentSchema = z
  .object({
    kind: z.literal('sheet'),
    version: z.literal(1),
    id: idSchema,
    title: z.string().min(1).max(300),
    updatedAt: z.string(),
    tabs: z
      .array(
        z.object({
          id: idSchema,
          name: z.string().min(1).max(160),
          role: z.enum([
            'table',
            'tasks',
            'milestones',
            'events',
            'calendar-links',
            'resources',
            'relations',
            'subscriptions'
          ]),
          columns: z
            .array(
              z.object({
                id: idSchema,
                key: idSchema,
                name: z.string().min(1).max(160),
                type: z.enum([
                  'text',
                  'number',
                  'checkbox',
                  'date',
                  'time',
                  'select',
                  'tags',
                  'reference',
                  'json'
                ]),
                required: z.boolean().optional(),
                options: z.array(z.string()).optional()
              })
            )
            .max(1000),
          rows: z
            .array(
              z.object({
                id: idSchema,
                cells: z.record(
                  z.string(),
                  z.object({
                    value: cellValueSchema.optional(),
                    formula: z
                      .string()
                      .regex(/^=\s*\S[\s\S]*$/)
                      .max(10000)
                      .optional()
                  })
                )
              })
            )
            .max(100000)
        })
      )
      .min(1)
      .max(100)
  })
  .superRefine((document, context) => {
    const check = (ids: string[], label: string): void => {
      if (new Set(ids).size !== ids.length)
        context.addIssue({ code: 'custom', message: `Duplicate ${label} identity` })
    }
    check(
      document.tabs.map((tab) => tab.id),
      'tab'
    )
    check(
      document.tabs.flatMap((tab) => tab.rows.map((row) => row.id)),
      'row'
    )
    for (const tab of document.tabs) {
      check(
        tab.columns.map((column) => column.id),
        'column'
      )
      check(
        tab.columns.map((column) => column.key),
        'column key'
      )
      check(
        tab.rows.map((row) => row.id),
        'row'
      )
      const columns = new Map(tab.columns.map((column) => [column.id, column]))
      for (const row of tab.rows) {
        for (const [columnId, cell] of Object.entries(row.cells)) {
          const column = columns.get(columnId)
          if (!column) {
            context.addIssue({ code: 'custom', message: `Unknown column ${columnId}` })
            continue
          }
          if (cell.formula) continue
          const value = cell.value
          if (value === undefined || value === null || value === '') continue
          const valid =
            column.type === 'json' ||
            (column.type === 'number'
              ? typeof value === 'number'
              : column.type === 'checkbox'
                ? typeof value === 'boolean'
                : column.type === 'tags'
                  ? Array.isArray(value) && value.every((tag) => typeof tag === 'string')
                  : typeof value === 'string')
          if (!valid)
            context.addIssue({
              code: 'custom',
              message: `Invalid ${column.type} in ${row.id}.${column.key}`
            })
          if (
            column.type === 'date' &&
            typeof value === 'string' &&
            !z.iso.date().safeParse(value).success
          )
            context.addIssue({ code: 'custom', message: `Invalid date in ${column.key}` })
          if (
            column.type === 'time' &&
            typeof value === 'string' &&
            !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)
          )
            context.addIssue({ code: 'custom', message: `Invalid time in ${column.key}` })
          if (
            column.options?.length &&
            typeof value === 'string' &&
            !column.options.includes(value)
          )
            context.addIssue({ code: 'custom', message: `Invalid option in ${column.key}` })
        }
        for (const column of tab.columns) {
          if (
            column.required &&
            !row.cells[column.id]?.formula &&
            (row.cells[column.id]?.value === undefined ||
              row.cells[column.id]?.value === null ||
              row.cells[column.id]?.value === '')
          )
            context.addIssue({
              code: 'custom',
              message: `${column.name} is required in row ${row.id}`
            })
        }
      }
    }
  })

export function isSheetPath(value: string): boolean {
  return value.toLowerCase().endsWith(SHEET_EXTENSION)
}

export function sheetRowRecord(
  tab: SheetTab,
  row: SheetRow,
  calculated?: Record<string, CellValue>
): Record<string, unknown> {
  return {
    ...Object.fromEntries(
      tab.columns.flatMap((column) => {
        const cell = row.cells[column.id]
        if (cell?.formula) return calculated ? [[column.key, calculated[column.id] ?? null]] : []
        return cell && !cell.formula && cell.value !== undefined && cell.value !== null
          ? [[column.key, cell.value]]
          : []
      })
    ),
    id: row.id
  }
}

const COLUMN_TYPES: Record<string, SheetColumnType> = {
  title: 'text',
  name: 'text',
  description: 'text',
  status: 'select',
  state: 'select',
  priority: 'select',
  projectId: 'reference',
  milestoneId: 'reference',
  parentTaskId: 'reference',
  taskId: 'reference',
  eventId: 'reference',
  date: 'date',
  endDate: 'date',
  startDate: 'date',
  time: 'time',
  endTime: 'time',
  completed: 'checkbox',
  tags: 'tags',
  projectIds: 'tags',
  dependencyIds: 'tags',
  estimateMinutes: 'number',
  amount: 'number',
  normalizedMonthlyAmount: 'number'
}

const ROLE_KEYS: Partial<Record<SheetRole, string[]>> = {
  tasks: [
    'title',
    'description',
    'status',
    'completed',
    'priority',
    'projectId',
    'milestoneId',
    'date',
    'endDate',
    'time',
    'endTime',
    'tags',
    'reminders',
    'recurrence',
    'dependencyIds',
    'parentTaskId',
    'estimateMinutes',
    'createdAt',
    'updatedAt'
  ],
  milestones: ['title', 'endDate', 'createdAt', 'updatedAt'],
  events: [
    'title',
    'description',
    'allDay',
    'start',
    'end',
    'timezone',
    'recurrence',
    'source',
    'access',
    'projectId',
    'taskId',
    'updatedAt'
  ],
  resources: [
    'title',
    'canonicalUri',
    'provider',
    'kind',
    'state',
    'access',
    'projectIds',
    'labels',
    'metadata',
    'createdAt',
    'updatedAt'
  ],
  subscriptions: [
    'name',
    'provider',
    'category',
    'amount',
    'currency',
    'billingCycle',
    'nextRenewalAt',
    'status',
    'tags',
    'createdAt',
    'updatedAt'
  ]
}
const JSON_KEYS = new Set([
  'reminders',
  'recurrence',
  'labels',
  'metadata',
  'attendees',
  'organizer',
  'fieldOwnership',
  'payments'
])

export function recordsToSheetTab<T extends { id: string }>(
  role: SheetRole,
  records: readonly T[],
  previous?: SheetTab
): SheetTab {
  const raw = records as ReadonlyArray<Record<string, unknown> & { id: string }>
  const keys = [
    ...new Set([
      ...(previous?.columns.map((column) => column.key) ?? ROLE_KEYS[role] ?? []),
      ...raw.flatMap((record) => Object.keys(record).filter((key) => key !== 'id'))
    ])
  ]
  const columns = keys.map(
    (key): SheetColumn =>
      previous?.columns.find((column) => column.key === key) ?? {
        id: `field:${key}`,
        key,
        name: key
          .replace(/([a-z])([A-Z])/g, '$1 $2')
          .replace(/^./, (letter) => letter.toUpperCase()),
        type:
          COLUMN_TYPES[key] ??
          (JSON_KEYS.has(key) ||
          raw.some((record) => record[key] !== null && typeof record[key] === 'object')
            ? 'json'
            : key === 'allDay' || raw.some((record) => typeof record[key] === 'boolean')
              ? 'checkbox'
              : raw.some((record) => typeof record[key] === 'number')
                ? 'number'
                : 'text'),
        ...(['title', 'name'].includes(key) ? { required: true } : {})
      }
  )
  const previousRows = new Map(previous?.rows.map((row) => [row.id, row]) ?? [])
  return {
    id: previous?.id ?? `tab:${role}`,
    name: previous?.name ?? role,
    role,
    columns,
    rows: raw.map((record) => ({
      id: record.id,
      cells: Object.fromEntries(
        columns.flatMap((column) => {
          const value = record[column.key]
          const oldCell = previousRows.get(record.id)?.cells[column.id]
          return oldCell?.formula
            ? [[column.id, oldCell]]
            : value === undefined
              ? []
              : [[column.id, { value: JSON.parse(JSON.stringify(value)) as CellValue }]]
        })
      )
    }))
  }
}

export function createSheetDocument(id: string, title: string, tabs?: SheetTab[]): SheetDocument {
  return {
    kind: 'sheet',
    version: 1,
    id,
    title,
    tabs: tabs ?? [
      {
        id: 'tab:table',
        name: 'Sheet 1',
        role: 'table',
        columns: [
          { id: 'field:name', key: 'name', name: 'Name', type: 'text' },
          { id: 'field:value', key: 'value', name: 'Value', type: 'number' }
        ],
        rows: []
      }
    ],
    updatedAt: new Date().toISOString()
  }
}
