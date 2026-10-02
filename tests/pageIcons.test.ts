import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { AppPage } from '../src/renderer/src/navigation'
import { APP_PAGE_ICONS, VaultIcon } from '../src/renderer/src/lib/pageIcons'

const expectedIconClasses: Record<AppPage, string> = {
  stickyNote: 'xingular-icon-sticky-note-page',
  knowledge: 'lucide-chart-network',
  notes: 'lucide-files',
  projects: 'lucide-box',
  tasks: 'lucide-list-todo',
  resources: 'lucide-table',
  subscriptions: 'xingular-brand-mastercard',
  calendar: 'lucide-calendar-days',
  schedules: 'lucide-zap',
  schedulingGuide: 'lucide-book-open',
  designAudit: 'lucide-shield',
  settings: 'lucide-settings-2'
}

describe('shared page icon map', () => {
  it('keeps every app page on its canonical icon', () => {
    for (const [page, className] of Object.entries(expectedIconClasses) as Array<
      [AppPage, string]
    >) {
      const Icon = APP_PAGE_ICONS[page]
      const markup = renderToStaticMarkup(createElement(Icon, { 'aria-hidden': true }))

      expect(markup, page).toContain(className)
    }
  })

  it('uses the project box icon for vault controls', () => {
    const markup = renderToStaticMarkup(createElement(VaultIcon, { 'aria-hidden': true }))

    expect(markup).toContain('lucide-box')
  })
})
