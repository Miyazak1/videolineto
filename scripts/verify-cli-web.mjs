import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { loadIsolation, parseOptions } from "./lib/isolation.mjs";
import { verifyWorkbench } from "./lib/verify-workbench.mjs";

const options = parseOptions(process.argv.slice(2), ["--isolation-manifest", "--playwright-module"]);
if (!options["--isolation-manifest"]) throw new Error("--isolation-manifest required");
const manifest = loadIsolation(options["--isolation-manifest"]);
const output = path.join(manifest.reportsRoot, "cli-web.json");
const profile = "media-isolated-web", dir = path.join(manifest.hostHome, "profiles", profile);
if (fs.existsSync(dir) || fs.existsSync(output) || fs.existsSync(path.join(manifest.dataRoot, "media-ops.sqlite")))
  throw new Error("CLI verification requires a fresh isolated run");
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "media-isolated-cli-profile", private: true,
  dependencies: {}, dsh: { profile: { bundles: ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app"] } } }, null, 2), { flag: "wx" });
fs.writeFileSync(path.join(dir, "pnpm-workspace.yaml"), "packages:\n  - .\nnodeLinker: hoisted\nautoInstallPeers: false\n", { flag: "wx" });
fs.writeFileSync(path.join(manifest.runRoot, "empty.npmrc"), "", { flag: "wx" });
fs.writeFileSync(path.join(dir, "cordis.patch.yml"), `- id: hmr\n  disabled: true\n- id: session-telemetry-otel\n  disabled: true\n- id: web-runtime\n  config:\n    openBrowser: false\n    printUrl: false\n    surfaceContext: true\n- insert:\n    - id: isolated-cli-probe\n      name: ${JSON.stringify(new URL("./isolated-cli-probe.mjs", import.meta.url).href)}\n      config:\n        manifestFile: ${JSON.stringify(options["--isolation-manifest"].replaceAll("\\", "/"))}\n`, { flag: "wx" });
const env = {};
for (const key of ["SystemRoot", "WINDIR", "PATH", "PATHEXT", "COMSPEC", "TEMP", "TMP", "NPM_CONFIG_CACHE"])
  if (process.env[key] !== undefined) env[key] = process.env[key];
Object.assign(env, { DSH_HOME: manifest.hostHome, DSH_AGENTS_HOME: path.join(manifest.runRoot, "agents-home"),
  DSH_TELEMETRY_DISABLED: "1", MEDIA_ISOLATION_MANIFEST: options["--isolation-manifest"],
  NPM_CONFIG_USERCONFIG: path.join(manifest.runRoot, "empty.npmrc"), NPM_CONFIG_GLOBALCONFIG: path.join(manifest.runRoot, "empty.npmrc") });
const bootstrap = fileURLToPath(new URL("./isolated-cli-bootstrap.mjs", import.meta.url));
const children = [], events = [];
let workbench;
const scrub = text => String(text).replace(/https?:\/\/\S+/g, "[redacted-url]").slice(-5000);
function launch(args) {
  const nonce = randomUUID(), pending = new Map(); let tail = "";
  const child = spawn(process.execPath, [bootstrap, ...args], { cwd: manifest.runRoot,
    env: { ...env, MEDIA_HOST_NONCE: nonce }, windowsHide: true, stdio: ["ignore", "pipe", "pipe", "ipc"] });
  const capture = chunk => { tail = (tail + chunk.toString()).slice(-16000); };
  child.stdout.on("data", capture); child.stderr.on("data", capture);
  child.on("message", message => {
    if (message?.nonce !== nonce) return;
    const waiter = pending.get(message.id); if (!waiter) return;
    if (message.value?.failure) waiter.reject(new Error(scrub(message.value.detail)));
    else waiter.resolve(message.value);
  });
  const exited = new Promise(resolve => child.once("exit", (code, signal) => {
    for (const waiter of pending.values()) waiter.reject(new Error(`CLI exited ${code}: ${scrub(tail)}`));
    resolve({ code, signal });
  }));
  child.on("error", error => { for (const waiter of pending.values()) waiter.reject(error); });
  const wait = (id, type) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CLI timeout ${type}: ${scrub(tail)}`)); }, 45000);
    pending.set(id, { resolve(value) { clearTimeout(timer); pending.delete(id); resolve(value); },
      reject(error) { clearTimeout(timer); pending.delete(id); reject(error); } });
    if (type !== "ready") child.send({ id, type, nonce });
  });
  const host = { child, exited, ready: () => wait("ready", "ready"), request: type => wait(randomUUID(), type), tail: () => scrub(tail) };
  children.push(host); return host;
}
async function stop(host) {
  if (host.child.exitCode !== null || host.child.signalCode !== null) return;
  const reply = await host.request("shutdown"); const end = await host.exited;
  assert.equal(end.code, 0); return reply;
}
let report;
try {
  const installer = launch(["plugin", "--profile", profile, "add", manifest.pluginRoot,
    "--offline", "--ignore-scripts", "--config.auto-install-peers=false", "--no-lockfile"]);
  const installResult = await Promise.race([installer.exited,
    new Promise((_, reject) => { const timer = setTimeout(() => reject(new Error("offline registration timeout")), 45000); installer.exited.finally(() => clearTimeout(timer)); })]);
  assert.equal(installResult.code, 0, installer.tail());
  const installed = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
  assert.ok(installed.dependencies["videoline-media-ops"]);
  assert.ok(installed.dsh.profile.bundles.includes("videoline-media-ops")); events.push("cli-offline-registration");
  const hosts = [];
  let projectId;
  for (let i = 0; i < 2; i++) {
    const host = launch(["--profile", profile, "--no-open", "--host", "127.0.0.1", "--port", "0"]);
    const ready = await host.ready();
    assert.equal(ready.pid, host.child.pid); assert.equal(new URL(ready.origin).hostname, "127.0.0.1");
    assert.equal(new URL(ready.authenticatedUrl).origin, ready.origin);
    assert.equal(ready.dataFileExists, true); assert.ok(ready.startedBundles.includes("videoline-media-ops"));
    const login = await fetch(ready.authenticatedUrl, { redirect: "manual", signal: AbortSignal.timeout(10000) });
    assert.equal(login.status, 303); const cookie = login.headers.get("set-cookie")?.split(";")[0]; assert.ok(cookie);
    const call = async (command, input) => {
      const response = await fetch(`${ready.origin}/api/mediaops.command`, { method: "POST", redirect: "error",
        headers: { "content-type": "application/json", cookie }, signal: AbortSignal.timeout(10000),
        body: JSON.stringify({ type: "client-request", rpcId: randomUUID(), method: "mediaops.command", payload: { command, input } }) });
      assert.equal(response.status, 200); const result = (await response.json()).result; assert.equal(result.ok, true); return result.value;
    };
    if (i === 0) {
      const anonymous = await fetch(`${ready.origin}/api/mediaops.command`, { method: "POST", signal: AbortSignal.timeout(10000) });
      assert.equal(anonymous.status, 401);
      projectId = (await call("createProject", { operationId: "cli-synthetic-project", name: "CLI合成验收项目",
        productName: "合成服务", audience: "软件验证", sellingPoints: "合成证据，不作业务验收" })).projectId;
      events.push("cli-web-http-write");
      const index = await fetch(`${ready.origin}/`, { headers: { cookie }, signal: AbortSignal.timeout(10000) });
      assert.equal(index.status, 200); assert.match(await index.text(), /<html/i); events.push("native-index-served");
      if (options["--playwright-module"]) {
        workbench = await verifyWorkbench({ playwrightModule: options["--playwright-module"],
          userData: manifest.userData, origin: ready.origin, authenticatedUrl: ready.authenticatedUrl,
          projectId, screenshot: path.join(manifest.reportsRoot, "native-workbench.png") });
        events.push("native-workbench-and-browser-reload");
      }
    }
    assert.equal((await call("snapshot", { projectId })).project.id, projectId);
    const status = await host.request("status"); const stopped = await stop(host);
    assert.equal(stopped.network.socketAttempts, 0); assert.equal(stopped.network.fetchAttempts, 0);
    hosts.push({ pid: ready.pid, node: ready.node, profileDir: ready.profileDir, dataRoot: status.dataRoot,
      cleanExit: true, network: stopped.network });
    events.push(i === 0 ? "cli-profile-clean-shutdown" : "cli-restart-retains-data");
  }
  report = { passed: true, runId: manifest.runId, runtime: manifest.dependencies.runtimeVersion,
    pluginVersion: JSON.parse(fs.readFileSync(path.join(manifest.pluginRoot, "package.json"), "utf8")).version,
    cliEntryUsed: "runCli exported by unmodified release bin.js", offlineRegistration: true,
    nativeIndexServed: true, browserUiVerified: workbench?.passed === true, desktopVerified: false, realMemberIdentityVerified: false,
    profile, profileDir: dir, hosts, events, workbench: workbench ?? null, providerCalls: 0 };
} catch (error) {
  report = { passed: false, runId: manifest.runId, events, error: scrub(error.message) }; process.exitCode = 1;
} finally {
  for (const host of children) {
    if (host.child.exitCode === null && host.child.signalCode === null) {
      try { await stop(host); } catch {
        if (host.child.exitCode === null && host.child.signalCode === null && host.child.kill()) report.forcedOwnedProcessStop = true;
        await host.exited;
      }
    }
  }
  fs.writeFileSync(output, JSON.stringify(report, null, 2), { flag: "wx" });
}
console.log(JSON.stringify(report));
