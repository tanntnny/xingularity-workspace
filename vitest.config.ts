import { defineConfig } from 'vitest/config'
import { xingularUi } from '../Xingular UI/vite.mjs'

export default defineConfig({
  plugins: [xingularUi()],
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    globals: true
  }
})
