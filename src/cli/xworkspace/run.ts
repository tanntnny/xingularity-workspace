import fs from 'node:fs'
import path from 'node:path'
import { CoreError, WorkspaceCore, isCoreError } from '../../core'
import { resolveStoreHome } from '../../core/home'
import { parseArgs, flagsToInput } from './args'
import { COMMANDS, type CommandContext, isWriteCommand } from './commands'

export const EXIT_CODES = {
  ok: 0,
  usage: 2,
  invalid: 3,
  operational: 4,
  conflict: 5
} as const

const ERROR_EXIT: Record<string, number> = {
  'invalid-command': EXIT_CODES.usage,
  'invalid-input': EXIT_CODES.invalid,
  'not-found': EXIT_CODES.invalid,
  'plan-expired': EXIT_CODES.invalid,
  'plan-invalid': EXIT_CODES.invalid,
  'plan-stale': EXIT_CODES.conflict,
  conflict: EXIT_CODES.conflict,
  'store-busy': EXIT_CODES.operational,
  'operational-error': EXIT_CODES.operational
}

export interface CliEnvelope {
  ok: boolean
  command: string
  exitCode: number
  data?: unknown
  error?: { code: string; message: string; details?: unknown }
}

export interface RunOptions {
  env?: NodeJS.ProcessEnv
  now?: () => Date
  readStdin?: () => Promise<string>
}

class UsageError extends Error {
  readonly code = 'invalid-command'
}

function resolveCommand(positionals: string[]): { key: string; rest: string[] } {
  const [first, second, ...others] = positionals
  if (!first) throw new UsageError('Missing command. Run "xworkspace help".')
  const pair = second ? `${first} ${second}` : undefined
  if (pair && pair in COMMANDS) return { key: pair, rest: others }
  if (first in COMMANDS) return { key: first, rest: second ? [second, ...others] : [] }
  throw new UsageError(
    `Unknown command: ${[first, second].filter(Boolean).join(' ')}. Run "xworkspace help".`
  )
}

function helpData(): unknown {
  return {
    usage: 'xworkspace <command> [options]   (add --pretty for readable JSON)',
    notes: [
      'Output is one JSON object: { ok, command, exitCode, data | error }.',
      'Create/edit commands take flags (--end-date 2026-05-01) or --input <json|-> for the full input.',
      'Writes apply immediately; add --dry-run to see the effect without changing anything.',
      'Use the value null to clear a field (--date null). Lists are comma separated (--tags a,b).',
      'Data lives in one local store shared with the Xingular Workspace app. --home <folder> or XWORKSPACE_HOME selects another.'
    ],
    commands: Object.fromEntries(
      Object.entries(COMMANDS).map(([name, command]) => [name, command.summary])
    ),
    other: {
      mcp: 'Serve the workspace to an agent over MCP (stdio); add --allow-writes for approval-gated changes'
    }
  }
}

async function readInputJson(
  value: string,
  readStdin: () => Promise<string>
): Promise<Record<string, unknown>> {
  const text =
    value === '-'
      ? await readStdin()
      : value.trimStart().startsWith('{')
        ? value
        : fs.readFileSync(path.resolve(value), 'utf8')
  try {
    const parsed: unknown = JSON.parse(text)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      throw new Error('not an object')
    return parsed as Record<string, unknown>
  } catch (error) {
    throw new CoreError(
      'invalid-input',
      `--input must be a JSON object: ${error instanceof Error ? error.message : error}`
    )
  }
}

export async function runXWorkspace(
  argv: string[],
  options: RunOptions = {}
): Promise<CliEnvelope> {
  const env = options.env ?? process.env
  let command = argv
    .filter((arg) => !arg.startsWith('--'))
    .slice(0, 2)
    .join(' ')
  let core: WorkspaceCore | undefined
  try {
    const { positionals, flags } = parseArgs(argv)
    if (positionals[0] === 'help' || positionals.length === 0 || flags.has('help')) {
      return { ok: true, command: 'help', exitCode: 0, data: helpData() }
    }
    const resolved = resolveCommand(positionals)
    command = resolved.key
    const spec = COMMANDS[resolved.key]
    const home =
      typeof flags.get('home') === 'string'
        ? path.resolve(flags.get('home') as string)
        : resolveStoreHome({ env, development: flags.has('dev') })
    core = WorkspaceCore.open({ home, now: options.now, actor: 'cli' })
    const context: CommandContext = {
      core,
      args: resolved.rest,
      flags,
      readStdin: options.readStdin ?? (async () => '')
    }

    if (!isWriteCommand(spec)) {
      return { ok: true, command, exitCode: 0, data: await spec.read(context) }
    }

    const fromJson =
      typeof flags.get('input') === 'string'
        ? await readInputJson(flags.get('input') as string, context.readStdin)
        : {}
    const input: Record<string, unknown> = {
      ...fromJson,
      ...flagsToInput(flags),
      ...spec.fixed?.(flags)
    }
    for (const [index, key] of (spec.ids ?? []).entries()) {
      if (resolved.rest[index]) input[key] = resolved.rest[index]
    }
    if (flags.has('dry-run')) {
      const outcome = core.dryRun(spec.operation, input)
      return { ok: true, command, exitCode: 0, data: { dryRun: true, ...outcome } }
    }
    const outcome = core.execute(spec.operation, input, 'cli')
    return { ok: true, command, exitCode: 0, data: outcome.result }
  } catch (error) {
    return toErrorEnvelope(command, error)
  } finally {
    core?.close()
  }
}

function toErrorEnvelope(command: string, error: unknown): CliEnvelope {
  if (error instanceof UsageError) {
    return {
      ok: false,
      command,
      exitCode: EXIT_CODES.usage,
      error: { code: error.code, message: error.message }
    }
  }
  if (isCoreError(error)) {
    return {
      ok: false,
      command,
      exitCode: ERROR_EXIT[error.code] ?? EXIT_CODES.operational,
      error: {
        code: error.code,
        message: error.message,
        ...(error.details ? { details: error.details } : {})
      }
    }
  }
  const message = error instanceof Error ? error.message : String(error)
  return {
    ok: false,
    command,
    exitCode: EXIT_CODES.operational,
    error: { code: 'operational-error', message }
  }
}
