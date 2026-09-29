import { type DependencyList, useLayoutEffect, useMemo, useRef } from 'react'

function createNotebookEvent<T extends (...args: never[]) => unknown>(ref: { current: T }): T {
  return ((...args: Parameters<T>) => ref.current(...args)) as T
}

// Navigation handlers must not link the large App contexts from successive renders.
export function useNotebookEvent<T extends (...args: never[]) => unknown>(handler: T): T {
  return useAppCallback(handler, [])
}

export function useAppCallback<T extends (...args: never[]) => unknown>(
  handler: T,
  dependencies: DependencyList
): T {
  const handlerRef = useRef(handler)
  useLayoutEffect(() => {
    handlerRef.current = handler
  })
  // The factory reads the ref only when the returned event handler is called.
  // Identity follows the caller's dependencies; the callback owns only its live ref.
  // eslint-disable-next-line react-hooks/use-memo, react-hooks/exhaustive-deps
  return useMemo(() => createNotebookEvent(handlerRef), dependencies)
}
