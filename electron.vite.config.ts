import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { xingularUi } from '../Xingular UI/vite.mjs'

export default defineConfig({
  main: {
    plugins: [xingularUi()],
    build: {
      rollupOptions: {
        input: {
          index: resolve('src/main/index.ts'),
          assistantWorker: resolve('src/main/assistantWorker.ts')
        }
      }
    }
  },
  preload: {},
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src')
      }
    },
    plugins: [react(), xingularUi()]
  }
})
