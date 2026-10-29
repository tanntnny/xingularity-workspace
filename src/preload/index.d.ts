import type { RendererVaultApi } from '../shared/types'
import type { RendererWorkspaceApi } from '../shared/workspaceApi'

declare global {
  interface Window {
    workspaceApi: RendererWorkspaceApi
    /** Removed together with the old renderer. */
    vaultApi: RendererVaultApi
  }
}

export {}
