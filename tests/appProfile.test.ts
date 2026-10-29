import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { developmentVaultPath, resolveAppProfile } from '../src/main/appProfile'

const electron = vi.hoisted(() => {
  const paths: Record<string, string> = {}
  return {
    paths,
    app: {
      isPackaged: false,
      commandLine: { getSwitchValue: vi.fn(() => '') },
      getPath: vi.fn((name: string) => paths[name]),
      setPath: vi.fn((name: string, value: string) => {
        paths[name] = value
      }),
      setName: vi.fn()
    }
  }
})
vi.mock('electron', () => ({ app: electron.app }))

const roots: string[] = []
afterEach(async () => {
  vi.unstubAllEnvs()
  vi.clearAllMocks()
  vi.resetModules()
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })))
})

describe('application profiles', { timeout: 30000 }, () => {
  it('isolates dev settings, sessions, credentials, and CLI binding from the installed profile', async () => {
    const appData = await fs.mkdtemp(path.join(os.tmpdir(), 'workspace-profiles-'))
    roots.push(appData)
    electron.paths.appData = appData
    const productionPath = path.join(appData, 'Xingularity')
    await fs.mkdir(productionPath)
    const productionSettings = JSON.stringify({ lastVaultPath: '/production/vault' })
    await fs.writeFile(path.join(productionPath, 'settings.json'), productionSettings)
    vi.stubEnv('ELECTRON_RENDERER_URL', 'http://localhost:5173')

    await import('../src/main/branding')
    const { SettingsStore } = await import('../src/main/settingsStore')
    const { CredentialStore, credentialKey } = await import('../src/main/credentialStore')
    const { XWorkspaceBindingStore } = await import('../src/cli/xWorkspaceBinding')
    const devPath = path.join(appData, 'Xingular Workspace Dev')
    expect(electron.paths.userData).toBe(devPath)
    expect(electron.paths.sessionData).toBe(devPath)
    expect(electron.app.setName).toHaveBeenCalledWith('Xingular Workspace (Dev)')
    expect((await new SettingsStore().readGlobal()).lastVaultPath).toBeNull()
    await new SettingsStore().rememberVault(developmentVaultPath(devPath))
    expect(await fs.readFile(path.join(productionPath, 'settings.json'), 'utf8')).toBe(
      productionSettings
    )
    expect(new XWorkspaceBindingStore().bindingPath).toBe(
      path.join(devPath, 'x-workspace', 'binding.json')
    )
    await fs.writeFile(
      path.join(productionPath, 'credentials.json'),
      JSON.stringify({
        [credentialKey('test-provider', '/production/vault')]: {
          encryptedValue: 'fixture',
          updatedAt: '2026-10-23T00:00:00Z'
        }
      })
    )
    expect(await new CredentialStore().status('test-provider', '/production/vault')).toMatchObject({
      configured: false
    })
    expect(devPath.toLowerCase()).not.toBe(productionPath.toLowerCase())
  })

  it('keeps the installed profile and ignores dev renderer settings in packaged builds', () => {
    vi.stubEnv('ELECTRON_RENDERER_URL', 'http://localhost:5173')
    expect(resolveAppProfile({ appDataPath: '/profiles', isPackaged: true })).toEqual({
      development: false,
      name: 'Xingular Workspace',
      userDataPath: path.join('/profiles', 'Xingularity')
    })
  })

  it('preserves preview behavior and explicit user-data-dir isolation', () => {
    vi.stubEnv('ELECTRON_RENDERER_URL', '')
    expect(resolveAppProfile({ appDataPath: '/profiles', isPackaged: false }).userDataPath).toBe(
      path.join('/profiles', 'xingularity')
    )
    expect(
      resolveAppProfile({
        appDataPath: '/profiles',
        isPackaged: false,
        rendererUrl: 'http://localhost:5173',
        userDataOverride: '/fixtures/custom-profile'
      }).userDataPath
    ).toBe(path.resolve('/fixtures/custom-profile'))
  })
})
