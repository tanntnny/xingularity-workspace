# Xingular Workspace MCP

`x-workspace mcp` runs a persistent MCP server over stdio, without Electron or a repository root. It uses the same per-user vault binding and headless WorkspaceService as the one-shot JSON CLI. Protocol traffic is the only stdout output.

## Bind and connect

Open **Settings → Agent → MCP** and choose **Bind current vault**. This explicit action uses the vault manifest identity; switching the app's selected vault does not silently rebind MCP. The page shows the bound root/id, binding errors, and a copyable read-only connection config.

For development, build `npm run build:cli` and use an absolute `bin/x-workspace` executable path. Packaged apps expose the launcher at `Resources/app.asar.unpacked/bin/x-workspace`, with the compiled CLI and Zod unpacked alongside it. The launcher needs Node 20 or newer; Xingular Agent supplies its own Node runtime.

`npm run dev` uses a separate binding at `<dev userData>/x-workspace`. Its copied
connection config includes `env.XINGULAR_WORKSPACE_CONFIG_DIR` so MCP clients
resolve that binding instead of the installed app's binding. Keep this `env`
entry when copying the development config. Switching or binding a vault in the
development app does not change the production binding.

```json
{
  "mcpServers": {
    "x_workspace": {
      "command": "/absolute/path/to/bin/x-workspace",
      "args": ["mcp", "--expected-vault-id", "vault-id"]
    }
  }
}
```

Xingular Agent has a preset in **Settings → Connections**. Its preset adds `--allow-writes`, grants global availability with individual overrides, pins the vault on successful test, and gates apply through an explicit approval in the requesting run. Direct MCP clients must implement their own human approval policy; a preview token validates a change and is not proof of approval.

## Tools and evidence

Read tools provide status, bounded context/search, notes, projects, tasks, project milestones/updates/meetings, and safe resource metadata/preview. List tools support `limit` (default 20, maximum 100), `offset`, and `maxChars` (default 24,000). Context/search use bounded query/limit retrieval; use list tools to page canonical records.

Successful results contain `ok`, vault identity, retrieval time, a content revision, bounded data, source references, and truncation. Sources provide ids, titles, URIs, excerpts, and revisions. Credentials, settings, provider locators, transcript fields, and private URL details are excluded from structured metadata. Note content remains user content and may itself contain sensitive text.

Every call validates the manifest and pinned identity. Symbolic links inside the vault are followed, as in the app, so a folder linked into `notebooks/` from outside the vault is readable and, with `--allow-writes` and approval, writable. Relative paths that climb out of the vault (`..`) are rejected. Unbound, missing, changed, or invalid vaults return errors rather than falling back to repository files.

## Changes

Without `--allow-writes`, no mutation tools are registered. With it, `x_workspace_mutation_preview` accepts the same operation names and inputs as the one-shot CLI, returns the current record and proposed input, and leaves canonical data unchanged. `x_workspace_mutation_apply` consumes a token from the same MCP server session. Tokens expire after five minutes and bind the manifest and full workspace content fingerprint. The existing mutation lock and transaction service govern commits and recovery. Invalid or expired previews cannot apply; stale vault content requires a new preview. Clients must not retry an uncertain apply automatically.

Shared plan handling lives in `src/main/workspacePlans.ts`; MCP registration is in `src/mcp/server.ts`; binding UI and IPC are in `WorkspaceMcpSettings.tsx` and `workspaceMcpIpc.ts`. `tests/workspaceMcp.test.ts` covers retrieval, malformed previews, read-only defaults, single-use/session token behavior, expiry, stale state, path traversal, linked folders, identity changes, bounded output, and metadata redaction.
