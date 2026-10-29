import type {
  CalendarTask,
  KeyboardShortcutOverrides,
  Project,
  ResourcePreview,
  ResourceRef,
  ResourceRelation,
  RendererVaultApi
} from './types'

/** Channel names for the workspace API. ui/app/desktop channels stay in shared/ipc.ts. */
export const WORKSPACE_CHANNELS = {
  snapshot: 'workspace:snapshot',
  execute: 'workspace:execute',
  changed: 'workspace:changed',
  search: 'workspace:search',
  preferencesGet: 'preferences:get',
  preferencesUpdate: 'preferences:update',
  resourceOpen: 'resources:open',
  resourceReveal: 'resources:reveal',
  resourcePreview: 'resources:preview',
  resourceRefresh: 'resources:refresh',
  resourceChoose: 'resources:choose',
  storeInfo: 'store:info',
  storeExport: 'store:export',
  storeBackup: 'store:backup',
  storeImportVault: 'store:import-vault',
  agentConnection: 'agent:connection',
  agentInstallSkill: 'agent:install-skill',
  reminderClicked: 'reminders:clicked'
} as const

export type SavedTaskViewKind = 'table' | 'board' | 'calendar'

export interface SavedTaskView {
  id: string
  name: string
  kind: SavedTaskViewKind
  config: Record<string, unknown>
  createdAt: string
  updatedAt: string
}

/** Everything the UI renders, in one consistent read. Personal data sets are small enough for this. */
export interface WorkspaceSnapshot {
  storeId: string
  /** Increases whenever any process writes; lets the UI drop stale responses. */
  revision: number
  projects: Project[]
  tasks: CalendarTask[]
  resources: ResourceRef[]
  relations: ResourceRelation[]
  views: SavedTaskView[]
}

export type WorkspaceChangeOrigin = 'app' | 'external'

export interface SearchHit {
  entity: 'project' | 'task' | 'resource' | 'milestone' | 'update'
  id: string
  title: string
  snippet: string
}

export interface AppPreferences {
  isSidebarCollapsed: boolean
  favoriteProjectIds: string[]
  lastOpenedProjectId: string | null
  profile: { name: string }
  fontFamily: string
  codeFontFamily: string
  calendarWeeklyHourHeightPx: number
  keyboardShortcuts: KeyboardShortcutOverrides
}

export type AppPreferencesUpdate = Partial<Omit<AppPreferences, 'profile'>> & {
  profile?: Partial<AppPreferences['profile']>
}

export interface ChangeEntry {
  seq: number
  at: string
  actor: 'app' | 'cli' | 'mcp' | 'import' | 'system'
  entity: string
  entityId: string
  op: 'create' | 'update' | 'delete'
  summary: string
}

export interface StoreInfo {
  storeId: string
  home: string
  databasePath: string
  schemaVersion: number
  /** A previous vault found in the old settings, offered for import on first launch. */
  legacyVaultCandidate: string | null
  importedLegacyVault: boolean
}

export interface ImportSummary {
  source: string
  dryRun: boolean
  imported: Record<string, number>
  skipped: Record<string, number>
  convertedNotebookResources: number
  warnings: string[]
}

export interface AgentConnectionInfo {
  storeId: string
  launcherPath: string
  cliName: string
  /** Command and arguments to register the MCP server with an agent. */
  mcp: { command: string; args: string[] }
  mcpWithWrites: { command: string; args: string[] }
  recentActivity: ChangeEntry[]
}

export type ChooseTarget = 'file' | 'folder'

export interface WorkspaceApi {
  snapshot: () => Promise<WorkspaceSnapshot>
  /** Runs any core operation (project.create, task.update, ...) and returns its result. */
  execute: <T = unknown>(operation: string, input: unknown) => Promise<T>
  onChanged: (listener: (origin: WorkspaceChangeOrigin) => void) => () => void
  search: (query: string) => Promise<SearchHit[]>
  preferences: {
    get: () => Promise<AppPreferences>
    update: (patch: AppPreferencesUpdate) => Promise<AppPreferences>
  }
  resources: {
    open: (resourceId: string) => Promise<void>
    reveal: (resourceId: string) => Promise<void>
    preview: (resourceId: string) => Promise<ResourcePreview>
    refresh: (resourceId: string) => Promise<ResourceRef>
    choose: (target: ChooseTarget) => Promise<string | null>
  }
  store: {
    info: () => Promise<StoreInfo>
    exportTo: () => Promise<{ directory: string; files: string[] } | null>
    backup: () => Promise<{ path: string } | null>
    importVault: (options?: { dryRun?: boolean; force?: boolean; source?: string }) => Promise<ImportSummary | null>
  }
  agent: {
    connection: () => Promise<AgentConnectionInfo>
    installSkill: () => Promise<{ destination: string } | null>
  }
  reminders: {
    onClick: (listener: (target: { taskId: string }) => void) => () => void
  }
}

/** What the preload exposes as window.workspaceApi: the workspace API plus window chrome. */
export interface RendererWorkspaceApi extends WorkspaceApi {
  ui: RendererVaultApi['ui']
  app: RendererVaultApi['app']
  desktop: { openExternal: (url: string) => Promise<void> }
}
