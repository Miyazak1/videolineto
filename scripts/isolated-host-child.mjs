import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadIsolation, isolatedPatch, canonicalPath, validateEffectiveConfig } from "./lib/isolation.mjs";
import { denyOutboundNetwork } from "./lib/outbound-guard.mjs";

if (!process.send || !process.env.MEDIA_HOST_NONCE) throw new Error("owned IPC launch required");
const network = denyOutboundNetwork();
const manifest = loadIsolation(process.env.MEDIA_ISOLATION_MANIFEST, {
  workspaceRoot: fileURLToPath(new URL("../", import.meta.url)),
});
if (canonicalPath(process.env.DSH_HOME) !== canonicalPath(manifest.hostHome)) throw new Error("host home mismatch");
const runtimeParent = pathToFileURL(path.join(manifest.dependencies.runtimeRoot,
  "node_modules/@deepseek-ai/dsh/package.json")).href;
registerHooks({ resolve(specifier, context, next) {
  return next(specifier, specifier.startsWith("@deepseek-ai/") ? { ...context, parentURL: runtimeParent } : context);
} });
const send = (id, value) => new Promise(resolve => {
  if (!process.connected) return resolve(false);
  process.send({ id, nonce: process.env.MEDIA_HOST_NONCE, value }, error => resolve(!error));
});
let stage = "imports", pluginFork;
const ownedForks = [];
let observedConfig;
async function disposeOwned() {
  if (pluginFork) { await pluginFork.dispose(); pluginFork = undefined; }
  while (ownedForks.length) await ownedForks.pop().dispose();
}
try {
  const { Context } = await import("@deepseek-ai/cordis");
  const { default: WebServer } = await import("@deepseek-ai/dsh-host-webserver");
  const connection = await import("@deepseek-ai/dsh-client-connection");
  const { ToolRuntime } = await import("@deepseek-ai/dsh-tools");
  const plugin = await import(pathToFileURL(path.join(manifest.pluginRoot, "lib/index.js")).href);
  const patch = fs.readFileSync(path.join(manifest.pluginRoot, "cordis.patch.yml"), "utf8");
  if (patch !== isolatedPatch(manifest)) throw new Error("packaged configuration mismatch");
  const dataRoot = JSON.parse(patch.match(/^\s*dataRoot: (".*")$/m)?.[1] ?? "null");
  const ctx = new Context();
  // Only synthetic, process-local auth records; no ambient credential provider.
  const syntheticRecords = new Map();
  ctx.reflect.provide("credentials", { async modifyRecord(key, update) {
    const action = await update(syntheticRecords.get(key));
    if (action !== undefined) syntheticRecords.set(key, action);
    return syntheticRecords.get(key);
  } });
  ctx.reflect.provide("systemPrompt", { tools() { return () => {}; } });
  stage = "web-listener";
  const web = ctx.plugin(WebServer, { host: "127.0.0.1", port: 0, compression: "none" });
  ownedForks.push(web); await web;
  const tools = ctx.plugin(ToolRuntime); ownedForks.push(tools); await tools;
  const conn = ctx.plugin(connection, { trustedHosts: [] }); ownedForks.push(conn); await conn;
  ctx.webServer.register({ kind: "exact", path: "/", handler(req, res) {
    if (ctx.connection.authorizeIndex(req, res)) { res.writeHead(200); res.end("isolated Harness runtime probe"); }
  } });
  const instrumentedPlugin = { name: plugin.name, inject: plugin.inject, Config: plugin.Config,
    apply(pluginCtx, config) { observedConfig = { dataRoot: config.dataRoot };
      validateEffectiveConfig(manifest, { ...observedConfig, hostHome: process.env.DSH_HOME }, { carrier: "web" });
      return plugin.apply(pluginCtx, config);
    } };
  const enable = async () => {
    if (pluginFork) throw new Error("plugin already enabled");
    pluginFork = ctx.plugin(instrumentedPlugin, { dataRoot }); await pluginFork;
  };
  const status = () => ({ enabled: !!pluginFork, observedConfig,
    network: network.snapshot(),
    hostHome: process.env.DSH_HOME, dataFileExists: fs.existsSync(path.join(dataRoot, "media-ops.sqlite")),
    snapshotToolRegistered: ctx.tools.get("media_ops_snapshot") !== undefined,
    forbiddenToolsAbsent: ["decideCandidate", "approveReview", "recordContact"].every(name => ctx.tools.get(`media_ops_${name}`) === undefined),
  });
  stage = "plugin-enable"; await enable();
  let queue = Promise.resolve(), closing = false;
  const shutdown = async () => {
    closing = true;
    await disposeOwned();
  };
  process.on("message", message => {
    if (message?.nonce !== process.env.MEDIA_HOST_NONCE || closing) return;
    queue = queue.then(async () => {
      stage = message.type;
      if (message.type === "status") send(message.id, status());
      else if (message.type === "disable") {
        if (pluginFork) { await pluginFork.dispose(); pluginFork = undefined; }
        send(message.id, status());
      } else if (message.type === "enable") { await enable(); send(message.id, status()); }
      else if (message.type === "toolRead") {
        const result = await ctx.tools.execute({ callId: message.id, name: "media_ops_snapshot",
          arguments: { input: JSON.stringify({ projectId: message.projectId }) }, signal: new AbortController().signal });
        if (result.isError) throw new Error("ToolRuntime pipeline rejected snapshot");
        send(message.id, { pipelineUsed: true, result: JSON.parse(result.value) });
      } else if (message.type === "shutdown") {
        await shutdown();
        await send(message.id, { disposed: true, network: network.snapshot() });
        process.disconnect(); process.exit(0);
      } else throw new Error("unsupported control message");
    }).catch(async error => {
      await disposeOwned().catch(() => {});
      await send(message.id, { failure: true, stage,
        errorCode: error.code ?? error.name, detail: String(error.message).replace(/https?:\/\/\S+/g, "[redacted-url]") });
      process.exit(1);
    });
  });
  process.on("disconnect", () => { if (!closing) shutdown().finally(() => process.exit(1)); });
  send("ready", { pid: process.pid, node: process.versions.node, startedAt: new Date().toISOString(),
    origin: ctx.webServer.getOrigin(), authenticatedUrl: ctx.connection.authenticatedUrl(`${ctx.webServer.getOrigin()}/`),
    carrier: "minimal-real-harness-web", ...status() });
} catch (error) {
  await disposeOwned().catch(() => {});
  await send("ready", { failure: true, stage, errorCode: error.code ?? error.name,
    detail: String(error.message).replace(/https?:\/\/\S+/g, "[redacted-url]") });
  process.exit(1);
}
