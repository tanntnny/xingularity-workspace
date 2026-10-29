import { app } from 'electron'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { resolveAppProfile } from './appProfile'

const profile = resolveAppProfile({
  appDataPath: app.getPath('appData'),
  isPackaged: app.isPackaged,
  rendererUrl: process.env.ELECTRON_RENDERER_URL,
  userDataOverride: app.commandLine.getSwitchValue('user-data-dir')
})
mkdirSync(profile.userDataPath, { recursive: true })
app.setPath('userData', profile.userDataPath)
app.setPath('sessionData', profile.userDataPath)
app.setName(profile.name)
if (profile.development)
  process.env.XINGULAR_WORKSPACE_CONFIG_DIR = join(profile.userDataPath, 'x-workspace')
