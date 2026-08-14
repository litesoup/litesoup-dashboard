// Mock litesoup-agent /exec endpoint that emits NDJSON, to test the MCP proxy path end-to-end.
import { createServer } from "node:http";

createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const { command, params } = JSON.parse(body);
    res.writeHead(200, { "Content-Type": "application/x-ndjson" });
    res.write(JSON.stringify({ type: "output", line: `mock: running ${command} for ${params.domain}` }) + "\n");
    res.write(JSON.stringify({ type: "output", line: "mock: step 1 done" }) + "\n");
    res.end(JSON.stringify({ type: "done", code: 0 }) + "\n");
  });
}).listen(7777, "127.0.0.1", () => console.log("mock agent on :7777"));