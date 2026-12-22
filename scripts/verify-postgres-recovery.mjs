import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { createRequire } from "node:module";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { canonicalPath, within, DEFAULT_BUILD_ROOT, parseOptions } from "./lib/isolation.mjs";
import { dumpFingerprint } from "./lib/dump-fingerprint.mjs";
import { AsyncTransactions } from "../src/async-transactions.mjs";
import { PostgresProjectPolicy } from "../src/postgres/project-policy.mjs";
import { PostgresTaskBudget } from "../src/postgres/task-budget.mjs";
import { PostgresAdoption } from "../src/postgres/adoption.mjs";
import { PostgresWorker } from "../src/postgres/worker.mjs";
import { PostgresReceiptInbox } from "../src/postgres/receipt-inbox.mjs";
import { PostgresProjectConflicts } from "../src/postgres/project-conflicts.mjs";
import { PostgresFactApplication } from "../src/postgres/fact-application.mjs";
const options = parseOptions(process.argv.slice(2), ["--run-root", "--pg-module", "--image", "--data-backend", "--probes", "--fixture", "--expected-sha256"]);
const fixture = options["--fixture"] ?? "budget04";
if (!["budget04", "worker02", "dispatch02", "dispatch03", "inbox01", "inbox02", "application01"].includes(fixture)) throw new Error("known synthetic fixture required");
const backend = options["--data-backend"] ?? "volume", probes = options["--probes"] ?? "yes";
if (!["volume", "bind"].includes(backend) || !["yes", "no"].includes(probes)) throw new Error("unsupported fixture mode");
for (const name of ["--run-root", "--pg-module", "--image"]) if (!options[name]) throw new Error(`${name} required`);
const root = canonicalPath(options["--run-root"]), base = canonicalPath(DEFAULT_BUILD_ROOT);
if (!within(root, base) || root === base || !/^c-[A-Za-z0-9_-]+$/.test(path.basename(root))) throw new Error("isolated C run required");
const reports = path.join(root, "reports"), data = path.join(root, "data"), bindProbe = path.join(root, "io-bind"), pgData = path.join(root, "postgres-data");
for (const folder of [reports, data, bindProbe, ...(backend === "bind" ? [pgData] : [])]) {
  if (!within(folder, root) || !fs.existsSync(folder) || fs.readdirSync(folder).length) throw new Error("fresh task directories required");
}
if (!/^sha256:[a-f0-9]{64}$/.test(options["--image"])) throw new Error("full cached image ID required");
const sourceRun = {budget04:"c-20261201-budget04",worker02:"c-20261201-worker02",dispatch02:"c-20261202-dispatch02",dispatch03:"c-20261202-dispatch03",inbox01:"c-20261202-inbox01",inbox02:"c-20261202-inbox02",application01:"c-20261202-application01"}[fixture];
const sourceReportPath = path.join(base, sourceRun, "reports/postgres.json");
const sourceReport = JSON.parse(fs.readFileSync(sourceReportPath, "utf8"));
assert.equal(sourceReport.passed, true);
assert.equal(sourceReport.storageMode, fixture === "budget04" ? "temporary-memory" : "volume");
if (fixture === "worker02") assert.equal(sourceReport.suite, "worker");
if (["dispatch02","dispatch03"].includes(fixture)) assert.equal(sourceReport.suite, "dispatch");
if (["inbox01","inbox02", "application01"].includes(fixture)) assert.equal(sourceReport.suite, "inbox");
const sourceFile = canonicalPath(sourceReport.fixtureExport.path);
assert.ok(within(sourceFile, path.join(base, sourceRun, "data")));
const sourceSql = fs.readFileSync(sourceFile, "utf8"), hash = text => createHash("sha256").update(text).digest("hex");
const expectedHash = fixture === "budget04" ? "fc5a5feec8933c8139a2e3475cb655b0e6d994297e6dd57d5babddd29790fb3e" : options["--expected-sha256"];
assert.match(expectedHash ?? "", /^[a-f0-9]{64}$/); assert.equal(hash(sourceSql), expectedHash);
assert.equal(hash(sourceSql), sourceReport.fixtureExport.sha256);
const expected = dumpFingerprint(sourceSql);
const driver = canonicalPath(options["--pg-module"]);
if (!within(driver, base) || !driver.replaceAll("\\", "/").endsWith("/driver/node_modules/pg/lib/index.js")) throw new Error("explicit test driver required");
const require = createRequire(import.meta.url), { Pool } = require(driver);
assert.equal(require(path.join(path.dirname(path.dirname(driver)), "package.json")).version, "8.16.3");
const exec = promisify(execFile), docker = async (args, timeout = 45000) => (await exec("docker", args,
  { windowsHide: true, timeout, maxBuffer: 8 * 1024 * 1024 })).stdout.trim();
const suffix = randomBytes(4).toString("hex"), prefix = `videoline-${path.basename(root).toLowerCase()}-${suffix}`;
const volumes = { probe: probes === "yes" ? `${prefix}-io` : null, database: backend === "volume" ? `${prefix}-db` : null }, containers = [];
const report = { kind: "isolated-postgres-restore-and-container-replacement", node: process.version, startedAt: new Date().toISOString(),
  source: { report: sourceReportPath, path: sourceFile, sha256: hash(sourceSql), fixture, ...expected }, image: options["--image"], volumes, backend, probes,
  checks: [], diagnostics: [], containers, windowsBindResolved: false, physicalHostDriveVerified: false, productionRecoveryVerified: false };
const check = async (name, fn) => { await fn(); report.checks.push({ name, passed: true }); };
const password = randomBytes(32).toString("hex"), runtimePassword = randomBytes(32).toString("hex"), policyPassword = randomBytes(32).toString("hex");
const recoveryCursorKey = randomBytes(32);
const secrets = path.join(root, "secrets"); fs.mkdirSync(secrets);
fs.writeFileSync(path.join(secrets, "postgres-password"), password, { flag: "wx", mode: 0o600 });
const scrub = value => String(value).replaceAll(password, "[secret]").replaceAll(runtimePassword, "[secret]").replaceAll(policyPassword, "[secret]").slice(0, 1500);
let admin, runtime, policyPool;
async function stopOwn(name) {
  assert.equal(await docker(["inspect", "--format", '{{index .Config.Labels "videoline.verification"}}', name]), prefix);
  if (await docker(["inspect", "--format", "{{.State.Running}}", name]) === "true") await docker(["stop", "--time", "30", name]);
  const state = JSON.parse(await docker(["inspect", "--format", "{{json .State}}", name]));
  return { running: state.Running, exitCode: state.ExitCode, oomKilled: state.OOMKilled };
}
async function probe(kind) {
  const name = `${prefix}-probe-${kind}`, mount = kind === "bind" ? `type=bind,source=${bindProbe},target=/probe` : `type=volume,source=${volumes.probe},target=/probe`;
  await docker(["create", "--name", name, "--label", `videoline.verification=${prefix}`, "--pull", "never", "--network", "none", "--mount", mount,
    "--entrypoint", "/usr/lib/postgresql/17/bin/pg_test_fsync", options["--image"], "-f", "/probe/fsync-probe.bin", "-s", "1"]);
  containers.push({ name, kind: `fsync-${kind}` });
  const started = Date.now(); let timedOut = false;
  await docker(["start", name]);
  try { await docker(["wait", name], 25000); } catch { timedOut = true; }
  const state = await stopOwn(name), logs = await docker(["logs", "--tail", "100", name]);
  const entry = { kind, durationMs: Date.now() - started, timedOut, state, log: logs.slice(0, 9000) };
  report.diagnostics.push(entry); fs.writeFileSync(path.join(reports, `fsync-${kind}.log`), logs, { flag: "wx" });
}
async function startServer(index) {
  const name = `${prefix}-server-${index}`, start = Date.now();
  await docker(["create", "--name", name, "--label", `videoline.verification=${prefix}`, "--pull", "never", "--publish", "127.0.0.1::5432",
    "--mount", backend === "volume" ? `type=volume,source=${volumes.database},target=/var/lib/postgresql/data` : `type=bind,source=${pgData},target=/var/lib/postgresql/data`,
    "--mount", `type=bind,source=${secrets},target=/run/secrets,readonly`,
    "--mount", `type=bind,source=${path.dirname(sourceFile)},target=/restore,readonly`,
    "--env", "POSTGRES_PASSWORD_FILE=/run/secrets/postgres-password", "--env", "POSTGRES_DB=media_fixture", options["--image"]]);
  const info = { name, kind: "database", index }; containers.push(info);
  await docker(["start", name]); let ready = false;
  while (Date.now() - start < 120000) {
    try { await docker(["exec", name, "pg_isready", "-h", "127.0.0.1", "-U", "postgres", "-d", "media_fixture"]); ready = true; break; }
    catch { await new Promise(resolve => setTimeout(resolve, 250)); }
  }
  fs.writeFileSync(path.join(reports, `server-${index}-startup.log`), await docker(["logs", "--tail", "120", name]), { flag: "wx" });
  assert.ok(ready, "own disk-backed server ready"); info.readyMs = Date.now() - start;
  const ports = JSON.parse(await docker(["inspect", "--format", '{{json (index .NetworkSettings.Ports "5432/tcp")}}', name]));
  assert.equal(ports.length, 1); assert.equal(ports[0].HostIp, "127.0.0.1");
  const mounts = JSON.parse(await docker(["inspect", "--format", "{{json .Mounts}}", name]));
  const pgMount = mounts.find(mount => mount.Destination === "/var/lib/postgresql/data");
  assert.equal(pgMount.Type, backend);
  if (backend === "volume") assert.equal(pgMount.Name, volumes.database);
  info.storage = { type: pgMount.Type, source: pgMount.Source, volumeName: pgMount.Name ?? null, requestedBind: backend === "bind" ? pgData : null };
  info.filesystem = await docker(["exec", name, "stat", "-f", "-c", "%T", "/var/lib/postgresql/data"]);
  assert.ok(!["tmpfs", "ramfs"].includes(info.filesystem));
  const config = { host: "127.0.0.1", port: Number(ports[0].HostPort), database: "media_fixture", connectionTimeoutMillis: 4000,
    statement_timeout: 5000, idle_in_transaction_session_timeout: 5000 };
  admin = new Pool({ ...config, user: "postgres", password, max: 2 });
  info.serverVersion = (await admin.query("SHOW server_version")).rows[0].server_version;
  info.fsync = (await admin.query("SHOW fsync")).rows[0].fsync; assert.equal(info.fsync, "on");
  info.synchronousCommit = (await admin.query("SHOW synchronous_commit")).rows[0].synchronous_commit; assert.equal(info.synchronousCommit, "on");
  info.postmasterStartedAt = (await admin.query("SELECT pg_postmaster_start_time() AS start")).rows[0].start.toISOString();
  assert.equal((await admin.query("SELECT pg_is_in_recovery() AS recovery")).rows[0].recovery, false);
  return { name, config, info };
}
async function connectRuntime(config) {
  runtime = new Pool({ ...config, user: "media_fixture_runtime", password: runtimePassword, max: 4 });
  policyPool = new Pool({ ...config, user: "media_policy_runtime", password: policyPassword, max: 2 });
  for (const connection of [runtime, policyPool]) connection.on("error", () => {});
}
async function closePools() {
  const connections = [runtime, policyPool, admin]; runtime = undefined; policyPool = undefined; admin = undefined;
  const results = await Promise.allSettled(connections.map(connection => connection?.end()));
  for (const result of results) if (result.status === "rejected") throw result.reason;
}
async function dump(name) {
  return (await exec("docker", ["exec", name, "pg_dump", "-U", "postgres", "-d", "media_fixture", "--no-owner", "--no-privileges"],
    { windowsHide: true, timeout: 30000, maxBuffer: 16 * 1024 * 1024 })).stdout;
}
async function serviceChecks() {
  const handles = new WeakMap(), person = (spaceId, subject) => { const handle = Object.freeze({}); handles.set(handle, { spaceId, subject, kind: "human", delegationId: null }); return handle; };
  const authenticate = handle => { const actor = handles.get(handle); if (!actor) throw new Error("untrusted handle"); return actor; };
  const policy = new PostgresProjectPolicy(policyPool, { authenticate }), adapters = { authenticate, authorize: policy.authorize.bind(policy) };
  const budget = new PostgresTaskBudget(runtime, adapters), original = person("budget-lost", "operator");
  const intent = await budget.lookupCommand(original, { projectId: "P", commandId: "lost-reserve" });
  assert.equal(intent.phase, "intentRecorded"); assert.equal(intent.reservation.amountMinor, "70"); assert.equal(intent.dispatchAllowed, false);
  assert.deepEqual(await budget.reserveIntent(original, { projectId: "P", commandId: "lost-reserve", taskId: intent.taskId }), intent);
  await assert.rejects(budget.reserveIntent(original, { projectId: "P", commandId: "after-restore-replacement", taskId: intent.taskId }), error => error.cause?.code === "intent_exists");
  const unknown = await budget.lookupCommand(person("budget-rollover", "operator"), { projectId: "P", commandId: "original-intent" });
  assert.equal(unknown.phase, "unknown"); assert.equal(unknown.reservation.period, "2026-12"); assert.equal(unknown.reservation.amountMinor, "70");
  const big = await budget.lookupCommand(person("budget-bigint", "operator"), { projectId: "P", commandId: "big-reserve" }); assert.equal(big.reservation.amountMinor, "9007199254740993");
  const registered = await budget.lookupTaskCommand(person("budget-task-unknown", "operator"), { projectId: "P", commandId: "create-unknown-task" }); assert.ok(registered.taskId);
  await assert.rejects(budget.lookupCommand(person("budget-access", "operator"), { projectId: "P", commandId: "access-reserve" }), error => error.cause?.code === "access_denied");
  const wrongScope = await budget.lookupIntent(original, { projectId: "Q", operationId: intent.operationId }); assert.equal(wrongScope.phase, "not_found"); assert.equal(wrongScope.mayResubmit, false);
  const adoption = new PostgresAdoption(runtime, { ...adapters, authenticateWorker: () => null });
  const resolution = await adoption.lookupResolution(person("S", "resolver"), { projectId: "R", commandId: "shared-resolution-key" }); assert.equal(resolution.businessState, "applied");
  const operation = await adoption.lookup(person("S", "resolver"), { projectId: "R", operationId: resolution.operationId }); assert.equal(operation.state, "notAccepted");
  const role = (await runtime.query("SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user")).rows[0]; assert.equal(role.rolsuper, false); assert.equal(role.rolbypassrls, false);
  await assert.rejects(runtime.query("DELETE FROM media_core.budget_reservations"), { code: "42501" });
  await assert.rejects(admin.query("UPDATE media_core.template_versions SET definition='{}'"), { code: "55000" });
  await assert.rejects(runtime.query("UPDATE media_core.month_budgets SET reserved=ceiling+1 WHERE space_id='budget-once'"), { code: "23514" });
  if (["worker02","dispatch02","dispatch03", "inbox01", "inbox02", "application01"].includes(fixture)) {
    const workerHandle = Object.freeze({});
    const worker = new PostgresWorker(runtime, { authorize: policy.authorize.bind(policy), cursorKey: recoveryCursorKey,
      authenticateWorker: handle => handle === workerHandle ? { kind: "system", spaceId: "worker-fixture", projectIds: ["P"], workerId: "restored-worker" } : null });
    const queued = []; let cursor = null;
    do { const page = await worker.listReconciliations(workerHandle, { projectId: "P", limit: 2, cursor }); queued.push(...page.entries); cursor = page.nextCursor; assert.ok(queued.length<50); } while (cursor);
    assert.equal(queued.length, 3); assert.ok(queued.every(row => row.requiresReconciliation && row.reconciliation.state === "pending" && row.reconciliation.providerQueryAllowed === false));
    const sample = queued[0];
    await assert.rejects(worker.claim(workerHandle, { projectId: "P", stepId: sample.stepId, commandId: randomUUID(), leaseSeconds: 1 }), error => error.cause?.code === "needs_reconciliation");
    const recovery = await worker.listRecovery(workerHandle, { projectId: "P", limit: 2, cursor: null }); assert.equal(recovery.entries.length, 2);
    assert.ok(recovery.entries.every(row => !Object.hasOwn(row, "leaseToken")));
    report.workerReadbacks ??= []; report.workerReadbacks.push({ queueCount: queued.length, originalUnknownBlocked: true, recoveryPageSize: recovery.entries.length, providerQueryAllowed: false });
  }
  if (["dispatch02","dispatch03", "inbox01", "inbox02", "application01"].includes(fixture)) {
    const rows=(await runtime.query(`SELECT d.project_id,d.state,i.phase,i.dispatch_allowed,d.simulation_only
      FROM media_core.synthetic_dispatches d JOIN media_core.external_intents i USING(space_id,project_id,operation_id)
      WHERE d.space_id='dispatch-fixture' ORDER BY d.project_id,d.operation_id`)).rows;
    assert.ok(rows.length>10); assert.ok(rows.every(r=>r.phase==='unknown' && r.dispatch_allowed===false && r.simulation_only===true));
    assert.ok(rows.some(r=>r.state==='conflict')); assert.ok(rows.some(r=>r.state==='uncertain'));
    assert.ok(rows.some(r=>r.project_id==='Q' && r.state==='succeeded'));
    const raw=(await runtime.query(`SELECT
      (SELECT count(*)::integer FROM media_core.synthetic_receipts) AS receipts,
      (SELECT count(*)::integer FROM media_core.synthetic_receipt_variants) AS variants,
      (SELECT count(*)::integer FROM media_core.synthetic_receipts r WHERE NOT EXISTS
        (SELECT 1 FROM media_core.synthetic_receipt_links l WHERE (l.space_id,l.receipt_id)=(r.space_id,r.receipt_id))) AS quarantined`)).rows[0];
    assert.ok(raw.receipts>10 && raw.variants===1 && raw.quarantined>=2);
    await assert.rejects(admin.query("UPDATE media_core.synthetic_receipts SET payload='{}'"),{code:'55000'});
    await assert.rejects(runtime.query("DELETE FROM media_core.synthetic_receipt_links"),{code:'42501'});
    report.dispatchReadbacks ??=[]; report.dispatchReadbacks.push({boundaries:rows.length,...raw,originalScopesPreserved:true,realDispatchAllowed:false,businessApplied:false});
  }
  if (['inbox01','inbox02','application01'].includes(fixture)) {
    const handle={},inbox=new PostgresReceiptInbox(runtime,{cursorKey:recoveryCursorKey,authenticate:h=>h===handle?{spaceId:'inbox-fixture',subject:'reviewer',kind:'human',delegationId:null}:null});
    const page=await inbox.listQuarantined(handle,{providerRef:'provider',accountRef:'A',limit:50,cursor:null});
    assert.equal(page.entries.length,5);assert.equal(page.nextCursor,null);assert.ok(!JSON.stringify(page).includes('SECRET'));
    const row=(await runtime.query("SELECT * FROM media_core.receipt_inbox_reviews WHERE space_id='inbox-fixture' ORDER BY command_id LIMIT 1")).rows[0];
    const review=await inbox.recordReview(handle,{providerRef:row.provider_ref,accountRef:row.account_ref,commandId:row.command_id,receiptId:row.receipt_id,decision:row.decision,reason:row.reason});
    assert.equal(review.currentlyQuarantined,true);assert.equal(review.budgetReleased,false);assert.equal(review.mayResubmit,false);
    const reversed=(await runtime.query(`SELECT l.operation_id,r.payload->>'value' AS value,d.state FROM media_core.synthetic_receipts r JOIN media_core.synthetic_receipt_links l USING(space_id,receipt_id)
      JOIN media_core.synthetic_dispatches d USING(space_id,project_id,operation_id) WHERE r.payload->>'value' IN ('first-only','second-only') ORDER BY value`)).rows;
    assert.equal(reversed.length,2);assert.notEqual(reversed[0].operation_id,reversed[1].operation_id);assert.deepEqual(reversed.map(r=>r.state),['failed','succeeded']);
    report.inboxReadbacks ??=[];report.inboxReadbacks.push({quarantined:5,reviewReplay:true,sameProjectReversedResults:true,budgetReleased:false,mayResubmit:false});
  }
  if (['inbox02','application01'].includes(fixture)) {
    const projectReader=person('dispatch-fixture','conflict-reader');
    const conflicts=new PostgresProjectConflicts(runtime,{...adapters,cursorKey:recoveryCursorKey});
    const page=await conflicts.listConflicts(projectReader,{projectId:'P',limit:50,cursor:null});
    assert.equal(page.entries.length,2);assert.equal(page.nextCursor,null);
    const evidence=await conflicts.listEvidence(projectReader,{projectId:'P',operationId:page.entries[0].operationId,limit:50,cursor:null});assert.ok(evidence.entries.length>=2);
    await assert.rejects(conflicts.listConflicts(person('dispatch-fixture','account-reviewer'),{projectId:'P',limit:2,cursor:null}),error=>error.cause?.code==='access_denied');
    const race=sourceReport.receiptAssociationRaces;
    const original=(await runtime.query('SELECT * FROM media_core.receipt_inbox_reviews WHERE space_id=$1 AND command_id=$2',[race.spaceId,race.linkedReviewCommand])).rows[0];
    const inbox=new PostgresReceiptInbox(runtime,{authenticate,cursorKey:recoveryCursorKey});
    const replay=await inbox.recordReview(person('dispatch-fixture','account-reviewer'),{providerRef:original.provider_ref,accountRef:original.account_ref,commandId:original.command_id,receiptId:original.receipt_id,decision:original.decision,reason:original.reason});
    assert.equal(replay.currentlyQuarantined,false);assert.equal(replay.mayResubmit,false);assert.equal(replay.budgetReleased,false);
    const link=(await runtime.query('SELECT * FROM media_core.synthetic_receipt_links WHERE space_id=$1 AND receipt_id=$2',[race.spaceId,race.linkedReceiptId])).rows[0];assert.equal(link.project_id,race.projectId);assert.equal(link.operation_id,race.operationId);
    report.projectConflictReadbacks ??=[];report.projectConflictReadbacks.push({conflicts:2,accountCannotReadProject:true,linkedReviewHistoryPreserved:true,currentlyQuarantined:false,originalAssociationPreserved:true});
  }
  if (fixture === 'application01') {
    const workerHandle={},service=new PostgresFactApplication(runtime,{authorize:policy.authorize.bind(policy),authenticateWorker:h=>h===workerHandle?{kind:'system',spaceId:'apply-fixture',workerId:'recovery-inspector',projectIds:['P']}:null});
    const stable=await service.inspect(workerHandle,{projectId:'P',operationId:sourceReport.factApplication.stableOperationId});
    assert.equal(stable.usable,true);assert.equal(stable.result.receiptId,sourceReport.factApplication.stableReceiptId);assert.equal(stable.result.value,'result-stable');assert.equal(stable.budgetReleased,false);
    const stale=(await runtime.query("SELECT operation_id FROM media_core.synthetic_applications WHERE space_id='apply-fixture' AND source_object_id='source-invalidated'")).rows[0];
    const current=await service.inspect(workerHandle,{projectId:'P',operationId:stale.operation_id});assert.equal(current.hasApplication,true);assert.equal(current.usable,false);assert.equal(current.observedBlock,'pending_source');assert.ok(!Object.hasOwn(current,'result'));
    const late=(await runtime.query("SELECT operation_id FROM media_core.synthetic_applications WHERE space_id='apply-fixture' AND source_object_id='source-late-conflict'")).rows[0];
    assert.equal((await service.inspect(workerHandle,{projectId:'P',operationId:late.operation_id})).observedBlock,'pending_fact');
    const counts=(await runtime.query('SELECT (SELECT count(*)::integer FROM media_core.synthetic_applications) AS results,(SELECT count(*)::integer FROM media_core.fact_application_attempts) AS attempts')).rows[0];
    assert.equal(counts.results,7);assert.equal(counts.attempts,12);
    report.applicationReadbacks ??=[];report.applicationReadbacks.push({...counts,stableUsable:true,staleAndConflictingHidden:true,originalReceiptPreserved:true,budgetReleased:false});
  }
}
try {
  for (const volume of Object.values(volumes).filter(Boolean)) {
    assert.equal(await docker(["volume", "create", "--label", `videoline.verification=${prefix}`, volume]), volume);
    assert.equal(await docker(["volume", "inspect", "--format", '{{index .Labels "videoline.verification"}}', volume]), prefix);
  }
  if (probes === "yes") { await probe("bind"); await probe("volume"); }
  const first = await startServer(1);
  await check("new disk-backed server with sync initialization and runtime sync enabled", async () => {
    assert.equal(first.info.storage.type, backend);
  });
  await check("known synthetic dump restores atomically into empty own database", async () => {
    const restore = await docker(["exec", first.name, "psql", "-U", "postgres", "-d", "media_fixture", "--set", "ON_ERROR_STOP=1", "--single-transaction", "--file", `/restore/${path.basename(sourceFile)}`]);
    fs.writeFileSync(path.join(reports, "restore.log"), restore, { flag: "wx" });
  });
  await check("all restored COPY tables and exact row values match source fingerprint", async () => {
    const restored = await dump(first.name); report.restored = dumpFingerprint(restored); assert.deepEqual(report.restored, expected);
    fs.writeFileSync(path.join(data, "restored-fixture.sql"), restored, { flag: "wx" });
  });
  await admin.query(`CREATE ROLE media_fixture_runtime LOGIN PASSWORD '${runtimePassword}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    CREATE ROLE media_policy_runtime LOGIN PASSWORD '${policyPassword}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    GRANT USAGE ON SCHEMA media_core,fixture TO media_fixture_runtime;
    GRANT SELECT ON ALL TABLES IN SCHEMA media_core TO media_fixture_runtime;
    GRANT INSERT ON media_core.command_claims TO media_fixture_runtime;
    GRANT UPDATE(lock_token) ON media_core.projects,media_core.project_policy_guards TO media_fixture_runtime;
    GRANT UPDATE(snapshot_id,revision) ON media_core.project_configs TO media_fixture_runtime;
    GRANT UPDATE(reserved) ON media_core.month_budgets TO media_fixture_runtime;
    GRANT USAGE ON SCHEMA media_core TO media_policy_runtime;
    GRANT SELECT ON media_core.schema_meta,media_core.policy_schema_meta,media_core.project_policy_guards,media_core.project_grants TO media_policy_runtime`);
  await connectRuntime(first.config);
  if (fixture === 'application01') await admin.query(`GRANT UPDATE(current_revision) ON media_core.objects TO media_fixture_runtime;
    GRANT UPDATE(state) ON media_core.synthetic_dispatches TO media_fixture_runtime`);
  if (['inbox01','inbox02','application01'].includes(fixture)) await admin.query(`GRANT UPDATE(lock_token) ON media_core.receipt_inbox_guards TO media_fixture_runtime;
    GRANT UPDATE(payload) ON media_core.synthetic_receipts TO media_fixture_runtime`);
  if (["worker02","dispatch02","dispatch03", "inbox01", "inbox02", "application01"].includes(fixture)) await admin.query(`GRANT UPDATE(state) ON media_core.worker_steps TO media_fixture_runtime;
    GRANT UPDATE(lock_token) ON media_core.external_intents TO media_fixture_runtime`);
  await check("new runtime roles read original intents/unknown/large amounts and preserve current access rules", serviceChecks);
  await check("service replay and denied replacement leave every baseline row unchanged", async () => {
    assert.deepEqual(dumpFingerprint(await dump(first.name)), expected);
  });
  const marker = randomUUID();
  await check("synthetic restart marker committed through real async transaction", async () => {
    await admin.query("CREATE TABLE fixture.recovery_marker(id text PRIMARY KEY,value text NOT NULL); GRANT SELECT,INSERT ON fixture.recovery_marker TO media_fixture_runtime");
    await new AsyncTransactions(runtime).transaction(tx => tx.query("INSERT INTO fixture.recovery_marker VALUES ($1,$2)", ["restart", marker]));
  });
  await closePools();
  first.info.finalState = await stopOwn(first.name); assert.equal(first.info.finalState.exitCode, 0);
  const second = await startServer(2); await connectRuntime(second.config);
  await check("replacement container opens same disk volume and a new PostgreSQL postmaster", async () => {
    assert.notEqual(second.name, first.name); assert.notEqual(second.info.postmasterStartedAt, first.info.postmasterStartedAt);
    assert.equal(second.info.storage.volumeName, first.info.storage.volumeName);
    assert.equal(second.info.storage.source, first.info.storage.source);
    assert.equal((await runtime.query("SELECT value FROM fixture.recovery_marker WHERE id='restart'")).rows[0].value, marker);
  });
  await check("all original service records and current permissions survive new server process", serviceChecks);
  await check("every baseline row unchanged after replacement; only intentional restart marker added", async () => {
    const after = await dump(second.name), fingerprint = dumpFingerprint(after);
    assert.equal(fingerprint.tables["fixture.recovery_marker"].rows, 1); delete fingerprint.tables["fixture.recovery_marker"];
    assert.deepEqual(fingerprint.tables, expected.tables);
    fs.writeFileSync(path.join(data, "after-restart.sql"), after, { flag: "wx" }); report.afterRestart = dumpFingerprint(after);
  });
  report.passed = true;
  if (backend === "bind") report.windowsBindResolved = true;
} catch (error) {
  report.passed = false; process.exitCode = 1; report.failure = { code: error.code ?? error.name, message: scrub(error.message), cause: error.cause ? { code: error.cause.code ?? error.cause.name, message: scrub(error.cause.message) } : null };
} finally {
  try { await closePools(); } catch (error) { report.poolCloseError = scrub(error.message); report.passed = false; process.exitCode = 1; }
  for (const info of containers) {
    try { info.finalState = await stopOwn(info.name); } catch (error) { info.cleanupError = scrub(error.message); report.passed = false; process.exitCode = 1; }
  }
  report.finishedAt = new Date().toISOString();
  report.sources = Object.fromEntries(["scripts/verify-postgres-recovery.mjs", "scripts/lib/dump-fingerprint.mjs", "src/async-transactions.mjs", "src/postgres/task-budget.mjs", "src/postgres/project-policy.mjs", "src/postgres/adoption.mjs", ...(["worker02","dispatch02","dispatch03", "inbox01", "inbox02", "application01"].includes(fixture) ? ["src/postgres/worker.mjs", "src/postgres/recovery-cursor.mjs"] : []), ...(["inbox01","inbox02", "application01"].includes(fixture) ? ["src/postgres/receipt-inbox.mjs", "src/postgres/receipt-inbox-v1.sql", "src/postgres/project-conflicts.mjs"] : []), ...(fixture === "application01" ? ["src/postgres/fact-application.mjs", "src/postgres/fact-application-v1.sql"] : [])].map(file => [file, hash(fs.readFileSync(file))]));
  fs.writeFileSync(path.join(reports, "recovery.json"), JSON.stringify(report, null, 2), { flag: "wx" });
  console.log(JSON.stringify({ passed: report.passed, checks: report.checks.length, diagnostics: report.diagnostics.map(d => ({ kind: d.kind, timedOut: d.timedOut, exit: d.state.exitCode })), report: path.join(reports, "recovery.json") }));
}
