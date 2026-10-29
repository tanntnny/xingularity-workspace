import { createContext, useContext, useEffect, useLayoutEffect, useRef } from 'react'
import type { AssistantDraft, AssistantSource } from '../../../shared/assistant'
import type { AssistantInsertion } from '../components/AssistantPanel'

export interface AssistantSurface {
  origin: string
  title: string
  capture: () => Promise<AssistantSource[]>
  prepare?: (draft: AssistantDraft, sources: AssistantSource[]) => Promise<AssistantInsertion>
}

export interface SurfaceRegistry {
  surface: AssistantSurface | null
  register: (surface: AssistantSurface) => () => void
}
export const AssistantSurfaceContext = createContext<SurfaceRegistry>({
  surface: null,
  register: () => () => undefined
})

export function useAssistantSurface(): AssistantSurface | null {
  return useContext(AssistantSurfaceContext).surface
}

export function useRegisterAssistantSurface(surface: AssistantSurface | null): void {
  const { register } = useContext(AssistantSurfaceContext)
  const latest = useRef(surface)
  useLayoutEffect(() => {
    latest.current = surface
  }, [surface])
  const origin = surface?.origin
  const title = surface?.title
  useEffect(() => {
    if (!origin || !title) return
    return register({
      origin,
      title,
      capture: () => latest.current?.capture() ?? Promise.resolve([]),
      prepare: async (draft, sources) => {
        if (!latest.current?.prepare) throw new Error('Open an editor to insert this draft.')
        return latest.current.prepare(draft, sources)
      }
    })
  }, [origin, register, title])
}
