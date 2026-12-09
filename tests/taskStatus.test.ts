import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { TaskStatus } from '../src/shared/types'
import { TaskStatusIcon } from '../src/renderer/src/components/TaskStatusIcon'
import { getTaskStatus, TASK_STATUS_META } from '../src/renderer/src/lib/taskStatus'

const statuses: TaskStatus[] = [
  'pending',
  'backlog',
  'in-progress',
  'blocked',
  'canceled',
  'completed'
]

function renderStatusIcon(status?: TaskStatus, completed?: boolean): string {
  return renderToStaticMarkup(createElement(TaskStatusIcon, { status, completed }))
}

describe('task status metadata', () => {
  it('defines visual metadata for every task status', () => {
    expect(Object.keys(TASK_STATUS_META)).toEqual(statuses)
    expect(TASK_STATUS_META.backlog.label).toBe('Backlog')
    expect(TASK_STATUS_META.backlog.tone).toBe('warning')
    expect(TASK_STATUS_META.blocked).toMatchObject({
      tone: 'warning',
      visual: 'blocked-cancel',
      iconColorToken: 'var(--status-chip-task-status-blocked-icon)'
    })
    expect(TASK_STATUS_META.canceled).toMatchObject({
      label: 'Canceled',
      tone: 'danger',
      visual: 'canceled-dashed-x',
      iconColorToken: 'var(--status-chip-task-status-canceled-icon)'
    })
  })

  it('preserves legacy completed fallback behavior', () => {
    expect(getTaskStatus(undefined, false)).toBe('pending')
    expect(getTaskStatus(undefined, true)).toBe('completed')
    expect(getTaskStatus('backlog', true)).toBe('backlog')
  })

  it('renders every status as a decorative SVG', () => {
    for (const status of statuses) {
      const markup = renderStatusIcon(status)

      expect(markup).toContain(`data-status="${status}"`)
      expect(markup).toContain('aria-hidden="true"')
      expect(markup).toContain('viewBox="0 0 24 24"')
      expect(markup).toContain('height:18px')
      expect(markup).toContain('width:18px')
      expect(markup).toContain('max-height:18px')
      expect(markup).toContain('max-width:18px')
      expect(markup).toContain('min-height:18px')
      expect(markup).toContain('min-width:18px')
      expect(markup).toContain(`color:var(--status-chip-task-status-${status}-icon)`)
    }
  })

  it('uses a distinct icon for each status', () => {
    const iconClasses = statuses.map((status) => {
      const markup = renderStatusIcon(status)
      return markup.match(/solar-[a-z0-9-]+/g)?.join(' ') ?? ''
    })

    expect(iconClasses.every((classes) => classes.length > 0)).toBe(true)
    expect(new Set(iconClasses).size).toBe(statuses.length)
    expect(renderStatusIcon('completed')).toContain('solar-check-circle-outline')
  })

  it('uses the completed visual for the legacy completed fallback', () => {
    expect(renderStatusIcon(undefined, true)).toContain('data-status="completed"')
  })
})
