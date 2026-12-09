import { useEffect, useState, type ReactElement } from 'react'
import { toast } from 'sonner'
import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue
} from '@xingular/ui'
import { TabToggleGroup, TabToggleGroupItem } from '@xingular/ui/ui/tab-toggle-group'
import { WorkspaceReadingWidth, WorkspaceSettingsContent } from '@xingular/ui/workspace'
import {
  APP_FONT_OPTIONS,
  CODE_FONT_OPTIONS,
  getAppFontOption,
  getCodeFontOption,
  isAppFontId,
  isCodeFontId,
  type AppFontCategory
} from '../../../shared/fontCatalog'
import type { KeyboardShortcutOverrides } from '../../../shared/types'
import type { AgentConnectionInfo, ImportSummary, StoreInfo } from '../../../shared/workspaceApi'
import { WorkspaceSyncSettingsSection } from '../components/settings/WorkspaceSyncSettings'
import { KeyboardShortcutsSettings } from '../components/settings/KeyboardShortcutsSettings'
import {
  getSettingsTabLabel,
  SETTINGS_TABS,
  SettingsRow,
  SettingsSection
} from '../components/settings'
import type { SettingsTab } from '../app/navigation'
import { reportError, updatePreferences, useWorkspaceStore } from '../app/workspaceStore'
import { requireWorkspaceApi, useAppPlatform } from '../platform'

export interface SettingsPageProps {
  tab: SettingsTab
  onTabChange: (tab: SettingsTab) => void
  /** The id of App's visible selected-section heading, when it supplies one. */
  headingId?: string
}

export function SettingsPage({ tab, onTabChange, headingId }: SettingsPageProps): ReactElement {
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col" data-testid="settings-page">
      {!headingId ? (
        <h1 id="settings-page-heading" className="sr-only">
          Settings
        </h1>
      ) : null}
      <WorkspaceReadingWidth className="max-w-2xl shrink-0 px-2 pt-2">
        <TabToggleGroup
          value={tab}
          onValueChange={(value) => {
            const nextTab = SETTINGS_TABS.find((id) => id === value)
            if (nextTab) onTabChange(nextTab)
          }}
          orientation="horizontal"
          aria-label="Settings sections"
        >
          {SETTINGS_TABS.map((id) => (
            <TabToggleGroupItem
              key={id}
              value={id}
              aria-controls={id === tab ? 'settings-section-content' : undefined}
              data-testid={`settings-tab:${id}`}
            >
              {getSettingsTabLabel(id)}
            </TabToggleGroupItem>
          ))}
        </TabToggleGroup>
      </WorkspaceReadingWidth>
      <WorkspaceSettingsContent
        id="settings-section-content"
        sectionId={tab}
        role="tabpanel"
        aria-labelledby={headingId ?? 'settings-page-heading'}
        className="flex-1"
      >
        <div className="space-y-4">
          {tab === 'general' ? <GeneralSettings /> : null}
          {tab === 'data' ? <DataSettings /> : null}
          {tab === 'shortcuts' ? <ShortcutSettings /> : null}
          {tab === 'agent' ? <AgentSettings /> : null}
        </div>
      </WorkspaceSettingsContent>
    </div>
  )
}

function GeneralSettings(): ReactElement {
  const preferences = useWorkspaceStore((state) => state.preferences)
  const [name, setName] = useState(preferences?.profile.name ?? '')
  const font = getAppFontOption(preferences?.fontFamily)
  const codeFont = getCodeFontOption(preferences?.codeFontFamily)

  return (
    <>
      <SettingsSection
        heading="Profile"
        headingId="settings-profile-heading"
        descriptionId="settings-profile-help"
        description="Your name appears in the sidebar. It stays on this device."
      >
        <SettingsRow label="Name" htmlFor="settings-profile-name" valueClassName="max-w-xl">
          <Input
            id="settings-profile-name"
            aria-describedby="settings-profile-help"
            value={name}
            placeholder="Your name"
            data-testid="settings-profile-name"
            onChange={(event) => setName(event.target.value)}
            onBlur={() => {
              if (name !== (preferences?.profile.name ?? '')) {
                void updatePreferences({ profile: { name: name.trim() } })
              }
            }}
          />
        </SettingsRow>
      </SettingsSection>
      <SettingsSection
        heading="Appearance"
        headingId="settings-appearance-heading"
        descriptionId="settings-appearance-help"
        description="Fonts apply immediately."
      >
        <SettingsRow label="App font" htmlFor="settings-app-font" valueClassName="max-w-xl">
          <Select
            value={font.id}
            onValueChange={(value) => {
              if (isAppFontId(value)) void updatePreferences({ fontFamily: value })
            }}
          >
            <SelectTrigger
              id="settings-app-font"
              aria-describedby="settings-appearance-help"
              data-testid="settings-app-font-select"
              className="rounded-md"
              style={{ fontFamily: font.cssFamily }}
            >
              <SelectValue placeholder="Select a font" />
            </SelectTrigger>
            <SelectContent>
              {(['sans', 'serif', 'mono', 'system'] as AppFontCategory[]).map((category) => (
                <SelectGroup key={category}>
                  <SelectLabel>
                    {category === 'sans'
                      ? 'Sans serif'
                      : category === 'mono'
                        ? 'Monospace'
                        : category[0].toUpperCase() + category.slice(1)}
                  </SelectLabel>
                  {APP_FONT_OPTIONS.filter((option) => option.category === category).map(
                    (option) => (
                      <SelectItem
                        key={option.id}
                        value={option.id}
                        style={{ fontFamily: option.cssFamily }}
                      >
                        {option.label}
                      </SelectItem>
                    )
                  )}
                </SelectGroup>
              ))}
            </SelectContent>
          </Select>
        </SettingsRow>
        <SettingsRow label="Code font" htmlFor="settings-code-font" valueClassName="max-w-xl">
          <Select
            value={codeFont.id}
            onValueChange={(value) => {
              if (isCodeFontId(value)) void updatePreferences({ codeFontFamily: value })
            }}
          >
            <SelectTrigger
              id="settings-code-font"
              aria-describedby="settings-appearance-help"
              data-testid="settings-code-font-select"
              className="rounded-md"
              style={{ fontFamily: codeFont.cssFamily }}
            >
              <SelectValue placeholder="Select a code font" />
            </SelectTrigger>
            <SelectContent>
              {CODE_FONT_OPTIONS.map((option) => (
                <SelectItem
                  key={option.id}
                  value={option.id}
                  style={{ fontFamily: option.cssFamily }}
                >
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingsRow>
      </SettingsSection>
      <SettingsSection heading="Icon credits" headingId="settings-icon-credits-heading">
        <p className="break-words px-4 py-3 text-sm text-muted-foreground">
          Solar Icons by 480 Design, adapted for this interface, are licensed under CC BY 4.0.
          Source: https://www.figma.com/community/file/1166831539721848736. License:
          https://creativecommons.org/licenses/by/4.0/.
        </p>
      </SettingsSection>
    </>
  )
}

function DataSettings(): ReactElement {
  const [info, setInfo] = useState<StoreInfo | null>(null)
  const [preview, setPreview] = useState<ImportSummary | null>(null)
  const [busy, setBusy] = useState(false)
  const api = requireWorkspaceApi()

  useEffect(() => {
    api.store.info().then(setInfo, reportError)
  }, [api])

  const run = async (action: () => Promise<void>): Promise<void> => {
    setBusy(true)
    try {
      await action()
    } catch (error) {
      reportError(error)
    } finally {
      setBusy(false)
    }
  }

  const describe = (summary: ImportSummary): string =>
    Object.entries(summary.imported)
      .filter(([, count]) => count > 0)
      .map(([name, count]) => `${count} ${name}`)
      .join(', ') || 'nothing'

  return (
    <>
      <SettingsSection
        heading="Your data"
        headingId="settings-data-heading"
        description="Everything lives in one local database that the app, the xworkspace command and your agents share. Nothing is uploaded."
      >
        <SettingsRow label="Location">
          <p className="break-all font-mono text-xs" data-testid="settings-store-path">
            {info?.databasePath ?? '…'}
          </p>
        </SettingsRow>
        <SettingsRow
          label="Export"
          descriptionId="settings-export-help"
          description="Writes workspace.json and one Markdown file per project to a folder you choose."
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            data-testid="settings-export"
            aria-describedby="settings-export-help"
            onClick={() =>
              void run(async () => {
                const result = await api.store.exportTo()
                if (result) toast.success(`Exported ${result.files.length} files`)
              })
            }
          >
            Export…
          </Button>
        </SettingsRow>
        <SettingsRow
          label="Back up"
          descriptionId="settings-backup-help"
          description="Saves a copy of the database you can restore later."
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            data-testid="settings-backup"
            aria-describedby="settings-backup-help"
            onClick={() =>
              void run(async () => {
                const result = await api.store.backup()
                if (result) toast.success('Backup saved')
              })
            }
          >
            Back up…
          </Button>
        </SettingsRow>
      </SettingsSection>
      <SettingsSection
        heading="Previous vault"
        headingId="settings-import-heading"
        descriptionId="settings-import-help"
        description="Bring projects, milestones, updates, tasks and resources from an earlier version. Notes, calendar events and subscriptions are not imported, and the old folder is never changed."
      >
        <SettingsRow label="Import">
          {info?.importedLegacyVault ? (
            <p className="text-sm text-muted-foreground">A previous vault was already imported.</p>
          ) : null}
          {info?.legacyVaultCandidate && !info.importedLegacyVault ? (
            <p className="break-all text-xs text-muted-foreground">
              Found {info.legacyVaultCandidate}
            </p>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            data-testid="settings-import-choose"
            aria-describedby="settings-import-help"
            onClick={() =>
              void run(async () => {
                const summary = await api.store.importVault({
                  dryRun: true,
                  ...(info?.legacyVaultCandidate ? { source: info.legacyVaultCandidate } : {})
                })
                setPreview(summary)
              })
            }
          >
            {info?.legacyVaultCandidate ? 'Review import…' : 'Choose a vault folder…'}
          </Button>
          {preview ? (
            <div className="flex flex-col gap-2" data-testid="settings-import-preview">
              <p id="settings-import-summary" className="text-sm">
                Ready to import {describe(preview)} from{' '}
                <span className="break-all">{preview.source}</span>.
              </p>
              {preview.warnings.length ? (
                <ul className="list-disc pl-5 text-xs text-muted-foreground">
                  {preview.warnings.slice(0, 6).map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              ) : null}
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  disabled={busy}
                  data-testid="settings-import-confirm"
                  aria-describedby="settings-import-summary"
                  onClick={() =>
                    void run(async () => {
                      const done = await api.store.importVault({ source: preview.source })
                      setPreview(null)
                      setInfo(await api.store.info())
                      if (done) toast.success(`Imported ${describe(done)}`)
                    })
                  }
                >
                  Import
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={() => setPreview(null)}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : null}
        </SettingsRow>
      </SettingsSection>
      <WorkspaceSyncSettingsSection />
    </>
  )
}

function ShortcutSettings(): ReactElement {
  const { api } = useAppPlatform()
  const overrides = useWorkspaceStore((state) => state.preferences?.keyboardShortcuts) ?? {}
  return (
    <KeyboardShortcutsSettings
      overrides={overrides as KeyboardShortcutOverrides}
      platform={api?.ui.platform ?? 'win32'}
      error={null}
      onUpdate={(next) => updatePreferences({ keyboardShortcuts: next })}
    />
  )
}

function ConfigBlock({
  value,
  label,
  descriptionId
}: {
  value: unknown
  label: string
  descriptionId: string
}): ReactElement {
  const text = JSON.stringify(value, null, 2)
  return (
    <>
      <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-all font-mono text-xs">
        {text}
      </pre>
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-describedby={descriptionId}
        onClick={() =>
          void navigator.clipboard
            .writeText(text)
            .then(() => toast.success(`${label} copied`), reportError)
        }
      >
        Copy {label}
      </Button>
    </>
  )
}

function AgentSettings(): ReactElement {
  const [connection, setConnection] = useState<AgentConnectionInfo | null>(null)
  const api = requireWorkspaceApi()
  useEffect(() => {
    api.agent.connection().then(setConnection, reportError)
  }, [api])

  return (
    <>
      <SettingsSection
        heading="Connect an agent"
        headingId="settings-agent-heading"
        descriptionId="settings-agent-help"
        description="Xingular Agent and other MCP clients read your projects and tasks through the xworkspace command. This works when the app is closed."
      >
        <SettingsRow label="Read-only">
          {connection ? (
            <ConfigBlock
              label="read-only config"
              value={connection.mcp}
              descriptionId="settings-agent-help"
            />
          ) : (
            <p className="text-sm text-muted-foreground">Loading…</p>
          )}
        </SettingsRow>
        <SettingsRow
          label="With changes"
          descriptionId="settings-agent-writes-help"
          description="The agent can propose changes, which you approve one by one in the agent. Nothing is applied without that approval."
        >
          {connection ? (
            <ConfigBlock
              label="config with changes"
              value={connection.mcpWithWrites}
              descriptionId="settings-agent-writes-help"
            />
          ) : null}
        </SettingsRow>
        <SettingsRow
          label="Agent skill"
          descriptionId="settings-install-skill-help"
          description="Teaches an agent the xworkspace commands. Choose the skills folder your agent reads."
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="settings-install-skill"
            aria-describedby="settings-install-skill-help"
            onClick={() =>
              void api.agent
                .installSkill()
                .then(
                  (result) => result && toast.success(`Skill installed in ${result.destination}`),
                  reportError
                )
            }
          >
            Install skill…
          </Button>
        </SettingsRow>
      </SettingsSection>
      <SettingsSection
        heading="Recent agent activity"
        headingId="settings-activity-heading"
        description="Changes made through the command line or an agent."
      >
        <div className="px-4 py-3" data-testid="settings-agent-activity">
          {connection && connection.recentActivity.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing yet.</p>
          ) : null}
          <ul className="flex flex-col gap-1 text-sm">
            {connection?.recentActivity.map((entry) => (
              <li key={entry.seq} className="flex gap-2">
                <span className="w-12 shrink-0 text-xs uppercase text-muted-foreground">
                  {entry.actor}
                </span>
                <span className="min-w-0 flex-1 truncate">
                  {entry.op} {entry.entity}: {entry.summary}
                </span>
                <time className="shrink-0 text-xs text-muted-foreground" dateTime={entry.at}>
                  {new Date(entry.at).toLocaleString()}
                </time>
              </li>
            ))}
          </ul>
        </div>
      </SettingsSection>
    </>
  )
}
