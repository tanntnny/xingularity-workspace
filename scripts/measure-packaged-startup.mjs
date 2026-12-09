#!/usr/bin/env node
/* eslint-disable @typescript-eslint/explicit-function-return-type */
// Run only a packaged executable, with a fresh, disposable profile for every sample.
import { spawn, spawnSync } from 'node:child_process'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

const executable = process.argv[2]
const runs = Number(process.argv[3] ?? 3)
const notes = Number(process.argv[4] ?? 0)
if (
  !executable ||
  !path.isAbsolute(executable) ||
  !Number.isInteger(runs) ||
  runs < 1 ||
  runs > 20 ||
  !Number.isInteger(notes) ||
  notes < 0 ||
  notes > 10000
) {
  console.error(
    'Usage: node scripts/measure-packaged-startup.mjs /absolute/path/to/packaged/executable [runs: 1-20] [synthetic notes: 0-10000]'
  )
  process.exit(1)
}

const root = path.resolve('outputs', 'startup-measurement')
await mkdir(root, { recursive: true })

/** @returns {Promise<{ marks: Array<{ event: string, elapsedMs: number }>, launchToReadyMs: number }> } */
async function sample() {
  const profile = await mkdtemp(path.join(root, 'profile-'))
  try {
    if (notes) {
      const folder = path.join(profile, 'notes')
      await mkdir(folder)
      for (let i = 0; i < notes; i += 1) {
        await writeFile(
          path.join(folder, `note-${i}.md`),
          `# Note ${i}\nSynthetic benchmark note.\n`
        )
      }
      const setup = spawnSync(
        process.execPath,
        ['out/cli/xworkspace.js', 'folder', 'add', folder],
        {
          env: { ...process.env, XWORKSPACE_HOME: path.join(profile, 'data') },
          stdio: 'ignore'
        }
      )
      if (setup.status !== 0) throw new Error('Could not prepare synthetic folder')
    }
    return await new Promise((resolve, reject) => {
      const start = performance.now()
      const child = spawn(executable, [`--user-data-dir=${profile}`], {
        env: {
          ...process.env,
          XWORKSPACE_STARTUP_DIAGNOSTICS: '1',
          XWORKSPACE_HOME: path.join(profile, 'data'),
          ELECTRON_RENDERER_URL: ''
        },
        stdio: ['ignore', 'pipe', 'ignore']
      })
      const marks = []
      let pending = ''
      let timedOut = false
      let ready = false
      let indexed = !notes
      let launchToReadyMs = 0
      const timeout = setTimeout(() => {
        timedOut = true
        child.kill('SIGKILL')
      }, 120000)
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk) => {
        pending += chunk
        const lines = pending.split('\n')
        pending = lines.pop() ?? ''
        for (const line of lines) {
          if (!line.startsWith('[startup] ')) continue
          try {
            const mark = JSON.parse(line.slice(10))
            if (typeof mark.event !== 'string' || typeof mark.elapsedMs !== 'number') continue
            marks.push(mark)
            if (mark.event === 'renderer-ready') {
              ready = true
              launchToReadyMs = Math.round((performance.now() - start) * 10) / 10
            }
            if (mark.event === 'index') indexed = true
            if (ready && indexed) child.kill('SIGTERM')
          } catch {
            /* Ignore non-diagnostic output. */
          }
        }
      })
      child.on('error', (error) => {
        clearTimeout(timeout)
        reject(error)
      })
      child.on('close', () => {
        clearTimeout(timeout)
        if (timedOut || !ready || !indexed || !marks.some((mark) => mark.event === 'snapshot-end'))
          reject(new Error('Startup did not reach a successful snapshot'))
        else resolve({ marks, launchToReadyMs })
      })
    })
  } finally {
    await rm(profile, { recursive: true, force: true })
  }
}

for (let i = 0; i < runs; i++) {
  try {
    console.log(JSON.stringify({ run: i + 1, ...(await sample()) }))
  } catch {
    console.error(`Sample ${i + 1} failed; no timing was recorded.`)
    process.exitCode = 1
    break
  }
}
