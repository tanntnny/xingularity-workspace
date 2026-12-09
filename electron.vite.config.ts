import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { xingularUi } from '../ui/vite.mjs'

// One pre-bundle pass at startup: no mid-load "new dependencies optimized" reload for the
// shell or for a screen that is opened later (drawing, calendar, note editor).
const rendererDependencies = [
  'react',
  'react-dom',
  'react-dom/client',
  '@radix-ui/react-alert-dialog',
  '@radix-ui/react-checkbox',
  '@radix-ui/react-collapsible',
  '@radix-ui/react-context-menu',
  '@radix-ui/react-dialog',
  '@radix-ui/react-dropdown-menu',
  '@radix-ui/react-label',
  '@radix-ui/react-popover',
  '@radix-ui/react-select',
  '@radix-ui/react-slot',
  '@radix-ui/react-switch',
  '@radix-ui/react-toggle-group',
  '@radix-ui/react-tooltip',
  'class-variance-authority',
  'clsx',
  'cmdk',
  'date-fns',
  'lucide-react',
  'react-day-picker',
  'react-markdown',
  'react-resizable-panels',
  'remark-gfm',
  'sonner',
  'tailwind-merge',
  'zod',
  'zustand',
  '@excalidraw/excalidraw',
  '@fullcalendar/core',
  '@fullcalendar/daygrid',
  '@fullcalendar/interaction',
  '@fullcalendar/react',
  '@codemirror/autocomplete',
  '@codemirror/commands',
  '@codemirror/lang-javascript',
  '@codemirror/lang-markdown',
  '@codemirror/lang-python',
  '@codemirror/language',
  '@codemirror/search',
  '@codemirror/state',
  '@codemirror/view',
  '@lezer/highlight',
  '@replit/codemirror-vim',
  'katex'
]

// What the first paint needs. Transformed on server start, so Electron's first request is a hit.
const warmupFiles = [
  './src/main.tsx',
  './src/App.tsx',
  './src/app/AppNavigation.tsx',
  './src/app/SearchPalette.tsx',
  './src/components/Editor.tsx',
  './src/pages/ProjectsWorkspacePage.tsx',
  './src/pages/TasksPage.tsx',
  './src/pages/ResourcesPage.tsx',
  './src/pages/WorkspaceFilesPage.tsx',
  './src/pages/SettingsPage.tsx'
]

export default defineConfig({
  main: {
    plugins: [xingularUi()],
    build: {
      rollupOptions: {
        input: { index: resolve('src/main/index.ts') }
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
    optimizeDeps: {
      include: rendererDependencies
    },
    server: {
      warmup: {
        clientFiles: warmupFiles
      }
    },
    plugins: [
      react(),
      xingularUi(),
      {
        name: 'workspace-live-annotator-csp',
        apply: 'serve',
        transformIndexHtml(html) {
          const annotatorOrigin = html.match(
            /<script src="(http:\/\/127\.0\.0\.1:\d+)\/page-notes\.js\?token=[^"]+"><\/script>/
          )?.[1]

          if (!annotatorOrigin) return html

          return html
            .replace("script-src 'self';", `script-src 'self' ${annotatorOrigin};`)
            .replace(
              "default-src 'self';",
              `default-src 'self'; connect-src 'self' ${annotatorOrigin};`
            )
        }
      },
      {
        name: 'workspace-strip-live-annotator-from-build',
        apply: 'build',
        transformIndexHtml(html) {
          return html.replace(
            /\s*<!-- xagent:annotate:start -->[\s\S]*?<!-- xagent:annotate:end -->\s*/,
            '\n'
          )
        }
      }
    ]
  }
})
