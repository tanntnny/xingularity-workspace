import { execFile } from 'node:child_process'
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { Session } from 'node:inspector'
import { cpus, hostname, platform, release, totalmem } from 'node:os'
import { join } from 'node:path'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { app, BrowserWindow, Notification, powerMonitor, shell, webContents } from 'electron'

type EventLoopHistogram = ReturnType<typeof monitorEventLoopDelay>

export interface AppMetricInput {
  pid: number
  type: string
  name?: string
  cpu?: { percentCPUUsage?: number; idleWakeupsPerSecond?: number }
  memory?: { workingSetSize?: number }
}

export type ThermalState = 'unknown' | 'nominal' | 'fair' | 'serious' | 'critical'

export interface PerfExtraPid {
  pid: number
  role: string
  detail?: string
}

export interface PerfWebContentsInfo {
  pid: number
  webContentsId: number
  role: string
  title?: string
  url?: string
}

export interface PerfContextSnapshot {
  extraPids?: PerfExtraPid[]
  webContentsMeta?: PerfWebContentsInfo[]
  details?: Record<string, unknown>
}

export interface ProcessMetricSample {
  pid: number
  type: string
  name?: string
  cpuPct: number
  idleWakeupsPerSecond?: number
  memoryMb: number
  label?: string
}

export interface PerfSample {
  ts: string
  epochMs: number
  thermalState: ThermalState
  totalCpuPct: number
  totalMemoryMb: number
  mainHeapUsedMb: number
  mainRssMb: number
  eventLoopP95Ms: number
  eventLoopMaxMs: number
  processes: ProcessMetricSample[]
  ipcCount: number
  topIpc: Array<{ name: string; count: number }>
  eventCount: number
  topEvents: Array<{ name: string; count: number }>
  hostCallCount: number
  topHostCalls: Array<{ name: string; count: number }>
  details?: Record<string, unknown>
}

export interface PsProcessEntry {
  pid: number
  ppid: number
  cpuPct: number
  memPct: number
  rssMb: number
  elapsed: string
  comm: string
  args: string
}

export interface ProfileCaptureResult {
  kind: 'main-cpuprofile' | 'renderer-cpuprofile' | 'macos-sample' | 'none'
  pid?: number
  label?: string
  file?: string
  excerpt: string[]
  error?: string
}

export interface CaptureResult {
  bundleDir: string
  summaryPath: string
  timelinePath: string
  reason: string
  manual: boolean
  topCulprit: string
}

export interface PerfRecorderDeps {
  getAppMetrics?: () => AppMetricInput[]
  getThermalState?: () => ThermalState
  subscribeThermal?: (listener: (state: ThermalState) => void) => () => void
  execCommand?: (file: string, args: string[], timeoutMs: number) => Promise<string>
  captureMainProfile?: (seconds: number) => Promise<V8CpuProfile | null>
  captureWebContentsProfile?: (
    webContentsId: number,
    seconds: number
  ) => Promise<V8CpuProfile | null>
  notify?: (title: string, body: string, onClick: () => void) => void
  now?: () => number
  platform?: NodeJS.Platform
  mainPid?: number
}

export interface PerfRecorderOptions {
  appName: string
  appVersion: string
  packaged: boolean
  diagnosticsDir: string
  sampleIntervalMs?: number
  maxSamples?: number
  totalCpuTriggerPct?: number
  singleProcessTriggerPct?: number
  sustainedTicks?: number
  eventLoopLagTriggerMs?: number
  eventLoopLagTicks?: number
  autoCooldownMs?: number
  maxSavedBundles?: number
  autoProfileSeconds?: number
  manualProfileSeconds?: number
  getContext?: () => PerfContextSnapshot
  deps?: PerfRecorderDeps
}

interface V8CpuProfileNode {
  id: number
  hitCount?: number
  callFrame?: {
    functionName?: string
    url?: string
    lineNumber?: number
    columnNumber?: number
  }
}

export interface V8CpuProfile {
  nodes?: V8CpuProfileNode[]
  samples?: number[]
  timeDeltas?: number[]
}

const DEFAULT_SAMPLE_INTERVAL_MS = 5_000
const DEFAULT_MAX_SAMPLES = 120
const DEFAULT_TOTAL_CPU_TRIGGER_PCT = 120
const DEFAULT_SINGLE_PROCESS_TRIGGER_PCT = 85
const DEFAULT_SUSTAINED_TICKS = 4
const DEFAULT_EVENT_LOOP_LAG_TRIGGER_MS = 500
const DEFAULT_EVENT_LOOP_LAG_TICKS = 2
const DEFAULT_AUTO_COOLDOWN_MS = 5 * 60_000
const DEFAULT_MAX_SAVED_BUNDLES = 30
const DEFAULT_AUTO_PROFILE_SECONDS = 3
const DEFAULT_MANUAL_PROFILE_SECONDS = 5

const THERMAL_SEVERITY: Record<ThermalState, number> = {
  unknown: 0,
  nominal: 1,
  fair: 2,
  serious: 3,
  critical: 4
}

export function shouldEnablePerfRecorder(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.XINGULAR_PERF_RECORDER === '0') return false
  if (env.XINGULAR_PERF_RECORDER === '1') return true
  if (env.NODE_ENV === 'test') return false
  if (env.XAGENT_ELECTRON_QUIET === '1') return false
  return true
}

export function sanitizeUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  try {
    const parsed = new URL(raw)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return `${parsed.origin}${parsed.pathname}`.slice(0, 180)
    }
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}`.slice(0, 180)
  } catch {
    return raw.split('?')[0].split('#')[0].slice(0, 180)
  }
}

export function sanitizeCommandArgs(raw: string): string {
  return raw
    .replace(
      /([A-Za-z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|AUTH)[A-Za-z0-9_]*)=([^\s'"]+)/gi,
      '$1=[REDACTED]'
    )
    .replace(/(--(?:token|api-key|apikey|secret|password|auth)[\s=]+)([^\s'"]+)/gi, '$1[REDACTED]')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[REDACTED]')
    .replace(/(https?:\/\/[^\s?'"]+)\?[^\s'"]+/gi, '$1?[REDACTED]')
    .slice(0, 240)
}

export function parsePsOutput(output: string): PsProcessEntry[] {
  const entries: PsProcessEntry[] = []
  for (const rawLine of output.split('\n')) {
    const line = rawLine.trim()
    if (!line) continue
    const match = line.match(
      /^(\d+)\s+(\d+)\s+([0-9.]+)\s+([0-9.]+)\s+(\d+)\s+(\S+)\s+(\S+)(?:\s+(.*))?$/
    )
    if (!match) continue
    const pid = Number.parseInt(match[1], 10)
    const ppid = Number.parseInt(match[2], 10)
    const cpuPct = Number.parseFloat(match[3])
    const memPct = Number.parseFloat(match[4])
    const rssKb = Number.parseInt(match[5], 10)
    if (!Number.isFinite(pid) || !Number.isFinite(ppid)) continue
    entries.push({
      pid,
      ppid,
      cpuPct: Number.isFinite(cpuPct) ? cpuPct : 0,
      memPct: Number.isFinite(memPct) ? memPct : 0,
      rssMb: Number.isFinite(rssKb) ? round1(rssKb / 1024) : 0,
      elapsed: match[6],
      comm: match[7],
      args: sanitizeCommandArgs(match[8] ?? match[7])
    })
  }
  return entries
}

export function collectDescendantPids(entries: PsProcessEntry[], rootPids: number[]): Set<number> {
  const childrenByParent = new Map<number, number[]>()
  for (const entry of entries) {
    const list = childrenByParent.get(entry.ppid)
    if (list) list.push(entry.pid)
    else childrenByParent.set(entry.ppid, [entry.pid])
  }
  const visited = new Set<number>()
  const queue: number[] = []
  for (const root of rootPids) {
    if (Number.isFinite(root) && root > 0 && !visited.has(root)) {
      visited.add(root)
      queue.push(root)
    }
  }
  while (queue.length > 0) {
    const current = queue.shift()!
    for (const child of childrenByParent.get(current) ?? []) {
      if (!visited.has(child)) {
        visited.add(child)
        queue.push(child)
      }
    }
  }
  return visited
}

export function summarizeCpuProfile(profile: V8CpuProfile, limit = 12): string[] {
  const nodes = profile.nodes ?? []
  if (nodes.length === 0) return []
  const byId = new Map<number, V8CpuProfileNode>()
  for (const node of nodes) byId.set(node.id, node)

  const weights = new Map<string, { label: string; weight: number }>()
  let totalWeight = 0
  let idleWeight = 0

  const addWeight = (nodeId: number, weight: number): void => {
    const node = byId.get(nodeId)
    if (!node || weight <= 0) return
    totalWeight += weight
    const frame = node.callFrame
    const fn = frame?.functionName || '(anonymous)'
    if (fn === '(idle)' || fn === '(program)') {
      idleWeight += weight
      return
    }
    const loc = frame?.url ? `${shortPath(frame.url)}:${(frame.lineNumber ?? 0) + 1}` : 'native'
    const key = `${fn}@${loc}`
    const current = weights.get(key)
    if (current) current.weight += weight
    else weights.set(key, { label: `${fn} (${loc})`, weight })
  }

  if (profile.samples && profile.samples.length > 0) {
    const deltas = profile.timeDeltas ?? []
    for (let i = 0; i < profile.samples.length; i += 1) {
      addWeight(profile.samples[i], deltas[i] ?? 1)
    }
  } else {
    for (const node of nodes) {
      if (node.hitCount && node.hitCount > 0) addWeight(node.id, node.hitCount)
    }
  }

  if (totalWeight <= 0) return []
  const activePct = round1(((totalWeight - idleWeight) / totalWeight) * 100)
  const sorted = [...weights.values()].sort((a, b) => b.weight - a.weight).slice(0, limit)
  const lines = [`Active samples: ${activePct}% (idle/program: ${round1(100 - activePct)}%)`]
  for (const item of sorted) {
    const pct = round1((item.weight / totalWeight) * 100)
    lines.push(`${pct}% — ${item.label}`)
  }
  return lines
}

export function extractMacSampleExcerpt(sampleOutput: string, maxLines = 25): string[] {
  const lines = sampleOutput.split('\n')
  const marker = lines.findIndex((line) => line.includes('Sort by top of stack'))
  if (marker !== -1) {
    const result: string[] = []
    for (let i = marker + 1; i < lines.length && result.length < maxLines; i += 1) {
      const trimmed = lines[i].trim()
      if (!trimmed) {
        if (result.length > 0) break
        continue
      }
      result.push(trimmed)
    }
    if (result.length > 0) return result
  }
  return lines
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, maxLines)
}

function defaultExecCommand(file: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8' },
      (error, stdout) => {
        if (error) reject(error)
        else resolve(stdout ?? '')
      }
    )
  })
}

async function defaultCaptureMainProfile(seconds: number): Promise<V8CpuProfile | null> {
  const session = new Session()
  try {
    session.connect()
    const post = <T = unknown>(method: string, params?: Record<string, unknown>): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        session.post(method, params ?? {}, (error, result) => {
          if (error) reject(error)
          else resolve(result as T)
        })
      })
    await post('Profiler.enable')
    await post('Profiler.start')
    await delay(seconds * 1_000)
    const stopped = await post<{ profile?: V8CpuProfile }>('Profiler.stop')
    await post('Profiler.disable').catch(() => undefined)
    return stopped?.profile ?? null
  } catch {
    return null
  } finally {
    try {
      session.disconnect()
    } catch {
      /* already disconnected */
    }
  }
}

async function defaultCaptureWebContentsProfile(
  webContentsId: number,
  seconds: number
): Promise<V8CpuProfile | null> {
  const target = webContents.fromId(webContentsId)
  if (!target || target.isDestroyed()) return null
  if (target.debugger.isAttached()) return null
  try {
    target.debugger.attach('1.3')
    await target.debugger.sendCommand('Profiler.enable')
    await target.debugger.sendCommand('Profiler.start')
    await delay(seconds * 1_000)
    if (target.isDestroyed()) return null
    const stopped = (await target.debugger.sendCommand('Profiler.stop')) as
      | { profile?: V8CpuProfile }
      | undefined
    await target.debugger.sendCommand('Profiler.disable').catch(() => undefined)
    return stopped?.profile ?? null
  } catch {
    return null
  } finally {
    try {
      if (!target.isDestroyed() && target.debugger.isAttached()) target.debugger.detach()
    } catch {
      /* already detached */
    }
  }
}

function defaultNotify(title: string, body: string, onClick: () => void): void {
  try {
    if (!Notification.isSupported()) return
    const notice = new Notification({ title, body, silent: true })
    notice.on('click', onClick)
    notice.show()
  } catch {
    /* notification unavailable */
  }
}

function readThermalStateSafe(): ThermalState {
  try {
    const state = powerMonitor.getCurrentThermalState()
    if (state === 'nominal' || state === 'fair' || state === 'serious' || state === 'critical') {
      return state
    }
    return 'unknown'
  } catch {
    return 'unknown'
  }
}

function subscribeThermalSafe(listener: (state: ThermalState) => void): () => void {
  const handler = (details: { state?: string }): void => {
    const raw = details?.state
    if (
      raw === 'nominal' ||
      raw === 'fair' ||
      raw === 'serious' ||
      raw === 'critical' ||
      raw === 'unknown'
    ) {
      listener(raw)
    }
  }
  try {
    powerMonitor.on('thermal-state-change', handler as never)
    return () => {
      try {
        powerMonitor.removeListener('thermal-state-change', handler as never)
      } catch {
        /* ignored */
      }
    }
  } catch {
    return () => undefined
  }
}

export class PerfRecorder {
  private readonly sampleIntervalMs: number
  private readonly maxSamples: number
  private readonly totalCpuTriggerPct: number
  private readonly singleProcessTriggerPct: number
  private readonly sustainedTicks: number
  private readonly eventLoopLagTriggerMs: number
  private readonly eventLoopLagTicks: number
  private readonly autoCooldownMs: number
  private readonly maxSavedBundles: number
  private readonly autoProfileSeconds: number
  private readonly manualProfileSeconds: number
  private readonly deps: Required<PerfRecorderDeps>

  private readonly samples: PerfSample[] = []
  private readonly ipcCounts = new Map<string, number>()
  private readonly eventCounts = new Map<string, number>()
  private readonly hostCallCounts = new Map<string, number>()
  private ipcTotal = 0
  private eventTotal = 0
  private hostCallTotal = 0

  private timer: ReturnType<typeof setInterval> | null = null
  private histogram: EventLoopHistogram | null = null
  private unsubscribeThermal: (() => void) | null = null
  private lastThermalState: ThermalState = 'unknown'
  private cpuStreak = 0
  private lagStreak = 0
  private lastAutoCaptureMs = 0
  private activeCapture: Promise<CaptureResult> | null = null
  private started = false

  constructor(private readonly options: PerfRecorderOptions) {
    this.sampleIntervalMs = options.sampleIntervalMs ?? DEFAULT_SAMPLE_INTERVAL_MS
    this.maxSamples = options.maxSamples ?? DEFAULT_MAX_SAMPLES
    this.totalCpuTriggerPct = options.totalCpuTriggerPct ?? DEFAULT_TOTAL_CPU_TRIGGER_PCT
    this.singleProcessTriggerPct =
      options.singleProcessTriggerPct ?? DEFAULT_SINGLE_PROCESS_TRIGGER_PCT
    this.sustainedTicks = options.sustainedTicks ?? DEFAULT_SUSTAINED_TICKS
    this.eventLoopLagTriggerMs = options.eventLoopLagTriggerMs ?? DEFAULT_EVENT_LOOP_LAG_TRIGGER_MS
    this.eventLoopLagTicks = options.eventLoopLagTicks ?? DEFAULT_EVENT_LOOP_LAG_TICKS
    this.autoCooldownMs = options.autoCooldownMs ?? DEFAULT_AUTO_COOLDOWN_MS
    this.maxSavedBundles = options.maxSavedBundles ?? DEFAULT_MAX_SAVED_BUNDLES
    this.autoProfileSeconds = options.autoProfileSeconds ?? DEFAULT_AUTO_PROFILE_SECONDS
    this.manualProfileSeconds = options.manualProfileSeconds ?? DEFAULT_MANUAL_PROFILE_SECONDS
    this.deps = {
      getAppMetrics: options.deps?.getAppMetrics ?? (() => app.getAppMetrics()),
      getThermalState: options.deps?.getThermalState ?? readThermalStateSafe,
      subscribeThermal: options.deps?.subscribeThermal ?? subscribeThermalSafe,
      execCommand: options.deps?.execCommand ?? defaultExecCommand,
      captureMainProfile: options.deps?.captureMainProfile ?? defaultCaptureMainProfile,
      captureWebContentsProfile:
        options.deps?.captureWebContentsProfile ?? defaultCaptureWebContentsProfile,
      notify: options.deps?.notify ?? defaultNotify,
      now: options.deps?.now ?? (() => Date.now()),
      platform: options.deps?.platform ?? process.platform,
      mainPid: options.deps?.mainPid ?? process.pid
    }
  }

  get diagnosticsDir(): string {
    return this.options.diagnosticsDir
  }

  start(): void {
    if (this.started) return
    this.started = true
    try {
      this.histogram = monitorEventLoopDelay({ resolution: 20 })
      this.histogram.enable()
    } catch {
      this.histogram = null
    }
    this.lastThermalState = this.deps.getThermalState()
    this.unsubscribeThermal = this.deps.subscribeThermal((next) => this.onThermalStateChange(next))
    this.sampleNow(false)
    this.timer = setInterval(() => this.tick(), this.sampleIntervalMs)
    this.timer.unref?.()
  }

  stop(): void {
    if (!this.started) return
    this.started = false
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
    if (this.unsubscribeThermal) {
      this.unsubscribeThermal()
      this.unsubscribeThermal = null
    }
    if (this.histogram) {
      try {
        this.histogram.disable()
      } catch {
        /* ignored */
      }
      this.histogram = null
    }
  }

  recordIpc(name: string): void {
    this.ipcTotal += 1
    this.ipcCounts.set(name, (this.ipcCounts.get(name) ?? 0) + 1)
  }

  recordEvent(name: string): void {
    this.eventTotal += 1
    this.eventCounts.set(name, (this.eventCounts.get(name) ?? 0) + 1)
  }

  recordHostCall(name: string): void {
    this.hostCallTotal += 1
    this.hostCallCounts.set(name, (this.hostCallCounts.get(name) ?? 0) + 1)
  }

  recentSamples(): PerfSample[] {
    return [...this.samples]
  }

  openDiagnosticsFolder(): void {
    mkdirSync(this.options.diagnosticsDir, { recursive: true })
    void shell.openPath(this.options.diagnosticsDir)
  }

  tick(): void {
    const sample = this.sampleNow(true)
    const maxSingle = sample.processes.reduce((max, item) => Math.max(max, item.cpuPct), 0)

    if (
      sample.totalCpuPct >= this.totalCpuTriggerPct ||
      maxSingle >= this.singleProcessTriggerPct
    ) {
      this.cpuStreak += 1
    } else {
      this.cpuStreak = 0
    }

    if (sample.eventLoopMaxMs >= this.eventLoopLagTriggerMs) {
      this.lagStreak += 1
    } else {
      this.lagStreak = 0
    }

    const nowMs = sample.epochMs
    if (nowMs - this.lastAutoCaptureMs < this.autoCooldownMs) return

    if (this.cpuStreak >= this.sustainedTicks) {
      this.cpuStreak = 0
      this.lastAutoCaptureMs = nowMs
      void this.capture('sustained-cpu', { manual: false })
    } else if (this.lagStreak >= this.eventLoopLagTicks) {
      this.lagStreak = 0
      this.lastAutoCaptureMs = nowMs
      void this.capture('event-loop-lag', { manual: false })
    }
  }

  private onThermalStateChange(next: ThermalState): void {
    const prev = this.lastThermalState
    this.lastThermalState = next
    const sample = this.sampleNow(false)
    if (next !== 'serious' && next !== 'critical') return
    const escalated = THERMAL_SEVERITY[next] > THERMAL_SEVERITY[prev]
    const cooldownElapsed = sample.epochMs - this.lastAutoCaptureMs >= this.autoCooldownMs
    if (!escalated && !cooldownElapsed) return
    this.lastAutoCaptureMs = sample.epochMs
    void this.capture(`thermal-${next}`, { manual: false })
  }

  private sampleNow(resetCounters: boolean): PerfSample {
    const epochMs = this.deps.now()
    const context = safeContext(this.options.getContext)
    const labelByPid = buildPidLabelMap(context)
    const metrics = safeGetMetrics(this.deps.getAppMetrics)
    const processes: ProcessMetricSample[] = metrics
      .map((metric) => ({
        pid: metric.pid,
        type: metric.type,
        name: metric.name || undefined,
        cpuPct: round1(metric.cpu?.percentCPUUsage ?? 0),
        idleWakeupsPerSecond: metric.cpu?.idleWakeupsPerSecond,
        memoryMb: round1((metric.memory?.workingSetSize ?? 0) / 1024),
        label:
          labelByPid.get(metric.pid) ??
          (metric.pid === this.deps.mainPid ? 'Main' : metric.name || metric.type)
      }))
      .sort((a, b) => b.cpuPct - a.cpuPct)

    const totalCpuPct = round1(processes.reduce((sum, item) => sum + item.cpuPct, 0))
    const totalMemoryMb = round1(processes.reduce((sum, item) => sum + item.memoryMb, 0))
    const mem = process.memoryUsage()

    let eventLoopP95Ms = 0
    let eventLoopMaxMs = 0
    if (this.histogram) {
      eventLoopP95Ms = round1(Math.max(0, this.histogram.percentile(95)) / 1e6)
      eventLoopMaxMs = round1(Math.max(0, this.histogram.max) / 1e6)
      if (resetCounters) this.histogram.reset()
    }

    const sample: PerfSample = {
      ts: new Date(epochMs).toISOString(),
      epochMs,
      thermalState: this.deps.getThermalState(),
      totalCpuPct,
      totalMemoryMb,
      mainHeapUsedMb: round1(mem.heapUsed / (1024 * 1024)),
      mainRssMb: round1(mem.rss / (1024 * 1024)),
      eventLoopP95Ms,
      eventLoopMaxMs,
      processes,
      ipcCount: this.ipcTotal,
      topIpc: topMapEntries(this.ipcCounts, 6),
      eventCount: this.eventTotal,
      topEvents: topMapEntries(this.eventCounts, 6),
      hostCallCount: this.hostCallTotal,
      topHostCalls: topMapEntries(this.hostCallCounts, 6),
      details: context.details
    }

    if (resetCounters) {
      this.ipcCounts.clear()
      this.eventCounts.clear()
      this.hostCallCounts.clear()
      this.ipcTotal = 0
      this.eventTotal = 0
      this.hostCallTotal = 0
    }

    this.samples.push(sample)
    if (this.samples.length > this.maxSamples) {
      this.samples.splice(0, this.samples.length - this.maxSamples)
    }
    return sample
  }

  capture(
    reason: string,
    options: { manual: boolean; profileSeconds?: number } = { manual: true }
  ): Promise<CaptureResult> {
    if (this.activeCapture) return this.activeCapture
    const run = this.performCapture(reason, options).finally(() => {
      if (this.activeCapture === run) this.activeCapture = null
    })
    this.activeCapture = run
    return run
  }

  private async performCapture(
    reason: string,
    options: { manual: boolean; profileSeconds?: number }
  ): Promise<CaptureResult> {
    const startedMs = this.deps.now()
    const latest = this.sampleNow(false)
    const context = safeContext(this.options.getContext)
    const slug = sanitizeSlug(reason)
    const stamp = formatFolderTimestamp(startedMs)
    const bundleDir = join(this.options.diagnosticsDir, `${stamp}_${slug}`)
    mkdirSync(bundleDir, { recursive: true })

    const profileSeconds =
      options.profileSeconds ??
      (options.manual ? this.manualProfileSeconds : this.autoProfileSeconds)

    const [psOutput, thermalOutput] = await Promise.all([
      this.deps
        .execCommand('ps', ['-axo', 'pid=,ppid=,pcpu=,pmem=,rss=,etime=,comm=,args='], 5_000)
        .catch(() => ''),
      this.deps.platform === 'darwin'
        ? this.deps.execCommand('pmset', ['-g', 'therm'], 3_000).catch(() => '')
        : Promise.resolve('')
    ])

    const allPs = parsePsOutput(psOutput)
    const rootPids = [this.deps.mainPid, ...(context.extraPids ?? []).map((item) => item.pid)]
    const appPidSet = collectDescendantPids(allPs, rootPids)
    for (const metric of latest.processes) appPidSet.add(metric.pid)

    const appPs = allPs
      .filter((entry) => appPidSet.has(entry.pid))
      .sort((a, b) => b.cpuPct - a.cpuPct)
    const windowServer = allPs.filter((entry) => /\bWindowServer\b/i.test(entry.comm))
    const systemTop = [...allPs].sort((a, b) => b.cpuPct - a.cpuPct).slice(0, 15)

    const labelByPid = buildPidLabelMap(context)
    labelByPid.set(this.deps.mainPid, 'Main')

    const hotTarget = pickHotTarget(latest, appPs, context, labelByPid, this.deps.mainPid)
    const profileResult =
      profileSeconds > 0 && hotTarget
        ? await this.captureHotProfile(hotTarget, profileSeconds, bundleDir)
        : { kind: 'none' as const, excerpt: [] }

    const processesText = formatProcessesReport(appPs, windowServer, systemTop, labelByPid)
    writeFileSync(join(bundleDir, 'processes.txt'), processesText, 'utf8')
    if (thermalOutput.trim()) {
      writeFileSync(join(bundleDir, 'thermal.txt'), `${thermalOutput.trim()}\n`, 'utf8')
    }

    const timelinePath = join(bundleDir, 'timeline.json')
    const timelinePayload = {
      schemaVersion: 1,
      capturedAt: new Date(startedMs).toISOString(),
      appName: this.options.appName,
      appVersion: this.options.appVersion,
      packaged: this.options.packaged,
      reason,
      manual: options.manual,
      host: {
        platform: this.deps.platform,
        release: release(),
        hostname: hostname(),
        cpuModel: cpus()[0]?.model ?? 'unknown',
        cpuCores: cpus().length,
        totalMemoryGb: round1(totalmem() / (1024 * 1024 * 1024)),
        electron: process.versions.electron ?? null,
        node: process.versions.node
      },
      thermalState: latest.thermalState,
      pmsetTherm: thermalOutput.trim() || null,
      context,
      appProcessTree: appPs,
      windowServer,
      systemTop,
      profile: profileResult,
      samples: this.samples
    }
    writeFileSync(timelinePath, `${JSON.stringify(timelinePayload, null, 2)}\n`, 'utf8')

    const topCulprit = describeTopCulprit(latest, appPs, windowServer, labelByPid)
    const summaryPath = join(bundleDir, 'summary.md')
    const summaryMd = buildSummaryMarkdown({
      appName: this.options.appName,
      appVersion: this.options.appVersion,
      packaged: this.options.packaged,
      reason,
      manual: options.manual,
      capturedAt: new Date(startedMs).toISOString(),
      latest,
      samples: this.samples,
      appPs,
      windowServer,
      systemTop,
      thermalOutput: thermalOutput.trim(),
      labelByPid,
      context,
      profile: profileResult,
      topCulprit,
      bundleDir
    })
    writeFileSync(summaryPath, summaryMd, 'utf8')

    pruneOldBundles(this.options.diagnosticsDir, this.maxSavedBundles)

    if (options.manual) {
      this.deps.notify(
        `${this.options.appName} — Snapshot Saved`,
        `${topCulprit}. Click to reveal summary.md in Finder.`,
        () => shell.showItemInFolder(summaryPath)
      )
    } else {
      process.stderr.write(`[perf] recorded ${reason} snapshot at ${summaryPath} (${topCulprit})\n`)
    }

    return { bundleDir, summaryPath, timelinePath, reason, manual: options.manual, topCulprit }
  }

  private async captureHotProfile(
    target: { pid: number; label: string; webContentsId?: number },
    seconds: number,
    bundleDir: string
  ): Promise<ProfileCaptureResult> {
    if (target.pid === this.deps.mainPid) {
      const profile = await this.deps.captureMainProfile(seconds)
      if (profile) {
        const file = 'main.cpuprofile'
        writeFileSync(join(bundleDir, file), JSON.stringify(profile), 'utf8')
        return {
          kind: 'main-cpuprofile',
          pid: target.pid,
          label: target.label,
          file,
          excerpt: summarizeCpuProfile(profile)
        }
      }
    }

    if (target.webContentsId !== undefined) {
      const profile = await this.deps.captureWebContentsProfile(target.webContentsId, seconds)
      if (profile) {
        const file = `renderer-${target.pid}.cpuprofile`
        writeFileSync(join(bundleDir, file), JSON.stringify(profile), 'utf8')
        return {
          kind: 'renderer-cpuprofile',
          pid: target.pid,
          label: target.label,
          file,
          excerpt: summarizeCpuProfile(profile)
        }
      }
    }

    if (this.deps.platform === 'darwin') {
      try {
        const out = await this.deps.execCommand(
          '/usr/bin/sample',
          [String(target.pid), String(seconds), '-mayDie'],
          (seconds + 8) * 1_000
        )
        const file = `sample-${target.pid}.txt`
        writeFileSync(join(bundleDir, file), out, 'utf8')
        return {
          kind: 'macos-sample',
          pid: target.pid,
          label: target.label,
          file,
          excerpt: extractMacSampleExcerpt(out)
        }
      } catch (error) {
        return {
          kind: 'none',
          pid: target.pid,
          label: target.label,
          excerpt: [],
          error: error instanceof Error ? error.message : String(error)
        }
      }
    }

    return { kind: 'none', pid: target.pid, label: target.label, excerpt: [] }
  }
}

export function collectWindowWebContentsMeta(): PerfWebContentsInfo[] {
  const result: PerfWebContentsInfo[] = []
  try {
    for (const win of BrowserWindow.getAllWindows()) {
      if (win.isDestroyed() || win.webContents.isDestroyed()) continue
      const pid = win.webContents.getOSProcessId()
      result.push({
        pid,
        webContentsId: win.webContents.id,
        role: 'window',
        title: win.getTitle() || 'Window',
        url: sanitizeUrl(win.webContents.getURL())
      })
    }
  } catch {
    /* ignored */
  }
  return result
}

function buildPidLabelMap(context: PerfContextSnapshot): Map<number, string> {
  const map = new Map<number, string>()
  for (const extra of context.extraPids ?? []) {
    if (!Number.isFinite(extra.pid) || extra.pid <= 0) continue
    const suffix = extra.detail ? ` (${extra.detail})` : ''
    map.set(extra.pid, `${extra.role}${suffix}`)
  }
  for (const wc of context.webContentsMeta ?? []) {
    if (!Number.isFinite(wc.pid) || wc.pid <= 0) continue
    const desc = wc.title || wc.url || ''
    const next = desc ? `${wc.role}: ${desc}` : wc.role
    const existing = map.get(wc.pid)
    if (!existing) map.set(wc.pid, next)
    else if (!existing.includes(next)) map.set(wc.pid, `${existing}; ${next}`.slice(0, 140))
  }
  return map
}

function pickHotTarget(
  latest: PerfSample,
  appPs: PsProcessEntry[],
  context: PerfContextSnapshot,
  labelByPid: Map<number, string>,
  mainPid: number
): { pid: number; label: string; webContentsId?: number } | null {
  const wcByPid = new Map<number, number>()
  for (const wc of context.webContentsMeta ?? []) {
    if (!wcByPid.has(wc.pid)) wcByPid.set(wc.pid, wc.webContentsId)
  }

  let best: { pid: number; cpu: number; label: string } | null = null
  for (const metric of latest.processes) {
    if (!best || metric.cpuPct > best.cpu) {
      best = {
        pid: metric.pid,
        cpu: metric.cpuPct,
        label: metric.label ?? labelByPid.get(metric.pid) ?? metric.type
      }
    }
  }
  for (const ps of appPs) {
    if (!best || ps.cpuPct > best.cpu) {
      best = { pid: ps.pid, cpu: ps.cpuPct, label: labelByPid.get(ps.pid) ?? ps.comm }
    }
  }
  if (!best) return { pid: mainPid, label: 'Main' }
  return { pid: best.pid, label: best.label, webContentsId: wcByPid.get(best.pid) }
}

function describeTopCulprit(
  latest: PerfSample,
  appPs: PsProcessEntry[],
  windowServer: PsProcessEntry[],
  labelByPid: Map<number, string>
): string {
  const topApp = appPs[0]
  const topMetric = latest.processes[0]
  const ws = windowServer[0]
  const parts: string[] = []
  if (topApp && (!topMetric || topApp.cpuPct >= topMetric.cpuPct)) {
    parts.push(
      `${labelByPid.get(topApp.pid) ?? topApp.comm} (${topApp.cpuPct}% CPU, ${topApp.rssMb} MB)`
    )
  } else if (topMetric) {
    parts.push(
      `${topMetric.label ?? topMetric.type} (${topMetric.cpuPct}% CPU, ${topMetric.memoryMb} MB)`
    )
  }
  if (ws && ws.cpuPct >= 25) {
    parts.push(`WindowServer ${ws.cpuPct}% CPU`)
  }
  if (latest.thermalState !== 'unknown' && latest.thermalState !== 'nominal') {
    parts.push(`thermal=${latest.thermalState}`)
  }
  return parts.join(' | ') || `total ${latest.totalCpuPct}% CPU`
}

function formatProcessesReport(
  appPs: PsProcessEntry[],
  windowServer: PsProcessEntry[],
  systemTop: PsProcessEntry[],
  labelByPid: Map<number, string>
): string {
  const renderRows = (rows: PsProcessEntry[]): string => {
    if (rows.length === 0) return '(none)\n'
    const header = 'PID     PPID    CPU%    RSS(MB) ELAPSED   LABEL / COMMAND'
    const body = rows.map((row) => {
      const label = labelByPid.get(row.pid)
      const name = label ? `[${label}] ${row.args}` : row.args
      return `${String(row.pid).padEnd(7)} ${String(row.ppid).padEnd(7)} ${String(row.cpuPct).padEnd(7)} ${String(row.rssMb).padEnd(7)} ${row.elapsed.padEnd(9)} ${name}`
    })
    return `${header}\n${body.join('\n')}\n`
  }

  return [
    '=== App & Child Process Tree (sorted by CPU%) ===',
    renderRows(appPs),
    '=== macOS WindowServer ===',
    renderRows(windowServer),
    '=== Top 15 System Processes (sorted by CPU%) ===',
    renderRows(systemTop)
  ].join('\n')
}

function buildSummaryMarkdown(input: {
  appName: string
  appVersion: string
  packaged: boolean
  reason: string
  manual: boolean
  capturedAt: string
  latest: PerfSample
  samples: PerfSample[]
  appPs: PsProcessEntry[]
  windowServer: PsProcessEntry[]
  systemTop: PsProcessEntry[]
  thermalOutput: string
  labelByPid: Map<number, string>
  context: PerfContextSnapshot
  profile: ProfileCaptureResult
  topCulprit: string
  bundleDir: string
}): string {
  const { samples, latest } = input
  const peakCpu = round1(samples.reduce((m, s) => Math.max(m, s.totalCpuPct), 0))
  const avgCpu = samples.length
    ? round1(samples.reduce((sum, s) => sum + s.totalCpuPct, 0) / samples.length)
    : 0
  const peakLag = round1(samples.reduce((m, s) => Math.max(m, s.eventLoopMaxMs), 0))
  const peakMem = round1(samples.reduce((m, s) => Math.max(m, s.totalMemoryMb), 0))

  const procStats = new Map<
    number,
    { label: string; type: string; peakCpu: number; sumCpu: number; count: number; peakMem: number }
  >()
  for (const sample of samples) {
    for (const proc of sample.processes) {
      const prev = procStats.get(proc.pid)
      const label = proc.label ?? input.labelByPid.get(proc.pid) ?? proc.type
      if (prev) {
        prev.label = label
        prev.peakCpu = Math.max(prev.peakCpu, proc.cpuPct)
        prev.sumCpu += proc.cpuPct
        prev.count += 1
        prev.peakMem = Math.max(prev.peakMem, proc.memoryMb)
      } else {
        procStats.set(proc.pid, {
          label,
          type: proc.type,
          peakCpu: proc.cpuPct,
          sumCpu: proc.cpuPct,
          count: 1,
          peakMem: proc.memoryMb
        })
      }
    }
  }
  const rankedElectron = [...procStats.entries()]
    .map(([pid, s]) => ({
      pid,
      label: s.label,
      type: s.type,
      peakCpu: round1(s.peakCpu),
      avgCpu: round1(s.sumCpu / s.count),
      peakMem: round1(s.peakMem)
    }))
    .sort((a, b) => b.peakCpu - a.peakCpu)
    .slice(0, 12)

  const aggIpc = aggregateCounters(samples, (s) => s.topIpc)
  const aggEvents = aggregateCounters(samples, (s) => s.topEvents)
  const aggHostCalls = aggregateCounters(samples, (s) => s.topHostCalls)

  const lines: string[] = [
    `# ${input.appName} — Performance Incident Report`,
    '',
    `- **Captured:** ${input.capturedAt}`,
    `- **Trigger:** \`${input.reason}\` (${input.manual ? 'manual snapshot' : 'automatic flight recorder'})`,
    `- **Top Suspect:** ${input.topCulprit}`,
    `- **App:** ${input.appName} v${input.appVersion} (${input.packaged ? 'packaged' : 'dev'}) on ${platform()} ${release()}`,
    `- **Thermal State:** \`${latest.thermalState}\``,
    `- **Rolling Window (${samples.length} samples):** peak app CPU **${peakCpu}%** (avg ${avgCpu}%), peak memory **${peakMem} MB**, peak main event-loop lag **${peakLag} ms**`,
    `- **Bundle Folder:** \`${input.bundleDir}\``,
    ''
  ]

  if (input.thermalOutput) {
    lines.push(
      '## macOS Thermal Status (`pmset -g therm`)',
      '',
      '```',
      input.thermalOutput,
      '```',
      ''
    )
  }

  lines.push('## Electron Processes (Rolling Window Peak / Avg)', '')
  lines.push('| PID | Type | Label | Peak CPU% | Avg CPU% | Peak Mem (MB) |')
  lines.push('|---:|---|---|---:|---:|---:|')
  for (const row of rankedElectron) {
    lines.push(
      `| ${row.pid} | ${row.type} | ${escapeCell(row.label)} | ${row.peakCpu} | ${row.avgCpu} | ${row.peakMem} |`
    )
  }
  lines.push('')

  lines.push('## App & Child Process Tree Snapshot (`ps`)', '')
  lines.push('| PID | PPID | CPU% | RSS (MB) | Elapsed | Role / Command |')
  lines.push('|---:|---:|---:|---:|---|---|')
  for (const row of input.appPs.slice(0, 20)) {
    const role = input.labelByPid.get(row.pid)
    const desc = role ? `**${role}** — \`${row.args}\`` : `\`${row.args}\``
    lines.push(
      `| ${row.pid} | ${row.ppid} | ${row.cpuPct} | ${row.rssMb} | ${row.elapsed} | ${escapeCell(desc)} |`
    )
  }
  if (input.windowServer.length > 0) {
    const ws = input.windowServer[0]
    lines.push(
      `| ${ws.pid} | ${ws.ppid} | ${ws.cpuPct} | ${ws.rssMb} | ${ws.elapsed} | **macOS WindowServer (GPU/compositor)** |`
    )
  }
  lines.push('')

  lines.push('## Top System Processes (Context)', '')
  lines.push('| PID | CPU% | RSS (MB) | Command |')
  lines.push('|---:|---:|---:|---|')
  for (const row of input.systemTop.slice(0, 10)) {
    lines.push(`| ${row.pid} | ${row.cpuPct} | ${row.rssMb} | ${escapeCell(row.args)} |`)
  }
  lines.push('')

  lines.push('## App Activity During Window', '')
  lines.push(`- **Busiest IPC commands:** ${formatCounterList(aggIpc)}`)
  lines.push(`- **Busiest outgoing events:** ${formatCounterList(aggEvents)}`)
  if (aggHostCalls.length > 0) {
    lines.push(`- **Busiest sidecar host calls:** ${formatCounterList(aggHostCalls)}`)
  }
  if (input.context.details && Object.keys(input.context.details).length > 0) {
    lines.push(`- **Host state:** \`${JSON.stringify(input.context.details)}\``)
  }
  lines.push('')

  if (input.profile.kind !== 'none' || input.profile.error) {
    lines.push(
      `## Targeted Hot-Process Profile (\`${input.profile.kind}\`, PID ${input.profile.pid ?? '?'} — ${input.profile.label ?? 'unknown'})`,
      ''
    )
    if (input.profile.file) lines.push(`- **Raw file:** \`${input.profile.file}\``)
    if (input.profile.error) lines.push(`- **Note:** ${input.profile.error}`)
    if (input.profile.excerpt.length > 0) {
      lines.push('', '```', ...input.profile.excerpt, '```')
    }
    lines.push('')
  }

  lines.push('## Recent Timeline (Last 15 Samples)', '')
  lines.push('| Time (UTC) | Thermal | Total CPU% | Top Process | EL Max (ms) | IPC | Events |')
  lines.push('|---|---|---:|---|---:|---:|---:|')
  for (const sample of samples.slice(-15)) {
    const top = sample.processes[0]
    const topText = top ? `${top.label ?? top.type} (${top.cpuPct}%)` : '-'
    lines.push(
      `| ${sample.ts.slice(11, 19)} | ${sample.thermalState} | ${sample.totalCpuPct} | ${escapeCell(topText)} | ${sample.eventLoopMaxMs} | ${sample.ipcCount} | ${sample.eventCount} |`
    )
  }
  lines.push('')

  return `${lines.join('\n')}\n`
}

function aggregateCounters(
  samples: PerfSample[],
  pick: (sample: PerfSample) => Array<{ name: string; count: number }>
): Array<{ name: string; count: number }> {
  const totals = new Map<string, number>()
  for (const sample of samples) {
    for (const item of pick(sample)) {
      totals.set(item.name, (totals.get(item.name) ?? 0) + item.count)
    }
  }
  return topMapEntries(totals, 8)
}

function formatCounterList(entries: Array<{ name: string; count: number }>): string {
  if (entries.length === 0) return 'none'
  return entries.map((entry) => `\`${entry.name}\` (${entry.count})`).join(', ')
}

function topMapEntries(
  map: Map<string, number>,
  limit: number
): Array<{ name: string; count: number }> {
  return [...map.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit)
}

function pruneOldBundles(dir: string, keep: number): void {
  try {
    const names = readdirSync(dir)
      .filter((name) => /^\d{4}-\d{2}-\d{2}_/.test(name))
      .sort()
    const excess = names.length - keep
    for (let i = 0; i < excess; i += 1) {
      rmSync(join(dir, names[i]), { recursive: true, force: true })
    }
  } catch {
    /* ignored */
  }
}

function safeContext(provider: (() => PerfContextSnapshot) | undefined): PerfContextSnapshot {
  if (!provider) return {}
  try {
    return provider() ?? {}
  } catch {
    return {}
  }
}

function safeGetMetrics(getter: Required<PerfRecorderDeps>['getAppMetrics']): AppMetricInput[] {
  try {
    return getter() ?? []
  } catch {
    return []
  }
}

function sanitizeSlug(reason: string): string {
  return (
    reason
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'snapshot'
  )
}

function formatFolderTimestamp(epochMs: number): string {
  const d = new Date(epochMs)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`
}

function shortPath(url: string): string {
  const cleaned = url.split('?')[0]
  const parts = cleaned.split('/')
  return parts.slice(-2).join('/') || cleaned
}

function escapeCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\n/g, ' ').slice(0, 120)
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
