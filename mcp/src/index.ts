/**
 * litesoup-mcp — POC MCP server wrapping litesoup-agent POST /exec.
 *
 * Exposes a single generic tool `exec_command` that proxies to the agent's
 * allowlisted command protocol ({ command, params }) and streams NDJSON output.
 *
 * Config via env:
 *   LITESOUP_AGENT_URL   default http://127.0.0.1:7777
 *   LITESOUP_AGENT_TOKEN optional bearer token if the agent sits behind auth
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const AGENT_URL = process.env.LITESOUP_AGENT_URL ?? "http://127.0.0.1:7777";
const AGENT_TOKEN = process.env.LITESOUP_AGENT_TOKEN ?? "";

// Mirror of agent/handler_exec.go allowlist. Kept in sync manually for the POC;
// a future iteration can fetch this from the agent's /health or a /commands endpoint.
interface ParamSpec {
  required?: boolean;
  flag: string;
  type: "string" | "integer" | "boolean";
  description?: string;
  enum?: string[];
}
interface CommandSpec {
  description: string;
  params: Record<string, ParamSpec>;
}

const ALLOWLIST: Record<string, CommandSpec> = {
  "site.create": {
    description: "Create a new WordPress site on the litesoup host.",
    params: {
      name: { required: false, flag: "--name", type: "string", description: "App slug (stable directory name). Defaults to domain." },
      domain: { required: true, flag: "--domain", type: "string", description: "Domain name, e.g. example.com" },
      php_version: { required: true, flag: "--php", type: "string", enum: ["8.0", "8.1", "8.2", "8.3", "8.4", "8.5"], description: "PHP version" },
      tier: { required: true, flag: "--tier", type: "string", enum: ["small", "medium", "large"], description: "FPM pool tier" },
      tls: { required: true, flag: "--tls", type: "string", enum: ["letsencrypt", "self-signed", "none"], description: "TLS mode" },
      email: { required: false, flag: "--email", type: "string", description: "LetsEncrypt registration email" },
      git_repo: { required: false, flag: "--git-repo", type: "string", description: "Git repo URL to clone" },
      git_branch: { required: false, flag: "--git-branch", type: "string", description: "Git branch to checkout" },
    },
  },
  "site.delete": {
    description: "Delete a site from the litesoup host.",
    params: {
      domain: { required: true, flag: "--domain", type: "string", description: "Domain name, e.g. example.com" },
    },
  },
  "site.set-php": {
    description: "Change the PHP version for a site.",
    params: {
      domain: { required: true, flag: "--domain", type: "string", description: "Domain name" },
      php_version: { required: true, flag: "--php", type: "string", enum: ["8.0", "8.1", "8.2", "8.3", "8.4", "8.5"], description: "New PHP version" },
    },
  },
  "site.set-tier": {
    description: "Change the FPM pool tier for a site.",
    params: {
      domain: { required: true, flag: "--domain", type: "string", description: "Domain name" },
      tier: { required: true, flag: "--tier", type: "string", enum: ["small", "medium", "large"], description: "New tier" },
    },
  },
  "site.set-tls": {
    description: "Change the TLS mode for a site.",
    params: {
      domain: { required: true, flag: "--domain", type: "string", description: "Domain name" },
      tls: { required: true, flag: "--tls", type: "string", enum: ["letsencrypt", "self-signed", "none"], description: "New TLS mode" },
      email: { required: false, flag: "--email", type: "string", description: "LetsEncrypt registration email" },
    },
  },
};

function zodType(p: ParamSpec) {
  // Minimal JSON-schema builder (SDK accepts Zod; we use plain JSON schema via
  // the SDK's low-level registration to avoid a zod dependency in the POC).
  const base: Record<string, unknown> = { type: p.type };
  if (p.description) base.description = p.description;
  if (p.enum) base.enum = p.enum;
  return base;
}

/** Build a JSON Schema object for a command's params. */
function paramsSchema(spec: CommandSpec) {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const [name, p] of Object.entries(spec.params)) {
    properties[name] = zodType(p);
    if (p.required) required.push(name);
  }
  return {
    type: "object",
    properties,
    required,
    additionalProperties: false,
  };
}

/** Validate params against the allowlist (mirrors agent-side validation). */
function validateParams(command: string, params: Record<string, unknown>): string | null {
  const spec = ALLOWLIST[command];
  if (!spec) return `unknown command: ${command}`;
  for (const [name, p] of Object.entries(spec.params)) {
    const val = params[name];
    if (p.required && (val === undefined || val === "")) return `missing required param: ${name}`;
    if (val !== undefined && val !== "") {
      if (p.enum && !p.enum.includes(String(val))) return `invalid param ${name}: ${JSON.stringify(val)}`;
      if (p.type === "integer" && !Number.isInteger(Number(val))) return `invalid param ${name}: expected integer, got ${JSON.stringify(val)}`;
      if (p.type === "boolean" && typeof val !== "boolean" && val !== "true" && val !== "false") return `invalid param ${name}: expected boolean, got ${JSON.stringify(val)}`;
    }
  }
  return null;
}

/** POST {command, params} to the agent /exec and collect the NDJSON stream. */
async function execCommand(command: string, params: Record<string, unknown>) {
  // site.create: the litesoup CLI now requires --name (decoupled from --domain).
  // Default name to the domain to preserve the legacy directory layout.
  if (command === "site.create" && (params.name === undefined || params.name === "")) {
    params.name = params.domain;
  }
  const url = `${AGENT_URL}/exec`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(AGENT_TOKEN ? { Authorization: `Bearer ${AGENT_TOKEN}` } : {}),
    },
    body: JSON.stringify({ command, params }),
    // Guard against a hung agent blocking the MCP tool call indefinitely.
    signal: AbortSignal.timeout(10 * 60 * 1000),
  });

  if (!res.ok || !res.body) {
    const text = await res.text().catch(() => "");
    throw new Error(`agent /exec returned ${res.status}: ${text}`);
  }

  // Parse NDJSON stream: {"type":"output","line":"..."} ... {"type":"done","code":N}
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const lines: string[] = [];
  let code = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.indexOf("\n")) !== -1) {
      const raw = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!raw) continue;
      let msg: { type?: string; line?: string; code?: number };
      try {
        msg = JSON.parse(raw);
      } catch {
        lines.push(raw);
        continue;
      }
      if (msg.type === "output" && typeof msg.line === "string") lines.push(msg.line);
      if (msg.type === "done") code = msg.code ?? code;
    }
  }

  const output = lines.join("\n");
  return { output, code };
}

const server = new McpServer({
  name: "litesoup-agent",
  version: "0.1.0",
});

server.registerTool(
  "exec_command",
  {
    title: "litesoup exec_command",
    description:
      "Run an allowlisted litesoup-agent command on a remote WordPress host. " +
      `Available commands: ${Object.keys(ALLOWLIST).join(", ")}. ` +
      "Returns the command's streamed output and exit code.",
    inputSchema: {
      command: z.enum(Object.keys(ALLOWLIST) as [string, ...string[]]).describe("The agent command to run"),
      params: z.record(z.string(), z.any()).describe("Command parameters. Shape varies per command."),
    },
  },
  async ({ command, params }: { command: string; params: Record<string, unknown> }) => {
    const err = validateParams(command, params ?? {});
    if (err) {
      return {
        content: [{ type: "text", text: `Validation error: ${err}` }],
        isError: true,
      };
    }
    try {
      const { output, code } = await execCommand(command, params ?? {});
      const text = output.trim() === "" ? "(no output)" : output;
      return {
        content: [
          { type: "text", text },
          { type: "text", text: `\n[exit code: ${code}]` },
        ],
        isError: code !== 0,
      };
    } catch (e) {
      return {
        content: [{ type: "text", text: `Error: ${(e as Error).message}` }],
        isError: true,
      };
    }
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);