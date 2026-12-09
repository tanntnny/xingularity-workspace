// Zero-dependency E2EE sync envelope and FolderSyncStore for Xingular Workspace (`node:crypto`).
// Uses the same zero-lock `blobs/<id>.enc` + `devices/<deviceId>/logs/<cursor>.enc` layout as
// Xingular Harness so both apps can share one encrypted sync folder or object-store bucket.
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const MAGIC = Buffer.from('XWS1', 'ascii')
const IV_LEN = 12
const TAG_LEN = 16

export function generateWorkspaceVaultKey(): Uint8Array {
  return new Uint8Array(randomBytes(32))
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

export function blindBlobId(vaultKey: Uint8Array, plaintextSha256: string): string {
  return createHmac('sha256', Buffer.from(vaultKey)).update(plaintextSha256).digest('hex')
}

export function sealWorkspaceBytes(vaultKey: Uint8Array, plaintext: Uint8Array): Uint8Array {
  const iv = randomBytes(IV_LEN)
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(vaultKey), iv)
  const enc = Buffer.concat([cipher.update(plaintext), cipher.final()])
  const tag = cipher.getAuthTag()
  return new Uint8Array(Buffer.concat([MAGIC, iv, tag, enc]))
}

export function openWorkspaceBytes(vaultKey: Uint8Array, ciphertext: Uint8Array): Uint8Array {
  const minLen = MAGIC.length + IV_LEN + TAG_LEN
  if (ciphertext.byteLength < minLen)
    throw new Error('Encrypted workspace sync payload is truncated.')
  const buf = Buffer.from(ciphertext)
  if (!buf.subarray(0, MAGIC.length).equals(MAGIC))
    throw new Error('Invalid workspace sync envelope header.')
  const iv = buf.subarray(MAGIC.length, MAGIC.length + IV_LEN)
  const tag = buf.subarray(MAGIC.length + IV_LEN, minLen)
  const body = buf.subarray(minLen)
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(vaultKey), iv)
  decipher.setAuthTag(tag)
  return new Uint8Array(Buffer.concat([decipher.update(body), decipher.final()]))
}

export class WorkspaceHlcClock {
  private lastMs = 0
  private counter = 0

  constructor(
    private readonly deviceId: string,
    private readonly now: () => number = Date.now
  ) {}

  tick(): string {
    const physical = Math.max(0, Math.floor(this.now()))
    if (physical > this.lastMs) {
      this.lastMs = physical
      this.counter = 0
    } else {
      this.counter += 1
    }
    return `${String(this.lastMs).padStart(15, '0')}-${this.counter.toString(16).padStart(4, '0')}-${this.deviceId}`
  }

  receive(remote: string): string {
    const parts = remote.split('-')
    const remoteMs = Number(parts[0])
    const remoteCounter = Number.parseInt(parts[1] ?? '0', 16)
    const physical = Math.max(0, Math.floor(this.now()))
    const nextMs = Math.max(physical, this.lastMs, Number.isFinite(remoteMs) ? remoteMs : 0)
    if (nextMs === this.lastMs && nextMs === remoteMs) {
      this.counter = Math.max(this.counter, remoteCounter) + 1
    } else if (nextMs === this.lastMs) {
      this.counter += 1
    } else if (nextMs === remoteMs) {
      this.counter = remoteCounter + 1
    } else {
      this.counter = 0
    }
    this.lastMs = nextMs
    return `${String(this.lastMs).padStart(15, '0')}-${this.counter.toString(16).padStart(4, '0')}-${this.deviceId}`
  }
}

export interface WorkspaceSyncTransport {
  putBlob(id: string, ciphertext: Uint8Array): Promise<void>
  getBlob(id: string): Promise<Uint8Array | null>
  hasBlob(id: string): Promise<boolean>
  appendLog(deviceId: string, batch: Uint8Array): Promise<string>
  listLogs(
    since?: Record<string, string>
  ): Promise<Array<{ deviceId: string; cursor: string; payload: Uint8Array }>>
}

const SAFE = /^[A-Za-z0-9._-]+$/

function writeAtomic(target: string, bytes: Uint8Array): void {
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const tmp = `${target}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  try {
    fs.writeFileSync(tmp, bytes, { mode: 0o600 })
    fs.renameSync(tmp, target)
  } catch (error) {
    fs.rmSync(tmp, { force: true })
    throw error
  }
}

export class WorkspaceFolderTransport implements WorkspaceSyncTransport {
  private seq = 0

  constructor(private readonly rootDir: string) {
    fs.mkdirSync(path.join(rootDir, 'workspace-blobs'), { recursive: true })
    fs.mkdirSync(path.join(rootDir, 'workspace-devices'), { recursive: true })
  }

  private blobPath(id: string): string {
    if (!SAFE.test(id)) throw new Error('Invalid blob id.')
    return path.join(this.rootDir, 'workspace-blobs', id.slice(0, 2), `${id}.enc`)
  }

  async putBlob(id: string, ciphertext: Uint8Array): Promise<void> {
    const file = this.blobPath(id)
    if (fs.existsSync(file)) return
    writeAtomic(file, ciphertext)
  }

  async getBlob(id: string): Promise<Uint8Array | null> {
    const file = this.blobPath(id)
    if (!fs.existsSync(file)) return null
    return new Uint8Array(fs.readFileSync(file))
  }

  async hasBlob(id: string): Promise<boolean> {
    return fs.existsSync(this.blobPath(id))
  }

  async appendLog(deviceId: string, batch: Uint8Array): Promise<string> {
    if (!SAFE.test(deviceId)) throw new Error('Invalid device id.')
    const dir = path.join(this.rootDir, 'workspace-devices', deviceId, 'logs')
    fs.mkdirSync(dir, { recursive: true })
    this.seq += 1
    const cursor = `${String(Date.now()).padStart(15, '0')}-${String(this.seq).padStart(6, '0')}-${randomBytes(4).toString('hex')}`
    writeAtomic(path.join(dir, `${cursor}.enc`), batch)
    return cursor
  }

  async listLogs(
    since: Record<string, string> = {}
  ): Promise<Array<{ deviceId: string; cursor: string; payload: Uint8Array }>> {
    const base = path.join(this.rootDir, 'workspace-devices')
    if (!fs.existsSync(base)) return []
    const out: Array<{ deviceId: string; cursor: string; payload: Uint8Array }> = []
    for (const deviceId of fs.readdirSync(base).sort()) {
      if (!SAFE.test(deviceId)) continue
      const dir = path.join(base, deviceId, 'logs')
      if (!fs.existsSync(dir)) continue
      const after = since[deviceId] ?? ''
      for (const file of fs
        .readdirSync(dir)
        .filter((f) => f.endsWith('.enc'))
        .sort()) {
        const cursor = file.slice(0, -4)
        if (after && cursor <= after) continue
        out.push({
          deviceId,
          cursor,
          payload: new Uint8Array(fs.readFileSync(path.join(dir, file)))
        })
      }
    }
    return out
  }
}

/** Connects Xingular Workspace to the personal Cloudflare Sync Hub under `?vault=workspace`. */
export class WorkspaceServerTransport implements WorkspaceSyncTransport {
  private readonly baseUrl: string
  private readonly vault: string
  private readonly fetchImpl: typeof fetch

  constructor(
    private readonly options: {
      url: string
      token?: string
      vault?: string
      fetchImpl?: typeof fetch
    }
  ) {
    this.baseUrl = options.url.replace(/\/+$/, '')
    this.vault = options.vault ?? 'workspace'
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
  }

  private endpoint(p: string): string {
    const sep = p.includes('?') ? '&' : '?'
    return `${this.baseUrl}${p}${sep}vault=${encodeURIComponent(this.vault)}`
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      ...(this.options.token ? { authorization: `Bearer ${this.options.token}` } : {}),
      ...extra
    }
  }

  async putBlob(id: string, ciphertext: Uint8Array): Promise<void> {
    const res = await this.fetchImpl(this.endpoint(`/v1/blobs/${encodeURIComponent(id)}`), {
      method: 'PUT',
      headers: this.headers({ 'content-type': 'application/octet-stream' }),
      body: Buffer.from(ciphertext)
    })
    if (!res.ok) throw new Error(`Workspace Sync Hub putBlob failed (${res.status}).`)
  }

  async getBlob(id: string): Promise<Uint8Array | null> {
    const res = await this.fetchImpl(this.endpoint(`/v1/blobs/${encodeURIComponent(id)}`), {
      headers: this.headers()
    })
    if (res.status === 404) return null
    if (!res.ok) throw new Error(`Workspace Sync Hub getBlob failed (${res.status}).`)
    return new Uint8Array(await res.arrayBuffer())
  }

  async hasBlob(id: string): Promise<boolean> {
    const res = await this.fetchImpl(this.endpoint(`/v1/blobs/${encodeURIComponent(id)}`), {
      method: 'HEAD',
      headers: this.headers()
    })
    return res.ok
  }

  async appendLog(deviceId: string, batch: Uint8Array): Promise<string> {
    const res = await this.fetchImpl(
      this.endpoint(`/v1/devices/${encodeURIComponent(deviceId)}/logs`),
      {
        method: 'POST',
        headers: this.headers({ 'content-type': 'application/octet-stream' }),
        body: Buffer.from(batch)
      }
    )
    if (!res.ok) throw new Error(`Workspace Sync Hub appendLog failed (${res.status}).`)
    const data = (await res.json()) as { cursor?: string }
    if (!data?.cursor) throw new Error('Workspace Sync Hub returned no cursor.')
    return data.cursor
  }

  async listLogs(
    since: Record<string, string> = {}
  ): Promise<Array<{ deviceId: string; cursor: string; payload: Uint8Array }>> {
    const res = await this.fetchImpl(this.endpoint('/v1/logs/query'), {
      method: 'POST',
      headers: this.headers({ 'content-type': 'application/json' }),
      body: JSON.stringify({ since })
    })
    if (!res.ok) throw new Error(`Workspace Sync Hub listLogs failed (${res.status}).`)
    const data = (await res.json()) as {
      batches?: Array<{ deviceId: string; cursor: string; payloadB64: string }>
    }
    return (data.batches ?? []).map((item) => ({
      deviceId: item.deviceId,
      cursor: item.cursor,
      payload: new Uint8Array(Buffer.from(item.payloadB64, 'base64url'))
    }))
  }
}
