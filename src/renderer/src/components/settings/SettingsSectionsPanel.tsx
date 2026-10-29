import type { ReactElement, ReactNode } from 'react'
import {
  Bot,
  CollapsibleWorkspacePanelSection,
  HardDrive,
  Keyboard,
  Palette,
  Pencil,
  RefreshCw,
  Terminal,
  UserCircle,
  WorkspaceListRail,
  WorkspaceListRailItem,
  WorkspacePanelStack
} from '@xingular/ui'
import type { SettingsTabId } from '../../pages/SettingsPage'

const SECTIONS: readonly { id: SettingsTabId; label: string; icon: ReactNode }[] = [
  { id: 'profile', label: 'Profile', icon: <UserCircle size={16} aria-hidden="true" /> },
  { id: 'workspace', label: 'Workspace', icon: <HardDrive size={16} aria-hidden="true" /> },
  { id: 'sync', label: 'Sync', icon: <RefreshCw size={16} aria-hidden="true" /> },
  { id: 'appearance', label: 'Appearance', icon: <Palette size={16} aria-hidden="true" /> },
  { id: 'editor', label: 'Editor', icon: <Pencil size={16} aria-hidden="true" /> },
  { id: 'keyboard', label: 'Keyboard', icon: <Keyboard size={16} aria-hidden="true" /> },
  { id: 'agent', label: 'Agent', icon: <Bot size={16} aria-hidden="true" /> },
  { id: 'developer', label: 'Developer', icon: <Terminal size={16} aria-hidden="true" /> }
]

interface SettingsSectionsPanelProps {
  activeTab: SettingsTabId
  onTabChange: (tab: SettingsTabId) => void
  syncAvailable: boolean
}

export function SettingsSectionsPanel({
  activeTab,
  onTabChange,
  syncAvailable
}: SettingsSectionsPanelProps): ReactElement {
  const selectedTab = activeTab === 'sync' && !syncAvailable ? 'profile' : activeTab

  return (
    <WorkspacePanelStack data-testid="settings-sections-panel">
      <CollapsibleWorkspacePanelSection
        heading="Sections"
        defaultOpen
        className="overflow-hidden p-0"
      >
        <WorkspaceListRail aria-label="Settings sections" data-testid="settings-tabs">
          {SECTIONS.filter((section) => section.id !== 'sync' || syncAvailable).map((section) => (
            <WorkspaceListRailItem
              key={section.id}
              id={`settings-tab-${section.id}`}
              aria-controls={`settings-tab-panel-${section.id}`}
              active={section.id === selectedTab}
              leading={section.icon}
              onClick={() => onTabChange(section.id)}
            >
              {section.label}
            </WorkspaceListRailItem>
          ))}
        </WorkspaceListRail>
      </CollapsibleWorkspacePanelSection>
    </WorkspacePanelStack>
  )
}
