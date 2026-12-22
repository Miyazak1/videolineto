import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomBytes, createHash } from "node:crypto";
import { canonicalPath, within, parseOptions, DEFAULT_BUILD_ROOT } from "./lib/isolation.mjs";
import { AsyncTransactions } from "../src/async-transactions.mjs";
import { verifyCommandLedger } from "./lib/verify-command-ledger.mjs";
import { verifyProjectPolicy } from "./lib/verify-project-policy.mjs";
import { verifyAdoption } from "./lib/verify-adoption.mjs";
import { verifyAdoptResolution } from "./lib/verify-adopt-resolution.mjs";
import { verifyTaskBudget } from "./lib/verify-task-budget.mjs";
import { verifyWorker } from "./lib/verify-worker.mjs";
import { verifySyntheticDispatch } from "./lib/verify-synthetic-dispatch.mjs";
import { verifyReceiptInbox } from "./lib/verify-receipt-inbox.mjs";
import { verifyProjectConflicts } from "./lib/verify-project-conflicts.mjs";
import { verifyFactApplication } from "./lib/verify-fact-application.mjs";
import { verifyApplicationDecisions } from "./lib/verify-application-decisions.mjs";
import { verifyIdentity } from "./lib/verify-identity.mjs";
import { verifyMediaPilot } from "./lib/verify-media-pilot.mjs";
import { verifyPilotNative } from "./lib/verify-pilot-native.mjs";
import { verifyMaintenance } from "./lib/verify-maintenance.mjs";
import { verifyOperationReceipts } from "./lib/verify-operation-receipts.mjs";
import { verifyPilotUpgrade } from "./lib/verify-pilot-upgrade.mjs";

// Creates and stops only its own fresh container. No existing connection strings accepted.
const options = parseOptions(process.argv.slice(2), ["--run-root", "--pg-module", "--image", "--suite", "--init-mode", "--storage-mode", "--native", "--previous-package", "--new-package"]);
if(options["--native"] && options["--native"]!=="yes")throw new Error("native verification requires explicit yes");
const storageMode = options["--storage-mode"] ?? "bind";
if (!["bind", "temporary-memory", "volume"].includes(storageMode)) throw new Error("unsupported fixture storage");
const initMode = options["--init-mode"] ?? "sync";
if (!["sync", "test-no-sync"].includes(initMode)) throw new Error("unsupported init mode");
const suite = options["--suite"] ?? "foundation";
if (!["foundation", "ledger", "policy", "adopt", "resolution", "budget", "worker", "dispatch", "inbox", "native", "upgrade"].includes(suite)) throw new Error("unknown verification suite");
for (const key of ["--run-root", "--pg-module", "--image"])
  if (!options[key]) throw new Error(`${key} required`);
const root = canonicalPath(options["--run-root"]), base = canonicalPath(DEFAULT_BUILD_ROOT);
if (!within(root, base) || root === base || !/^c-[A-Za-z0-9_-]+$/.test(path.basename(root)))
  throw new Error("fresh C run below configured build root required");
if (!/^sha256:[a-f0-9]{64}$/.test(options["--image"])) throw new Error("full cached image ID required");
const data = path.join(root, "data"), reports = path.join(root, "reports");
for (const dir of [data, reports]) {
  if (!within(dir, root) || fs.readdirSync(dir).length) throw new Error("empty isolated data/reports required");
}
const driver = canonicalPath(options["--pg-module"]);
if (!within(driver, base) || !driver.replaceAll("\\", "/").endsWith("/driver/node_modules/pg/lib/index.js"))
  throw new Error("explicit isolated-verification driver required");
const require = createRequire(import.meta.url), { Pool } = require(driver);
const driverPackage = require(path.join(path.dirname(path.dirname(driver)), "package.json"));
assert.equal(driverPackage.version, "8.16.3");
const exec = promisify(execFile);
const docker = async args => (await exec("docker", args, { windowsHide: true, timeout: args[0]==='stop'?75000:30000, maxBuffer: 1024 * 1024 })).stdout.trim();
const name = `videoline-${path.basename(root).toLowerCase()}-${randomBytes(4).toString("hex")}`;
const volumeName = `${name}-db`;
const label = `videoline.verification=${name}`;
const password = randomBytes(32).toString("hex"), runtimePassword = randomBytes(32).toString("hex");
const policyPassword = randomBytes(32).toString("hex");
const secrets = path.join(root, "secrets");
fs.mkdirSync(secrets); fs.writeFileSync(path.join(secrets, "postgres-password"), password, { flag: "wx", mode: 0o600 });
const report = { kind: "real-postgresql-synthetic-fixture", startedAt: new Date().toISOString(),
  suite,
  initMode,
  storageMode,
  node: process.version, driver: { name: "pg", version: driverPackage.version, entry: driver },
  image: options["--image"], container: name, runRoot: root,
  schema: "synthetic fixture only; not business migration", checks: [],
  realPlatformCalls: 0, productionDatabaseConnected: false, stoppedOwnContainer: false };
const check = async (name, fn) => { await fn(); report.checks.push({ name, passed: true }); };
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const gate = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
let created = false, admin, pool, policyPool;
try {
  if (storageMode === "volume") {
    assert.equal(await docker(["volume", "create", "--label", `videoline.verification=${name}`, volumeName]), volumeName);
    assert.equal(await docker(["volume", "inspect", "--format", '{{index .Labels "videoline.verification"}}', volumeName]), name);
    report.volume = volumeName; report.volumePhysicalHostDriveVerified = false;
  }
  await docker(["create", "--name", name, "--label", label, "--pull", "never",
    "--publish", "127.0.0.1::5432", ...(storageMode === "bind" ? ["--mount", `type=bind,source=${data},target=/var/lib/postgresql/data`] :
      storageMode === "volume" ? ["--mount", `type=volume,source=${volumeName},target=/var/lib/postgresql/data`] : ["--tmpfs", "/var/lib/postgresql/data:rw,size=512m"]),
    "--mount", `type=bind,source=${secrets},target=/run/secrets,readonly`,
    "--env", "POSTGRES_PASSWORD_FILE=/run/secrets/postgres-password", "--env", "POSTGRES_DB=media_fixture",
    ...(initMode === "test-no-sync" ? ["--env", "POSTGRES_INITDB_ARGS=--no-sync"] : []),
    options["--image"]]);
  created = true;
  await docker(["start", name]);
  let ready = false;
  const readinessDeadline = Date.now() + 120000;
  while (Date.now() < readinessDeadline) {
    // initdb's temporary server only uses a Unix socket. Wait for the final TCP server.
    try { await docker(["exec", name, "pg_isready", "-h", "127.0.0.1", "-U", "postgres", "-d", "media_fixture"]); ready = true; break; }
    catch { await wait(200); }
  }
  assert.ok(ready, "own PostgreSQL instance ready");
  const mounts = JSON.parse(await docker(["inspect", "--format", "{{json .Mounts}}", name]));
  const pgMount = mounts.find(mount => mount.Destination === "/var/lib/postgresql/data");
  assert.equal(pgMount.Type, storageMode === "temporary-memory" ? "tmpfs" : storageMode);
  report.dataMount = { type: pgMount.Type, source: pgMount.Source, name: pgMount.Name ?? null };
  if (storageMode === "volume") assert.equal(pgMount.Name, volumeName);
  const bindings = JSON.parse(await docker(["inspect", "--format", '{{json (index .NetworkSettings.Ports "5432/tcp")}}', name]));
  assert.equal(bindings.length, 1); assert.equal(bindings[0].HostIp, "127.0.0.1");
  const config = { host: "127.0.0.1", port: Number(bindings[0].HostPort), database: "media_fixture",
    connectionTimeoutMillis: 4000, statement_timeout: 5000, idle_in_transaction_session_timeout: 5000 };
  admin = new Pool({ ...config, user: "postgres", password, max: 2 });
  report.serverVersion = (await admin.query("SHOW server_version")).rows[0].server_version;
  report.fsync = (await admin.query("SHOW fsync")).rows[0].fsync;
  report.synchronousCommit = (await admin.query("SHOW synchronous_commit")).rows[0].synchronous_commit;
  assert.equal(report.fsync, "on"); assert.equal(report.synchronousCommit, "on");
  await admin.query(`CREATE ROLE media_fixture_runtime LOGIN PASSWORD '${runtimePassword}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`);
  await admin.query(`CREATE SCHEMA fixture;
    CREATE TABLE fixture.commands(space_id text NOT NULL, project_id text NOT NULL, id text NOT NULL,
      digest text NOT NULL, value integer NOT NULL, PRIMARY KEY(space_id,project_id,id));
    CREATE TABLE fixture.counters(id text PRIMARY KEY, value integer NOT NULL);
    INSERT INTO fixture.counters VALUES ('counter',0);
    GRANT USAGE ON SCHEMA fixture TO media_fixture_runtime;
    GRANT SELECT,INSERT,UPDATE ON ALL TABLES IN SCHEMA fixture TO media_fixture_runtime`);
  pool = new Pool({ ...config, user: "media_fixture_runtime", password: runtimePassword, max: 4 });
  const idleErrors = [];
  pool.on("error", error => idleErrors.push(error.code ?? error.name));
  const runner = new AsyncTransactions(pool);
  if(suite==='upgrade'){
    await verifyPilotUpgrade({admin,root,check,report,connection:{...config,user:'media_fixture_runtime',password:runtimePassword},pgModule:driver,previousPackage:options['--previous-package'],newPackage:options['--new-package']});
  }else if(suite==='native'){
    await verifyPilotNative({admin,root,check,report,connection:{...config,user:'media_fixture_runtime',password:runtimePassword},pgModule:driver});
  }else if (["ledger", "policy", "adopt", "resolution", "budget", "worker", "dispatch", "inbox"].includes(suite)) {
    report.schema = "media_core v1 fresh schema; not an existing database migration";
    await verifyCommandLedger({ admin, pool, check, report });
    if (["policy", "adopt", "resolution", "budget", "worker", "dispatch", "inbox"].includes(suite)) {
      await admin.query(`CREATE ROLE media_policy_runtime LOGIN PASSWORD '${policyPassword}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`);
      policyPool = new Pool({ ...config, user: "media_policy_runtime", password: policyPassword, max: 3 });
      policyPool.on("error", error => idleErrors.push(error.code ?? error.name));
      await verifyProjectPolicy({ admin, pool, policyPool, check, report });
      if (["adopt", "resolution", "budget", "worker", "dispatch", "inbox"].includes(suite)) await verifyAdoption({ admin, pool, policyPool, check, report });
      if (["resolution", "budget", "worker", "dispatch", "inbox"].includes(suite)) await verifyAdoptResolution({ admin, pool, policyPool, check, report });
      if (["budget", "worker", "dispatch", "inbox"].includes(suite)) await verifyTaskBudget({ admin, pool, policyPool, check, report });
      if (["worker", "dispatch", "inbox"].includes(suite)) await verifyWorker({ admin, pool, policyPool, check, report, connection: { ...config, user: "media_fixture_runtime", password: runtimePassword }, pgModule: driver });
      if (["dispatch", "inbox"].includes(suite)) await verifySyntheticDispatch({ admin, pool, policyPool, check, report });
      if (suite === "inbox") {
        await verifyReceiptInbox({ admin, pool, check, report });
        await verifyProjectConflicts({ admin, pool, policyPool, check, report });
        await verifyFactApplication({ admin, pool, policyPool, check, report });
        await verifyApplicationDecisions({ admin, pool, policyPool, check, report });
        await verifyIdentity({ admin, pool, check, report, connection: { ...config, user: "media_fixture_runtime", password: runtimePassword }, pgModule: driver });
        await verifyMediaPilot({ admin, pool, check, report, connection: { ...config, user: "media_fixture_runtime", password: runtimePassword }, pgModule: driver });
        await verifyMaintenance({ admin, pool, check, report, root, connection: { ...config, user: "media_fixture_runtime", password: runtimePassword }, pgModule: driver });
        await verifyOperationReceipts({ admin, pool, check, report, connection: { ...config, user: "media_fixture_runtime", password: runtimePassword }, pgModule: driver });
        if(options["--native"]==="yes")await verifyPilotNative({ admin, root, check, report, connection: { ...config, user: "media_fixture_runtime", password: runtimePassword }, pgModule: driver });
      }
    }
    assert.equal(idleErrors.length, 0);
  } else {
  await check("runtime role is not superuser, database/table owner or BYPASSRLS", async () => {
    const role = (await pool.query(`SELECT rolsuper,rolbypassrls,rolcreatedb,rolcreaterole,
      (SELECT pg_get_userbyid(datdba)=current_user FROM pg_database WHERE datname=current_database()) AS db_owner,
      (SELECT pg_get_userbyid(relowner)=current_user FROM pg_class WHERE oid='fixture.commands'::regclass) AS table_owner
      FROM pg_roles WHERE rolname=current_user`)).rows[0];
    assert.ok(Object.values(role).every(value => value === false));
    await assert.rejects(pool.query("CREATE TABLE fixture.denied(id integer)"), { code: "42501" });
  });
  await check("awaited callback is invisible to second connection until COMMIT", async () => {
    const entered = gate(), release = gate();
    const work = runner.transaction(async tx => {
      await tx.query("INSERT INTO fixture.commands VALUES ($1,$2,$3,$4,$5)", ["S", "A", "await", "d", 7]);
      entered.resolve(); await release.promise;
    });
    try {
      await entered.promise;
      assert.equal((await pool.query("SELECT count(*)::integer AS n FROM fixture.commands WHERE id='await'")).rows[0].n, 0);
    } finally { release.resolve(); await work; }
    assert.equal((await pool.query("SELECT count(*)::integer AS n FROM fixture.commands WHERE id='await'")).rows[0].n, 1);
  });
  await check("asynchronous callback exception rolls back actual write", async () => {
    await assert.rejects(runner.transaction(async tx => {
      await tx.query("INSERT INTO fixture.commands VALUES ('S','A','rollback','d',1)");
      await Promise.resolve(); throw new Error("synthetic business rejection");
    }), { outcome: "rolled_back" });
    assert.equal((await pool.query("SELECT count(*)::integer AS n FROM fixture.commands WHERE id='rollback'")).rows[0].n, 0);
  });
  await check("two distinct backends contend on same command; one insert and conflicting digest rejected", async () => {
    const firstEntered = gate(), secondEntered = gate(), release = gate();
    const pids = [];
    const command = async (digest, first) => runner.transaction(async tx => {
      pids.push((await tx.query("SELECT pg_backend_pid() AS pid")).rows[0].pid);
      if (!first) secondEntered.resolve();
      const inserted = await tx.query("INSERT INTO fixture.commands VALUES ('S','A','race',$1,1) ON CONFLICT DO NOTHING RETURNING id", [digest]);
      if (first) { firstEntered.resolve(); await release.promise; }
      const row = (await tx.query("SELECT digest FROM fixture.commands WHERE space_id='S' AND project_id='A' AND id='race'")).rows[0];
      if (row.digest !== digest) throw new Error("command_conflict");
      return inserted.rowCount;
    });
    const first = command("first", true);
    await firstEntered.promise;
    const second = command("different", false);
    const rejected = assert.rejects(second, error => error.outcome === "rolled_back" && error.cause.message === "command_conflict");
    try { await secondEntered.promise; assert.equal(new Set(pids).size, 2); }
    finally { release.resolve(); }
    assert.equal(await first, 1); await rejected;
    assert.equal((await pool.query("SELECT count(*)::integer AS n FROM fixture.commands WHERE id='race'")).rows[0].n, 1);
    report.concurrentBackendCount = new Set(pids).size;
  });
  await check("eight concurrent atomic updates produce eight committed changes", async () => {
    await Promise.all(Array.from({ length: 8 }, () => runner.transaction(tx =>
      tx.query("UPDATE fixture.counters SET value=value+1 WHERE id='counter'"))));
    assert.equal((await pool.query("SELECT value FROM fixture.counters WHERE id='counter'")).rows[0].value, 8);
  });
  await check("actual COMMIT succeeds but intercepted response is lost: unknown, no replay, authoritative row present", async () => {
    let commits = 0, destroyed = false;
    const faultPool = { connect: async () => {
      const client = await pool.connect();
      return { query: async (sql, values) => {
        const result = await client.query(sql, values);
        if (sql === "COMMIT") { commits++; throw new Error("synthetic lost commit acknowledgement"); }
        return result;
      }, release: destroy => { destroyed = destroy; client.release(destroy); } };
    } };
    await assert.rejects(new AsyncTransactions(faultPool).transaction(tx =>
      tx.query("INSERT INTO fixture.commands VALUES ('S','A','unknown','d',1)")), { outcome: "unknown", code: "commit_unknown" });
    assert.equal(commits, 1); assert.equal(destroyed, true);
    assert.equal((await pool.query("SELECT count(*)::integer AS n FROM fixture.commands WHERE id='unknown'")).rows[0].n, 1);
  });
  await check("backend terminated before commit: rollback unknown, failed client destroyed, authoritative row absent", async () => {
    const failingPool = { connect: async () => {
      const client = await pool.connect();
      // The expected process-termination event is observed without logging connection config.
      client.on("error", () => {});
      return client;
    } };
    await assert.rejects(new AsyncTransactions(failingPool).transaction(async tx => {
      await tx.query("INSERT INTO fixture.commands VALUES ('S','A','terminated','d',1)");
      const pid = (await tx.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
      await admin.query("SELECT pg_terminate_backend($1)", [pid]);
      await tx.query("SELECT 1");
    }), error => error.outcome === "unknown" && error.code === "rollback_failed");
    assert.equal((await pool.query("SELECT count(*)::integer AS n FROM fixture.commands WHERE id='terminated'")).rows[0].n, 0);
    await runner.transaction(tx => tx.query("SELECT 1"));
  });
  await check("fresh pool reads committed state", async () => {
    await pool.end();
    pool = new Pool({ ...config, user: "media_fixture_runtime", password: runtimePassword, max: 1 });
    const rows = (await pool.query("SELECT id FROM fixture.commands ORDER BY id")).rows;
    assert.deepEqual(rows.map(row => row.id), ["await", "race", "unknown"]);
    assert.equal(idleErrors.length, 0);
  });
  }
  report.passed = true;
} catch (error) {
  report.passed = false;
  // Keep diagnostics bounded and do not serialize pg clients, environment or secrets.
  report.failure = { name: error.name, code: error.code ?? null, message: String(error.message).replaceAll(password, "[secret]").replaceAll(runtimePassword, "[secret]").replaceAll(policyPassword, "[secret]").slice(0, 1200) };
  report.failure.causes = [];
  for (let cause = error.cause, depth = 0; cause && depth < 3; cause = cause.cause, depth++)
    report.failure.causes.push({ name: cause.name, code: cause.code ?? null, message: String(cause.message)
      .replaceAll(password, "[secret]").replaceAll(runtimePassword, "[secret]").replaceAll(policyPassword, "[secret]").slice(0, 800) });
  process.exitCode = 1;
} finally {
  if ((["temporary-memory", "volume"].includes(storageMode)||suite==='inbox') && admin) {
    try {
      const dump = (await exec("docker", ["exec", name, "pg_dump", "-U", "postgres", "-d", "media_fixture", "--no-owner", "--no-privileges"],
        { windowsHide: true, timeout: 30000, maxBuffer: 64 * 1024 * 1024 })).stdout;
      const dumpPath = path.join(data, "synthetic-fixture.sql");
      fs.writeFileSync(dumpPath, dump, { flag: "wx", mode: 0o600 });
      report.fixtureExport = { path: dumpPath, bytes: Buffer.byteLength(dump), sha256: createHash("sha256").update(dump).digest("hex") };
    } catch (error) {
      report.fixtureExport = { failed: true, code: error.code ?? error.name };
      report.passed = false; process.exitCode = 1;
    }
    report.diskDurabilityVerified = false;
  }
  await policyPool?.end(); await pool?.end(); await admin?.end();
  if (created) {
    const ownLabel = await docker(["inspect", "--format", '{{index .Config.Labels "videoline.verification"}}', name]);
    assert.equal(ownLabel, name);
    await docker(["stop", "--time", "60", name]);
    report.stoppedOwnContainer = (await docker(["inspect", "--format", "{{.State.Running}}", name])) === "false";
  }
  report.finishedAt = new Date().toISOString();
  const sources = ["src/async-transactions.mjs", "scripts/verify-postgres.mjs", ...(["ledger", "policy", "adopt", "resolution", "budget", "worker", "dispatch", "inbox"].includes(suite) ?
    ["src/postgres/schema-v1.sql", "src/postgres/command-claims.mjs", "src/postgres/command-ledger.mjs", "scripts/lib/verify-command-ledger.mjs"] : []),
    ...(["policy", "adopt", "resolution", "budget", "worker", "dispatch", "inbox"].includes(suite) ? ["src/postgres/policy-v1.sql", "src/postgres/project-policy.mjs", "scripts/lib/verify-project-policy.mjs"] : []),
    ...(["adopt", "resolution", "budget", "worker", "dispatch", "inbox"].includes(suite) ? ["src/postgres/adopt-v1.sql", "src/postgres/adopt-resolution-v1.sql", "src/postgres/adoption.mjs", "scripts/lib/verify-adoption.mjs"] : []),
    ...(["resolution", "budget", "worker", "dispatch", "inbox"].includes(suite) ? ["scripts/lib/verify-adopt-resolution.mjs"] : []),
    ...(["budget", "worker", "dispatch", "inbox"].includes(suite) ? ["src/postgres/budget-v1.sql", "src/postgres/worker-v1.sql", "src/postgres/task-budget.mjs", "scripts/lib/verify-task-budget.mjs"] : []),
    ...(["worker", "dispatch", "inbox"].includes(suite) ? ["src/postgres/worker.mjs", "src/postgres/recovery-cursor.mjs", "scripts/lib/verify-worker.mjs", "scripts/isolated-worker-child.mjs"] : []),
    ...(["dispatch", "inbox"].includes(suite) ? ["src/postgres/synthetic-provider.mjs", "src/postgres/synthetic-dispatch.mjs", "src/postgres/synthetic-dispatch-v1.sql", "scripts/lib/verify-synthetic-dispatch.mjs"] : []),
    ...(suite === "inbox" ? ["src/postgres/receipt-inbox.mjs", "src/postgres/receipt-inbox-v1.sql", "scripts/lib/verify-receipt-inbox.mjs", "src/postgres/project-conflicts.mjs", "scripts/lib/verify-project-conflicts.mjs", "src/postgres/fact-application.mjs", "src/postgres/fact-application-v1.sql", "scripts/lib/verify-fact-application.mjs", "src/postgres/application-decisions.mjs", "scripts/lib/verify-application-decisions.mjs", "src/postgres/identity.mjs", "src/postgres/identity-v1.sql", "scripts/lib/verify-identity.mjs", "src/postgres/media-service.mjs", "src/postgres/media-v1.sql", "scripts/lib/verify-media-pilot.mjs", ...(options["--native"]==="yes"?["src/pilot-index.mjs","src/pilot-client.jsx","src/pilot-http.mjs","scripts/build.mjs","scripts/pilot-cli-probe.mjs","scripts/lib/verify-pilot-native.mjs","scripts/lib/verify-pilot-browser.mjs","scripts/lib/outbound-guard.mjs","scripts/lib/cli-preload.mjs"]:[])] : [])];
  if(suite==='native'||suite==='upgrade'){
    const walk=dir=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?walk(`${dir}/${entry.name}`):/\.(mjs|jsx|sql)$/.test(entry.name)?[`${dir}/${entry.name}`]:[]);
    sources.push(...walk('src'),'scripts/build.mjs','scripts/pilot-cli-probe.mjs','scripts/isolated-cli-bootstrap.mjs','scripts/lib/verify-pilot-native.mjs','scripts/lib/verify-pilot-browser.mjs','scripts/lib/outbound-guard.mjs','scripts/lib/cli-preload.mjs');
  }
  report.sources = Object.fromEntries(sources.map(file =>
    [file, createHash("sha256").update(fs.readFileSync(file)).digest("hex")]));
  if(suite==='inbox')for(const file of ['src/maintenance/service.mjs','src/maintenance/install.mjs','src/maintenance/schema-v1.sql','scripts/maintain-pilot.mjs','scripts/lib/verify-maintenance.mjs'])report.sources[file]=createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  if(suite==='inbox')for(const file of ['src/postgres/media-operation-receipts.mjs','scripts/lib/verify-operation-receipts.mjs'])report.sources[file]=createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  if(suite==='upgrade')for(const file of ['scripts/lib/verify-pilot-upgrade.mjs','scripts/pilot-upgrade-probe.mjs','scripts/package-pilot.mjs'])report.sources[file]=createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  fs.writeFileSync(path.join(reports, "postgres.json"), JSON.stringify(report, null, 2), { flag: "wx" });
  console.log(JSON.stringify({ passed: report.passed, checks: report.checks.length,
    serverVersion: report.serverVersion, stoppedOwnContainer: report.stoppedOwnContainer, report: path.join(reports, "postgres.json") }));
}
