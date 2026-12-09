import type { SettingsTab } from '../../app/navigation'

const SETTINGS_SECTION_LABELS: Readonly<Record<SettingsTab, string>> = {
  general: 'General',
  data: 'Data',
  shortcuts: 'Shortcuts',
  agent: 'Agent'
}

export const SETTINGS_TABS = Object.keys(SETTINGS_SECTION_LABELS) as SettingsTab[]

export function getSettingsTabLabel(tab: SettingsTab): string {
  return SETTINGS_SECTION_LABELS[tab]
}
