import * as React from 'react'
import { ArrowUp, LoaderCircle } from '@xingular/ui/ui/icons'
import { cn } from '@xingular/ui/lib/utils'
import { Button } from '@xingular/ui/ui/button'
import { Textarea } from '@xingular/ui/ui/textarea'
import { ChatComposerLayout } from '@xingular/ui/ui/chat-composer'
import { OutputSpeed } from '@xingular/ui/ui/output-speed'
import { CacheUsageBadge } from '@xingular/ui/ui/cache-usage-badge'
import { handleCommandEnterSubmit } from '../../lib/formShortcuts'

export interface PromptInputMessage {
  text: string
}

interface PromptInputContextValue {
  onSubmit?: (message: PromptInputMessage, event: React.FormEvent<HTMLFormElement>) => void
}

const PromptInputContext = React.createContext<PromptInputContextValue>({})

interface PromptInputProps extends Omit<React.FormHTMLAttributes<HTMLFormElement>, 'onSubmit'> {
  onSubmit?: (message: PromptInputMessage, event: React.FormEvent<HTMLFormElement>) => void
  actions?: React.ReactNode
  composerClassName?: string
  outputSpeed?: number | null
  inputTokens?: number | null
  cacheReadTokens?: number | null
  cacheWriteTokens?: number | null
}

export const PromptInput = React.forwardRef<HTMLFormElement, PromptInputProps>(
  ({
    className,
    composerClassName,
    onSubmit,
    onKeyDownCapture,
    actions,
    children,
    outputSpeed,
    inputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    ...props
  }, ref) => {
    const handleSubmit = (event: React.FormEvent<HTMLFormElement>): void => {
      event.preventDefault()
      const formData = new FormData(event.currentTarget)
      const textValue = formData.get('prompt-input-message')
      onSubmit?.({ text: typeof textValue === 'string' ? textValue : '' }, event)
    }

    return (
      <PromptInputContext.Provider value={{ onSubmit }}>
        <form
          ref={ref}
          className={cn('w-full', className)}
          onSubmit={handleSubmit}
          onKeyDownCapture={(event) => {
            handleCommandEnterSubmit(event)
            onKeyDownCapture?.(event)
          }}
          {...props}
        >
          <ChatComposerLayout
            className={cn('border text-card-foreground', composerClassName)}
            input={children}
            actions={actions}
            status={
              outputSpeed === undefined && inputTokens === undefined && cacheReadTokens === undefined && cacheWriteTokens === undefined
                ? undefined
                : (
                  <div className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1">
                    {outputSpeed !== undefined ? <OutputSpeed value={outputSpeed} /> : null}
                    {inputTokens !== undefined ? (
                      <span
                        role="img"
                        aria-label={`Uncached input: ${inputTokens === null ? 'not recorded' : `${inputTokens.toLocaleString()} tokens`}`}
                        className="text-xs tabular-nums text-muted-foreground"
                      >
                        ↓ {inputTokens === null ? '—' : inputTokens.toLocaleString()} input
                      </span>
                    ) : null}
                    {cacheReadTokens !== undefined || cacheWriteTokens !== undefined ? (
                      <CacheUsageBadge cacheReadTokens={cacheReadTokens ?? null} cacheWriteTokens={cacheWriteTokens ?? null} />
                    ) : null}
                  </div>
                )
            }
          />
        </form>
      </PromptInputContext.Provider>
    )
  }
)
PromptInput.displayName = 'PromptInput'

export const PromptInputHeader = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn('flex flex-wrap items-center gap-2 px-2 pt-1', className)}
    {...props}
  />
))
PromptInputHeader.displayName = 'PromptInputHeader'

export const PromptInputBody = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div ref={ref} className={cn('px-1 py-1', className)} {...props} />
))
PromptInputBody.displayName = 'PromptInputBody'

export const PromptInputTextarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <Textarea
    ref={ref}
    name="prompt-input-message"
    className={cn(
      'min-h-[96px] w-full resize-none bg-transparent px-3 py-2 text-sm text-foreground outline-none placeholder:text-muted-foreground',
      className
    )}
    {...props}
  />
))
PromptInputTextarea.displayName = 'PromptInputTextarea'

export const PromptInputFooter = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn('flex w-full items-center justify-between gap-3 px-2 pb-1 pt-1', className)}
    {...props}
  />
))
PromptInputFooter.displayName = 'PromptInputFooter'

export const PromptInputTools = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div ref={ref} className={cn('flex items-center gap-2', className)} {...props} />
))
PromptInputTools.displayName = 'PromptInputTools'

export function PromptInputButton({
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>): React.ReactElement {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className={cn(
        'border border-input bg-card text-foreground inline-flex h-9 items-center gap-2 rounded-lg border border-border px-3 text-xs font-medium text-muted-foreground transition hover:text-primary',
        className
      )}
      {...props}
    />
  )
}

export function PromptInputSubmit({
  className,
  disabled,
  status,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  status?: 'ready' | 'submitted' | 'streaming' | 'error'
}): React.ReactElement {
  const busy = status === 'submitted' || status === 'streaming'
  return (
    <Button
      type="submit"
      size="icon"
      disabled={disabled || busy}
      className={cn(
        'inline-flex h-10 w-10 items-center justify-center rounded-lg bg-primary text-primary-foreground transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50',
        className
      )}
      {...props}
    >
      {busy ? <LoaderCircle size={16} className="animate-spin" /> : <ArrowUp size={16} />}
    </Button>
  )
}

export function usePromptInputContext(): PromptInputContextValue {
  return React.useContext(PromptInputContext)
}
