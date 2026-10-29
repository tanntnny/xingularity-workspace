import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { ExcalidrawFileIcon } from '@xingular/ui/ui/icons'

describe('ExcalidrawFileIcon', () => {
  it('renders the supplied artwork with its cyan palette', () => {
    const markup = renderToStaticMarkup(createElement(ExcalidrawFileIcon, { size: 36 }))

    expect(markup).toContain('class="xingular-icon xingular-icon-excalidraw-file"')
    expect(markup).toContain('viewBox="0 0 36 36"')
    expect(markup).toContain('stop-color="#eeeeee"')
    expect(markup).toContain('stop-color="#999999"')
    expect(markup).toContain('stop-color="#22d3ee"')
    expect(markup).toContain('stop-color="#0891b2"')
    expect(markup).toContain('fill="#22d3ee"')
    expect(markup).toContain('fill="#0891b2"')
  })

  it('uses unique gradient ids for multiple instances', () => {
    const markup = renderToStaticMarkup(
      createElement(
        'div',
        null,
        createElement(ExcalidrawFileIcon),
        createElement(ExcalidrawFileIcon)
      )
    )

    const ids = [...markup.matchAll(/id="([^"]+)"/g)].map((match) => match[1])
    expect(ids).toHaveLength(6)
    expect(new Set(ids).size).toBe(ids.length)
  })
})
