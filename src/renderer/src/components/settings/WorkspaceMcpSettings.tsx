import { useEffect, useState, type ReactElement } from 'react'
import { useAppPlatform } from '../../platform'
import { Button } from '@xingular/ui/ui/button'
import { SettingsSection, SettingsRow } from '../settings'
import type { WorkspaceMcpStatus } from '../../../../shared/workspaceMcp'

export function WorkspaceMcpSettings(): ReactElement {
  const { api } = useAppPlatform()
  const [status, setStatus] = useState<WorkspaceMcpStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [copied, setCopied] = useState(false)
  const load = async (): Promise<void> => {
    if (!api?.mcp) { setError('MCP binding is available in the desktop app.'); return }
    try { setStatus(await api.mcp.status()); setError(null) }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'MCP setup could not be loaded') }
  }
  useEffect(() => { void load() }, [api])
  const bind = async (): Promise<void> => {
    if (!api?.mcp) return
    setBusy(true)
    try { setStatus(await api.mcp.bindCurrent()); setCopied(false); setConfirm(false); setError(null) }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Vault could not be bound') }
    finally { setBusy(false) }
  }
  return <SettingsSection heading="MCP" headingId="settings-mcp-heading" description="Give Xingular Agent and other MCP clients access to personal workspace data while this app is open or closed.">
    <SettingsRow label="Bound vault" description="The MCP vault is pinned separately from the open desktop vault.">
      <p className="break-all text-sm">{status?.rootPath ?? 'No vault bound'}</p>
      {status?.vaultId ? <p className="text-xs text-muted-foreground">{status.vaultId}</p> : null}
      {status?.bindingError ? <p role="alert" className="text-sm text-destructive">{status.bindingError}</p> : null}
      <Button type="button" variant="outline" size="sm" disabled={busy || !api?.mcp} onClick={() => setConfirm(true)}>Bind current vault</Button>
      {confirm ? <div className="flex flex-col gap-2"><p className="text-sm">Bind the vault currently open in this app? This replaces the existing CLI/MCP binding and invalidates pending previews. Existing Xingular Agent connections must be added again for a different vault.</p><div className="flex gap-2"><Button type="button" size="sm" disabled={busy} onClick={() => void bind()}>Confirm binding</Button><Button type="button" size="sm" variant="ghost" onClick={() => setConfirm(false)}>Cancel</Button></div></div> : null}
    </SettingsRow>
    <SettingsRow label="Connection configuration" description="This configuration exports reads only. Xingular Agent can enable preview/apply tools and requires approval before applying changes.">
      {status ? <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-all font-mono text-xs">{JSON.stringify(status.config, null, 2)}</pre> : null}
      <Button type="button" variant="outline" size="sm" disabled={!status} onClick={() => { if (status) void navigator.clipboard.writeText(JSON.stringify(status.config, null, 2)).then(() => setCopied(true)).catch(() => setError('Could not copy connection configuration')) }}>{copied ? 'Copied' : 'Copy configuration'}</Button>
      <p className="text-xs text-muted-foreground">Tasks, projects, notes, calendar and planning context, milestones, updates, meetings, and safe resource metadata are available. Credentials and internal vault metadata are excluded.</p>
    </SettingsRow>
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
  </SettingsSection>
}
