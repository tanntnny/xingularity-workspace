import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'
import { resolve, dirname } from 'node:path'
import { xingularUi } from '../../../Xingular UI/vite.mjs'

const root = dirname(fileURLToPath(import.meta.url))
export default defineConfig({
  root,
  base: './',
  esbuild: { jsx: 'automatic' },
  plugins: [xingularUi(), {
    name: 'quicklook-classic-script',
    transformIndexHtml: { order: 'post', handler: html => html.replace('type="module" crossorigin', 'defer').replaceAll(' crossorigin', '') }
  }],
  resolve: { alias: { '@workspace/markdownDialect': resolve(root, '../../src/shared/markdownDialect.ts') } },
  build: { outDir: 'dist', emptyOutDir: true, cssCodeSplit: false, modulePreload: false, rollupOptions: { output: { format: 'iife' } } },
  test: { include: ['tests/**/*.test.tsx'] }
})
