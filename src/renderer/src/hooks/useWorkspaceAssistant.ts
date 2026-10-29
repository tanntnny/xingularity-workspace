import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  AssistantApi,
  AssistantConversation,
  AssistantDraft,
  AssistantSource,
  AssistantStatus
} from '../../../shared/assistant'

export interface AssistantReview {
  draft: AssistantDraft
  messageId: string
  index: number
  conversationId: string
  sources: AssistantSource[]
}

export interface WorkspaceAssistantController {
  conversations: AssistantConversation[]
  conversationFor: (origin: string) => AssistantConversation | undefined
  sourcesFor: (origin: string) => AssistantSource[]
  setSources: (origin: string, sources: AssistantSource[]) => void
  selectConversation: (conversation: AssistantConversation) => void
  newConversation: (origin: string) => void
  requests: Record<string, { id: string; activity: string; text: string }>
  status: AssistantStatus
  model: string
  setModel: (model: string) => void
  error: string
  setError: (error: string) => void
  loading: boolean
  refresh: () => Promise<void>
  send: (origin: string, text: string) => Promise<void>
  markInserted: (conversationId: string, messageId: string, draftIndex: number) => Promise<void>
  review: AssistantReview | null
  setReview: (review: AssistantReview | null) => void
  beginInsertion: () => boolean
  endInsertion: () => void
  cancel: (id: string) => Promise<void>
  deleteConversation: (id: string) => Promise<void>
}

export function useWorkspaceAssistant(
  api: AssistantApi | undefined,
  vaultRoot: string
): WorkspaceAssistantController {
  const [conversations, setConversations] = useState<AssistantConversation[]>([])
  const [selected, setSelected] = useState<Record<string, string>>({})
  const [contexts, setContexts] = useState<Record<string, AssistantSource[]>>({})
  const [requests, setRequests] = useState<
    Record<string, { id: string; activity: string; text: string }>
  >({})
  const [status, setStatus] = useState<AssistantStatus>({ configured: false, models: [] })
  const [model, setModel] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [review, setReview] = useState<AssistantReview | null>(null)
  const insertionLock = useRef(false)
  const rootRef = useRef(vaultRoot)
  rootRef.current = vaultRoot
  const requestsRef = useRef(requests)
  requestsRef.current = requests

  const refresh = useCallback(async (): Promise<void> => {
    if (!api || !vaultRoot) return
    const root = vaultRoot
    try {
      const [next, history] = await Promise.all([api.status(), api.list()])
      if (rootRef.current !== root) return
      setStatus(next)
      setConversations(history)
      setModel((current) => {
        const preferred = current || localStorage.getItem(`workspace-assistant:model:${root}`) || ''
        return next.models.some((item) => item.id === preferred)
          ? preferred
          : (next.models[0]?.id ?? '')
      })
      setError('')
    } catch (cause) {
      if (rootRef.current === root)
        setError(cause instanceof Error ? cause.message : 'Could not load Assistant.')
    } finally {
      if (rootRef.current === root) setLoading(false)
    }
  }, [api, vaultRoot])

  useEffect(() => {
    const changed = (): void => {
      setContexts({})
      setSelected({})
      void refresh()
    }
    window.addEventListener('workspace-assistant-history-changed', changed)
    return () => window.removeEventListener('workspace-assistant-history-changed', changed)
  }, [refresh])

  useEffect(() => {
    if (model && vaultRoot) localStorage.setItem(`workspace-assistant:model:${vaultRoot}`, model)
  }, [model, vaultRoot])

  useEffect(() => {
    setConversations([])
    setReview(null)
    setSelected({})
    setContexts({})
    setRequests({})
    setStatus({ configured: false, models: [] })
    setModel('')
    setLoading(true)
    if (!api || !vaultRoot) {
      setLoading(false)
      return
    }
    let disposed = false
    void api
      .list()
      .then((items) => {
        if (!disposed) setConversations(items)
      })
      .catch((cause) => {
        if (!disposed) setError(String(cause))
      })
    void refresh()
    const unsubscribe = api.onEvent((event) => {
      if (disposed) return
      setRequests((current) => {
        const request = current[event.conversationId]
        if (!request || request.id !== event.requestId) return current
        return {
          ...current,
          [event.conversationId]: {
            ...request,
            activity: event.type === 'activity' ? event.text : 'Writing a response…',
            text:
              event.type === 'delta' ? (request.text + event.text).slice(0, 150_000) : request.text
          }
        }
      })
    })
    return () => {
      disposed = true
      unsubscribe()
    }
  }, [api, refresh, vaultRoot])

  const conversationFor = (origin: string): AssistantConversation | undefined =>
    selected[origin] === ''
      ? undefined
      : (conversations.find((item) => item.id === selected[origin]) ??
        conversations.find((item) => item.origin === origin))
  const sourcesFor = (origin: string): AssistantSource[] =>
    contexts[origin] ??
    [...(conversationFor(origin)?.messages ?? [])]
      .reverse()
      .find((message) => message.role === 'user' && message.sources)?.sources ??
    []
  const newConversation = (origin: string): void => {
    setSelected((current) => ({ ...current, [origin]: '' }))
    setError('')
  }

  const setSources = (origin: string, sources: AssistantSource[]): void => {
    setContexts((current) => ({ ...current, [origin]: sources }))
    newConversation(origin)
  }

  const selectConversation = (conversation: AssistantConversation): void => {
    setSelected((current) => ({ ...current, [conversation.origin]: conversation.id }))
    setContexts((current) => ({
      ...current,
      [conversation.origin]:
        [...conversation.messages]
          .reverse()
          .find((message) => message.role === 'user' && message.sources)?.sources ?? []
    }))
    setError('')
  }

  const send = async (origin: string, text: string): Promise<void> => {
    if (!api || !text.trim() || !model) return
    const existing = conversationFor(origin)
    const id = existing?.id ?? crypto.randomUUID()
    if (requestsRef.current[id]) return
    const requestId = crypto.randomUUID()
    const root = vaultRoot
    const sources = structuredClone(sourcesFor(origin))
    const optimistic: AssistantConversation = {
      id,
      origin,
      title: existing?.title ?? text.slice(0, 80),
      status: 'running',
      updatedAt: new Date().toISOString(),
      messages: [...(existing?.messages ?? []), { id: requestId, role: 'user', text, sources }]
    }
    setSelected((current) => ({ ...current, [origin]: id }))
    setConversations((current) => [optimistic, ...current.filter((item) => item.id !== id)])
    setRequests((current) => ({
      ...current,
      [id]: { id: requestId, activity: 'Reading attached context…', text: '' }
    }))
    setError('')
    try {
      const result = await api.send({
        requestId,
        conversationId: id,
        vaultRoot: root,
        origin,
        text,
        model,
        sources
      })
      if (rootRef.current !== root) return
      setConversations((current) => [result, ...current.filter((item) => item.id !== id)])
    } catch (cause) {
      if (rootRef.current === root) {
        setError(cause instanceof Error ? cause.message : 'The request failed.')
        setConversations((current) =>
          current.map((item) => (item.id === id ? { ...item, status: 'failed' } : item))
        )
      }
    } finally {
      if (rootRef.current === root)
        setRequests((current) => {
          const next = { ...current }
          delete next[id]
          return next
        })
    }
  }

  const markInserted = async (
    conversationId: string,
    messageId: string,
    draftIndex: number
  ): Promise<void> => {
    setConversations((current) =>
      current.map((item) =>
        item.id === conversationId
          ? {
              ...item,
              messages: item.messages.map((message) =>
                message.id === messageId
                  ? {
                      ...message,
                      insertedDrafts: [...new Set([...(message.insertedDrafts ?? []), draftIndex])]
                    }
                  : message
              )
            }
          : item
      )
    )
    await api?.markInserted(conversationId, messageId, draftIndex)
  }

  return {
    conversations,
    conversationFor,
    sourcesFor,
    setSources,
    selectConversation,
    newConversation,
    requests,
    status,
    model,
    setModel,
    error,
    setError,
    loading,
    refresh,
    send,
    markInserted,
    review,
    setReview,
    beginInsertion: () => {
      if (insertionLock.current) return false
      insertionLock.current = true
      return true
    },
    endInsertion: () => {
      insertionLock.current = false
    },
    cancel: async (id: string) => {
      const request = requestsRef.current[id]
      if (request) await api?.cancel(request.id)
    },
    deleteConversation: async (id: string) => {
      await api?.delete(id)
      setConversations((current) => current.filter((item) => item.id !== id))
      setSelected((current) =>
        Object.fromEntries(Object.entries(current).filter(([, value]) => value !== id))
      )
    }
  }
}
