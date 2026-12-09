import { performance } from 'node:perf_hooks'

const events = [
  'main-entry',
  'app-ready',
  'host-open-start',
  'host-open-end',
  'host-start-start',
  'host-start-end',
  'reminders-start',
  'reminders-end',
  'ipc-ready',
  'window-create-start',
  'window-created',
  'window-ready-to-show',
  'window-finished-load',
  'renderer-ready',
  'snapshot-start',
  'snapshot-end',
  'snapshot-error'
] as const

type StartupEvent = (typeof events)[number]
const allowed = new Set<string>(events)
export const startupDiagnosticsEnabled = process.env.XWORKSPACE_STARTUP_DIAGNOSTICS === '1'
const recorded = new Set<string>()

/** Fixed event names and monotonic offsets only: never accept arbitrary diagnostic payloads. */
export function startupMark(event: StartupEvent): void {
  if (!startupDiagnosticsEnabled || !allowed.has(event) || recorded.has(event)) return
  recorded.add(event)
  console.log(
    `[startup] ${JSON.stringify({ event, elapsedMs: Math.round(performance.now() * 10) / 10 })}`
  )
}

/** Aggregate scan measurements contain no folder identifiers or file names. */
export function startupScan(event: 'index' | 'tree', elapsedMs: number, count: number): void {
  if (!startupDiagnosticsEnabled) return
  console.log(
    `[startup] ${JSON.stringify({ event, elapsedMs: Math.round(elapsedMs * 10) / 10, count })}`
  )
}

export function rendererStartupMark(message: string): void {
  if (message === 'xworkspace:startup:snapshot-start') startupMark('snapshot-start')
  if (message === 'xworkspace:startup:snapshot-end') startupMark('snapshot-end')
  if (message === 'xworkspace:startup:snapshot-error') startupMark('snapshot-error')
}
