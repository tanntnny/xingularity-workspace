export interface WorkspaceMcpStatus {
  rootPath: string | null
  vaultId: string | null
  bindingError: string | null
  config: {
    mcpServers: { x_workspace: { command: string; args: string[]; env?: Record<string, string> } }
  }
}
