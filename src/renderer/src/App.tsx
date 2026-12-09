import { lazy, Suspense, useEffect, useMemo, useState, type ReactElement } from 'react'
import { Plus } from '@xingular/ui/ui/icons'
import { Button } from '@xingular/ui/ui/button'
import { Input } from '@xingular/ui/ui/input'
import { SidebarProvider } from '@xingular/ui/ui/sidebar'
import { AppShell } from '@xingular/ui/shell'
import {
  DocumentWorkspace,
  DocumentWorkspaceMain,
  DocumentWorkspaceMainContent,
  DocumentWorkspaceMainHeader,
  DocumentWorkspacePanel,
  DocumentWorkspacePanelContent,
  DocumentWorkspacePanelHeader,
  WorkspaceContextProvider,
  WorkspaceIconButton,
  WorkspacePageArea,
  WorkspaceResizableLayout,
  WorkspaceTabManager
} from '@xingular/ui/ui/document-workspace'
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage
} from '@xingular/ui/ui/breadcrumb'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@xingular/ui/ui/alert-dialog'
import { Toaster } from '@xingular/ui/ui/sonner'
import { getAppFontOption, getCodeFontOption } from '../../shared/fontCatalog'
import { getKeyboardShortcut, matchesKeyboardShortcut } from '../../shared/keyboardShortcuts'
import type { KeyboardShortcutActionId } from '../../shared/types'
import { fileDisplayName } from '../../shared/workspaceFiles'
import { createTasksPageViewState } from './lib/tasksPageViewState'
import { buildPageContext } from './lib/pageContext'
import { AppNavigation } from './app/AppNavigation'
import { SearchPalette } from './app/SearchPalette'
import * as actions from './app/actions'
import { setNavigationFlush, useNavigation } from './app/navigation'
import {
  loadWorkspace,
  refreshWorkspace,
  updatePreferences,
  useWorkspaceStore
} from './app/workspaceStore'
import { useAppPlatform } from './platform'
import { ProjectsWorkspacePage } from './pages/ProjectsWorkspacePage'
import {
  ProjectsWorkspaceBreadcrumb,
  ProjectsWorkspaceHeaderActions,
  ProjectsWorkspaceRightPanel,
  ProjectsWorkspaceSecondaryActions
} from './pages/ProjectsWorkspacePage'
import { ResourcesPage } from './pages/ResourcesPage'
import { getSettingsTabLabel } from './components/settings'
import { SettingsPage } from './pages/SettingsPage'
import { TasksPage } from './pages/TasksPage'
import { WorkspaceFilesPage, WorkspaceFilesPanel } from './pages/WorkspaceFilesPage'
import { flushWorkspaceNote } from './app/notePanelStore'
import { filesPageHasPanel } from './app/filesStore'
import * as fileActions from './app/fileActions'
import { FolderPlus } from '@xingular/ui/ui/icons'
import { APP_PAGE_ICONS } from './lib/pageIcons'
import { requireWorkspaceApi } from './platform'

// Opened on demand: their editors and calendars stay out of the shell's first load.
const TaskEditDialog = lazy(() =>
  import('./components/TaskEditDialog').then((module) => ({ default: module.TaskEditDialog }))
)
const AgentChatPanel = lazy(() =>
  import('./components/AgentChatPanel').then((module) => ({ default: module.AgentChatPanel }))
)
const MilestonePage = lazy(() =>
  import('./pages/MilestonePage').then((module) => ({ default: module.MilestonePage }))
)

const PAGE_LABELS = {
  projects: 'Projects',
  tasks: 'Tasks',
  resources: 'Resources',
  files: 'Workspace',
  settings: 'Settings'
} as const
const PANEL_WIDTH = 360

function PageBreadcrumb({ label, icon }: { label: string; icon: ReactElement }): ReactElement {
  return (
    <Breadcrumb>
      <BreadcrumbList className="text-muted-foreground">
        <BreadcrumbItem>
          <BreadcrumbPage className="flex items-center gap-1.5 text-sm text-foreground">
            {icon}
            {label}
          </BreadcrumbPage>
        </BreadcrumbItem>
      </BreadcrumbList>
    </Breadcrumb>
  )
}

export default function App(): ReactElement {
  const platform = useAppPlatform()
  const nav = useNavigation()
  const { phase, error, snapshot, preferences } = useWorkspaceStore()
  const [panelOpen, setPanelOpen] = useState(true)
  const [chatOpen, setChatOpen] = useState(false)
  const [projectToDelete, setProjectToDelete] = useState<string | null>(null)
  const [viewDraft, setViewDraft] = useState<{
    kind: 'table' | 'board' | 'calendar'
    config: Record<string, unknown>
    name: string
  } | null>(null)

  // ---- lifecycle ---------------------------------------------------------------------------
  useEffect(() => {
    const api = requireWorkspaceApi()
    void loadWorkspace().then(() => api.app.signalRendererReady())
    const offChanged = api.onChanged(() => void refreshWorkspace())
    setNavigationFlush(flushWorkspaceNote)
    const offClose = api.app.onPrepareToClose((request) => {
      void Promise.resolve(flushWorkspaceNote()).then(
        () => api.app.respondToPrepareToClose({ requestId: request.requestId, ok: true }),
        () => api.app.respondToPrepareToClose({ requestId: request.requestId, ok: false })
      )
    })
    const offReminder = api.reminders.onClick(({ taskId }) => nav.openTask(taskId))
    return () => {
      setNavigationFlush(null)
      offChanged()
      offClose()
      offReminder()
    }
    // The store handlers are stable; subscribe once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    document.documentElement.style.setProperty(
      '--app-font-family',
      getAppFontOption(preferences?.fontFamily).cssFamily
    )
    document.documentElement.style.setProperty(
      '--code-font-family',
      getCodeFontOption(preferences?.codeFontFamily).cssFamily
    )
  }, [preferences?.fontFamily, preferences?.codeFontFamily])

  const keyboardPlatform = platform.api?.ui.platform ?? 'win32'
  const shortcutOverrides = useMemo(
    () => preferences?.keyboardShortcuts ?? {},
    [preferences?.keyboardShortcuts]
  )
  useEffect(() => {
    const handler = (event: KeyboardEvent): void => {
      const matches = (id: KeyboardShortcutActionId): boolean =>
        matchesKeyboardShortcut(
          event,
          getKeyboardShortcut(id, shortcutOverrides, keyboardPlatform),
          keyboardPlatform
        )
      if (matches('searchPalette') || matches('commandPalette')) {
        event.preventDefault()
        nav.setSearchOpen(true)
      } else if (matches('openSettings')) {
        event.preventDefault()
        nav.openSettings()
      } else if (matches('toggleSidebar')) {
        event.preventDefault()
        void updatePreferences({ isSidebarCollapsed: !preferences?.isSidebarCollapsed })
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [keyboardPlatform, nav, preferences?.isSidebarCollapsed, shortcutOverrides])

  // ---- derived data --------------------------------------------------------------------------
  const projects = useMemo(() => snapshot?.projects ?? [], [snapshot])
  const tasks = useMemo(() => snapshot?.tasks ?? [], [snapshot])
  const views = useMemo(() => snapshot?.views ?? [], [snapshot])
  const selectedProject = projects.find((project) => project.id === nav.projectId) ?? null
  const activeView = views.find((view) => view.id === nav.taskViewId) ?? null
  const openTask = tasks.find((task) => task.id === nav.taskId) ?? null
  const milestoneTarget = nav.milestone
  const milestoneProject = milestoneTarget
    ? projects.find((project) => project.id === milestoneTarget.projectId)
    : undefined
  const milestone = milestoneProject?.milestones?.find((m) => m.id === milestoneTarget?.milestoneId)
  const openTaskCount = useMemo(
    () => tasks.filter((task) => task.status !== 'completed' && task.status !== 'canceled').length,
    [tasks]
  )
  const availableTags = useMemo(
    () => Array.from(new Set(tasks.flatMap((task) => task.tags))).sort(),
    [tasks]
  )
  const hasDetailsPanel =
    (nav.page === 'projects' &&
      Boolean(selectedProject) &&
      nav.projectView !== 'list' &&
      nav.projectView !== 'resources') ||
    (nav.page === 'files' && filesPageHasPanel(nav.fileSelection))
  const hasPanel = chatOpen || hasDetailsPanel
  const chatContext = useMemo(
    () =>
      buildPageContext({
        page: nav.page,
        projectName: selectedProject?.name ?? null,
        viewName: activeView?.name ?? null,
        taskTitle: openTask?.title ?? null,
        notePath:
          nav.page === 'files' && nav.fileSelection?.kind === 'file'
            ? nav.fileSelection.relPath
            : null,
        calendarMode:
          nav.page === 'tasks' && nav.taskPageState?.kind === 'calendar'
            ? nav.taskPageState.calendarMode
            : null
      }),
    [nav.page, nav.fileSelection, nav.taskPageState, selectedProject, activeView, openTask]
  )

  if (phase === 'loading') {
    return (
      <div className="grid h-screen place-items-center text-sm text-muted-foreground">Loading…</div>
    )
  }
  if (phase === 'error' || !snapshot || !preferences) {
    return (
      <div className="grid h-screen place-items-center p-8" role="alert">
        <div className="flex max-w-md flex-col items-center gap-3 text-center">
          <p className="text-sm">The workspace could not be opened.</p>
          <p className="break-all text-xs text-muted-foreground">{error}</p>
          <Button type="button" onClick={() => void platform.api?.ui.reloadApp()}>
            Reload
          </Button>
        </div>
      </div>
    )
  }

  // ---- page content ------------------------------------------------------------------------------
  const openProjectTarget = (projectId: string): void => nav.openProject(projectId)

  const content = ((): ReactElement => {
    if (nav.page === 'projects' && nav.projectId && !selectedProject) {
      return (
        <div className="grid h-full place-items-center p-8" role="status">
          <div className="flex flex-col items-center gap-3 text-sm">
            <p>This project is no longer available.</p>
            <Button onClick={() => nav.openProject(null)}>Show projects</Button>
          </div>
        </div>
      )
    }
    if (nav.page === 'tasks' && nav.taskViewId && !activeView) {
      return (
        <div className="grid h-full place-items-center p-8" role="status">
          <div className="flex flex-col items-center gap-3 text-sm">
            <p>This task view is no longer available.</p>
            <Button onClick={() => nav.openTaskView(null)}>Show tasks</Button>
          </div>
        </div>
      )
    }
    switch (nav.page) {
      case 'tasks':
        return (
          <TasksPage
            key={activeView?.id ?? 'all-tasks'}
            projects={projects}
            tasks={tasks}
            view={activeView}
            tabViewState={nav.taskPageState ?? createTasksPageViewState(activeView)}
            onTabViewStateChange={nav.setTaskPageState}
            weeklyHourHeightPx={preferences.calendarWeeklyHourHeightPx}
            onWeeklyHourHeightChange={(heightPx) =>
              void updatePreferences({ calendarWeeklyHourHeightPx: heightPx })
            }
            onOpenTask={(taskId) => nav.openTask(taskId)}
            onDuplicateTask={async (taskId) => {
              await actions.duplicateTask(taskId)
            }}
            onUpdateTask={(taskId, patch) => void actions.updateTask(taskId, patch)}
            onDeleteTask={(taskId) => void actions.deleteTask(taskId)}
            onCreateTaskOn={(schedule) =>
              actions.createTask(undefined, 'New task', undefined, schedule) as Promise<never>
            }
            onViewChange={(viewId, patch) => void actions.updateTaskView(viewId, patch)}
            onSaveAsView={({ kind, config }) =>
              setViewDraft({ kind, config, name: kind === 'table' ? 'Task table' : `Task ${kind}` })
            }
          />
        )
      case 'resources':
        return (
          <ResourcesPage
            projects={projects}
            resources={snapshot.resources}
            relations={snapshot.relations}
            addResourceRequest={nav.addResourceRequest}
            onAddResourceRequestHandled={() => nav.requestAddResource(false)}
            onCreateResource={async (input) => {
              await actions.createResource(input)
            }}
            onUpdateResource={actions.updateResource}
            onSetResourceProjectLinks={actions.setResourceProjectLinks}
            onRemoveResource={actions.removeResource}
            onOpenResource={actions.openResource}
            onRevealResource={actions.revealResource}
            onRefreshResource={actions.refreshResource}
            onPreviewResource={(resourceId) => requireWorkspaceApi().resources.preview(resourceId)}
            onChoosePath={(target) => requireWorkspaceApi().resources.choose(target)}
          />
        )
      case 'files':
        return <WorkspaceFilesPage folders={snapshot.folders} />
      case 'settings':
        return <SettingsPage tab={nav.settingsTab} onTabChange={nav.openSettings} />
      case 'projects':
      default:
        return (
          <ProjectsWorkspacePage
            projects={projects}
            tasks={tasks}
            favoriteProjectIds={preferences.favoriteProjectIds}
            selectedProjectId={nav.projectId}
            view={nav.projectView}
            filterMode={nav.projectFilterMode}
            onFilterModeChange={nav.setProjectFilterMode}
            onUpdateProjectProperties={(projectId, patch) =>
              void actions.saveProjectProperties(projectId, patch)
            }
            onOpenProject={openProjectTarget}
            onToggleProjectFavorite={(projectId) => void actions.toggleProjectFavorite(projectId)}
            onToggleProjectArchive={(projectId) => void actions.toggleProjectArchive(projectId)}
            onDeleteProject={setProjectToDelete}
            onOpenProjectUpdates={(projectId) => nav.openProject(projectId, 'pulse')}
            onCreateProjectUpdate={actions.createUpdate}
            onUpdateProjectUpdate={actions.editUpdate}
            onDeleteProjectUpdate={actions.removeUpdate}
            resources={snapshot.resources}
            relations={snapshot.relations}
            onAddResource={async (projectId, input) => {
              await actions.createResource(input, [projectId])
            }}
            addResourceRequestProjectId={nav.addResourceRequest ? nav.projectId : null}
            onAddResourceRequestHandled={() => nav.requestAddResource(false)}
            onUpdateResource={actions.updateResource}
            onDetachResource={actions.detachResource}
            onOpenResource={actions.openResource}
            onRevealResource={actions.revealResource}
            onRefreshResource={actions.refreshResource}
            onPreviewResource={(resourceId) => requireWorkspaceApi().resources.preview(resourceId)}
            onChoosePath={(target) => requireWorkspaceApi().resources.choose(target)}
            onCreateTask={(projectId, title, milestoneId) =>
              actions.createTask(projectId, title, milestoneId)
            }
            onCreateMilestone={actions.createMilestone}
            onUpdateMilestone={actions.updateMilestone}
            onDeleteMilestone={actions.deleteMilestone}
            onReorderMilestones={actions.reorderMilestones}
            onOpenMilestoneDialog={(projectId, milestoneId) =>
              nav.openMilestone({ projectId, milestoneId })
            }
            onUpdateProject={(projectId, draft) => void actions.updateProject(projectId, draft)}
            onUpdateTask={(taskId, patch) => void actions.updateTask(taskId, patch)}
            onDeleteTask={(taskId) => void actions.deleteTask(taskId)}
            onDuplicateTask={async (taskId) => {
              await actions.duplicateTask(taskId)
            }}
            onOpenTask={(taskId) => nav.openTask(taskId)}
          />
        )
    }
  })()

  const PageIcon = APP_PAGE_ICONS[nav.page]
  const projectsList = nav.page === 'projects' && nav.projectView === 'list'
  const heading = projectsList
    ? PAGE_LABELS.projects
    : nav.page === 'settings'
      ? getSettingsTabLabel(nav.settingsTab)
      : undefined
  const breadcrumb =
    nav.page === 'projects' ? (
      <ProjectsWorkspaceBreadcrumb
        project={selectedProject}
        view={nav.projectView}
        onOpenAllProjects={() => nav.openProject(null)}
        onOpenProjectHome={() => selectedProject && nav.openProject(selectedProject.id, 'home')}
      />
    ) : (
      <PageBreadcrumb
        label={nav.page === 'tasks' && activeView ? activeView.name : PAGE_LABELS[nav.page]}
        icon={<PageIcon size={14} strokeWidth={1.8} aria-hidden="true" />}
      />
    )

  const addAction = (label: string, testId: string, onClick: () => void): ReactElement => (
    <WorkspaceIconButton
      icon={<Plus size={18} aria-hidden="true" />}
      label={label}
      variant="accent"
      borderless
      aria-label={label}
      title={label}
      data-testid={testId}
      onClick={onClick}
    />
  )
  const primaryAction =
    nav.page === 'projects' ? (
      projectsList ? (
        <Button data-testid="new-project" onClick={() => void actions.createProject()}>
          <Plus aria-hidden="true" />
          New project
        </Button>
      ) : (
        <ProjectsWorkspaceHeaderActions
          project={selectedProject}
          onDelete={() => selectedProject && setProjectToDelete(selectedProject.id)}
        />
      )
    ) : nav.page === 'tasks' ? (
      addAction('New task', 'new-task', () => void actions.startNewTask())
    ) : nav.page === 'resources' ? (
      addAction('Add resource', 'new-resource', () => nav.requestAddResource(true))
    ) : nav.page === 'files' ? (
      <WorkspaceIconButton
        icon={<FolderPlus size={18} aria-hidden="true" />}
        label="Add folder"
        variant="accent"
        borderless
        aria-label="Add folder"
        title="Add folder"
        data-testid="add-workspace-folder"
        onClick={() => void fileActions.addFolder()}
      />
    ) : null

  const projectForDelete = projects.find((project) => project.id === projectToDelete)
  const linkedTaskCount = projectForDelete
    ? tasks.filter((task) => task.projectId === projectForDelete.id).length
    : 0
  const macos = platform.api?.ui.platform === 'darwin'
  const tabs = nav.tabs.map((tab) => {
    const Icon = APP_PAGE_ICONS[tab.page]
    const project = projects.find((item) => item.id === tab.projectId)
    const view = views.find((item) => item.id === tab.taskViewId)
    const selection = tab.fileSelection
    const folder = snapshot.folders.find((item) => item.id === selection?.folderId)
    const label =
      tab.page === 'files' && selection
        ? selection.kind === 'root'
          ? (folder?.name ?? 'Workspace')
          : fileDisplayName(selection.relPath)
        : tab.page === 'projects' && tab.projectId
          ? (project?.name ?? 'Project unavailable')
          : tab.page === 'tasks' && tab.taskViewId
            ? (view?.name ?? 'View unavailable')
            : tab.page === 'tasks' && tab.taskPageState?.kind === 'calendar'
              ? `Calendar ${tab.taskPageState.calendarMode}`
              : PAGE_LABELS[tab.page]
    return {
      id: tab.id,
      label,
      icon: <Icon aria-hidden="true" />,
      contentId: `workspace-page:${tab.id}`
    }
  })

  return (
    <div className="flex h-screen">
      <SidebarProvider
        className={
          macos
            ? 'h-full app-shell-backdrop app-shell-backdrop-native'
            : 'h-full app-shell-backdrop'
        }
        open={!preferences.isSidebarCollapsed}
        onOpenChange={(open) => void updatePreferences({ isSidebarCollapsed: !open })}
      >
        <WorkspaceContextProvider
          hasPanel={hasPanel}
          panelOpen={chatOpen || panelOpen}
          onTogglePanel={() => (chatOpen ? setChatOpen(false) : setPanelOpen((open) => !open))}
        >
          <AppShell
            className="text-foreground antialiased"
            navigation={
              <AppNavigation
                page={nav.page}
                taskViewId={nav.taskViewId}
                views={views}
                projectCount={projects.filter((project) => project.state === 'active').length}
                openTaskCount={openTaskCount}
                shortcutOverrides={shortcutOverrides}
                shortcutPlatform={keyboardPlatform}
                macosTrafficLightInset={macos}
                onNavigate={(page) => (page === 'settings' ? nav.openSettings() : nav.goTo(page))}
                onOpenView={nav.openTaskView}
                onDeleteView={(viewId) => void actions.deleteTaskView(viewId)}
                onOpenSearch={() => nav.setSearchOpen(true)}
                chatOpen={chatOpen}
                onToggleChat={() => setChatOpen((open) => !open)}
              />
            }
          >
            <div className="flex h-full min-w-0 flex-col">
              <WorkspacePageArea className="ml-0 mr-0">
                <DocumentWorkspace hasPanel={hasPanel} className="!rounded-none border-0">
                  <DocumentWorkspaceMainHeader
                    density="compact-tabs"
                    heading={heading}
                    breadcrumb={heading ? undefined : breadcrumb}
                    showSecondaryRow={nav.page !== 'settings'}
                    tabs={
                      <WorkspaceTabManager
                        className="w-full"
                        compact
                        tabs={tabs}
                        activeTabId={nav.activeTabId}
                        onSelectTab={nav.selectTab}
                        onCloseTab={nav.closeTab}
                        onAddTab={nav.addTab}
                        tabsLabel="Open pages"
                      />
                    }
                    primaryRightActions={primaryAction}
                    secondaryActions={
                      nav.page === 'projects' ? (
                        <ProjectsWorkspaceSecondaryActions
                          view={nav.projectView}
                          project={selectedProject}
                          onViewChange={nav.setProjectView}
                        />
                      ) : null
                    }
                  />
                  <DocumentWorkspaceMain>
                    <WorkspaceResizableLayout
                      hasPanel={hasPanel}
                      panelWidth={PANEL_WIDTH}
                      panelKey={chatOpen ? 'chat' : nav.page === 'files' ? 'files' : 'projects'}
                      panelCollapsed={!chatOpen && !panelOpen}
                      onPanelCollapsedChange={(collapsed) =>
                        chatOpen ? setChatOpen(false) : setPanelOpen(!collapsed)
                      }
                    >
                      <DocumentWorkspaceMainContent
                        className={nav.page === 'files' ? '!px-0' : undefined}
                      >
                        <div
                          id={`workspace-page:${nav.activeTabId}`}
                          role="tabpanel"
                          aria-labelledby={`workspace-tab:${nav.activeTabId}`}
                          key={`${nav.activeTabId}:${nav.page}:${nav.page === 'files' ? '' : (nav.projectId ?? '')}:${nav.taskViewId ?? ''}`}
                          className="motion-workspace-content h-full w-full"
                        >
                          {content}
                        </div>
                      </DocumentWorkspaceMainContent>
                      {hasPanel ? (
                        <DocumentWorkspacePanel>
                          {nav.page === 'files' && !chatOpen ? (
                            <WorkspaceFilesPanel />
                          ) : (
                            <div className="flex h-full flex-col">
                              <DocumentWorkspacePanelHeader
                                leading={chatOpen ? 'Chat' : 'Details'}
                              />
                              <DocumentWorkspacePanelContent className="overflow-hidden">
                                {chatOpen ? (
                                  <Suspense fallback={null}>
                                    <AgentChatPanel context={chatContext} />
                                  </Suspense>
                                ) : (
                                  <ProjectsWorkspaceRightPanel
                                    projects={projects}
                                    tasks={tasks}
                                    favoriteProjectIds={preferences.favoriteProjectIds}
                                    selectedProjectId={nav.projectId}
                                    onToggleProjectFavorite={(projectId) =>
                                      void actions.toggleProjectFavorite(projectId)
                                    }
                                    onToggleProjectArchive={(projectId) =>
                                      void actions.toggleProjectArchive(projectId)
                                    }
                                    onUpdateProjectProperties={(projectId, patch) =>
                                      void actions.saveProjectProperties(projectId, patch)
                                    }
                                    onCreateMilestone={async (projectId) => {
                                      const created = await actions.createMilestone(
                                        projectId,
                                        'New milestone'
                                      )
                                      nav.openMilestone({
                                        projectId,
                                        milestoneId: created.id,
                                        isNew: true
                                      })
                                    }}
                                    onOpenMilestone={(projectId, milestoneId) =>
                                      nav.openMilestone({ projectId, milestoneId })
                                    }
                                  />
                                )}
                              </DocumentWorkspacePanelContent>
                            </div>
                          )}
                        </DocumentWorkspacePanel>
                      ) : null}
                    </WorkspaceResizableLayout>
                  </DocumentWorkspaceMain>
                </DocumentWorkspace>
              </WorkspacePageArea>
            </div>
          </AppShell>
        </WorkspaceContextProvider>
      </SidebarProvider>

      <SearchPalette />

      {openTask ? (
        <Suspense fallback={null}>
          <TaskEditDialog
            key={openTask.id}
            task={openTask}
            isNewTask={nav.draftTaskId === openTask.id}
            projects={projects}
            tasks={tasks}
            availableTags={availableTags}
            onClose={() => nav.openTask(null)}
            onSave={(taskId, patch) => actions.updateTask(taskId, patch)}
            onDelete={(taskId) => void actions.deleteTask(taskId)}
            onDuplicate={async (taskId) => {
              await actions.duplicateTask(taskId)
            }}
            onConfigureRecurrence={actions.configureRecurrence}
          />
        </Suspense>
      ) : null}

      {milestoneTarget && milestoneProject && milestone ? (
        <Suspense fallback={null}>
          <MilestonePage
            project={milestoneProject}
            milestone={milestone}
            tasks={tasks.filter((task) => task.milestoneId === milestone.id)}
            isNewMilestone={milestoneTarget.isNew}
            onClose={() => nav.openMilestone(null)}
            onUpdateMilestone={(milestoneId, patch) =>
              actions.updateMilestone(milestoneProject.id, milestoneId, patch)
            }
            onCreateTask={(milestoneId) =>
              actions.createTask(milestoneProject.id, 'New task', milestoneId)
            }
            onOpenTask={(taskId) => nav.openTask(taskId)}
            onUpdateTask={(taskId, patch) => void actions.updateTask(taskId, patch)}
            onDeleteTask={(taskId) => void actions.deleteTask(taskId)}
            onDeleteMilestone={() => {
              void actions.deleteMilestone(milestoneProject.id, milestone.id)
              nav.openMilestone(null)
            }}
          />
        </Suspense>
      ) : null}

      <AlertDialog
        open={Boolean(projectForDelete)}
        onOpenChange={(open) => {
          if (!open) setProjectToDelete(null)
        }}
      >
        <AlertDialogContent data-testid="delete-project-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {projectForDelete?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {linkedTaskCount > 0
                ? `This project has ${linkedTaskCount} task${linkedTaskCount === 1 ? '' : 's'}. Keep them without a project, or delete them with it. This cannot be undone.`
                : 'Its milestones and updates are deleted too. This cannot be undone.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            {linkedTaskCount > 0 ? (
              <AlertDialogAction
                data-testid="delete-project-unassign"
                onClick={() =>
                  projectForDelete && void actions.deleteProject(projectForDelete.id, 'unassign')
                }
              >
                Keep tasks
              </AlertDialogAction>
            ) : null}
            <AlertDialogAction
              data-testid="delete-project-confirm"
              onClick={() =>
                projectForDelete &&
                void actions.deleteProject(
                  projectForDelete.id,
                  linkedTaskCount > 0 ? 'delete' : 'unassign'
                )
              }
            >
              {linkedTaskCount > 0 ? 'Delete with tasks' : 'Delete'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={Boolean(viewDraft)}
        onOpenChange={(open) => {
          if (!open) setViewDraft(null)
        }}
      >
        <AlertDialogContent data-testid="save-view-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>Save view</AlertDialogTitle>
            <AlertDialogDescription>
              Saved views keep their filters and layout and appear in the sidebar.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Input
            autoFocus
            aria-label="View name"
            data-testid="save-view-name"
            value={viewDraft?.name ?? ''}
            onChange={(event) =>
              setViewDraft((draft) => (draft ? { ...draft, name: event.target.value } : draft))
            }
          />
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              data-testid="save-view-confirm"
              disabled={!viewDraft?.name.trim()}
              onClick={() => {
                if (!viewDraft?.name.trim()) return
                void actions
                  .saveTaskView({
                    name: viewDraft.name.trim(),
                    kind: viewDraft.kind,
                    config: viewDraft.config
                  })
                  .then((id) => {
                    if (id) nav.openTaskView(id)
                  })
              }}
            >
              Save
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <Toaster position="bottom-right" richColors closeButton />
    </div>
  )
}
