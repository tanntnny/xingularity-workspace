import { create } from 'zustand'
import type {
  ProjectsWorkspaceFilterMode,
  ProjectsWorkspaceView
} from '../pages/ProjectsWorkspacePage'

export type AppPage = 'projects' | 'tasks' | 'resources' | 'settings'
export type SettingsTab = 'general' | 'data' | 'shortcuts' | 'agent'

interface NavigationState {
  page: AppPage
  projectId: string | null
  projectView: ProjectsWorkspaceView
  projectFilterMode: ProjectsWorkspaceFilterMode
  /** Saved task view in use; null shows the default table of all tasks. */
  taskViewId: string | null
  /** Task open in the edit dialog. */
  taskId: string | null
  /** Set while a task created from "New task" has not been saved yet. */
  draftTaskId: string | null
  milestone: { projectId: string; milestoneId: string; isNew?: boolean } | null
  addResourceRequest: boolean
  settingsTab: SettingsTab
  searchOpen: boolean
  goTo: (page: AppPage) => void
  openProject: (projectId: string | null, view?: ProjectsWorkspaceView) => void
  setProjectView: (view: ProjectsWorkspaceView) => void
  setProjectFilterMode: (mode: ProjectsWorkspaceFilterMode) => void
  openTaskView: (viewId: string | null) => void
  openTask: (taskId: string | null, options?: { draft?: boolean }) => void
  openMilestone: (
    target: { projectId: string; milestoneId: string; isNew?: boolean } | null
  ) => void
  requestAddResource: (requested: boolean) => void
  openSettings: (tab?: SettingsTab) => void
  setSearchOpen: (open: boolean) => void
}

export const useNavigation = create<NavigationState>((set) => ({
  page: 'projects',
  projectId: null,
  projectView: 'list',
  projectFilterMode: 'all',
  taskViewId: null,
  taskId: null,
  draftTaskId: null,
  milestone: null,
  addResourceRequest: false,
  settingsTab: 'general',
  searchOpen: false,
  goTo: (page) => set({ page, ...(page === 'projects' ? {} : {}) }),
  openProject: (projectId, view) =>
    set({ page: 'projects', projectId, projectView: projectId ? (view ?? 'home') : 'list' }),
  setProjectView: (projectView) => set({ projectView }),
  setProjectFilterMode: (projectFilterMode) => set({ projectFilterMode }),
  openTaskView: (taskViewId) => set({ page: 'tasks', taskViewId }),
  openTask: (taskId, options) =>
    set({ taskId, draftTaskId: taskId && options?.draft ? taskId : null }),
  openMilestone: (milestone) => set({ milestone }),
  requestAddResource: (addResourceRequest) => set({ addResourceRequest }),
  openSettings: (settingsTab) =>
    set((state) => ({ page: 'settings', settingsTab: settingsTab ?? state.settingsTab })),
  setSearchOpen: (searchOpen) => set({ searchOpen })
}))
