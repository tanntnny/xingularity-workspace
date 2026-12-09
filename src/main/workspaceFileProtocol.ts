import fs from 'node:fs/promises'
import path from 'node:path'
import { protocol } from 'electron'
import type { WorkspaceFiles } from '../core'
import { WORKSPACE_FILE_SCHEME } from '../shared/workspaceFiles'

const MAX_BYTES = 25 * 1024 * 1024

const MIME_TYPES: Readonly<Record<string, string>> = {
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.gif': 'image/gif',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp'
}

/** Must run before the app is ready. */
export function registerWorkspaceFileScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: WORKSPACE_FILE_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true }
    }
  ])
}

/**
 * Serves images from the Workspace folders as `workspace-file://<folderId>/<relPath>`. Only
 * image types, only inside a registered folder, and never through a link that leaves it.
 */
export function handleWorkspaceFileProtocol(files: WorkspaceFiles): void {
  protocol.handle(WORKSPACE_FILE_SCHEME, async (request) => {
    try {
      const url = new URL(request.url)
      const folderId = decodeURIComponent(url.hostname)
      const relPath = url.pathname.split('/').filter(Boolean).map(decodeURIComponent).join('/')
      const mimeType = MIME_TYPES[path.extname(relPath).toLowerCase()]
      if (!mimeType) return new Response('Unsupported file type', { status: 415 })
      const absolute = files.resolve(folderId, relPath)
      const stats = await fs.stat(absolute)
      if (!stats.isFile()) return new Response('Not found', { status: 404 })
      if (stats.size > MAX_BYTES) return new Response('File too large', { status: 413 })
      const body = await fs.readFile(absolute)
      return new Response(body, {
        headers: {
          'content-type': mimeType,
          'cache-control': 'no-cache',
          ...(mimeType === 'image/svg+xml'
            ? { 'content-security-policy': "script-src 'none'" }
            : {})
        }
      })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
}
