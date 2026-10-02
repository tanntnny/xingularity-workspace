import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const rendererStylesheet = [
  '../../Xingular UI/styles/index.css',
  '../src/renderer/src/assets/main.css'
]
  .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8'))
  .join('\n')

describe('resize affordance styling', () => {
  it('fades the vertical resize rod at both ends', () => {
    expect(rendererStylesheet).toContain(
      'background: linear-gradient(\n      to bottom,\n      transparent 0%,\n      var(--resize-handle-center) 50%,\n      transparent 100%\n    );'
    )
  })
})
