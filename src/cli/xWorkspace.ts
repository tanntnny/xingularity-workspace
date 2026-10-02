import { stdout } from 'node:process'
import { serveWorkspaceMcp } from '../mcp/server'
import { runXWorkspace, serializeXWorkspaceResponse } from './xWorkspaceCli'

const argv = process.argv.slice(2)
const pretty = argv.includes('--pretty')

if (argv[0] === 'mcp') {
  const vaultIndex = argv.indexOf('--expected-vault-id')
  void serveWorkspaceMcp({ allowWrites: argv.includes('--allow-writes'), expectedVaultId: vaultIndex >= 0 ? argv[vaultIndex + 1] : undefined }).catch((error) => {
    process.stderr.write(`Xingular Workspace MCP failed: ${error instanceof Error ? error.message : String(error)}\n`)
    process.exitCode = 1
  })
} else runXWorkspace(argv)
  .then((response) => {
    stdout.write(`${serializeXWorkspaceResponse(response, { pretty })}\n`)
    process.exitCode = response.exitCode
  })
  .catch((error) => {
    stdout.write(
      `${JSON.stringify({
        ok: false,
        command: 'x-workspace',
        exitCode: 4,
        error: {
          code: 'operational-error',
          message: error instanceof Error ? error.message : String(error)
        }
      })}\n`
    )
    process.exitCode = 4
  })
