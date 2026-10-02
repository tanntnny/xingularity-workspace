import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { MilestoneCompletenessIcon } from '../src/renderer/src/components/MilestoneCompletenessIcon'

describe('MilestoneCompletenessIcon', () => {
  it('renders the yellow outline diamonds icon for the current milestone', () => {
    const markup = renderToStaticMarkup(
      createElement(MilestoneCompletenessIcon, { status: 'current', size: 24 })
    )

    expect(markup).toContain(
      'class="lucide lucide-diamond shrink-0 text-milestone-current"'
    )
    expect(markup).toContain('data-milestone-status="current"')
    expect(markup).toContain('data-completed="false"')
    expect(markup).toContain('fill="none"')
    expect(markup).toContain('stroke="currentColor"')
  })

  it('renders the blue filled diamonds icon for a finished milestone', () => {
    const markup = renderToStaticMarkup(
      createElement(MilestoneCompletenessIcon, { status: 'complete', size: 24 })
    )

    expect(markup).toContain(
      'class="lucide lucide-diamond shrink-0 text-milestone-complete"'
    )
    expect(markup).toContain('data-milestone-status="complete"')
    expect(markup).toContain('data-completed="true"')
    expect(markup).toContain('fill="currentColor"')
  })

  it('renders the grey outline diamonds icon for an unreached milestone', () => {
    const markup = renderToStaticMarkup(
      createElement(MilestoneCompletenessIcon, { status: 'unreached', size: 24 })
    )

    expect(markup).toContain(
      'class="lucide lucide-diamond shrink-0 text-milestone-unreached"'
    )
    expect(markup).toContain('data-milestone-status="unreached"')
    expect(markup).toContain('data-completed="false"')
    expect(markup).toContain('fill="none"')
  })
})
