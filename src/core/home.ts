import os from 'node:os'
import path from 'node:path'

export const PRODUCTION_PROFILE = 'Xingularity'
export const DEVELOPMENT_PROFILE = 'Xingular Workspace Dev'

export interface HomeEnvironment {
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  homedir?: string
  development?: boolean
}

/** Where the app keeps per-user data; the same folder Electron reports as appData. */
function appDataDir({
  env = process.env,
  platform = process.platform,
  homedir = os.homedir()
}: HomeEnvironment): string {
  if (platform === 'darwin') return path.join(homedir, 'Library', 'Application Support')
  if (platform === 'win32') return env.APPDATA || path.join(homedir, 'AppData', 'Roaming')
  return env.XDG_CONFIG_HOME || path.join(homedir, '.config')
}

/** The folder that holds workspace.db for an Electron userData path. */
export function storeHomeForUserData(userDataPath: string): string {
  return path.join(userDataPath, 'data')
}

/**
 * Resolves the store folder without Electron, so the CLI and MCP server find the same data
 * as the app. XWORKSPACE_HOME wins; otherwise the packaged app's profile (or the development
 * profile when `development` is set).
 */
export function resolveStoreHome(options: HomeEnvironment = {}): string {
  const override = (options.env ?? process.env).XWORKSPACE_HOME?.trim()
  if (override) return path.resolve(override)
  const profile = options.development ? DEVELOPMENT_PROFILE : PRODUCTION_PROFILE
  return storeHomeForUserData(path.join(appDataDir(options), profile))
}
