import path from 'node:path'

export function isDevelopmentSession(
  isPackaged: boolean,
  rendererUrl = process.env.ELECTRON_RENDERER_URL
): boolean {
  return !isPackaged && Boolean(rendererUrl)
}

export function resolveAppProfile(options: {
  appDataPath: string
  isPackaged: boolean
  rendererUrl?: string
  userDataOverride?: string
}): { name: string; userDataPath: string; development: boolean } {
  const development = isDevelopmentSession(options.isPackaged, options.rendererUrl)
  const profileName = development
    ? 'Xingular Workspace Dev'
    : options.isPackaged
      ? 'Xingularity'
      : 'xingularity'
  return {
    development,
    name: development ? 'Xingular Workspace (Dev)' : 'Xingular Workspace',
    userDataPath: options.userDataOverride
      ? path.resolve(options.userDataOverride)
      : path.join(options.appDataPath, profileName)
  }
}

export function developmentVaultPath(userDataPath: string): string {
  return path.join(userDataPath, 'Development Vault')
}
