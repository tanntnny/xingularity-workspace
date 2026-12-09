import type { ReactElement } from 'react'
import {
  AppNavigationFooterRow,
  AppNavigationList,
  AppNavigationSection,
  AppNavigationSidebar,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  SidebarMenuAction,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  WorkspaceIconButton,
  WorkspaceTextFade,
  useSidebar
} from '@xingular/ui'
import { ChatIcon, MoreHorizontal, PanelLeft, Search, Trash2 } from '@xingular/ui/ui/icons'
import {
  getKeyboardShortcut,
  getKeyboardShortcutAriaKeyshortcuts
} from '../../../shared/keyboardShortcuts'
import type { KeyboardShortcutOverrides } from '../../../shared/types'
import type { SavedTaskView } from '../../../shared/workspaceApi'
import appLogo from '../../../../assets/logo.png'
import { APP_PAGE_ICONS } from '../lib/pageIcons'
import type { AppPage } from './navigation'

interface AppNavigationProps {
  page: AppPage
  taskViewId: string | null
  views: readonly SavedTaskView[]
  projectCount: number
  openTaskCount: number
  shortcutOverrides: KeyboardShortcutOverrides
  shortcutPlatform: string
  macosTrafficLightInset: boolean
  onNavigate: (page: AppPage) => void
  onOpenView: (viewId: string) => void
  onDeleteView: (viewId: string) => void
  onOpenSearch: () => void
  chatOpen: boolean
  onToggleChat: () => void
}

const WORKSPACE_PAGES: ReadonlyArray<{ id: AppPage; label: string }> = [
  { id: 'projects', label: 'Projects' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'resources', label: 'Resources' },
  { id: 'files', label: 'Workspace' }
]

export function AppNavigation({
  page,
  taskViewId,
  views,
  projectCount,
  openTaskCount,
  shortcutOverrides,
  shortcutPlatform,
  macosTrafficLightInset,
  onNavigate,
  onOpenView,
  onDeleteView,
  onOpenSearch,
  chatOpen,
  onToggleChat
}: AppNavigationProps): ReactElement {
  const { open, toggleSidebar } = useSidebar()
  const ariaShortcut = (action: 'searchPalette' | 'openSettings' | 'toggleSidebar'): string =>
    getKeyboardShortcutAriaKeyshortcuts(
      getKeyboardShortcut(action, shortcutOverrides, shortcutPlatform),
      shortcutPlatform
    )
  const sidebarLabel = open ? 'Collapse sidebar' : 'Expand sidebar'
  const SettingsIcon = APP_PAGE_ICONS.settings

  return (
    <AppNavigationSidebar
      collapsible="min"
      headerLayout="chrome"
      appearance="primary"
      macosTrafficLightInset={macosTrafficLightInset}
      brand={
        <>
          <WorkspaceIconButton
            icon={<PanelLeft aria-hidden="true" />}
            tooltip={sidebarLabel}
            aria-label={sidebarLabel}
            aria-expanded={open}
            aria-keyshortcuts={ariaShortcut('toggleSidebar')}
            borderless
            onClick={toggleSidebar}
          />
          <img src={appLogo} alt="" draggable={false} className="size-5 shrink-0 rounded-md" />
          <WorkspaceTextFade className="min-w-0 text-sm font-semibold" title="Xingular Workspace">
            Workspace
          </WorkspaceTextFade>
        </>
      }
      footer={
        <AppNavigationFooterRow>
          <WorkspaceIconButton
            icon={<ChatIcon aria-hidden="true" />}
            tooltip="Chat"
            aria-label="Chat"
            aria-expanded={chatOpen}
            data-testid="sidebar-chat"
            active={chatOpen}
            borderless
            onClick={onToggleChat}
          />
          <WorkspaceIconButton
            icon={<Search aria-hidden="true" />}
            tooltip="Search workspace"
            aria-label="Search workspace"
            aria-keyshortcuts={ariaShortcut('searchPalette')}
            data-testid="sidebar-command-palette"
            borderless
            onClick={onOpenSearch}
          />
          <WorkspaceIconButton
            icon={<SettingsIcon aria-hidden="true" />}
            tooltip="Settings"
            aria-label="Settings"
            aria-current={page === 'settings' ? 'page' : undefined}
            aria-keyshortcuts={ariaShortcut('openSettings')}
            data-testid="sidebar-page:settings"
            active={page === 'settings'}
            borderless
            onClick={() => onNavigate('settings')}
          />
        </AppNavigationFooterRow>
      }
    >
      <AppNavigationList>
        {WORKSPACE_PAGES.map(({ id, label }) => {
          const Icon = APP_PAGE_ICONS[id]
          const count = id === 'projects' ? projectCount : id === 'tasks' ? openTaskCount : 0
          const active = page === id && !(id === 'tasks' && taskViewId)
          return (
            <SidebarMenuItem key={id}>
              <SidebarMenuButton
                isActive={active}
                aria-current={active ? 'page' : undefined}
                onClick={() => onNavigate(id)}
                tooltip={label}
                aria-label={label}
                data-testid={`sidebar-page:${id}`}
              >
                <Icon aria-hidden="true" />
                <WorkspaceTextFade className="min-w-0 flex-1">{label}</WorkspaceTextFade>
              </SidebarMenuButton>
              {count > 0 ? <SidebarMenuBadge>{count > 99 ? '99+' : count}</SidebarMenuBadge> : null}
            </SidebarMenuItem>
          )
        })}
      </AppNavigationList>
      {views.length > 0 ? (
        <AppNavigationSection label="Task views">
          {views.map((view) => (
            <SidebarMenuItem key={view.id}>
              <SidebarMenuButton
                isActive={page === 'tasks' && taskViewId === view.id}
                aria-current={page === 'tasks' && taskViewId === view.id ? 'page' : undefined}
                labelOverflow="fade"
                onClick={() => onOpenView(view.id)}
                tooltip={view.name}
                aria-label={view.name}
                data-testid={`sidebar-view:${view.id}`}
              >
                <APP_PAGE_ICONS.tasks aria-hidden="true" />
                <WorkspaceTextFade className="min-w-0 flex-1">{view.name}</WorkspaceTextFade>
              </SidebarMenuButton>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <SidebarMenuAction
                    showOnHover
                    aria-label={`Manage ${view.name}`}
                    data-testid={`sidebar-view-actions:${view.id}`}
                  >
                    <MoreHorizontal aria-hidden="true" />
                  </SidebarMenuAction>
                </DropdownMenuTrigger>
                <DropdownMenuContent side="right" align="start">
                  <DropdownMenuItem
                    destructive
                    onSelect={() => onDeleteView(view.id)}
                    data-testid={`sidebar-view-delete:${view.id}`}
                  >
                    <Trash2 aria-hidden="true" />
                    Delete view
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </SidebarMenuItem>
          ))}
        </AppNavigationSection>
      ) : null}
    </AppNavigationSidebar>
  )
}
