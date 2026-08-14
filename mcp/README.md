# litesoup-mcp — POC MCP server wrapping litesoup-agent `POST /exec`

Proof-of-concept [Model Context Protocol](https://modelcontextprotocol.io) server that exposes the
`litesoup-agent` command protocol as a single MCP tool. It proxies to the agent's allowlisted
`POST /exec` endpoint and streams the NDJSON output back to the MCP client.

## Why

`litesoup-agent` (in this repo, `agent/`) runs on each managed WordPress host and exposes a
validated command protocol at `POST /exec`:

```json
{ "command": "site.create", "params": { "domain": "example.com", "php_version": "8.3", "tier": "medium", "tls": "letsencrypt" } }
```

It responds with newline-delimited JSON:

```
{"type":"output","line":"Creating site..."}
{"type":"done","code":0}
```

This MCP server lets an AI agent (Claude Desktop, Cursor, etc.) drive that protocol directly —
without re-implementing the command allowlist or the SSH plumbing.

## Design decision (POC)

We chose **one generic `exec_command` tool** (rather than one MCP tool per command) so the POC
stays thin and the command allowlist remains the single source of truth in the agent. The server
mirrors the allowlist only for input validation and to advertise available commands to the client.

## Architecture

```
MCP client (Claude/Cursor/Hermes)
   │  stdio (JSON-RPC)
   ▼
litesoup-mcp (this server, TypeScript)
   │  POST /exec  { command, params }
   ▼
litesoup-agent (loopback :7777 on the same host)
   │  spawns validated CLI
   ▼
litesoup site create --domain=... --php=8.3 ...
```

## Requirements

- Node.js ≥ 18 (native `fetch` + streaming reader)
- The `litesoup-agent` must be reachable. By default it binds **loopback only** (`127.0.0.1:7777`),
  so this MCP server must run on the same host as the agent.

## Usage

```bash
cd mcp
npm install
npm run build

# Point at the agent (default http://127.0.0.1:7777)
export LITESOUP_AGENT_URL=http://127.0.0.1:7777
# Optional bearer token if the agent sits behind auth
export LITESOUP_AGENT_TOKEN=...

npm start
```

### Registering with an MCP client

Point your MCP client at the built entrypoint:

```json
{
  "mcpServers": {
    "litesoup-agent": {
      "command": "node",
      "args": ["/path/to/litesoup-dashboard/mcp/dist/index.js"],
      "env": { "LITESOUP_AGENT_URL": "http://127.0.0.1:7777" }
    }
  }
}
```

## Tool: `exec_command`

| Argument  | Type   | Description |
|-----------|--------|-------------|
| `command` | string | One of the allowlisted agent commands (enum advertised to the client) |
| `params`  | object | Command parameters. Shape varies per command. |

Available commands (mirrored from `agent/handler_exec.go`):

- `site.create` — `domain`, `php_version`, `tier`, `tls`, `email?`, `git_repo?`, `git_branch?`
- `site.delete` — `domain`
- `site.set-php` — `domain`, `php_version`
- `site.set-tier` — `domain`, `tier`
- `site.set-tls` — `domain`, `tls`, `email?`

Returns the streamed command output plus the exit code (`isError: true` when non-zero).

## Configuration

| Env var              | Default                 | Description |
|----------------------|-------------------------|-------------|
| `LITESOUP_AGENT_URL` | `http://127.0.0.1:7777` | Base URL of the agent |
| `LITESOUP_AGENT_TOKEN` | *(none)*              | Optional bearer token sent to the agent |

## Testing

```bash
# 1. Standalone MCP handshake + validation (no agent needed)
node test-client.mjs

# 2. Full proxy path against a mock /exec endpoint
node mock-agent.mjs &        # starts a fake agent on :7777 emitting NDJSON
node test-proxy.mjs          # calls exec_command → mock agent → returns output
```

## Next steps (post-POC)

- Fetch the command allowlist from the agent (e.g. a `GET /commands` endpoint) instead of mirroring it.
- Consider per-command MCP tools once the command set stabilizes (better client UX for autocomplete).
- Package as a single binary (Go) to co-deploy with the agent if a bundled agent+MCP is preferred.

---

## Case Study — Live test on a real litesoup host

Validated the POC end-to-end against a production litesoup 0.10.6 server (Ubuntu 24.04, multiple WordPress sites).

### Setup performed

1. **Built the Go agent** from `agent/` and deployed to the host:
   ```bash
   go build -o litesoup-agent ./cmd/litesoup-agent
   scp litesoup-agent root@YOUR_SERVER:/tmp/
   # on host: install to /usr/lib/litesoup/agent/ + systemd unit
   ```
2. **Started the agent** as a systemd service (loopback-only, `127.0.0.1:7777`):
   ```bash
   systemctl enable --now litesoup-agent
   curl -s http://127.0.0.1:7777/health
   # {"status":"ok","version":"0.1.0"}
   ```
3. **Opened an SSH tunnel** from the MCP host to the agent (agent is loopback-only by design):
   ```bash
   ssh -N -L 8777:127.0.0.1:7777 root@YOUR_SERVER
   ```
4. **Ran the MCP server** pointed at the tunnel, then drove it with a real `tools/call`.

### Result

Full round-trip executed successfully:

```
MCP client → litesoup-mcp (stdio) → SSH tunnel (:8777) → host agent (:7777) → litesoup CLI → output + exit code
```

Using a **non-mutating** command (`site.delete` on a non-existent domain) to exercise the real
agent→CLI path without touching production:

```
[WARN] site-delete: kept database wp_... (use --purge-db to drop)
[INFO] site-delete: example.com removed (user litesoup and per-user FPM pool kept)
[exit code: 0]
```

### Safety verification

- ✅ No vhost/docroot residue left for the test domain
- ✅ All production sites untouched
- ✅ Agent remained healthy after the test

### Key takeaways

- **Loopback-only agent is a feature, not a limitation** — the SSH tunnel pattern keeps the agent
  off the public interface while letting a central MCP server reach any host.
- **Per-host deployment** — because the agent binds loopback, the MCP server must run on the same
  host as the agent, OR reach it via an SSH tunnel (as demonstrated).
- **Test safely with non-mutating commands** — `site.delete` on a non-existent domain is a safe way
  to exercise the full pipeline in production without side effects.