import type { ReactElement } from 'react'
import {
  AppNavigationBrand,
  AppNavigationGroup,
  AppNavigationSidebar,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  SidebarMenuAction,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  WorkspaceTextFade
} from '@xingular/ui'
import { MoreHorizontal, Search, Trash2 } from '@xingular/ui/ui/icons'
import { Shortcut } from '@xingular/ui/ui/kbd'
import {
  getKeyboardShortcut,
  getKeyboardShortcutAriaKeyshortcuts,
  getKeyboardShortcutDisplayKeys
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
}

const WORKSPACE_PAGES: ReadonlyArray<{ id: AppPage; label: string }> = [
  { id: 'projects', label: 'Projects' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'resources', label: 'Resources' }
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
  onOpenSearch
}: AppNavigationProps): ReactElement {
  const searchShortcut = getKeyboardShortcut('searchPalette', shortcutOverrides, shortcutPlatform)
  const settingsShortcut = getKeyboardShortcut('openSettings', shortcutOverrides, shortcutPlatform)
  const SettingsIcon = APP_PAGE_ICONS.settings

  return (
    <AppNavigationSidebar
      collapsible="min"
      macosTrafficLightInset={macosTrafficLightInset}
      brand={
        <AppNavigationBrand
          logoSrc={appLogo}
          logoAlt="Xingular logo"
          title="Xingular"
          subtitle="Workspace"
          shimmer
        />
      }
      utilities={
        <SidebarMenuItem>
          <SidebarMenuButton
            onClick={onOpenSearch}
            tooltip="Search workspace"
            aria-label="Search workspace"
            aria-keyshortcuts={getKeyboardShortcutAriaKeyshortcuts(
              searchShortcut,
              shortcutPlatform
            )}
            data-testid="sidebar-command-palette"
          >
            <Search aria-hidden="true" />
            <WorkspaceTextFade className="min-w-0 flex-1">Search workspace</WorkspaceTextFade>
            <Shortcut
              keys={getKeyboardShortcutDisplayKeys(searchShortcut, shortcutPlatform)}
              className="ml-auto shrink-0 group-data-[collapsible=icon]:hidden"
            />
          </SidebarMenuButton>
        </SidebarMenuItem>
      }
      footer={
        <SidebarMenuItem>
          <SidebarMenuButton
            isActive={page === 'settings'}
            onClick={() => onNavigate('settings')}
            tooltip="Settings"
            aria-label="Settings"
            aria-keyshortcuts={getKeyboardShortcutAriaKeyshortcuts(
              settingsShortcut,
              shortcutPlatform
            )}
            data-testid="sidebar-page:settings"
          >
            <SettingsIcon aria-hidden="true" />
            <WorkspaceTextFade className="min-w-0 flex-1">Settings</WorkspaceTextFade>
            <Shortcut
              keys={getKeyboardShortcutDisplayKeys(settingsShortcut, shortcutPlatform)}
              className="ml-auto shrink-0 group-data-[collapsible=icon]:hidden"
            />
          </SidebarMenuButton>
        </SidebarMenuItem>
      }
    >
      <AppNavigationGroup label="Workspace" open onOpenChange={() => undefined}>
        {WORKSPACE_PAGES.map(({ id, label }) => {
          const Icon = APP_PAGE_ICONS[id]
          const count = id === 'projects' ? projectCount : id === 'tasks' ? openTaskCount : 0
          return (
            <SidebarMenuItem key={id}>
              <SidebarMenuButton
                isActive={page === id && !(id === 'tasks' && taskViewId)}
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
      </AppNavigationGroup>
      {views.length > 0 ? (
        <AppNavigationGroup label="Task views" open onOpenChange={() => undefined}>
          {views.map((view) => (
            <SidebarMenuItem key={view.id}>
              <SidebarMenuButton
                isActive={page === 'tasks' && taskViewId === view.id}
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
        </AppNavigationGroup>
      ) : null}
    </AppNavigationSidebar>
  )
}
