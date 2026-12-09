import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { SettingsPage } from '../src/renderer/src/pages/SettingsPage'
import { getSettingsTabLabel } from '../src/renderer/src/components/settings'

vi.mock('../src/renderer/src/app/workspaceStore', () => ({
  reportError: vi.fn(),
  updatePreferences: vi.fn(),
  useWorkspaceStore: (selector: (state: { preferences: null }) => unknown) =>
    selector({ preferences: null })
}))

vi.mock('../src/renderer/src/platform', () => ({
  requireWorkspaceApi: () => ({}),
  useAppPlatform: () => ({ api: undefined })
}))

function renderSettings(
  tab: Parameters<typeof SettingsPage>[0]['tab'],
  headingId?: string
): string {
  return renderToStaticMarkup(createElement(SettingsPage, { tab, headingId, onTabChange: vi.fn() }))
}

function expectControlHelp(markup: string, testId: string, help: string): void {
  const control = [...markup.matchAll(/<(?:button|input)\b[^>]+>/g)].find(([tag]) =>
    tag.includes(`data-testid="${testId}"`)
  )?.[0]
  const ids = control?.match(/aria-describedby="([^"]+)"/)?.[1].split(' ') ?? []
  expect(
    ids.some((id) =>
      markup
        .match(/<p\b[^>]*>[^<]*<\/p>/g)
        ?.some((paragraph) => paragraph.includes(`id="${id}"`) && paragraph.includes(help))
    ),
    `expected ${testId} to reference visible help: ${help}`
  ).toBe(true)
}

describe('Settings page body', () => {
  it('shares the selected section title with App and keeps the horizontal choices outside its scrollport', () => {
    const markup = renderSettings('data', 'app-settings-heading')
    const tabs = markup.match(/<div[^>]*aria-label="Settings sections"[^>]*>/)?.[0]
    const scrollport = markup.match(
      /<section[^>]*data-workspace-settings-content="true"[^>]*>/
    )?.[0]

    expect(getSettingsTabLabel('data')).toBe('Data')
    expect(markup).not.toContain('<h1')
    expect(renderSettings('general')).toContain('>Settings</h1>')
    expect(tabs).toContain('data-orientation="horizontal"')
    expect(markup).toMatch(
      /<button(?=[^>]*data-testid="settings-tab:data")(?=[^>]*aria-selected="true")[^>]*>/
    )
    expect(scrollport).toContain('aria-labelledby="app-settings-heading"')
    expect(scrollport).toContain('data-workspace-scrollport="true"')
    expect(markup.indexOf('data-testid="settings-tab:agent"')).toBeLessThan(
      markup.indexOf('data-workspace-settings-content="true"')
    )
  })

  it('links General and Data help to the focusable controls it describes', () => {
    const general = renderSettings('general')
    const data = renderSettings('data')

    expect(general).toMatch(/<label[^>]*for="settings-profile-name"[^>]*>Name<\/label>/)
    expectControlHelp(general, 'settings-profile-name', 'Your name appears in the sidebar.')
    expectControlHelp(general, 'settings-app-font-select', 'Fonts apply immediately.')
    expectControlHelp(general, 'settings-code-font-select', 'Fonts apply immediately.')
    expectControlHelp(data, 'settings-export', 'Writes workspace.json')
    expectControlHelp(data, 'settings-backup', 'Saves a copy of the database')
  })

  it('links the shortcut recording buttons and Agent skill to their visible help', () => {
    const shortcuts = renderSettings('shortcuts')
    expectControlHelp(
      shortcuts,
      'keyboard-shortcut-record-searchPalette',
      'during IME composition.'
    )
    expectControlHelp(renderSettings('agent'), 'settings-install-skill', 'Choose the skills folder')
  })
})
