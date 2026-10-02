import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'
import { xingularUi } from '../Xingular UI/vite.mjs'

export default defineConfig({
  plugins: [xingularUi()],
  resolve: {
    alias: {
      '@tabler-icon-data': resolve('node_modules/@tabler/icons')
    }
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    globals: true
  }
})
