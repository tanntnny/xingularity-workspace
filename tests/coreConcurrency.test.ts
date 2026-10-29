import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { WorkspaceCore } from '../src/core'

let home: string
let core: WorkspaceCore

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'core-concurrency-'))
  core = WorkspaceCore.open({ home })
})

afterEach(() => {
  core.close()
  fs.rmSync(home, { recursive: true, force: true })
})

function runWriter(
  count: number,
  prefix: string
): Promise<{ code: number | null; stderr: string }> {
  const bin = path.resolve('node_modules/.bin/vite-node')
  const child = spawn(
    bin,
    [path.resolve('tests/fixtures/coreWriter.ts'), home, String(count), prefix],
    {
      stdio: ['ignore', 'ignore', 'pipe']
    }
  )
  let stderr = ''
  child.stderr.on('data', (chunk) => (stderr += String(chunk)))
  return new Promise((resolve) => child.on('close', (code) => resolve({ code, stderr })))
}

it('lets the app and a CLI process write at the same time without losing writes', async () => {
  const child = runWriter(40, 'cli')
  for (let index = 0; index < 40; index += 1) {
    core.execute('task.create', { title: `app-${index}` }, 'app')
  }
  const result = await child
  expect(result.stderr).toBe('')
  expect(result.code).toBe(0)

  const titles = core.store.listTasks().map((task) => task.title)
  expect(titles).toHaveLength(80)
  expect(titles.filter((title) => title.startsWith('cli-'))).toHaveLength(40)
  expect(core.store.recentChanges(200, ['cli'])).toHaveLength(40)
}, 60_000)

it('sees another connection’s commits through dataVersion', () => {
  const other = WorkspaceCore.open({ home })
  try {
    const before = core.store.dataVersion()
    other.execute('project.create', { name: 'from elsewhere' }, 'cli')
    expect(core.store.dataVersion()).not.toBe(before)
    expect(core.store.listProjects().map((p) => p.name)).toEqual(['from elsewhere'])
    const stable = core.store.dataVersion()
    expect(core.store.dataVersion()).toBe(stable)
  } finally {
    other.close()
  }
})
