import { useCallback, useMemo, useState, type ReactElement, type ReactNode } from 'react'
import { AssistantSurfaceContext, type AssistantSurface } from '../hooks/assistantSurface'

export function AssistantSurfaceProvider({ children }: { children: ReactNode }): ReactElement {
  const [entries, setEntries] = useState<Array<{ key: symbol; surface: AssistantSurface }>>([])
  const register = useCallback((surface: AssistantSurface) => {
    const key = Symbol()
    setEntries((current) => [...current, { key, surface }])
    return () => setEntries((current) => current.filter((entry) => entry.key !== key))
  }, [])
  const value = useMemo(
    () => ({ surface: entries.at(-1)?.surface ?? null, register }),
    [entries, register]
  )
  return (
    <AssistantSurfaceContext.Provider value={value}>{children}</AssistantSurfaceContext.Provider>
  )
}
