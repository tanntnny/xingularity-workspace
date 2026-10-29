import { contextBridge, ipcRenderer } from 'electron'
import { IPC_CHANNELS } from '../shared/ipc'
import type {
  AppErrorEvent,
  AppPrepareToCloseRequest,
  AppPrepareToCloseResponse
} from '../shared/types'
import {
  WORKSPACE_CHANNELS,
  type RendererWorkspaceApi,
  type WorkspaceChangeOrigin
} from '../shared/workspaceApi'

function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const wrapped = (_event: Electron.IpcRendererEvent, payload: T): void => listener(payload)
  ipcRenderer.on(channel, wrapped)
  return () => ipcRenderer.removeListener(channel, wrapped)
}

const api: RendererWorkspaceApi = {
  snapshot: () => ipcRenderer.invoke(WORKSPACE_CHANNELS.snapshot),
  execute: (operation, input) => ipcRenderer.invoke(WORKSPACE_CHANNELS.execute, operation, input),
  onChanged: (listener) => subscribe<WorkspaceChangeOrigin>(WORKSPACE_CHANNELS.changed, listener),
  search: (query) => ipcRenderer.invoke(WORKSPACE_CHANNELS.search, query),
  preferences: {
    get: () => ipcRenderer.invoke(WORKSPACE_CHANNELS.preferencesGet),
    update: (patch) => ipcRenderer.invoke(WORKSPACE_CHANNELS.preferencesUpdate, patch)
  },
  resources: {
    open: (id) => ipcRenderer.invoke(WORKSPACE_CHANNELS.resourceOpen, id),
    reveal: (id) => ipcRenderer.invoke(WORKSPACE_CHANNELS.resourceReveal, id),
    preview: (id) => ipcRenderer.invoke(WORKSPACE_CHANNELS.resourcePreview, id),
    refresh: (id) => ipcRenderer.invoke(WORKSPACE_CHANNELS.resourceRefresh, id),
    choose: (target) => ipcRenderer.invoke(WORKSPACE_CHANNELS.resourceChoose, target)
  },
  store: {
    info: () => ipcRenderer.invoke(WORKSPACE_CHANNELS.storeInfo),
    exportTo: () => ipcRenderer.invoke(WORKSPACE_CHANNELS.storeExport),
    backup: () => ipcRenderer.invoke(WORKSPACE_CHANNELS.storeBackup),
    importVault: (options) => ipcRenderer.invoke(WORKSPACE_CHANNELS.storeImportVault, options)
  },
  agent: {
    connection: () => ipcRenderer.invoke(WORKSPACE_CHANNELS.agentConnection),
    installSkill: () => ipcRenderer.invoke(WORKSPACE_CHANNELS.agentInstallSkill)
  },
  reminders: {
    onClick: (listener) => subscribe(WORKSPACE_CHANNELS.reminderClicked, listener)
  },
  ui: {
    platform: process.platform,
    showNativeMenu: (items, position) =>
      ipcRenderer.invoke(IPC_CHANNELS.uiShowNativeMenu, { items, position }),
    reloadApp: () => ipcRenderer.invoke(IPC_CHANNELS.uiReloadApp)
  },
  app: {
    onError: (listener) => subscribe<AppErrorEvent>(IPC_CHANNELS.appErrorEvent, listener),
    onPrepareToClose: (listener) =>
      subscribe<AppPrepareToCloseRequest>(IPC_CHANNELS.appPrepareToClose, listener),
    respondToPrepareToClose: (response: AppPrepareToCloseResponse): void => {
      ipcRenderer.send(IPC_CHANNELS.appPrepareToCloseResponse, response)
    },
    signalRendererReady: (): void => {
      ipcRenderer.send(IPC_CHANNELS.appRendererReady)
    }
  },
  desktop: {
    openExternal: (url) => ipcRenderer.invoke(IPC_CHANNELS.desktopOpenExternal, url)
  }
}

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('workspaceApi', api)
} else {
  // eslint-disable-next-line @typescript-eslint/ban-ts-comment
  // @ts-ignore
  window.workspaceApi = api
}
