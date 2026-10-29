import {
  createContext,
  createElement,
  type ReactElement,
  type ReactNode,
  useContext,
  useMemo
} from 'react'
import { KeyboardPlatformProvider } from '@xingular/ui/platform'
import type { RendererWorkspaceApi } from '../../../shared/workspaceApi'

export type AppPlatformKind = 'desktop' | 'web'

export interface AppPlatform {
  kind: AppPlatformKind
  api?: RendererWorkspaceApi
}

type WindowWithWorkspaceApi = Window & { workspaceApi?: RendererWorkspaceApi }

export function getWorkspaceApi(target?: Window): RendererWorkspaceApi | undefined {
  const source = target ?? (typeof window === 'undefined' ? undefined : window)
  return (source as WindowWithWorkspaceApi | undefined)?.workspaceApi
}

/** The preload bridge; throws a readable error when the UI runs outside Electron. */
export function requireWorkspaceApi(): RendererWorkspaceApi {
  const api = getWorkspaceApi()
  if (!api) throw new Error('The workspace bridge is unavailable. Open this app through Electron.')
  return api
}

export function resolveAppPlatform(target?: Window): AppPlatform {
  const api = getWorkspaceApi(target)
  return api ? { kind: 'desktop', api } : { kind: 'web' }
}

const AppPlatformContext = createContext<AppPlatform>({ kind: 'web' })

export function AppPlatformProvider({ children }: { children: ReactNode }): ReactElement {
  const platform = useMemo(() => resolveAppPlatform(), [])
  return createElement(
    AppPlatformContext.Provider,
    { value: platform },
    createElement(
      KeyboardPlatformProvider,
      { platform: platform.api?.ui.platform ?? 'win32' },
      children
    )
  )
}

export function useAppPlatform(): AppPlatform {
  return useContext(AppPlatformContext)
}
