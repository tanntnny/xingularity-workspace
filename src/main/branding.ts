import { app } from 'electron'
import { join } from 'node:path'

// Keep the existing profile while changing the visible product name.
const legacyProfileName = app.isPackaged ? 'Xingularity' : 'xingularity'
const profilePath = join(app.getPath('appData'), legacyProfileName)
app.setPath('userData', profilePath)
app.setPath('sessionData', profilePath)
app.setName('Xingular Workspace')
