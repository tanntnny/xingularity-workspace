import { app } from 'electron'
import { mkdirSync } from 'node:fs'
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
