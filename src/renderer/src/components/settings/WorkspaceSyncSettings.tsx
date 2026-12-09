import { useEffect, useState, type ReactElement } from 'react'
import { toast } from 'sonner'
import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@xingular/ui'
import type { WorkspaceSyncStatus } from '../../../../shared/workspaceApi'
import { SettingsRow, SettingsSection } from './SettingsSection'
import { reportError } from '../../app/workspaceStore'
import { requireWorkspaceApi } from '../../platform'

export function WorkspaceSyncSettingsSection(): ReactElement {
  const api = requireWorkspaceApi()
  const [syncStatus, setSyncStatus] = useState<WorkspaceSyncStatus | null>(null)
  const [mode, setMode] = useState<'folder' | 'server'>('server')
  const [serverUrl, setServerUrl] = useState('')
  const [authToken, setAuthToken] = useState('')
  const [vaultKeyHex, setVaultKeyHex] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!api.sync) return
    void api.sync
      .status()
      .then((next) => {
        setSyncStatus(next)
        if (next.mode === 'folder') setMode('folder')
        else if (next.mode === 'server') setMode('server')
        if (next.serverUrl) setServerUrl(next.serverUrl)
      })
      .catch(() => undefined)
  }, [api])

  if (!api.sync) return <></>
  const syncApi = api.sync

  const runSync = async (fn: () => Promise<void>): Promise<void> => {
    setBusy(true)
    try {
      await fn()
    } catch (error) {
      reportError(error, 'Sync failed')
    } finally {
      setBusy(false)
    }
  }

  const canSyncNow = Boolean(
    syncStatus &&
    ((syncStatus.mode === 'server' && syncStatus.serverUrl) ||
      (syncStatus.mode === 'folder' && syncStatus.folderPath))
  )

  return (
    <SettingsSection
      heading="Cross-device sync"
      headingId="settings-sync-heading"
      descriptionId="settings-sync-help"
      description="End-to-end encrypted sync for projects, tasks, resources, and managed note folders. Device-local paths stay on this computer."
    >
      <SettingsRow
        label="Sync backend"
        description={
          syncStatus
            ? `Vault ${syncStatus.vaultFingerprint}${syncStatus.lastSyncedAt ? ` · Last synced ${new Date(syncStatus.lastSyncedAt).toLocaleTimeString()}` : ''}`
            : 'Choose your personal Cloudflare Sync Hub or a shared encrypted folder.'
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <Select value={mode} onValueChange={(v) => setMode(v === 'folder' ? 'folder' : 'server')}>
            <SelectTrigger className="w-56" aria-label="Workspace sync backend">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="server">Xingular Sync Hub (Cloudflare)</SelectItem>
              <SelectItem value="folder">Synced Folder (iCloud/Syncthing)</SelectItem>
            </SelectContent>
          </Select>
          <Button
            type="button"
            size="sm"
            disabled={busy || !canSyncNow}
            data-testid="settings-sync-now"
            onClick={() =>
              void runSync(async () => {
                const result = await syncApi.now()
                setSyncStatus(await syncApi.status())
                toast.success(
                  `Synced: pushed ${result.pushed}, pulled ${result.pulled}${result.conflicts.length ? `, ${result.conflicts.length} conflict(s)` : ''}`
                )
              })
            }
          >
            Sync now
          </Button>
        </div>
      </SettingsRow>

      {mode === 'server' ? (
        <SettingsRow
          label="Personal Sync Hub"
          description="Same Cloudflare Worker URL and SYNC_AUTH_TOKEN used in Xingular Agent (routes to ?vault=workspace)."
        >
          <div className="flex flex-col gap-2">
            <Input
              value={serverUrl}
              onChange={(e) => setServerUrl(e.target.value)}
              placeholder="https://xingular-sync-hub.<you>.workers.dev"
              aria-label="Workspace Sync Hub URL"
            />
            <div className="flex items-center gap-2">
              <Input
                type="password"
                value={authToken}
                onChange={(e) => setAuthToken(e.target.value)}
                placeholder="Personal SYNC_AUTH_TOKEN"
                aria-label="Workspace Sync Hub auth token"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy || !serverUrl.trim()}
                onClick={() =>
                  void runSync(async () => {
                    const next = await syncApi.configure({
                      mode: 'server',
                      serverUrl: serverUrl.trim(),
                      ...(authToken.trim() ? { authToken: authToken.trim() } : {})
                    })
                    setSyncStatus(next)
                    setAuthToken('')
                    toast.success('Sync Hub saved')
                  })
                }
              >
                Save hub
              </Button>
            </div>
          </div>
        </SettingsRow>
      ) : (
        <SettingsRow
          label="Encrypted sync folder"
          description={
            syncStatus?.folderPath ??
            'Choose a shared folder (Syncthing, iCloud Drive, OneDrive) to sync encrypted changes.'
          }
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            data-testid="settings-sync-choose-folder"
            onClick={() =>
              void runSync(async () => {
                const picked = await syncApi.chooseFolder()
                if (!picked) return
                const next = await syncApi.configure({ mode: 'folder', folderPath: picked })
                setSyncStatus(next)
                toast.success('Sync folder saved')
              })
            }
          >
            {syncStatus?.folderPath ? 'Change folder…' : 'Choose folder…'}
          </Button>
        </SettingsRow>
      )}

      <SettingsRow
        label="Link vault key"
        description="Optional 64-character hex Vault Key from another computer."
      >
        <div className="flex items-center gap-2">
          <Input
            type="password"
            value={vaultKeyHex}
            onChange={(e) => setVaultKeyHex(e.target.value)}
            placeholder="Paste 64-hex vault key"
            aria-label="Workspace vault key"
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy || !vaultKeyHex.trim()}
            onClick={() =>
              void runSync(async () => {
                const next = await syncApi.configure({ vaultKeyHex: vaultKeyHex.trim() })
                setSyncStatus(next)
                setVaultKeyHex('')
                toast.success(`Vault linked (${next.vaultFingerprint})`)
              })
            }
          >
            Link key
          </Button>
        </div>
      </SettingsRow>

      {syncStatus && syncStatus.folders.length > 0 ? (
        <SettingsRow
          label="Folder sync modes"
          description="Choose Managed (Xingular E2EE sync) or External (iCloud Drive / OneDrive / Git) per folder."
        >
          <div className="flex flex-col gap-2">
            {syncStatus.folders.map((folder) => (
              <div
                key={folder.folderId}
                className="flex items-center justify-between gap-2 text-xs"
              >
                <span className="truncate font-medium">{folder.name}</span>
                <Select
                  value={folder.mode}
                  onValueChange={(nextMode) =>
                    void runSync(async () => {
                      const updated = await syncApi.setFolderMode(
                        folder.folderId,
                        nextMode === 'managed' ? 'managed' : 'external'
                      )
                      setSyncStatus(updated)
                    })
                  }
                >
                  <SelectTrigger className="w-44" aria-label={`Sync mode for ${folder.name}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="managed">Managed (Xingular E2EE)</SelectItem>
                    <SelectItem value="external">External (iCloud / Git)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            ))}
          </div>
        </SettingsRow>
      ) : null}
    </SettingsSection>
  )
}
