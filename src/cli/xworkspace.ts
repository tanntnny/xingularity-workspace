import { runXWorkspace } from './xworkspace/run'

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks).toString('utf8')
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  if (argv[0] === 'mcp') {
    const { serveWorkspaceMcp } = await import('../mcp/server')
    await serveWorkspaceMcp(argv.slice(1))
    return
  }
  const envelope = await runXWorkspace(argv, { readStdin })
  process.stdout.write(`${JSON.stringify(envelope, null, argv.includes('--pretty') ? 2 : 0)}\n`)
  process.exitCode = envelope.exitCode
}

void main()
