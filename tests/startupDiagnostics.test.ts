import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  vi.resetModules()
})

describe('startup diagnostics', () => {
  it('is silent by default', async () => {
    vi.stubEnv('XWORKSPACE_STARTUP_DIAGNOSTICS', '')
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const diagnostics = await import('../src/main/startupDiagnostics')
    diagnostics.startupMark('main-entry')
    diagnostics.startupScan('index', 10, 2)
    diagnostics.rendererStartupMark('xworkspace:startup:snapshot-start')
    expect(log).not.toHaveBeenCalled()
  })

  it('emits aggregate scan timings without identifying a folder', async () => {
    vi.stubEnv('XWORKSPACE_STARTUP_DIAGNOSTICS', '1')
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const diagnostics = await import('../src/main/startupDiagnostics')
    diagnostics.startupScan('index', 12.34, 3)
    expect(JSON.parse(String(log.mock.calls[0][0]).slice(10))).toEqual({
      event: 'index',
      elapsedMs: 12.3,
      count: 3
    })
  })

  it('emits only fixed names and numeric offsets once, ignoring renderer content', async () => {
    vi.stubEnv('XWORKSPACE_STARTUP_DIAGNOSTICS', '1')
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const diagnostics = await import('../src/main/startupDiagnostics')
    diagnostics.rendererStartupMark('xworkspace:startup:snapshot-start /private/secret')
    diagnostics.rendererStartupMark('xworkspace:startup:snapshot-start')
    diagnostics.rendererStartupMark('xworkspace:startup:snapshot-start')
    diagnostics.startupMark('renderer-ready')
    expect(log).toHaveBeenCalledTimes(2)
    for (const [line] of log.mock.calls) {
      expect(line).toMatch(/^\[startup\] /)
      const value = JSON.parse(String(line).slice(10))
      expect(Object.keys(value).sort()).toEqual(['elapsedMs', 'event'])
      expect(['snapshot-start', 'renderer-ready']).toContain(value.event)
      expect(value.elapsedMs).toEqual(expect.any(Number))
    }
  })
})
