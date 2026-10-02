import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { Trash2 } from '@xingular/ui/ui/icons'

describe('shared trash icon', () => {
  it('uses the Lucide outline trash icon', () => {
    const markup = renderToStaticMarkup(createElement(Trash2, { size: 24 }))

    expect(markup).toContain('lucide-trash-2')
    expect(markup).toContain('fill="none"')
    expect(markup).toContain('stroke="currentColor"')
  })
})
