import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { loadIsolation, parseOptions, validateEffectiveConfig } from "./lib/isolation.mjs";

const options = parseOptions(process.argv.slice(2), ["--isolation-manifest"]);
if (!options["--isolation-manifest"]) throw new Error("--isolation-manifest required");
const manifest = loadIsolation(options["--isolation-manifest"]);
const output = path.join(manifest.reportsRoot, "host-lifecycle.json");
if (fs.existsSync(output)) throw new Error("report exists; use a new isolated run");
if (fs.existsSync(path.join(manifest.dataRoot, "media-ops.sqlite"))) throw new Error("host verification requires fresh data");
const events = [], children = [];
function launch() {
  const nonce = randomUUID(), pending = new Map();
  const env = {};
  for (const key of ["SystemRoot", "WINDIR", "PATH", "PATHEXT", "COMSPEC", "TEMP", "TMP"])
    if (process.env[key] !== undefined) env[key] = process.env[key];
  Object.assign(env, { DSH_HOME: manifest.hostHome, MEDIA_ISOLATION_MANIFEST: options["--isolation-manifest"], MEDIA_HOST_NONCE: nonce });
  const child = spawn(process.execPath, [fileURLToPath(new URL("./isolated-host-child.mjs", import.meta.url))], {
    cwd: manifest.runRoot, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  // Drain diagnostics without persisting launch URLs, cookies or arbitrary host output.
  child.stdout.on("data", () => {}); child.stderr.on("data", () => {});
  child.on("message", message => {
    if (message?.nonce !== nonce) return;
    const waiter = pending.get(message.id); if (!waiter) return;
    if (message.value?.failure) waiter.reject(new Error(`owned host failed at ${message.value.stage} (${message.value.errorCode ?? "runtime"}): ${message.value.detail ?? ""}`));
    else waiter.resolve(message.value);
  });
  const exited = new Promise(resolve => child.once("exit", (code, signal) => {
    for (const waiter of pending.values()) waiter.reject(new Error("owned host exited"));
    resolve({ code, signal });
  }));
  child.on("error", () => { for (const waiter of pending.values()) waiter.reject(new Error("owned host spawn failed")); });
  const wait = (id, type, args = {}) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`owned host timeout: ${type}`)), 20000);
    pending.set(id, { resolve(value) { clearTimeout(timer); pending.delete(id); resolve(value); },
      reject(error) { clearTimeout(timer); pending.delete(id); reject(error); } });
    if (type !== "ready") child.send({ id, type, nonce, ...args });
  });
  const ready = wait("ready", "ready");
  const host = { child, exited, ready, request: (type, args) => wait(randomUUID(), type, args) };
  children.push(host); return host;
}
async function session(host) {
  const ready = await host.ready;
  assert.equal(ready.pid, host.child.pid);
  assert.equal(new URL(ready.origin).hostname, "127.0.0.1");
  assert.equal(new URL(ready.authenticatedUrl).origin, ready.origin);
  assert.equal(new URL(ready.authenticatedUrl).pathname, "/");
  validateEffectiveConfig(manifest, { dataRoot: ready.observedConfig.dataRoot, hostHome: ready.hostHome }, { carrier: "web" });
  assert.equal(ready.dataFileExists, true); assert.equal(ready.forbiddenToolsAbsent, true);
  const response = await fetch(ready.authenticatedUrl, { redirect: "manual", signal: AbortSignal.timeout(10000) });
  assert.equal(response.status, 303);
  const cookie = response.headers.get("set-cookie")?.split(";")[0]; assert.ok(cookie);
  const call = async (command, input) => {
    const response = await fetch(`${ready.origin}/api/mediaops.command`, { method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ type: "client-request", rpcId: randomUUID(), method: "mediaops.command", payload: { command, input } }),
      redirect: "error",
      signal: AbortSignal.timeout(10000) });
    if (response.status !== 200) return { status: response.status };
    return { status: 200, result: (await response.json()).result };
  };
  return { ready, call, cookie };
}
async function stop(host) {
  if (host.child.exitCode !== null) return;
  const reply = await host.request("shutdown");
  const result = await host.exited; assert.equal(result.code, 0);
  return reply;
}
let report;
try {
  const first = launch(), s1 = await session(first);
  const anonymous = await fetch(`${s1.ready.origin}/api/mediaops.command`, { method: "POST", signal: AbortSignal.timeout(10000) });
  assert.equal(anonymous.status, 401);
  const crossSite = await fetch(`${s1.ready.origin}/api/mediaops.command`, { method: "POST",
    headers: { cookie: s1.cookie, Origin: "https://untrusted.example" }, signal: AbortSignal.timeout(10000) });
  assert.equal(crossSite.status, 403); events.push("http-admission");
  const created = await s1.call("createProject", { operationId: "host-synthetic-create", name: "隔离宿主合成项目",
    productName: "合成产品", audience: "验证", sellingPoints: "合成证据，不作业务事实" });
  assert.equal(created.result?.ok, true); const projectId = created.result.value.projectId;
  const pipeline = await first.request("toolRead", { projectId });
  assert.equal(pipeline.pipelineUsed, true); assert.equal(pipeline.result.value.project.id, projectId);
  events.push("http-write-tool-runtime-read");
  const disabled = await first.request("disable");
  assert.equal(disabled.snapshotToolRegistered, false); assert.equal(disabled.dataFileExists, true);
  assert.equal((await s1.call("snapshot", { projectId })).status, 404); events.push("dispose-withdraws-route-tools");
  await first.request("enable");
  assert.equal((await s1.call("snapshot", { projectId })).result?.value.project.id, projectId);
  events.push("reload-retains-data"); const stop1 = await stop(first); events.push("owned-process-disposed");
  const second = launch(), s2 = await session(second);
  assert.equal((await s2.call("snapshot", { projectId })).result?.value.project.id, projectId);
  events.push("new-process-retains-data"); const stop2 = await stop(second);
  const network = [stop1.network, stop2.network];
  for (const observed of network) {
    assert.equal(observed.socketAttempts, 0); assert.equal(observed.fetchAttempts, 0);
  }
  report = { passed: true, runId: manifest.runId, runtime: manifest.dependencies.runtimeVersion,
    pluginVersion: JSON.parse(fs.readFileSync(path.join(manifest.pluginRoot, "package.json"), "utf8")).version,
    node: s1.ready.node, carrier: "minimal-real-harness-web", cliProfileBootVerified: false,
    desktopVerified: false, browserUiVerified: false, realMemberIdentityVerified: false,
    credentialProvider: "synthetic in-memory fixture", effectiveFields: ["dataRoot", "hostHome"],
    effectiveDataRoot: s1.ready.observedConfig.dataRoot, effectiveHostHome: s1.ready.hostHome,
    ownedProcesses: [s1.ready, s2.ready].map(({ pid, startedAt, node }) => ({ pid, startedAt, node, cleanExit: true })),
    fullToolRuntimePipelineUsed: true, realAgentBindingVerified: false, events, network, providerCalls: 0 };
} catch (error) {
  report = { passed: false, runId: manifest.runId, events, error: error.message.replace(/https?:\/\/\S+/g, "[redacted-url]") };
  process.exitCode = 1;
} finally {
  for (const host of children) {
    if (host.child.exitCode === null) {
      try { await stop(host); } catch {
        if (host.child.exitCode === null && host.child.signalCode === null && host.child.kill())
          report.forcedOwnedProcessStop = true;
        await host.exited;
      }
    }
  }
  fs.writeFileSync(output, JSON.stringify(report, null, 2), { flag: "wx" });
}
console.log(JSON.stringify(report));
