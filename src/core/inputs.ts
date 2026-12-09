import { z } from 'zod'
import { isDateOnly, isLocalTime } from '../shared/timeSemantics'
import { TASK_STATUS_VALUES, CALENDAR_TASK_TYPE_VALUES } from '../shared/types'

const dateOnly = z.string().refine(isDateOnly, 'Expected a date as YYYY-MM-DD')
const localTime = z.string().refine(isLocalTime, 'Expected a time as HH:mm')
const text = (max: number): z.ZodString => z.string().trim().max(max)
const nonEmpty = (max: number): z.ZodString => z.string().trim().min(1, 'Required').max(max)

const priority = z.enum(['low', 'medium', 'high'])
const status = z.enum(TASK_STATUS_VALUES as [string, ...string[]])
const taskType = z.enum(CALENDAR_TASK_TYPE_VALUES)
const projectState = z.enum(['active', 'archived'])
const updateStatus = z.enum(['on-track', 'at-risk', 'off-track'])

const reminder = z.object({
  id: z.string().min(1).optional(),
  type: z.enum(['minutes', 'hours', 'days']),
  value: z.number().int().min(0).max(100_000),
  enabled: z.boolean().default(true)
})

const recurrence = z.object({
  rrule: nonEmpty(500),
  horizon: z.number().int().optional(),
  timezone: z.string().optional()
})

const resourceLabel = z.object({ key: z.string(), value: z.string() })

/** Strict: a misspelled field from an agent fails loudly instead of being ignored. */
const strict = <T extends z.ZodRawShape>(shape: T): z.ZodObject<T, z.core.$strict> =>
  z.object(shape).strict()

export const operationSchemas = {
  'project.create': strict({
    name: text(200).optional(),
    description: z.string().max(100_000).optional(),
    icon: z.unknown().optional(),
    startDate: dateOnly.optional(),
    endDate: dateOnly.optional(),
    tags: z.array(z.string()).max(50).optional(),
    resourceIds: z.array(z.string()).optional(),
    timeBudgetMinutes: z.number().min(0).optional()
  }),
  'project.update': strict({
    projectId: nonEmpty(200),
    name: nonEmpty(200).optional(),
    description: z.string().max(100_000).optional(),
    icon: z.unknown().optional(),
    startDate: dateOnly.nullable().optional(),
    endDate: dateOnly.nullable().optional(),
    tags: z.array(z.string()).max(50).optional(),
    timeBudgetMinutes: z.number().min(0).nullable().optional()
  }),
  'project.archive': strict({ projectId: nonEmpty(200), state: projectState.optional() }),
  'project.delete': strict({
    projectId: nonEmpty(200),
    linkedTasks: z.enum(['delete', 'unassign'])
  }),

  'milestone.create': strict({
    projectId: nonEmpty(200),
    title: nonEmpty(300),
    endDate: dateOnly.optional()
  }),
  'milestone.update': strict({
    projectId: nonEmpty(200),
    milestoneId: nonEmpty(200),
    title: nonEmpty(300),
    endDate: dateOnly.nullable().optional()
  }),
  'milestone.delete': strict({ projectId: nonEmpty(200), milestoneId: nonEmpty(200) }),
  'milestone.reorder': strict({ projectId: nonEmpty(200), milestoneIds: z.array(z.string()) }),

  'update.create': strict({
    projectId: nonEmpty(200),
    markdown: z.string().max(200_000),
    status: updateStatus
  }),
  'update.update': strict({
    projectId: nonEmpty(200),
    updateId: nonEmpty(200),
    markdown: z.string().max(200_000),
    status: updateStatus
  }),
  'update.delete': strict({ projectId: nonEmpty(200), updateId: nonEmpty(200) }),

  'task.create': strict({
    title: nonEmpty(200),
    description: z.string().max(100_000).optional(),
    projectId: nonEmpty(200).optional(),
    milestoneId: nonEmpty(200).optional(),
    tags: z.array(z.string()).max(50).optional(),
    date: dateOnly.optional(),
    endDate: dateOnly.optional(),
    time: localTime.optional(),
    endTime: localTime.optional(),
    priority: priority.optional(),
    status: status.optional(),
    taskType: taskType.optional(),
    reminders: z.array(reminder).max(20).optional(),
    dependencyIds: z.array(z.string()).optional(),
    parentTaskId: nonEmpty(200).optional(),
    estimateMinutes: z.number().min(0).optional(),
    recurrence: recurrence.optional()
  }),
  'task.update': strict({
    taskId: nonEmpty(200),
    title: nonEmpty(200).optional(),
    description: z.string().max(100_000).nullable().optional(),
    projectId: nonEmpty(200).nullable().optional(),
    milestoneId: nonEmpty(200).nullable().optional(),
    tags: z.array(z.string()).max(50).optional(),
    date: dateOnly.nullable().optional(),
    endDate: dateOnly.nullable().optional(),
    time: localTime.nullable().optional(),
    endTime: localTime.nullable().optional(),
    priority: priority.optional(),
    taskType: taskType.optional(),
    status: status.optional(),
    reminders: z.array(reminder).max(20).optional(),
    estimateMinutes: z.number().min(0).nullable().optional(),
    dependencyIds: z.array(z.string()).optional(),
    parentTaskId: nonEmpty(200).nullable().optional()
  }),
  'task.delete': strict({ taskId: nonEmpty(200) }),
  'task.duplicate': strict({
    taskId: nonEmpty(200),
    schedule: z
      .object({
        date: dateOnly.nullable().optional(),
        endDate: dateOnly.nullable().optional(),
        time: localTime.nullable().optional(),
        endTime: localTime.nullable().optional()
      })
      .optional()
  }),
  'task.recurrence': strict({ taskId: nonEmpty(200), recurrence: recurrence.nullable() }),

  'resource.create': strict({
    canonicalUri: nonEmpty(4000),
    title: text(300).optional(),
    kind: z.string().optional(),
    mimeType: z.string().optional(),
    labels: z.array(resourceLabel).max(50).optional(),
    projectIds: z.array(z.string()).optional()
  }),
  'resource.update': strict({
    resourceId: nonEmpty(200),
    title: nonEmpty(300).optional(),
    canonicalUri: nonEmpty(4000).optional(),
    labels: z.array(resourceLabel).max(50).optional(),
    projectIds: z.array(z.string()).optional()
  }),
  'resource.delete': strict({ resourceId: nonEmpty(200) }),
  'resource.link': strict({ resourceId: nonEmpty(200), projectIds: z.array(z.string()) }),
  'resource.relate': strict({
    type: z.string(),
    fromId: nonEmpty(200),
    fromKind: z.string().optional(),
    toId: nonEmpty(200),
    toKind: z.string().optional(),
    confidence: z.enum(['suggested', 'confirmed']).optional(),
    createdBy: z.enum(['user', 'agent', 'system']).optional(),
    note: text(1000).optional()
  }),

  'view.create': strict({
    name: nonEmpty(100),
    kind: z.enum(['table', 'board', 'calendar']),
    config: z.record(z.string(), z.unknown()).default({})
  }),
  'view.update': strict({
    viewId: nonEmpty(200),
    name: nonEmpty(100).optional(),
    config: z.record(z.string(), z.unknown()).optional()
  }),
  'view.delete': strict({ viewId: nonEmpty(200) }),

  'folder.add': strict({ path: nonEmpty(4000), name: nonEmpty(200).optional() }),
  'folder.rename': strict({ folderId: nonEmpty(200), name: nonEmpty(200) }),
  'folder.relocate': strict({ folderId: nonEmpty(200), path: nonEmpty(4000) }),
  'folder.remove': strict({ folderId: nonEmpty(200) }),
  'folder.reorder': strict({ folderIds: z.array(z.string()) })
} as const

export type OperationName = keyof typeof operationSchemas
export type OperationInput<N extends OperationName> = z.infer<(typeof operationSchemas)[N]>

export const OPERATION_NAMES = Object.keys(operationSchemas) as OperationName[]

/** Names used before the redesign keep working for MCP clients and saved scripts. */
const OPERATION_ALIASES: Record<string, OperationName> = {
  'project.task.create': 'task.create',
  'project.task.update': 'task.update',
  'project.task.delete': 'task.delete',
  'project.milestone.create': 'milestone.create',
  'project.milestone.update': 'milestone.update',
  'project.milestone.delete': 'milestone.delete',
  'project.update.create': 'update.create',
  'project.update.update': 'update.update',
  'project.update.delete': 'update.delete'
}

/** Every name an MCP client may send, canonical and pre-redesign. */
export const OPERATION_NAMES_WITH_ALIASES = [
  ...OPERATION_NAMES,
  ...Object.keys(OPERATION_ALIASES)
] as [string, ...string[]]

export function resolveOperationName(name: string): OperationName | undefined {
  if (name in operationSchemas) return name as OperationName
  return OPERATION_ALIASES[name]
}
