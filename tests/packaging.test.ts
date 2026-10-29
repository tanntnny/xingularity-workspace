import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const root = process.cwd()
const read = (file: string): string => fs.readFileSync(path.join(root, file), 'utf8')
const pkg = JSON.parse(read('package.json')) as {
  dependencies: Record<string, string>
  bin: Record<string, string>
  build?: unknown
}

describe('packaging', () => {
  it('uses one electron-builder configuration', () => {
    expect(pkg.build).toBeUndefined()
    expect(fs.existsSync(path.join(root, 'electron-builder.yml'))).toBe(true)
  })

  it('ships the CLI outside the asar so agents can run it with plain Node', () => {
    const config = read('electron-builder.yml')
    for (const entry of [
      'bin/xworkspace',
      'bin/x-workspace',
      'out/cli/**',
      'node_modules/zod/**'
    ]) {
      expect(config).toContain(`- ${entry}`)
    }
  })

  it('has no native module, because node:sqlite is the same in Electron, the CLI and tests', () => {
    expect(Object.keys(pkg.dependencies)).not.toContain('better-sqlite3')
    expect(Object.keys(pkg.dependencies)).not.toContain('@xingular/harness')
  })

  it('exposes xworkspace, with the old names kept as aliases', () => {
    expect(pkg.bin.xworkspace).toBe('./bin/xworkspace')
    for (const alias of ['bin/x-workspace', 'bin/xingular-workspace']) {
      expect(read(alias)).toContain('require("./xworkspace")')
    }
  })

  it('builds the CLI from the xworkspace entry point', () => {
    const config = read('vite.cli.config.ts')
    expect(config).toContain('src/cli/xworkspace.ts')
    expect(config).toContain("entryFileNames: 'xworkspace.js'")
  })
})
