import { defineConfig } from 'vitest/config'
import { xingularUi } from '../ui/vite.mjs'

export default defineConfig({
  plugins: [xingularUi()],
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    globals: true
  }
})
