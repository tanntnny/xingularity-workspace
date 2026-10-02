import type { CSSProperties, ReactElement } from 'react'
import type { TaskStatus } from '../../../shared/types'
import {
  Ban,
  CircleCheck,
  CircleDashed,
  CircleDashedMinus,
  CircleHalf2,
  CircleX,
  type FilledIcon
} from '@xingular/ui/ui/icons'
import { TASK_STATUS_META, getTaskStatus, type TaskStatusVisual } from '../lib/taskStatus'
import { cn } from '@xingular/ui/lib/utils'

function getNormalizedIconStyle(size: number, color: string): CSSProperties {
  return {
    color,
    display: 'block',
    flex: '0 0 auto',
    height: size,
    maxHeight: size,
    maxWidth: size,
    minHeight: size,
    minWidth: size,
    width: size
  }
}

const STATUS_ICONS: Record<TaskStatusVisual, FilledIcon> = {
  'pending-dash': CircleDashed,
  'backlog-dashed-minus': CircleDashedMinus,
  'progress-half': CircleHalf2,
  'blocked-cancel': Ban,
  'canceled-dashed-x': CircleX,
  'completed-check': CircleCheck
}

export function TaskStatusIcon({
  status,
  completed,
  size = 18,
  className = ''
}: {
  status?: TaskStatus
  completed?: boolean
  size?: number
  className?: string
}): ReactElement {
  const resolved = getTaskStatus(status, completed)
  const meta = TASK_STATUS_META[resolved]
  const Icon = STATUS_ICONS[meta.visual]

  return (
    <Icon
      aria-hidden="true"
      className={cn('shrink-0', meta.className, className)}
      data-status={resolved}
      focusable="false"
      size={size}
      style={getNormalizedIconStyle(size, meta.iconColorToken)}
    />
  )
}
