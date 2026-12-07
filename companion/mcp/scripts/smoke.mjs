// Smoke test: starts the built server over stdio and talks JSON-RPC to it.
//
//   npm run smoke                      initialize, tools/list, get_progress, recent_attempts
//   npm run smoke -- --set kettle,mug  also calls set_words (changes today's words!)

import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const server = resolve(dirname(fileURLToPath(import.meta.url)), "../dist/index.js");
const child = spawn(process.execPath, [server], { stdio: ["pipe", "pipe", "inherit"] });

const pending = new Map();
let buffer = "";
child.stdout.setEncoding("utf8");
child.stdout.on("data", (chunk) => {
  buffer += chunk;
  let newline;
  while ((newline = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, newline).trim();
    buffer = buffer.slice(newline + 1);
    if (!line) continue;
    const message = JSON.parse(line);
    pending.get(message.id)?.(message);
    pending.delete(message.id);
  }
});

let nextId = 1;
function request(method, params) {
  const id = nextId++;
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  return new Promise((resolveReply, reject) => {
    pending.set(id, resolveReply);
    setTimeout(() => reject(new Error(`${method} timed out`)), 20_000);
  });
}

function show(title, value) {
  console.log(`\n=== ${title}`);
  console.log(typeof value === "string" ? value : JSON.stringify(value, null, 2));
}

function toolText(reply) {
  return reply.result?.content?.map((c) => c.text).join("\n") ?? JSON.stringify(reply.error);
}

const init = await request("initialize", {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "whatsit-smoke", version: "1.0.0" },
});
show("initialize", init.result);
child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");

const tools = await request("tools/list", {});
show("tools/list", tools.result.tools.map((t) => ({ name: t.name, title: t.title, input: Object.keys(t.inputSchema.properties ?? {}) })));

show("get_progress", toolText(await request("tools/call", { name: "get_progress", arguments: { days: 7 } })));
show("recent_attempts", toolText(await request("tools/call", { name: "recent_attempts", arguments: { limit: 3 } })));

const setIndex = process.argv.indexOf("--set");
if (setIndex > 0) {
  const words = process.argv[setIndex + 1].split(",");
  show("set_words", toolText(await request("tools/call", { name: "set_words", arguments: { words } })));
}

child.kill();
