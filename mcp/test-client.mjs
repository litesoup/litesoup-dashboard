// Minimal MCP client test over stdio: initialize, list tools, then call exec_command.
// Simulates a real MCP client handshake against the server.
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
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg.result);
      pending.delete(msg.id);
    }
  }
});
server.stderr.on("data", (d) => process.stderr.write("[server] " + d));

async function main() {
  const init = await send("initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "poc-test", version: "0.0.1" },
  });
  console.log("INITIALIZE:", JSON.stringify(init.serverInfo));
  send("notifications/initialized", {});

  const tools = await send("tools/list", {});
  console.log("\nTOOLS LISTED:", tools.tools.length);
  for (const t of tools.tools) {
    console.log(`  - ${t.name}: ${t.description.split(".")[0]}`);
    console.log(`    inputSchema.command.enum: ${JSON.stringify(t.inputSchema.properties.command.enum)}`);
  }

  // Call exec_command with an invalid command to exercise validation path (no live agent needed).
  const bad = await send("tools/call", {
    name: "exec_command",
    arguments: { command: "site.nope", params: {} },
  });
  console.log("\nINVALID COMMAND RESULT:");
  console.log(JSON.stringify(bad.content[0].text));

  // Call with missing required param (validation error, no agent hit).
  const missing = await send("tools/call", {
    name: "exec_command",
    arguments: { command: "site.create", params: {} },
  });
  console.log("\nMISSING PARAM RESULT:");
  console.log(JSON.stringify(missing.content[0].text));

  server.kill();
  process.exit(0);
}

main().catch((e) => { console.error(e); server.kill(); process.exit(1); });