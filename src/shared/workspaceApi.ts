import type {
  CalendarTask,
  KeyboardShortcutOverrides,
  Project,
  ResourcePreview,
  ResourceRef,
  ResourceRelation,
  RendererVaultApi
} from './types'
import type {
  WorkspaceFileChange,
  WorkspaceFileContent,
  WorkspaceFileNode,
  WorkspaceFileRef,
  WorkspaceFolder,
  WorkspaceNoteSummary
} from './workspaceFiles'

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
  agentShares: 'agent:shares',
  agentAttach: 'agent:attach',
  agentSessionDisconnect: 'agent:session-disconnect',
  agentSessionCall: 'agent:session-call',
  reminderClicked: 'reminders:clicked',
  filesTree: 'files:tree',
  filesRead: 'files:read',
  filesWrite: 'files:write',
  filesCreate: 'files:create',
  filesCreateUntitled: 'files:create-untitled',
  filesMove: 'files:move',
  filesDelete: 'files:delete',
  filesAttach: 'files:attach',
  filesNotes: 'files:notes',
  filesBacklinks: 'files:backlinks',
  filesReveal: 'files:reveal',
  filesOpenExternal: 'files:open-external',
  filesChooseFolder: 'files:choose-folder',
  filesOpenDocument: 'files:open-document',
  filesChanged: 'files:changed',
  syncStatus: 'sync:status',
  syncConfigure: 'sync:configure',
  syncNow: 'sync:now',
  syncSetFolderMode: 'sync:set-folder-mode',
  syncChooseFolder: 'sync:choose-folder'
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
  /** Folders shown on the Workspace page. */
  folders: WorkspaceFolder[]
}

export interface AgentShareInfo {
  threadId: string
  title: string
  sharedAt: string
  live: boolean
}

export type WorkspaceChangeOrigin = 'app' | 'external'

/** A file or folder changed inside a Workspace folder, by the app or by anything else. */
export interface WorkspaceFilesEvent extends WorkspaceFileChange {
  origin: WorkspaceChangeOrigin
}

export type WorkspaceCreateKind = 'note' | 'drawing' | 'folder'

export interface WorkspaceFilesApi {
  tree: (folderId: string) => Promise<WorkspaceFileNode[]>
  read: (folderId: string, relPath: string) => Promise<WorkspaceFileContent>
  /** Fails with a conflict when `expectedRevision` no longer matches the file on disk. */
  write: (input: {
    folderId: string
    relPath: string
    content: string
    expectedRevision?: string
  }) => Promise<{ folderId: string; relPath: string; revision: string }>
  create: (input: {
    folderId: string
    relPath: string
    kind: WorkspaceCreateKind
    content?: string
  }) => Promise<WorkspaceFileRef>
  createUntitled: (input: {
    folderId: string
    dir: string
    kind: WorkspaceCreateKind
    baseName?: string
  }) => Promise<WorkspaceFileRef>
  move: (input: {
    folderId: string
    relPath: string
    toFolderId?: string
    toRelPath: string
  }) => Promise<WorkspaceFileRef>
  delete: (ref: WorkspaceFileRef) => Promise<void>
  /** Saves an image or file into the folder's attachments and returns the markdown path to it. */
  attach: (input: {
    folderId: string
    noteRelPath: string
    data?: Uint8Array
    sourcePath?: string
    extension?: string
  }) => Promise<{ relPath: string; markdownPath: string }>
  notes: (folderId?: string) => Promise<WorkspaceNoteSummary[]>
  backlinks: (folderId: string, relPath: string) => Promise<WorkspaceNoteSummary[]>
  reveal: (folderId: string, relPath?: string) => Promise<void>
  openExternal: (folderId: string, relPath: string) => Promise<void>
  /** Opens the folder picker; returns the chosen path or null. */
  chooseFolder: () => Promise<string | null>
  /** Opens a note in its own editor window, or focuses the window already showing it. */
  openDocument: (ref: WorkspaceFileRef) => Promise<void>
  onChanged: (listener: (event: WorkspaceFilesEvent) => void) => () => void
}

export interface SearchHit {
  entity: 'project' | 'task' | 'resource' | 'milestone' | 'update' | 'note'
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

export interface WorkspaceSyncFolderState {
  folderId: string
  name: string
  mode: 'managed' | 'external'
}

export interface WorkspaceSyncStatus {
  deviceId: string
  mode: 'none' | 'folder' | 'server'
  folderPath: string | null
  serverUrl: string | null
  vaultFingerprint: string
  lastSyncedAt: string | null
  folders: WorkspaceSyncFolderState[]
}

export interface WorkspaceSyncOutcome {
  pushed: number
  pulled: number
  conflicts: Array<{
    folderId: string
    relPath: string
    conflictRelPath: string
    remoteDeviceId: string
    detectedAt: string
  }>
}

export interface WorkspaceSyncApi {
  status: () => Promise<WorkspaceSyncStatus>
  configure: (input: {
    mode?: 'none' | 'folder' | 'server'
    folderPath?: string | null
    serverUrl?: string | null
    authToken?: string
    vaultKeyHex?: string
  }) => Promise<WorkspaceSyncStatus>
  setFolderMode: (folderId: string, mode: 'managed' | 'external') => Promise<WorkspaceSyncStatus>
  now: () => Promise<WorkspaceSyncOutcome>
  chooseFolder: () => Promise<string | null>
}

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
    importVault: (options?: {
      dryRun?: boolean
      force?: boolean
      source?: string
    }) => Promise<ImportSummary | null>
  }
  agent: {
    connection: () => Promise<AgentConnectionInfo>
    installSkill: () => Promise<{ destination: string } | null>
    /** Conversations Agent has shared, newest first; no credentials cross into the renderer. */
    shares: () => Promise<AgentShareInfo[]>
    /** Attaches to one shared conversation; its credential stays in the main process. */
    attach: (threadId: string) => Promise<AgentShareInfo>
    disconnectSession: () => Promise<void>
    sessionCall: (
      method:
        | 'snapshot'
        | 'events'
        | 'pending'
        | 'send'
        | 'interrupt'
        | 'approve'
        | 'answer'
        | 'answers',
      params?: Record<string, unknown>
    ) => Promise<unknown>
  }
  reminders: {
    onClick: (listener: (target: { taskId: string }) => void) => () => void
  }
  files: WorkspaceFilesApi
  sync?: WorkspaceSyncApi
}

/** What the preload exposes as window.workspaceApi: the workspace API plus window chrome. */
export interface RendererWorkspaceApi extends WorkspaceApi {
  ui: RendererVaultApi['ui']
  app: RendererVaultApi['app']
  desktop: { openExternal: (url: string) => Promise<void> }
}
