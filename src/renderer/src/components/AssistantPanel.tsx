import { useEffect, useRef, useState, type ReactElement } from 'react'
import { Button } from '@xingular/ui/ui/button'
import { Textarea } from '@xingular/ui/ui/textarea'
import { Input } from '@xingular/ui/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@xingular/ui/ui/select'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@xingular/ui/ui/dialog'
import { Markdown } from '@xingular/ui/ui/markdown'
import { ChatComposerLayout } from '@xingular/ui/ui/chat-composer'
import { ActivityStatus } from '@xingular/ui/ui/activity-status'
import { AssistantContextChip } from '@xingular/ui/ui/assistant-context-chip'
import { AssistantDraftCard } from '@xingular/ui/ui/assistant-draft-card'
import { AssistantDiagramPreview } from '@xingular/ui/ui/assistant-diagram-preview'
import { WorkspaceIconButton } from '@xingular/ui/ui/document-workspace'
import { ArrowUp, History, Plus, RefreshCw, Stop, Trash2 } from '@xingular/ui/ui/icons'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@xingular/ui/ui/table'
import {
  assistantDraftText,
  assistantStreamingAnswer,
  type AssistantDraft,
  type AssistantSource
} from '../../../shared/assistant'
import type { WorkspaceAssistantController } from '../hooks/useWorkspaceAssistant'

export interface AssistantInsertion {
  label: string
  before: string
  actions: Array<{ id: string; label: string }>
  commit: (action: string) => Promise<void>
}

interface Props {
  controller: WorkspaceAssistantController
  origin: string
  title: string
  captureContext: () => Promise<AssistantSource[]>
  objects: Array<{ id: string; title: string }>
  readObject: (id: string) => Promise<AssistantSource>
  prepareInsertion: (
    draft: AssistantDraft,
    sources: AssistantSource[]
  ) => Promise<AssistantInsertion>
  createObject: (draft: AssistantDraft, title: string) => Promise<void>
  openSource: (source: AssistantSource) => void
  openDestination: (path: string) => Promise<void>
  openSettings: () => void
}

function DraftPreview({ draft }: { draft: AssistantDraft }): ReactElement {
  if (draft.kind === 'view')
    return (
      <div className="space-y-2">
        <Markdown>{draft.description}</Markdown>
        <p className="text-xs text-muted-foreground">
          {draft.source} · Search: {draft.searchQuery || 'All'}
          {draft.source === 'tasks'
            ? ` · Status: ${draft.statuses.join(', ') || 'All'} · Priority: ${draft.priorities.join(', ') || 'All'} · Group: ${draft.groupBy}`
            : ''}
        </p>
      </div>
    )
  if (draft.kind === 'drawing') return <AssistantDiagramPreview elements={draft.elements} />
  if (draft.kind === 'grid')
    return (
      <div className="max-h-80 overflow-auto">
        <Table>
          <TableHeader>
            <TableRow>
              {draft.columns.map((column, index) => (
                <TableHead key={index}>{column}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {draft.rows.map((row, index) => (
              <TableRow key={index}>
                {row.map((cell, column) => (
                  <TableCell key={column}>{String(cell ?? '')}</TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    )
  return <Markdown>{assistantDraftText(draft)}</Markdown>
}

export function AssistantPanel({
  controller: c,
  origin,
  title,
  captureContext,
  objects,
  readObject,
  prepareInsertion,
  createObject,
  openSource,
  openDestination,
  openSettings
}: Props): ReactElement {
  const [prompt, setPrompt] = useState('')
  const [showHistory, setShowHistory] = useState(false)
  const [picker, setPicker] = useState(false)
  const [query, setQuery] = useState('')
  const [previewSource, setPreviewSource] = useState<AssistantSource | null>(null)
  const { review, setReview } = c
  const [insertion, setInsertion] = useState<AssistantInsertion | null>(null)
  const [reviewError, setReviewError] = useState('')
  const [busy, setBusy] = useState(false)
  const [createTitle, setCreateTitle] = useState('')
  const [copied, setCopied] = useState(false)
  const autoAttached = useRef(new Set<string>())
  const scrollRef = useRef<HTMLDivElement>(null)
  const operation = useRef(false)
  const conversation = c.conversationFor(origin)
  const sources = c.sourcesFor(origin)
  const request = conversation ? c.requests[conversation.id] : undefined
  const rootError = c.error || conversation?.error
  const refresh = c.refresh
  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    if (autoAttached.current.has(origin) || c.loading) return
    autoAttached.current.add(origin)
    if (sources.length || conversation) return
    let disposed = false
    void captureContext()
      .then((next) => {
        if (!disposed) c.setSources(origin, next)
      })
      .catch((error) => {
        if (!disposed) c.setError(String(error))
      })
    return () => {
      disposed = true
    }
    // Capture only on first opening. Navigation and rendering must never expand attached scope.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [origin, c.loading])

  useEffect(() => {
    setPrompt('')
    setPreviewSource(null)
  }, [origin])

  useEffect(() => {
    if (!review) return
    let disposed = false
    setInsertion(null)
    setReviewError('')
    setCreateTitle(review.draft.title)
    void prepareInsertion(review.draft, review.sources)
      .then((next) => {
        if (!disposed) setInsertion(next)
      })
      .catch((error) => {
        if (!disposed) setReviewError(error instanceof Error ? error.message : String(error))
      })
    return () => {
      disposed = true
    }
    // Rebuild the native insertion target when the user chooses another destination.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [origin, review])

  useEffect(() => {
    scrollRef.current?.scrollIntoView({ block: 'nearest' })
  }, [conversation?.messages.length, request?.activity])

  const report = (error: unknown): void =>
    c.setError(error instanceof Error ? error.message : String(error))
  const refreshContext = async (): Promise<void> => {
    try {
      c.setSources(origin, await captureContext())
    } catch (error) {
      report(error)
    }
  }
  const submit = async (text = prompt): Promise<void> => {
    if (!text.trim() || request || !c.model || operation.current) return
    operation.current = true
    setPrompt('')
    try {
      await c.send(origin, text)
    } finally {
      operation.current = false
    }
  }
  const showReview = async (
    draft: AssistantDraft,
    messageId: string,
    index: number,
    messageSources: AssistantSource[]
  ): Promise<void> => {
    if (!conversation) return
    setReview({ draft, messageId, index, conversationId: conversation.id, sources: messageSources })
    setCreateTitle(draft.title)
    setInsertion(null)
    setReviewError('')
  }
  const accept = async (action: string): Promise<void> => {
    if (!review || operation.current || !c.beginInsertion()) return
    operation.current = true
    setBusy(true)
    setReviewError('')
    try {
      if (action === 'create-object') await createObject(review.draft, createTitle)
      else if (insertion) await insertion.commit(action)
      else return
      setReview(null)
      await c.markInserted(review.conversationId, review.messageId, review.index)
    } catch (error) {
      setReviewError(error instanceof Error ? error.message : String(error))
    } finally {
      operation.current = false
      c.endInsertion()
      setBusy(false)
    }
  }
  const copy = async (text: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
    } catch (error) {
      report(error)
    }
  }

  return (
    <section
      className="flex h-full min-h-0 flex-col"
      aria-label="Workspace Assistant"
      data-testid="workspace-assistant"
    >
      <header className="flex shrink-0 items-center gap-2 border-b px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-medium">{title || 'Assistant'}</h2>
          <p className="text-xs text-muted-foreground">
            Reads attached context. You control changes.
          </p>
        </div>
        <WorkspaceIconButton
          aria-label="Conversation history"
          icon={<History aria-hidden="true" />}
          onClick={() => setShowHistory(true)}
        />
        <WorkspaceIconButton
          aria-label="New conversation"
          icon={<Plus aria-hidden="true" />}
          disabled={Boolean(request)}
          onClick={() => c.newConversation(origin)}
        />
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4">
        {!conversation?.messages.length ? (
          <div className="space-y-3">
            <h3 className="text-base font-medium">What would you like to work on?</h3>
            <p className="text-sm text-muted-foreground">
              Attach a Doc, Sheet range, drawing, or view. Get answers and drafts to review in your
              editor.
            </p>
            <div className="flex flex-col items-start gap-2">
              {(sources[0]?.kind === 'drawing'
                ? [
                    'Explain this drawing',
                    'Identify gaps in this diagram',
                    'Draft a simpler diagram'
                  ]
                : sources[0]?.kind === 'sheet' || sources[0]?.kind === 'view'
                  ? ['Summarize this data', 'Compare the key values', 'Suggest a useful formula']
                  : ['Summarize this', 'Improve this writing', 'Extract action items']
              ).map((action) => (
                <Button
                  key={action}
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!c.model || Boolean(request)}
                  onClick={() => {
                    void submit(action)
                  }}
                >
                  {action}
                </Button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            {conversation.messages.map((message, messageIndex) => {
              const messageSources =
                message.role === 'user'
                  ? (message.sources ?? [])
                  : ([...conversation.messages.slice(0, messageIndex)]
                      .reverse()
                      .find((item) => item.role === 'user' && item.sources)?.sources ?? [])
              return (
                <article key={message.id} className="space-y-3">
                  <p className="text-xs font-medium text-muted-foreground">
                    {message.role === 'user' ? 'You' : 'Assistant'}
                  </p>
                  {message.role === 'user' ? (
                    <p className="whitespace-pre-wrap break-words text-sm">{message.text}</p>
                  ) : (
                    <Markdown>{message.text}</Markdown>
                  )}
                  {message.role === 'user' && message.sources?.length ? (
                    <p className="text-xs text-muted-foreground">
                      Context:{' '}
                      {message.sources
                        .map((source) => `${source.title} · ${source.scope}`)
                        .join(', ')}
                    </p>
                  ) : null}
                  {message.reply?.sources.length ? (
                    <div className="flex flex-wrap gap-1">
                      {message.reply.sources.map((source, index) => (
                        <Button
                          key={`${source.id}:${index}`}
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            const attached = messageSources.find((item) => item.id === source.id)
                            if (attached) {
                              setPreviewSource(attached)
                            }
                          }}
                        >
                          {source.label}
                          {source.locator ? ` · ${source.locator}` : ''}
                        </Button>
                      ))}
                    </div>
                  ) : null}
                  {message.reply?.drafts.map((draft, index) => (
                    <AssistantDraftCard
                      key={index}
                      title={draft.title}
                      description={
                        draft.kind === 'grid'
                          ? `${draft.rows.length} proposed rows`
                          : draft.kind === 'drawing'
                            ? `${draft.elements.length} proposed elements`
                            : 'Draft · review before inserting'
                      }
                      inserted={message.insertedDrafts?.includes(index)}
                      preview={<DraftPreview draft={draft} />}
                      onReview={() => {
                        void showReview(draft, message.id, index, messageSources)
                      }}
                      onCopy={() => {
                        void copy(assistantDraftText(draft))
                      }}
                    />
                  ))}
                </article>
              )
            })}
          </div>
        )}
        {request ? (
          <div className="mt-4 space-y-3">
            <Markdown>{assistantStreamingAnswer(request.text)}</Markdown>
            <div role="status">
              <ActivityStatus tone="working">{request.activity}</ActivityStatus>
            </div>
          </div>
        ) : null}
        {rootError ? (
          <div className="mt-4 space-y-2" role="alert">
            <p className="text-sm text-destructive">{rootError}</p>
            {conversation?.messages.some((message) => message.role === 'user') && !request ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const last = [...conversation.messages]
                    .reverse()
                    .find((message) => message.role === 'user')
                  c.newConversation(origin)
                  if (last) setPrompt(last.text)
                }}
              >
                Retry request
              </Button>
            ) : null}
          </div>
        ) : null}
        <div ref={scrollRef} />
      </div>
      <div className="shrink-0 space-y-2 border-t px-3 py-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {sources.map((source) => (
            <AssistantContextChip
              key={source.id}
              title={source.title}
              scope={source.scope}
              truncated={source.truncated}
              disabled={Boolean(request)}
              onPreview={() => setPreviewSource(source)}
              onRemove={() =>
                c.setSources(
                  origin,
                  sources.filter((item) => item.id !== source.id)
                )
              }
            />
          ))}
          <WorkspaceIconButton
            aria-label="Attach context"
            icon={<Plus aria-hidden="true" />}
            disabled={Boolean(request)}
            onClick={() => setPicker(true)}
          />
          <WorkspaceIconButton
            aria-label="Refresh context from current selection"
            icon={<RefreshCw aria-hidden="true" />}
            disabled={Boolean(request)}
            onClick={() => {
              void refreshContext()
            }}
          />
        </div>
        {!c.status.configured && !c.loading ? (
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">
              Connect your provider to use Assistant. Attached content is sent to the selected
              provider.
            </p>
            <Button size="sm" variant="outline" onClick={openSettings}>
              Set up provider
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                void c.refresh()
              }}
            >
              Check connection
            </Button>
          </div>
        ) : null}
        <ChatComposerLayout
          input={
            <Textarea
              aria-label="Ask Assistant"
              placeholder={
                sources.length ? 'Ask about attached context…' : 'Ask a question or attach context…'
              }
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              disabled={Boolean(request)}
              rows={3}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  void submit()
                }
              }}
            />
          }
          actions={
            <>
              <div className="min-w-0 flex-1">
                {c.status.models.length ? (
                  <Select value={c.model} onValueChange={c.setModel} disabled={Boolean(request)}>
                    <SelectTrigger aria-label="Assistant model">
                      <SelectValue placeholder="Select model" />
                    </SelectTrigger>
                    <SelectContent>
                      {c.status.models.map((model) => (
                        <SelectItem key={model.id} value={model.id}>
                          {model.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    {c.loading ? 'Checking provider…' : 'No model configured'}
                  </span>
                )}
              </div>
              {request && conversation ? (
                <WorkspaceIconButton
                  aria-label="Stop request"
                  icon={<Stop aria-hidden="true" />}
                  onClick={() => {
                    void c.cancel(conversation.id).catch(report)
                  }}
                />
              ) : (
                <WorkspaceIconButton
                  aria-label="Send to Assistant"
                  icon={<ArrowUp aria-hidden="true" />}
                  disabled={!prompt.trim() || !c.model || Boolean(request)}
                  onClick={() => {
                    void submit()
                  }}
                />
              )}
            </>
          }
          status={
            <span className="text-xs text-muted-foreground">
              {copied
                ? 'Copied to clipboard'
                : 'Only attached context is shared with your provider.'}
            </span>
          }
        />
      </div>

      <Dialog open={picker} onOpenChange={setPicker}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Attach context</DialogTitle>
            <DialogDescription>
              Select objects to include. The assistant cannot browse the rest of your workspace.
            </DialogDescription>
          </DialogHeader>
          <Input
            aria-label="Search objects to attach"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search Docs and Drawings…"
          />
          <Button
            variant="outline"
            onClick={() => {
              void refreshContext().then(() => setPicker(false))
            }}
          >
            Use current selection or view
          </Button>
          <div className="max-h-80 overflow-y-auto">
            {objects
              .filter((item) => item.title.toLowerCase().includes(query.toLowerCase()))
              .slice(0, 100)
              .map((item) => (
                <Button
                  key={item.id}
                  className="w-full justify-start"
                  variant="ghost"
                  onClick={() => {
                    void readObject(item.id)
                      .then((source) => {
                        c.setSources(origin, [
                          ...sources.filter((existing) => existing.id !== source.id),
                          source
                        ])
                        setPicker(false)
                      })
                      .catch(report)
                  }}
                >
                  {item.title}
                </Button>
              ))}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(previewSource)}
        onOpenChange={(open) => {
          if (!open) setPreviewSource(null)
        }}
      >
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>{previewSource?.title}</DialogTitle>
            <DialogDescription>
              {previewSource?.scope}
              {previewSource?.truncated
                ? ' · Content truncated; attach a smaller selection for full coverage.'
                : ''}
            </DialogDescription>
          </DialogHeader>
          <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words font-sans text-sm">
            {previewSource?.content}
          </pre>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                if (previewSource) openSource(previewSource)
                setPreviewSource(null)
              }}
            >
              Open source
            </Button>
            <Button onClick={() => setPreviewSource(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showHistory} onOpenChange={setShowHistory}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Conversation history</DialogTitle>
            <DialogDescription>
              Conversations for {title}. Each keeps its original attached context.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-96 space-y-1 overflow-y-auto">
            {c.conversations
              .filter((item) => item.origin === origin)
              .map((item) => (
                <div key={item.id} className="flex items-center gap-2">
                  <Button
                    className="min-w-0 flex-1 justify-start"
                    variant="ghost"
                    onClick={() => {
                      c.selectConversation(item)
                      setShowHistory(false)
                    }}
                  >
                    <span className="truncate">{item.title}</span>
                  </Button>
                  <span className="text-xs text-muted-foreground">{item.status}</span>
                  <WorkspaceIconButton
                    aria-label={`Delete conversation ${item.title}`}
                    disabled={Boolean(c.requests[item.id])}
                    icon={<Trash2 aria-hidden="true" />}
                    onClick={() => {
                      void c.deleteConversation(item.id).catch(report)
                    }}
                  />
                </div>
              ))}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(review)}
        onOpenChange={(open) => {
          if (!open && !busy) setReview(null)
        }}
      >
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Review {review?.draft.title}</DialogTitle>
            <DialogDescription>
              {insertion?.label ?? 'Choose a destination for this draft.'} Changes are made only
              when you insert.
            </DialogDescription>
          </DialogHeader>
          {review && review.draft.kind !== 'view' ? (
            <Select
              value=""
              disabled={busy}
              onValueChange={(path) => {
                void openDestination(path).catch((error) => setReviewError(String(error)))
              }}
            >
              <SelectTrigger aria-label="Choose draft destination">
                <SelectValue placeholder="Choose another destination…" />
              </SelectTrigger>
              <SelectContent>
                {objects
                  .filter((item) =>
                    review.draft.kind === 'grid'
                      ? item.id.endsWith('.sheet.json')
                      : review.draft.kind === 'drawing'
                        ? item.id.endsWith('.excalidraw')
                        : /\.(md|xnote)$/i.test(item.id)
                  )
                  .map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.title}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          ) : null}
          {review ? (
            <div className="max-h-96 space-y-4 overflow-y-auto">
              {insertion?.before ? (
                <section className="space-y-2">
                  <h3 className="text-sm font-medium">Original selection</h3>
                  <p className="whitespace-pre-wrap text-sm text-muted-foreground">
                    {insertion.before}
                  </p>
                </section>
              ) : null}
              <section className="space-y-2">
                <h3 className="text-sm font-medium">Proposed content</h3>
                <DraftPreview draft={review.draft} />
              </section>
            </div>
          ) : null}
          {reviewError ? (
            <p role="alert" className="text-sm text-destructive">
              {reviewError}
            </p>
          ) : null}
          {review && review.draft.kind !== 'view' ? (
            <Input
              aria-label="New object title"
              value={createTitle}
              onChange={(event) => setCreateTitle(event.target.value)}
              placeholder="New Doc title"
            />
          ) : null}
          <DialogFooter>
            <Button variant="ghost" disabled={busy} onClick={() => setReview(null)}>
              Cancel
            </Button>
            {review && review.draft.kind !== 'view' ? (
              <Button
                variant="outline"
                disabled={busy || !createTitle.trim()}
                onClick={() => {
                  void accept('create-object')
                }}
              >
                Create{' '}
                {review.draft.kind === 'text'
                  ? 'Doc'
                  : review.draft.kind === 'grid'
                    ? 'Sheet'
                    : 'Drawing'}
              </Button>
            ) : null}
            {insertion?.actions.map((action) => (
              <Button
                key={action.id}
                disabled={busy}
                onClick={() => {
                  void accept(action.id)
                }}
              >
                {action.label}
              </Button>
            ))}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
