import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadIsolation, canonicalPath, validateEffectiveConfig } from "./lib/isolation.mjs";
import { network } from "./lib/cli-preload.mjs";

export const name = "media-isolated-cli-probe";
export const inject = ["webServer", "connection", "tools", "profileContext", "appReady", "appExit", "loader"];
export function apply(ctx, config) {
  if (!process.send || !process.env.MEDIA_HOST_NONCE) throw new Error("owned CLI IPC required");
  const manifest = loadIsolation(config.manifestFile, { workspaceRoot: fileURLToPath(new URL("../", import.meta.url)) });
  const send = (id, value) => new Promise(resolve => {
    if (!process.connected) return resolve(false);
    process.send({ id, nonce: process.env.MEDIA_HOST_NONCE, value }, error => resolve(!error));
  });
  let ready = false;
  const observe = () => {
    const entry = [...ctx.loader.entries()].find(entry => entry.options.id === "videoline-media-ops");
    if (!entry?.fiber || entry.fiber.state !== 2) throw new Error("external plugin not active in Loader");
    const dataRoot = entry.fiber.config.dataRoot;
    validateEffectiveConfig(manifest, { dataRoot, hostHome: ctx.profileContext.home }, { carrier: "web" });
    if (canonicalPath(ctx.profileContext.dir) !== canonicalPath(path.join(manifest.hostHome, "profiles", ctx.profileContext.name)))
      throw new Error("profile directory mismatch");
    return { dataRoot, profileHome: ctx.profileContext.home, profileDir: ctx.profileContext.dir,
      startedBundles: ctx.profileContext.startedBundles, pluginState: entry.fiber.state,
      dataFileExists: fs.existsSync(path.join(dataRoot, "media-ops.sqlite")), network: network.snapshot() };
  };
  const releaseReady = ctx.appReady.onReady(() => {
    ready = true;
    try { send("ready", { ...observe(), pid: process.pid, node: process.versions.node,
      origin: ctx.webServer.getOrigin(), authenticatedUrl: ctx.connection.authenticatedUrl(`${ctx.webServer.getOrigin()}/`) }); }
    catch (error) { send("ready", { failure: true, detail: error.message }); ctx.appExit(1); }
  });
  ctx.effect(() => releaseReady, "isolated CLI readiness probe");
  const onMessage = async message => {
    if (!ready || message?.nonce !== process.env.MEDIA_HOST_NONCE) return;
    try {
      if (message.type === "status") await send(message.id, observe());
      else if (message.type === "shutdown") {
        const root = ctx.root.fiber;
        ctx.appExit(0);
        await root.dispose();
        await send(message.id, { disposed: true, network: network.snapshot() });
        if (process.connected) process.disconnect();
      }
    } catch (error) { await send(message.id, { failure: true, detail: error.message }); ctx.appExit(1); }
  };
  process.on("message", onMessage);
  ctx.effect(() => () => process.off("message", onMessage), "isolated CLI control probe");
}
