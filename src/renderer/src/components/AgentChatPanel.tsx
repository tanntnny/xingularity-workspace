import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react'
import { Button } from '@xingular/ui/ui/button'
import {
  ChatConversation,
  type ChatActivityItem,
  type ChatDecision,
  type ChatMessage
} from '@xingular/ui/ui/chat'
import type { AgentShareInfo } from '../../../shared/workspaceApi'
import { mergeEvents, type AgentChatEvent, type AgentChatItem } from '../lib/agentChatEvents'
import { requireWorkspaceApi } from '../platform'

type ProjectionEvent = AgentChatEvent & {
  id?: string
  name?: string
  phase?: 'start' | 'end'
  summary?: string
  ok?: boolean
}
type PendingRequest = {
  requestId: string
  type: 'approval' | 'question'
  target?: string
  action?: string
  question?: string
  options?: { label: string }[]
  allowText?: boolean
  reviewable?: boolean
}
type Snapshot = {
  events: ProjectionEvent[]
  cursor: number
  pending: PendingRequest[]
  state: { active: boolean }
}
type Item = AgentChatItem

function decisionsOf(requests: readonly PendingRequest[]): ChatDecision[] {
  return requests.map((request) =>
    request.type === 'approval'
      ? {
          kind: 'approval' as const,
          requestId: request.requestId,
          target: request.target ?? 'Approval',
          action: request.action ?? '',
          reviewable: request.reviewable === true
        }
      : {
          kind: 'question' as const,
          requestId: request.requestId,
          question: request.question ?? 'Question',
          options: (request.options ?? []).map((option) => option.label),
          allowText: request.allowText !== false,
          reviewable: request.reviewable === true
        }
  )
}

interface AgentChatPanelProps {
  /** The page the person is looking at, sent as context and never as their words. */
  context: string
}

export function AgentChatPanel({ context }: AgentChatPanelProps): ReactElement {
  const api = requireWorkspaceApi().agent
  const [shares, setShares] = useState<AgentShareInfo[]>([])
  const [attached, setAttached] = useState<AgentShareInfo | null>(null)
  const [messages, setMessages] = useState<Item[]>([])
  const [activity, setActivity] = useState<ChatActivityItem[]>([])
  const [requests, setRequests] = useState<PendingRequest[]>([])
  const [busy, setBusy] = useState(false)
  const [decisionBusy, setDecisionBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const cursor = useRef(0)
  const refreshing = useRef(false)
  const contextRef = useRef(context)
  contextRef.current = context

  const loadSnapshot = useCallback(async () => {
    const snapshot = (await api.sessionCall('snapshot')) as Snapshot
    cursor.current = snapshot.cursor
    setMessages(mergeMessages([], snapshot.events))
    setActivity(activityOf(snapshot.events))
    setRequests(snapshot.pending)
    setBusy(snapshot.state.active)
  }, [api])

  const refreshShares = useCallback(async () => {
    try {
      setShares(await api.shares())
      setError(null)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Shared conversations could not be read.')
    } finally {
      setLoading(false)
    }
  }, [api])

  const refresh = useCallback(async () => {
    if (!attached || refreshing.current) return
    refreshing.current = true
    try {
      const result = (await api.sessionCall('events', { cursor: cursor.current })) as {
        cursor: number
        truncated: boolean
        events: { event: ProjectionEvent }[]
      }
      if (result.truncated) {
        await loadSnapshot()
        return
      }
      cursor.current = result.cursor
      const events = result.events.map(({ event }) => event)
      setMessages((items) => mergeMessages(items, events))
      setActivity((items) => mergeActivity(items, events))
      for (const event of events) {
        if (event.kind === 'run') setBusy(event.status === 'running')
      }
      const pending = (await api.sessionCall('pending')) as { requests: PendingRequest[] }
      setRequests(pending.requests)
      setError(null)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Agent session is unavailable.')
      setAttached(null)
    } finally {
      refreshing.current = false
    }
  }, [api, attached, loadSnapshot])

  useEffect(() => {
    void refreshShares()
  }, [refreshShares])

  useEffect(() => {
    if (!attached) return
    const timer = window.setInterval(() => void refresh(), 1200)
    return () => window.clearInterval(timer)
  }, [attached, refresh])

  async function attach(share: AgentShareInfo): Promise<void> {
    try {
      const attachedShare = await api.attach(share.threadId)
      await loadSnapshot()
      setAttached(attachedShare)
      setError(null)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The conversation could not be attached.')
    }
  }

  async function call(
    method: 'send' | 'approve' | 'answer' | 'interrupt',
    params: Record<string, unknown>
  ): Promise<boolean> {
    try {
      await api.sessionCall(method, params)
      setError(null)
      if (method === 'send') setBusy(true)
      await refresh()
      return true
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Agent request failed.')
      return false
    }
  }

  async function decide(requestId: string, approved: boolean): Promise<void> {
    setDecisionBusy(true)
    try {
      await call('approve', { requestId, decision: approved ? 'approved' : 'denied' })
    } finally {
      setDecisionBusy(false)
    }
  }

  async function answer(requestId: string, option: string | null, text: string): Promise<void> {
    setDecisionBusy(true)
    try {
      await call('answer', {
        requestId,
        answer: { selected: option ? [option] : [], ...(text ? { text } : {}) }
      })
    } finally {
      setDecisionBusy(false)
    }
  }

  if (!attached) {
    return (
      <section aria-label="Chat" className="flex h-full min-h-0 flex-col">
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 text-sm">
          <p className="font-medium">Attach a conversation from Xingular Agent</p>
          <p className="text-muted-foreground">
            Share a conversation from its row menu in Agent. Only conversations it is working in now
            can be attached; they share this machine&apos;s loopback endpoint.
          </p>
          {loading ? (
            <p className="text-muted-foreground">Looking for shared conversations…</p>
          ) : shares.length === 0 ? (
            <p className="text-muted-foreground">
              No conversation is shared. Open Agent, use the row menu&apos;s{' '}
              <span className="font-medium text-foreground">Share with Workspace</span>, then
              refresh.
            </p>
          ) : (
            <ul className="space-y-2" aria-label="Shared conversations">
              {shares.map((share) => (
                <li key={share.threadId} className="flex items-center gap-2 rounded-lg bg-card p-3">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{share.title}</span>
                    <span className="block text-xs text-muted-foreground">
                      {share.live ? 'Ready to attach' : 'Attaches after its next reply in Agent'}
                    </span>
                  </span>
                  <Button disabled={!share.live} onClick={() => void attach(share)}>
                    Attach
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <Button variant="outline" onClick={() => void refreshShares()}>
            Refresh
          </Button>
          {error ? (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          ) : null}
        </div>
      </section>
    )
  }

  return (
    <section aria-label="Chat" className="flex h-full min-h-0 flex-col">
      <ChatConversation
        className="h-full min-h-0"
        state={{
          messages: toMessages(messages),
          activity,
          decisions: decisionsOf(requests),
          busy,
          decisionBusy
        }}
        header={
          <div className="flex items-center gap-2 px-4 pt-3 text-xs text-muted-foreground">
            <span className="min-w-0 flex-1 truncate">{attached.title}</span>
            <Button
              variant="ghost"
              onClick={() => {
                void api.disconnectSession()
                setAttached(null)
                setMessages([])
                setActivity([])
                setRequests([])
                void refreshShares()
              }}
            >
              Detach
            </Button>
          </div>
        }
        emptyState={<p className="text-sm text-muted-foreground">Send a message to continue.</p>}
        onSend={(text) => {
          if (!text.trim()) return
          void call('send', {
            text,
            ...(contextRef.current ? { context: contextRef.current } : {})
          })
        }}
        onStop={() => void call('interrupt', {})}
        onApprove={(requestId) => void decide(requestId, true)}
        onDeny={(requestId) => void decide(requestId, false)}
        onAnswer={(requestId, value) => void answer(requestId, value.option, value.text)}
      />
      {error ? (
        <p role="alert" className="px-4 pb-2 text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  )
}

function mergeMessages(current: Item[], events: readonly ProjectionEvent[]): Item[] {
  return mergeEvents(current, [...events])
}

function toMessages(items: readonly Item[]): ChatMessage[] {
  return items.map((item) => ({
    id: item.key,
    role: item.role === 'user' ? 'user' : 'assistant',
    text: item.text
  }))
}

function mergeActivity(
  current: ChatActivityItem[],
  events: readonly ProjectionEvent[]
): ChatActivityItem[] {
  const items = [...current]
  for (const event of events) {
    if (event.kind !== 'tool') continue
    const id = event.id ?? `${event.runId}:${event.name ?? 'tool'}`
    const index = items.findIndex((item) => item.id === id)
    const next: ChatActivityItem = {
      id,
      runId: event.runId,
      name: event.name ?? 'Tool',
      phase: event.phase ?? 'start',
      summary: event.summary,
      ok: event.ok
    }
    if (index < 0) items.push(next)
    else items[index] = { ...items[index], ...next }
  }
  return items.slice(-40)
}

function activityOf(events: readonly ProjectionEvent[]): ChatActivityItem[] {
  return mergeActivity([], events)
}
