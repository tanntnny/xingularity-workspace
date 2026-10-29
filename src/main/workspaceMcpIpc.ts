import path from 'node:path'
import { app } from 'electron'
import { XWorkspaceBindingStore } from '../cli/xWorkspaceBinding'
import { readVaultManifestReport } from './vaultContext'
import { handleIpc } from './errorReporting'
import type { VaultRuntime } from './runtime'
import type { WorkspaceMcpStatus } from '../shared/workspaceMcp'

export function registerWorkspaceMcpIpc(runtime: VaultRuntime): void {
  const store = new XWorkspaceBindingStore()
  let binding = false
  const status = async (): Promise<WorkspaceMcpStatus> => {
    const current = await store.read()
    let bindingError: string | null = null
    if (current) {
      try {
        await store.require()
      } catch (error) {
        bindingError = error instanceof Error ? error.message : 'Invalid vault binding'
      }
    }
    const command = app.isPackaged
      ? path.join(process.resourcesPath, 'app.asar.unpacked', 'bin', 'xingular-workspace')
      : path.join(app.getAppPath(), 'bin', 'xingular-workspace')
    const configDir = process.env.XINGULAR_WORKSPACE_CONFIG_DIR?.trim()
    return {
      rootPath: current?.rootPath ?? null,
      vaultId: current?.vaultId ?? null,
      bindingError,
      config: {
        mcpServers: {
          x_workspace: {
            command,
            args: ['mcp', ...(current ? ['--expected-vault-id', current.vaultId] : [])],
            ...(configDir ? { env: { XINGULAR_WORKSPACE_CONFIG_DIR: configDir } } : {})
          }
        }
      }
    }
  }
  handleIpc('workspace-mcp:status', status)
  handleIpc('workspace-mcp:bind-current', async () => {
    if (binding) throw new Error('A vault binding change is already in progress')
    binding = true
    try {
      const root = runtime.getCurrentVaultRoot()
      const report = await readVaultManifestReport(root)
      if (!report.valid || !report.manifest)
        throw new Error('The current vault must have a valid manifest before binding')
      const previous = await store.read()
      if (previous?.rootPath === path.resolve(root)) return status()
      await store.reset()
      try {
        await store.bindExisting(root)
      } catch (error) {
        if (previous) await store.bindExisting(previous.rootPath).catch(() => undefined)
        throw error
      }
      return status()
    } finally {
      binding = false
    }
  })
}
