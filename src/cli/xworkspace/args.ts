import { CoreError } from '../../core'

/** Flags that never take a value. Every other flag consumes the next argument. */
const BOOLEAN_FLAGS = new Set([
  'pretty',
  'dry-run',
  'force',
  'restore',
  'off',
  'all',
  'open',
  'help',
  'dev',
  'allow-writes'
])

export interface ParsedArgs {
  positionals: string[]
  flags: Map<string, string | true>
}

export function parseArgs(argv: string[]): ParsedArgs {
  const positionals: string[] = []
  const flags = new Map<string, string | true>()
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--') {
      positionals.push(...argv.slice(index + 1))
      break
    }
    if (!arg.startsWith('--')) {
      positionals.push(arg)
      continue
    }
    const [rawName, inline] = arg.slice(2).split(/=(.*)/s, 2)
    if (!rawName) throw new CoreError('invalid-input', `Unexpected argument: ${arg}`)
    if (inline !== undefined) {
      flags.set(rawName, inline)
    } else if (BOOLEAN_FLAGS.has(rawName)) {
      flags.set(rawName, true)
    } else {
      const next = argv[index + 1]
      if (next === undefined || (next.startsWith('--') && next.length > 2)) {
        throw new CoreError('invalid-input', `--${rawName} needs a value`)
      }
      flags.set(rawName, next)
      index += 1
    }
  }
  return { positionals, flags }
}

const ARRAY_KEYS = new Set(['tags', 'dependencyIds', 'projectIds', 'milestoneIds', 'resourceIds'])
const NUMBER_KEYS = new Set(['estimateMinutes', 'timeBudgetMinutes', 'horizon', 'value'])
/** Flags that steer the CLI itself and are not part of an operation's input. */
const CONTROL_FLAGS = new Set([
  'pretty',
  'dry-run',
  'force',
  'input',
  'home',
  'dev',
  'restore',
  'off',
  'all',
  'open',
  'help',
  'limit',
  'offset',
  'out',
  'query',
  'actor',
  'destination',
  'allow-writes',
  'rrule',
  'horizon',
  'timezone',
  'expected-store-id',
  'expected-vault-id'
])
const ALIASES: Record<string, string> = {
  project: 'projectId',
  milestone: 'milestoneId',
  parent: 'parentTaskId',
  'depends-on': 'dependencyIds',
  projects: 'projectIds',
  tasks: 'linkedTasks'
}

function camel(name: string): string {
  return name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())
}

function coerce(key: string, raw: string): unknown {
  if (raw === 'null') return null
  if (ARRAY_KEYS.has(key)) return raw === '' ? [] : raw.split(',').map((part) => part.trim())
  if (NUMBER_KEYS.has(key)) {
    const value = Number(raw)
    if (!Number.isFinite(value)) throw new CoreError('invalid-input', `--${key} must be a number`)
    return value
  }
  return raw
}

/** Turns operation flags into an input object: --end-date 2026-05-01 becomes { endDate }. */
export function flagsToInput(flags: Map<string, string | true>): Record<string, unknown> {
  const input: Record<string, unknown> = {}
  for (const [name, value] of flags) {
    if (CONTROL_FLAGS.has(name) && !(name in ALIASES)) continue
    if (value === true) throw new CoreError('invalid-input', `--${name} needs a value`)
    const key = ALIASES[name] ?? camel(name)
    input[key] = coerce(key, value)
  }
  return input
}

export function numberFlag(flags: Map<string, string | true>, name: string): number | undefined {
  const value = flags.get(name)
  if (value === undefined) return undefined
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new CoreError('invalid-input', `--${name} must be a non-negative integer`)
  }
  return parsed
}

export function stringFlag(flags: Map<string, string | true>, name: string): string | undefined {
  const value = flags.get(name)
  return typeof value === 'string' ? value : undefined
}
