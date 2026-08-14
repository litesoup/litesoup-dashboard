// Call exec_command against the mock agent to verify the full proxy + NDJSON parse path.
import { spawn } from "node:child_process";

const server = spawn("node", ["dist/index.js"], {
  cwd: "/tmp/lsd/mcp",
  env: { ...process.env, LITESOUP_AGENT_URL: "http://127.0.0.1:7777" },
  stdio: ["pipe", "pipe", "pipe"],
});

let buf = "";
let id = 0;
const pending = new Map();

function send(method, params) {
  const msg = { jsonrpc: "2.0", id: ++id, method, params };
  server.stdin.write(JSON.stringify(msg) + "\n");
  return new Promise((resolve) => pending.set(id, resolve));
}
server.stdout.on("data", (d) => {
  buf += d.toString();
  let idx;
  while ((idx = buf.indexOf("\n")) !== -1) {
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { continue; }
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg.result); pending.delete(msg.id); }
  }
});

async function main() {
  await send("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "poc-test", version: "0.0.1" } });
  send("notifications/initialized", {});
  const r = await send("tools/call", {
    name: "exec_command",
    arguments: { command: "site.create", params: { domain: "example.com", php_version: "8.3", tier: "medium", tls: "letsencrypt" } },
  });
  console.log("EXEC_COMMAND RESULT CONTENT:");
  for (const c of r.content) console.log("  ", JSON.stringify(c.text));
  console.log("isError:", r.isError);
  server.kill();
  process.exit(0);
}
main().catch((e) => { console.error(e); server.kill(); process.exit(1); });