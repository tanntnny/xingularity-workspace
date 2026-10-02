import * as React from 'react'
import { parseISO } from 'date-fns'

import { parseCalendarDateInput, formatCalendarDateValue } from '../../lib/calendarDateTimeInput'
import { toIsoDate } from '../../lib/calendarDate'
import { cn } from '@xingular/ui/lib/utils'
import { Button } from '@xingular/ui/ui/button'
import { Calendar } from './calendar'
import { CalendarCheck, CalendarOff } from '@xingular/ui/ui/icons'
import { Input } from '@xingular/ui/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@xingular/ui/ui/popover'
import { StatusChip } from '@xingular/ui/ui/status-chip'
import { WorkspaceTextFade } from '@xingular/ui/ui/workspace-text-fade'

export type CalendarDateEditTriggerStyle = 'button' | 'status-chip'

export interface CalendarDateEditPopoverProps extends Omit<
  React.ComponentProps<typeof Button>,
  'asChild' | 'children' | 'onChange' | 'value'
> {
  'data-testid'?: string
  label: string
  value?: string
  onValueChange: (value: string | undefined) => void
  range?: { start?: string; end?: string }
  placeholder?: string
  displayValue?: React.ReactNode
  showIcon?: boolean
  triggerStyle?: CalendarDateEditTriggerStyle
}

export const CalendarDateEditPopover = React.forwardRef<
  HTMLButtonElement,
  CalendarDateEditPopoverProps
>(
  (
    {
      label,
      value,
      onValueChange,
      range,
      placeholder = 'Set date',
      displayValue,
      showIcon = true,
      triggerStyle = 'button',
      className,
      variant = 'outline',
      size = 'sm',
      shape,
      'aria-label': ariaLabel,
      ...props
    },
    ref
  ) => {
    const [open, setOpen] = React.useState(false)
    const [draft, setDraft] = React.useState(value ?? '')
    const [error, setError] = React.useState<string>()
    const inputRef = React.useRef<HTMLInputElement>(null)
    const errorId = React.useId()

    const selectedDate = React.useMemo(() => {
      const result = parseCalendarDateInput(draft)
      return result.status === 'valid' ? parseISO(result.value) : undefined
    }, [draft])

    const rangeDates = range ? parseCalendarDateRange(range) : undefined
    const rangeStart = rangeDates?.start
    const rangeEnd = rangeDates?.end
    const rangeModifiers = rangeStart
      ? {
          taskRangeStart: rangeStart,
          taskRangeEnd: rangeEnd,
          taskRangeMiddle: rangeEnd
            ? (date: Date) => date > rangeStart && date < rangeEnd
            : undefined
        }
      : undefined
    const rangeModifierClassNames = rangeStart
      ? {
          taskRangeStart: rangeEnd
            ? 'task-date-range-start !rounded-l-md !rounded-r-none bg-card-hover text-foreground'
            : 'task-date-range-start !rounded-md bg-card-hover text-foreground',
          taskRangeMiddle: 'task-date-range-middle !rounded-none bg-card-hover text-foreground',
          taskRangeEnd:
            'task-date-range-end !rounded-l-none !rounded-r-md bg-card-hover text-foreground'
        }
      : undefined

    const handleOpenChange = (nextOpen: boolean): void => {
      setOpen(nextOpen)
      if (nextOpen) {
        setDraft(value ?? '')
        setError(undefined)
      } else {
        setError(undefined)
      }
    }

    const commitDraft = (): void => {
      const result = parseCalendarDateInput(draft)
      if (result.status === 'invalid') {
        setError(result.message)
        return
      }

      onValueChange(result.status === 'empty' ? undefined : result.value)
      setError(undefined)
      setOpen(false)
    }

    const handleDateSelect = (date: Date | undefined): void => {
      if (!date) {
        return
      }

      const nextValue = toIsoDate(date)
      setDraft(nextValue)
      setError(undefined)
      onValueChange(nextValue)
      setOpen(false)
    }

    const triggerLabel = value ? (displayValue ?? formatCalendarDateValue(value)) : placeholder
    const triggerIcon = showIcon ? (
      value ? (
        <CalendarCheck aria-hidden="true" />
      ) : (
        <CalendarOff aria-hidden="true" />
      )
    ) : null

    return (
      <Popover open={open} onOpenChange={handleOpenChange}>
        <PopoverTrigger asChild>
          {triggerStyle === 'status-chip' ? (
            <StatusChip
              {...props}
              ref={ref}
              as="button"
              type="button"
              item={{
                label: triggerLabel,
                icon: triggerIcon,
                iconColorToken: 'var(--muted-foreground)'
              }}
              surface="hover-pill"
              mutedLabel
              className={cn('text-xs', className)}
              aria-label={ariaLabel ?? label}
              aria-haspopup="dialog"
              aria-expanded={open}
            />
          ) : (
            <Button
              {...props}
              ref={ref}
              type="button"
              variant={variant}
              size={size}
              shape={shape}
              className={cn(
                'max-w-full justify-start text-left text-sm font-semibold',
                !value && 'text-muted-foreground',
                className
              )}
              aria-label={ariaLabel ?? label}
              aria-haspopup="dialog"
              aria-expanded={open}
            >
              {triggerIcon}
              <WorkspaceTextFade className="min-w-0 flex-1">{triggerLabel}</WorkspaceTextFade>
            </Button>
          )}
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="w-auto max-w-[calc(100vw-1rem)] overflow-hidden p-0"
          aria-label={`${label} editor`}
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            inputRef.current?.focus()
          }}
        >
          <div className="border-b border-border px-3 py-2">
            <Input
              ref={inputRef}
              value={draft}
              onChange={(event) => {
                setDraft(event.target.value)
                setError(undefined)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  commitDraft()
                }
              }}
              placeholder="Tomorrow, 14 Feb, or 2026/01/31"
              aria-label={`${label} input`}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? errorId : undefined}
              autoComplete="off"
            />
            {error ? (
              <p id={errorId} role="alert" className="mt-1.5 text-xs text-destructive">
                {error}
              </p>
            ) : null}
          </div>
          <Calendar
            mode="single"
            selected={selectedDate}
            defaultMonth={selectedDate}
            modifiers={rangeModifiers}
            modifiersClassNames={rangeModifierClassNames}
            onSelect={handleDateSelect}
          />
        </PopoverContent>
      </Popover>
    )
  }
)
CalendarDateEditPopover.displayName = 'CalendarDateEditPopover'

function parseCalendarDateRange(range: { start?: string; end?: string }): {
  start?: Date
  end?: Date
} {
  const start = parseCalendarRangeDate(range.start)
  const end = parseCalendarRangeDate(range.end)

  if (!start || !end) {
    return { start: start ?? end }
  }

  if (start <= end) {
    return { start, end: start.getTime() === end.getTime() ? undefined : end }
  }

  return { start: end, end: start }
}

function parseCalendarRangeDate(value: string | undefined): Date | undefined {
  if (!value) {
    return undefined
  }

  const date = parseISO(value)
  return Number.isNaN(date.getTime()) ? undefined : date
}
