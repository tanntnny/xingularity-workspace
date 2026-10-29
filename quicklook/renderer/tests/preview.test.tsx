import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Preview } from '../src/preview'

describe('Quick Look preview', () => {
  it('uses the Workspace dialect and shared Markdown features', () => {
    const html = renderToStaticMarkup(<Preview markdown={'# Heading\n\n_under_ *italic*\n\nText\n---\n\n> [!NOTE]\n> Hello\n\n| A | B |\n| - | - |\n| 1 | 2 |'} />)
    expect(html).toContain('<u>under</u>')
    expect(html).toContain('<em>italic</em>')
    expect(html).toContain('id="heading"')
    expect(html).toContain('data-callout="note"')
    expect(html).toContain('<table>')
    expect(html).toContain('<hr')
  })

  it('renders untrusted content without active links, images or HTML', () => {
    const html = renderToStaticMarkup(<Preview markdown={'[external](https://evil.test) ![tracking](https://evil.test/a) [ref][r] ![pic][i]\n\n[r]: file:///etc/passwd\n[i]: https://evil.test/pixel\n\n<img src="https://evil.test/x" onerror="alert(1)">'} />)
    expect(html).toContain('external')
    expect(html).toContain('tracking')
    expect(html).not.toMatch(/<a\b|<img\b|<script\b/)
    expect(html).toContain('&lt;img')
    expect(html).not.toContain('href=')
  })
})
