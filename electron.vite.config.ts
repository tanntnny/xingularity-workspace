import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { xingularUi } from '../Xingular UI/vite.mjs'

export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@tabler-icon-data': resolve('node_modules/@tabler/icons')
      }
    },
    plugins: [react(), xingularUi()]
  }
})
