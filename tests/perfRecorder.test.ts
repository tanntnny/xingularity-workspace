import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {
    getAppMetrics: () => [],
    getName: () => 'Xingular Workspace',
    getVersion: () => '1.0.0',
    isPackaged: false
  },
  BrowserWindow: { getAllWindows: () => [] },
  Notification: { isSupported: () => false },
  powerMonitor: { getCurrentThermalState: () => 'nominal', on: vi.fn(), removeListener: vi.fn() },
  shell: { openPath: vi.fn(), showItemInFolder: vi.fn() },
  webContents: { fromId: () => undefined }
}))

import {
  collectDescendantPids,
  extractMacSampleExcerpt,
  parsePsOutput,
  PerfRecorder,
  sanitizeCommandArgs,
  sanitizeUrl,
  shouldEnablePerfRecorder,
  summarizeCpuProfile,
  type ThermalState
} from '../src/main/perfRecorder'

const tempDirs: string[] = []
function makeTempDir(): string {
  const dir = realpathSync(mkdtempSync(join(realpathSync(tmpdir()), 'workspace-perf-')))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('Workspace PerfRecorder', () => {
  it('enables by default outside tests and redacts sensitive arguments', () => {
    expect(shouldEnablePerfRecorder({})).toBe(true)
    expect(shouldEnablePerfRecorder({ NODE_ENV: 'test' })).toBe(false)
    expect(shouldEnablePerfRecorder({ XINGULAR_PERF_RECORDER: '0' })).toBe(false)
    expect(sanitizeUrl('xworkspace-file://local/doc.md?token=secret')).toBe(
      'xworkspace-file://local/doc.md'
    )
    expect(sanitizeCommandArgs('node index.js --token=abc API_KEY=xyz')).toBe(
      'node index.js --token=[REDACTED] API_KEY=[REDACTED]'
    )
  })

  it('captures manual snapshots and auto-triggers on thermal escalation', async () => {
    const dir = makeTempDir()
    let nowMs = 1_700_000_000_000
    let thermal: ThermalState = 'nominal'
    const thermalListeners: Array<(state: ThermalState) => void> = []
    const notify = vi.fn()

    const ps = [
      '100 1 18.0 1.2 120000 02:00 Electron /app/Xingular Workspace',
      '101 100 92.0 3.0 340000 02:00 Electron Helper (Renderer)',
      '500 1 30.0 2.0 200000 10:00 WindowServer /System/Library/WindowServer'
    ].join('\n')

    expect([...collectDescendantPids(parsePsOutput(ps), [100])].sort((a, b) => a - b)).toEqual([
      100, 101
    ])
    expect(
      summarizeCpuProfile({
        nodes: [
          {
            id: 1,
            hitCount: 10,
            callFrame: { functionName: 'reindexNotes', url: 'file:///app/index.ts', lineNumber: 5 }
          }
        ]
      })[1]
    ).toContain('reindexNotes')
    expect(
      extractMacSampleExcerpt('Sort by top of stack, same collapsed:\n  500  sqlite3_step\n')
    ).toEqual(['500  sqlite3_step'])

    const recorder = new PerfRecorder({
      appName: 'Xingular Workspace',
      appVersion: '1.0.0',
      packaged: false,
      diagnosticsDir: dir,
      autoProfileSeconds: 0,
      manualProfileSeconds: 1,
      getContext: () => ({
        webContentsMeta: [
          { pid: 101, webContentsId: 4, role: 'window', title: 'Xingular Workspace' }
        ],
        details: { openWindows: 1 }
      }),
      deps: {
        mainPid: 100,
        platform: 'darwin',
        now: () => nowMs,
        getThermalState: () => thermal,
        subscribeThermal: (listener) => {
          thermalListeners.push(listener)
          return () => {
            thermalListeners.length = 0
          }
        },
        getAppMetrics: () => [
          {
            pid: 100,
            type: 'Browser',
            cpu: { percentCPUUsage: 18, idleWakeupsPerSecond: 10 },
            memory: { workingSetSize: 120000 }
          },
          {
            pid: 101,
            type: 'Tab',
            cpu: { percentCPUUsage: 92, idleWakeupsPerSecond: 200 },
            memory: { workingSetSize: 340000 }
          }
        ],
        execCommand: async (file) => (file === 'ps' ? ps : 'CPU_Speed_Limit = 100'),
        captureWebContentsProfile: async () => ({
          nodes: [
            {
              id: 1,
              hitCount: 40,
              callFrame: {
                functionName: 'layoutCalendar',
                url: 'app:///Calendar.tsx',
                lineNumber: 12
              }
            }
          ]
        }),
        notify
      }
    })

    recorder.start()
    recorder.recordIpc('workspace:snapshot')
    recorder.recordEvent('workspace:changed')
    nowMs += 5_000
    recorder.tick()

    const manual = await recorder.capture('manual', { manual: true })
    expect(existsSync(manual.summaryPath)).toBe(true)
    const summary = readFileSync(manual.summaryPath, 'utf8')
    expect(summary).toContain('Xingular Workspace — Performance Incident Report')
    expect(summary).toContain('layoutCalendar')
    expect(summary).toContain('workspace:snapshot')
    expect(notify).toHaveBeenCalledTimes(1)

    thermal = 'critical'
    nowMs += 5_000
    for (const listener of thermalListeners) listener('critical')
    await new Promise((r) => setTimeout(r, 20))
    expect(readdirSync(dir).some((name) => name.includes('thermal-critical'))).toBe(true)

    recorder.stop()
  })
})
