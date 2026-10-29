import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { Preview } from './preview'
import './style.css'

const root = createRoot(document.getElementById('root')!)
const systemAppearance = window.matchMedia('(prefers-color-scheme: dark)')
let appearance: 'light' | 'dark' | 'system' = 'system'
let markdown = ''

function render() {
  const dark = appearance === 'dark' || (appearance === 'system' && systemAppearance.matches)
  document.documentElement.classList.toggle('dark', dark)
  flushSync(() => root.render(<Preview markdown={markdown} />))
}

// Native code calls this fixed function with JSON-encoded data, never interpolated source code.
window.quickLook = {
  setDocument(input: unknown) {
    if (!input || typeof input !== 'object') return
    const data = input as Record<string, unknown>
    if (typeof data.markdown !== 'string') return
    if (data.appearance !== undefined && data.appearance !== 'light' && data.appearance !== 'dark' && data.appearance !== 'system') return
    markdown = data.markdown
    appearance = data.appearance ?? 'system'
    render()
  }
}
systemAppearance.addEventListener('change', render)
render()
