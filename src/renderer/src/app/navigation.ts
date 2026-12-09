import { create } from 'zustand'
import { parentDir, type WorkspaceFileRef } from '../../../shared/workspaceFiles'
import type { TasksPageViewState } from '../lib/tasksPageViewState'
import type {
  ProjectsWorkspaceFilterMode,
  ProjectsWorkspaceView
} from '../pages/ProjectsWorkspacePage'

export type AppPage = 'projects' | 'tasks' | 'resources' | 'files' | 'settings'
export type FileSelection =
  | ({ kind: 'file' } & WorkspaceFileRef)
  | ({ kind: 'folder' } & WorkspaceFileRef)
  | { kind: 'root'; folderId: string }
export type SettingsTab = 'general' | 'data' | 'shortcuts' | 'agent'

export interface TabState {
  page: AppPage
  projectId: string | null
  projectView: ProjectsWorkspaceView
  projectFilterMode: ProjectsWorkspaceFilterMode
  taskViewId: string | null
  taskPageState: TasksPageViewState | null
  taskId: string | null
  draftTaskId: string | null
  milestone: { projectId: string; milestoneId: string; isNew?: boolean } | null
  addResourceRequest: boolean
  settingsTab: SettingsTab
  fileSelection: FileSelection | null
}
export type NavigationTab = TabState & { id: string }
export const NAVIGATION_STORAGE_KEY = 'workspace.navigation.tabs'

interface NavigationState extends TabState {
  tabs: NavigationTab[]
  activeTabId: string
  searchOpen: boolean
  addTab: () => void
  selectTab: (id: string) => void
  closeTab: (id: string) => void
  moveFileSelections: (ref: WorkspaceFileRef, toFolderId: string, toRelPath: string) => void
  removeFileSelections: (ref: WorkspaceFileRef) => void
  removeFolderSelections: (folderId: string) => void
  goTo: (page: AppPage) => void
  selectFile: (selection: FileSelection | null) => void
  openProject: (projectId: string | null, view?: ProjectsWorkspaceView) => void
  setProjectView: (view: ProjectsWorkspaceView) => void
  setProjectFilterMode: (mode: ProjectsWorkspaceFilterMode) => void
  openTaskView: (viewId: string | null) => void
  setTaskPageState: (state: TasksPageViewState) => void
  openTask: (taskId: string | null, options?: { draft?: boolean }) => void
  openMilestone: (target: TabState['milestone']) => void
  requestAddResource: (requested: boolean) => void
  openSettings: (tab?: SettingsTab) => void
  setSearchOpen: (open: boolean) => void
}

const defaults = (): TabState => ({
  page: 'projects',
  projectId: null,
  projectView: 'list',
  projectFilterMode: 'all',
  taskViewId: null,
  taskPageState: null,
  taskId: null,
  draftTaskId: null,
  milestone: null,
  addResourceRequest: false,
  settingsTab: 'general',
  fileSelection: null
})
const newTab = (): NavigationTab => ({
  id: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`,
  ...defaults()
})
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isNullableString = (value: unknown): value is string | null =>
  value === null || typeof value === 'string'
const isOneOf = <T extends string>(value: unknown, values: readonly T[]): value is T =>
  typeof value === 'string' && values.includes(value as T)

function restoreTab(value: unknown): NavigationTab | null {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    !value.id ||
    !isOneOf(value.page, ['projects', 'tasks', 'resources', 'files', 'settings']) ||
    !isNullableString(value.projectId) ||
    !isOneOf(value.projectView, ['list', 'home', 'pulse', 'resources']) ||
    !isOneOf(value.projectFilterMode, ['all', 'favorites', 'archived']) ||
    !isNullableString(value.taskViewId) ||
    !isOneOf(value.settingsTab, ['general', 'data', 'shortcuts', 'agent'])
  )
    return null
  const selection = value.fileSelection
  if (
    selection !== null &&
    (!isRecord(selection) ||
      !isOneOf(selection.kind, ['root', 'folder', 'file']) ||
      typeof selection.folderId !== 'string' ||
      !selection.folderId ||
      (selection.kind !== 'root' && (typeof selection.relPath !== 'string' || !selection.relPath)))
  )
    return null
  return {
    ...defaults(),
    id: value.id,
    page: value.page,
    projectId: value.projectId,
    projectView: value.projectView,
    projectFilterMode: value.projectFilterMode,
    taskViewId: value.taskViewId,
    taskPageState: restoreTaskPageState(value.taskPageState),
    settingsTab: value.settingsTab,
    fileSelection: selection as FileSelection | null
  }
}

function restoreTaskPageState(value: unknown): TasksPageViewState | null {
  if (
    !isRecord(value) ||
    !isOneOf(value.kind, ['table', 'board', 'calendar']) ||
    !isOneOf(value.calendarMode, ['month', 'week', 'day']) ||
    typeof value.selectedDate !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value.selectedDate) ||
    !Number.isFinite(Date.parse(value.selectedDate)) ||
    !isOneOf(value.groupBy, ['none', 'status', 'priority', 'project', 'type', 'milestone']) ||
    !isRecord(value.filters) ||
    Object.entries(value.filters).some(([key, item]) =>
      key === 'searchQuery'
        ? typeof item !== 'string'
        : !Array.isArray(item) || item.some((v: unknown) => typeof v !== 'string')
    ) ||
    !(
      value.sortState === null ||
      (isRecord(value.sortState) &&
        typeof value.sortState.columnId === 'string' &&
        isOneOf(value.sortState.direction, ['asc', 'desc']))
    )
  )
    return null
  return value as unknown as TasksPageViewState
}

function initialTabs(): { tabs: NavigationTab[]; activeTabId: string } {
  try {
    const raw = globalThis.localStorage?.getItem(NAVIGATION_STORAGE_KEY)
    const saved: unknown = raw ? JSON.parse(raw) : null
    if (
      isRecord(saved) &&
      saved.version === 1 &&
      Array.isArray(saved.tabs) &&
      saved.tabs.length > 0 &&
      typeof saved.activeTabId === 'string'
    ) {
      const tabs = saved.tabs.map(restoreTab)
      if (
        tabs.every((tab): tab is NavigationTab => tab !== null) &&
        new Set(tabs.map((tab) => tab.id)).size === tabs.length &&
        tabs.some((tab) => tab.id === saved.activeTabId)
      ) {
        return { tabs, activeTabId: saved.activeTabId }
      }
    }
  } catch {
    // Storage can be unavailable or contain invalid JSON.
  }
  const tab = newTab()
  return { tabs: [tab], activeTabId: tab.id }
}

let flushBeforeNavigation: (() => Promise<void> | null) | null = null
export function setNavigationFlush(flush: (() => Promise<void> | null) | null): void {
  flushBeforeNavigation = flush
}
function afterFlush(action: () => void): void {
  const pending = flushBeforeNavigation?.()
  if (pending) void pending.then(action).catch(() => undefined)
  else action()
}

const initial = initialTabs()
export const useNavigation = create<NavigationState>((set) => {
  const update = (patch: Partial<TabState>): void =>
    set((state) => ({
      ...patch,
      tabs: state.tabs.map((tab) => (tab.id === state.activeTabId ? { ...tab, ...patch } : tab))
    }))
  return {
    ...initial.tabs[0],
    ...initial.tabs.find((tab) => tab.id === initial.activeTabId),
    ...initial,
    searchOpen: false,
    addTab: () =>
      afterFlush(() =>
        set((state) => {
          const tab = newTab()
          return { ...tab, tabs: [...state.tabs, tab], activeTabId: tab.id }
        })
      ),
    selectTab: (id) =>
      afterFlush(() =>
        set((state) => {
          const tab = state.tabs.find((item) => item.id === id)
          return tab ? { ...tab, activeTabId: id } : state
        })
      ),
    closeTab: (id) =>
      afterFlush(() =>
        set((state) => {
          const index = state.tabs.findIndex((tab) => tab.id === id)
          if (index < 0) return state
          const tabs = state.tabs.filter((tab) => tab.id !== id)
          if (!tabs.length) {
            const tab = newTab()
            return { ...tab, tabs: [tab], activeTabId: tab.id }
          }
          if (state.activeTabId !== id) return { tabs }
          const tab = tabs[Math.min(index, tabs.length - 1)]
          return { ...tab, tabs, activeTabId: tab.id }
        })
      ),
    moveFileSelections: (ref, toFolderId, toRelPath) =>
      set((state) => {
        const tabs = state.tabs.map((tab) => {
          const selection = tab.fileSelection
          if (
            !selection ||
            selection.kind === 'root' ||
            selection.folderId !== ref.folderId ||
            (selection.relPath !== ref.relPath && !selection.relPath.startsWith(`${ref.relPath}/`))
          )
            return tab
          return {
            ...tab,
            fileSelection: {
              ...selection,
              folderId: toFolderId,
              relPath: `${toRelPath}${selection.relPath.slice(ref.relPath.length)}`
            }
          }
        })
        return {
          tabs,
          fileSelection: tabs.find((tab) => tab.id === state.activeTabId)?.fileSelection ?? null
        }
      }),
    removeFileSelections: (ref) =>
      set((state) => {
        const parent = parentDir(ref.relPath)
        const tabs = state.tabs.map((tab) => {
          const selection = tab.fileSelection
          if (
            !selection ||
            selection.kind === 'root' ||
            selection.folderId !== ref.folderId ||
            (selection.relPath !== ref.relPath && !selection.relPath.startsWith(`${ref.relPath}/`))
          )
            return tab
          const fileSelection: FileSelection = parent
            ? { kind: 'folder', folderId: ref.folderId, relPath: parent }
            : { kind: 'root', folderId: ref.folderId }
          return { ...tab, fileSelection }
        })
        return {
          tabs,
          fileSelection: tabs.find((tab) => tab.id === state.activeTabId)?.fileSelection ?? null
        }
      }),
    removeFolderSelections: (folderId) =>
      set((state) => {
        const tabs = state.tabs.map((tab) =>
          tab.fileSelection?.folderId === folderId ? { ...tab, fileSelection: null } : tab
        )
        return {
          tabs,
          fileSelection: tabs.find((tab) => tab.id === state.activeTabId)?.fileSelection ?? null
        }
      }),
    selectFile: (fileSelection) => afterFlush(() => update({ page: 'files', fileSelection })),
    goTo: (page) => afterFlush(() => update({ page })),
    openProject: (projectId, view) =>
      afterFlush(() =>
        update({ page: 'projects', projectId, projectView: projectId ? (view ?? 'home') : 'list' })
      ),
    setProjectView: (projectView) => update({ projectView }),
    setProjectFilterMode: (projectFilterMode) => update({ projectFilterMode }),
    openTaskView: (taskViewId) =>
      afterFlush(() => update({ page: 'tasks', taskViewId, taskPageState: null })),
    setTaskPageState: (taskPageState) => update({ taskPageState }),
    openTask: (taskId, options) =>
      update({ taskId, draftTaskId: taskId && options?.draft ? taskId : null }),
    openMilestone: (milestone) => update({ milestone }),
    requestAddResource: (addResourceRequest) => update({ addResourceRequest }),
    openSettings: (settingsTab) =>
      afterFlush(() =>
        set((state) => {
          const patch = { page: 'settings' as const, settingsTab: settingsTab ?? state.settingsTab }
          return {
            ...patch,
            tabs: state.tabs.map((tab) =>
              tab.id === state.activeTabId ? { ...tab, ...patch } : tab
            )
          }
        })
      ),
    setSearchOpen: (searchOpen) => set({ searchOpen })
  }
})

useNavigation.subscribe(({ tabs, activeTabId }) => {
  try {
    const savedTabs = tabs.map(
      ({
        id,
        page,
        projectId,
        projectView,
        projectFilterMode,
        taskViewId,
        taskPageState,
        settingsTab,
        fileSelection
      }) => ({
        id,
        page,
        projectId,
        projectView,
        projectFilterMode,
        taskViewId,
        taskPageState,
        settingsTab,
        fileSelection
      })
    )
    globalThis.localStorage?.setItem(
      NAVIGATION_STORAGE_KEY,
      JSON.stringify({ version: 1, tabs: savedTabs, activeTabId })
    )
  } catch {
    // Navigation remains usable when storage is unavailable.
  }
})
