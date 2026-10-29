import { resolve } from 'node:path'
import { defineConfig } from 'vite'

export default defineConfig({
  ssr: { noExternal: true },
  build: {
    ssr: true,
    outDir: 'out/cli',
    emptyOutDir: true,
    rollupOptions: {
      input: resolve('src/cli/xworkspace.ts'),
      external: [/^node:/, 'zod'],
      output: {
        format: 'cjs',
        entryFileNames: 'xworkspace.js'
      }
    }
  }
})
