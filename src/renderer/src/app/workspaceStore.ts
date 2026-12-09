import { toast } from 'sonner'
import { create } from 'zustand'
import type { CalendarTask } from '../../../shared/types'
import type {
  AppPreferences,
  AppPreferencesUpdate,
  WorkspaceSnapshot
} from '../../../shared/workspaceApi'
import { requireWorkspaceApi } from '../platform'

interface WorkspaceState {
  phase: 'loading' | 'ready' | 'error'
  error: string | null
  snapshot: WorkspaceSnapshot | null
  preferences: AppPreferences | null
}

export const useWorkspaceStore = create<WorkspaceState>(() => ({
  phase: 'loading',
  error: null,
  snapshot: null,
  preferences: null
}))

let refreshInFlight: Promise<void> | null = null
let refreshQueued = false
const startupDiagnostics =
  new URLSearchParams(window.location.search).get('startupDiagnostics') === '1'
let firstSnapshot = true

/** Reads the whole snapshot. Overlapping requests collapse into one follow-up read. */
export function refreshWorkspace(): Promise<void> {
  if (refreshInFlight) {
    refreshQueued = true
    return refreshInFlight
  }
  refreshInFlight = (async () => {
    try {
      do {
        refreshQueued = false
        const measureSnapshot = startupDiagnostics && firstSnapshot
        firstSnapshot = false
        if (measureSnapshot) console.info('xworkspace:startup:snapshot-start')
        let snapshot: WorkspaceSnapshot
        try {
          snapshot = await requireWorkspaceApi().snapshot()
          if (measureSnapshot) console.info('xworkspace:startup:snapshot-end')
        } catch (error) {
          if (measureSnapshot) console.info('xworkspace:startup:snapshot-error')
          throw error
        }
        useWorkspaceStore.setState({ snapshot, phase: 'ready', error: null })
      } while (refreshQueued)
    } catch (error) {
      useWorkspaceStore.setState({
        phase: 'error',
        error: error instanceof Error ? error.message : String(error)
      })
    } finally {
      refreshInFlight = null
    }
  })()
  return refreshInFlight
}

export async function loadWorkspace(): Promise<void> {
  const api = requireWorkspaceApi()
  const preferences = await api.preferences.get()
  useWorkspaceStore.setState({ preferences })
  await refreshWorkspace()
}

export function reportError(error: unknown, fallback = 'Something went wrong'): void {
  const message =
    error instanceof Error ? error.message : typeof error === 'string' ? error : fallback
  toast.error(message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
}

/** Runs a core operation and reloads. Errors are reported and re-thrown for callers that care. */
export async function runOperation<T = unknown>(operation: string, input: unknown): Promise<T> {
  try {
    const result = await requireWorkspaceApi().execute<T>(operation, input)
    await refreshWorkspace()
    return result
  } catch (error) {
    reportError(error)
    await refreshWorkspace()
    throw error
  }
}

/** Shows an edit at once, then lets the write and the reload confirm or undo it. */
export function patchTaskLocally(taskId: string, patch: Partial<CalendarTask>): void {
  useWorkspaceStore.setState((state) =>
    state.snapshot
      ? {
          snapshot: {
            ...state.snapshot,
            tasks: state.snapshot.tasks.map((task) =>
              task.id === taskId ? { ...task, ...patch } : task
            )
          }
        }
      : state
  )
}

export async function updatePreferences(patch: AppPreferencesUpdate): Promise<void> {
  const previous = useWorkspaceStore.getState().preferences
  if (previous) {
    useWorkspaceStore.setState({
      preferences: { ...previous, ...patch, profile: { ...previous.profile, ...patch.profile } }
    })
  }
  try {
    useWorkspaceStore.setState({
      preferences: await requireWorkspaceApi().preferences.update(patch)
    })
  } catch (error) {
    useWorkspaceStore.setState({ preferences: previous })
    reportError(error)
  }
}
