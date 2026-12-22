import assert from "node:assert/strict";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { decodeRecoveryCursor, encodeRecoveryCursor } from "../../src/postgres/recovery-cursor.mjs";
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { PostgresWorker } from "../../src/postgres/worker.mjs";
import { PostgresTaskBudget } from "../../src/postgres/task-budget.mjs";
import { PostgresCommandLedger } from "../../src/postgres/command-ledger.mjs";
import { PostgresProjectPolicy } from "../../src/postgres/project-policy.mjs";
const reject = (promise, code) => assert.rejects(promise, error => error.outcome === "rolled_back" && error.cause?.code === code);
export async function verifyWorker({ admin, pool, policyPool, check, report, connection, pgModule }) {
  await admin.query(`GRANT SELECT ON media_core.worker_attempts,media_core.worker_commands,media_core.worker_events,media_core.worker_local_results TO media_fixture_runtime;
    GRANT SELECT,INSERT ON media_core.worker_reconciliation_requests TO media_fixture_runtime;
    GRANT INSERT ON media_core.worker_attempts,media_core.worker_commands,media_core.worker_events,media_core.worker_local_results TO media_fixture_runtime;
    GRANT UPDATE(state,generation,lease_worker_id,lease_token,lease_until) ON media_core.worker_steps TO media_fixture_runtime;
    GRANT UPDATE(lock_token) ON media_core.external_intents TO media_fixture_runtime;
    INSERT INTO media_core.budget_windows(space_id,active_period) VALUES ('worker-fixture','2026-12');
    INSERT INTO media_core.month_budgets VALUES ('worker-fixture','2026-12','CNY',10000,0);
    INSERT INTO media_core.synthetic_capabilities VALUES ('worker-fixture','local',1,'fixture','fixture','local-preflight','CNY','price-1',10,'synthetic',false)`);
  const humanIds = new WeakMap(), workerIds = new WeakMap();
  const operator = Object.freeze({}), manager = Object.freeze({});
  humanIds.set(operator, { spaceId: "worker-fixture", subject: "operator", kind: "human", delegationId: null });
  humanIds.set(manager, { spaceId: "worker-fixture", subject: "manager", kind: "human", delegationId: null });
  const actions = ["object.read", "object.write", "operation.read", "task.create", "task.read", "budget.reserve", "task.execute"];
  for (const project of ["P", "Q"]) {
    await admin.query("INSERT INTO media_core.projects(space_id,id) VALUES ('worker-fixture',$1)", [project]);
    await admin.query("INSERT INTO media_core.project_policy_guards(space_id,project_id,revision) VALUES ('worker-fixture',$1,1)", [project]);
    await admin.query("INSERT INTO media_core.project_grants VALUES ('worker-fixture',$1,'operator',$2),('worker-fixture',$1,'manager',ARRAY['policy.manage'])", [project, actions]);
    await admin.query("INSERT INTO media_core.project_budgets VALUES ('worker-fixture',$1,'2026-12','CNY',10000,0)", [project]);
  }
  const authenticate = handle => { const identity = humanIds.get(handle); if (!identity) throw new Error("untrusted handle"); return identity; };
  const policy = new PostgresProjectPolicy(policyPool, { authenticate }), adapters = { authenticate, authorize: policy.authorize.bind(policy) };
  const budget = new PostgresTaskBudget(pool, adapters), ledger = new PostgresCommandLedger(pool, adapters);
  const handle = (workerId, spaceId = "worker-fixture", projectIds = ["P", "Q"]) => {
    const token = Object.freeze({}); workerIds.set(token, { kind: "system", workerId, spaceId, projectIds }); return token;
  };
  const a = handle("worker-a"), b = handle("worker-b"), foreign = handle("worker-a", "other-space"), wrongProject = handle("worker-a", "worker-fixture", ["Q"]);
  const cursorKey = randomBytes(32), workerAdapters = { authenticateWorker: token => workerIds.get(token), authorize: policy.authorize.bind(policy), cursorKey };
  const make = source => new PostgresWorker(source, workerAdapters), service = make(pool);
  async function step(name, projectId = "P") {
    await ledger.saveObjectVersion(operator, { projectId, commandId: `source-${name}`, objectId: `source-${name}`, expectedRevision: 0, payload: { synthetic: name } });
    const task = await budget.createTask(operator, { projectId, commandId: `task-${name}`, businessKey: name, sourceObjectId: `source-${name}`, sourceRevision: 1,
      capabilityId: "local", capabilityVersion: 1, priceVersion: "price-1" });
    await admin.query("INSERT INTO media_core.task_budgets VALUES ('worker-fixture',$1,$2,'2026-12','CNY',100,0)", [projectId, task.taskId]);
    const intent = await budget.reserveIntent(operator, { projectId, commandId: `reserve-${name}`, taskId: task.taskId });
    const row = (await admin.query("SELECT step_id FROM media_core.worker_steps WHERE operation_id=$1", [intent.operationId])).rows[0];
    return { projectId, stepId: row.step_id, operationId: intent.operationId };
  }
  const locate = target => ({ projectId: target.projectId, stepId: target.stepId });
  const claim = (target, leaseSeconds = 10) => ({ ...locate(target), commandId: randomUUID(), leaseSeconds });
  const lease = receipt => ({ projectId: receipt.scope.projectId, stepId: receipt.stepId, commandId: randomUUID(), generation: receipt.generation, leaseToken: receipt.leaseToken });
  const recover = (target, generation) => ({ ...locate(target), commandId: randomUUID(), expectedGeneration: generation });
  async function count(table, target) { return (await admin.query(`SELECT count(*)::integer AS n FROM media_core.${table} WHERE step_id=$1`, [target.stepId])).rows[0].n; }
  async function expire(target) {
    for (let i = 0; i < 160; i++) {
      if ((await admin.query("SELECT lease_until<=clock_timestamp() AS expired FROM media_core.worker_steps WHERE step_id=$1", [target.stepId])).rows[0].expired) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail("database lease did not expire within fixture bound");
  }
  function concurrentPool() {
    let arrived = 0, open; const both = new Promise(resolve => { open = resolve; }), pids = new Set();
    return { pids, pool: { connect: async () => { const client = await pool.connect(); pids.add((await client.query("SELECT pg_backend_pid() AS pid")).rows[0].pid); if (++arrived === 2) open(); await both; return client; } } };
  }
  const children = [];
  async function child(verb, request) {
    const processHandle = fork(fileURLToPath(new URL("../isolated-worker-child.mjs", import.meta.url)), [], { windowsHide: true, stdio: ["ignore", "ignore", "ignore", "ipc"] });
    const result = await new Promise((resolve, rejectPromise) => {
      let response;
      const timer = setTimeout(() => { processHandle.kill(); rejectPromise(new Error("own worker child timed out")); }, 15000);
      processHandle.on("message", message => { response = message; });
      processHandle.on("error", error => { clearTimeout(timer); rejectPromise(error); });
      processHandle.on("exit", code => { clearTimeout(timer); if (code !== 0 || !response?.passed) rejectPromise(new Error(`worker child failed: ${response?.code ?? code}`)); else resolve(response); });
      processHandle.send({ kind: "isolated-worker-fixture", pgModule, connection, spaceId: "worker-fixture", workerId: "worker-child", cursorKey: cursorKey.toString("hex"), verb, request });
    });
    assert.notEqual(result.pid, process.pid); children.push({ pid: result.pid, verb, state: result.result.state, generation: result.result.generation, pageSize: result.result.entries?.length, exitCode: 0 });
    return result.result;
  }
  await check("intent registration atomically creates a ready fixed local step; human/forged/wrong-scope handles rejected", async () => {
    const target = await step("scope"), ready = await service.inspect(a, locate(target)); assert.equal(ready.state, "ready"); assert.equal(ready.generation, 0); assert.equal(ready.dispatchAllowed, false);
    for (const invalid of [operator, {}, foreign, wrongProject]) await assert.rejects(service.claim(invalid, claim(target)), error => error.code === "access_denied" || error.cause?.code === "access_denied");
    assert.equal(await count("worker_attempts", target), 0);
  });
  await check("two independent backends compete for one step: one lease, attempt and claim command", async () => {
    const target = await step("race"), concurrency = concurrentPool();
    const results = await Promise.allSettled([make(concurrency.pool).claim(a, claim(target)), make(concurrency.pool).claim(b, claim(target))]);
    assert.equal(concurrency.pids.size, 2); assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    assert.equal(results.find(result => result.status === "rejected").reason.cause.code, "step_not_ready");
    assert.equal(await count("worker_attempts", target), 1); assert.equal(await count("worker_commands", target), 1); report.workerClaimBackendCount = concurrency.pids.size;
  });
  await check("claim replay cannot mint a new attempt, transfer ownership or silently extend lease", async () => {
    const target = await step("claim-replay"), input = claim(target), first = await service.claim(a, input), replay = await service.claim(a, input);
    assert.equal(replay.attemptId, first.attemptId); assert.equal(replay.leaseUntil, first.leaseUntil); assert.equal(replay.generation, 1);
    await reject(service.claim(b, input), "command_conflict"); assert.equal(await count("worker_attempts", target), 1);
  });
  await check("renewal is owner/token bounded and idempotent; recovery never resets a live lease", async () => {
    const target = await step("renew"), first = await service.claim(a, claim(target)), renewal = { ...lease(first), leaseSeconds: 20 };
    await reject(service.renew(b, renewal), "lease_lost");
    await reject(service.renew(a, { ...renewal, leaseToken: randomUUID(), commandId: randomUUID() }), "lease_lost");
    const result = await service.renew(a, renewal), replay = await service.renew(a, renewal); assert.equal(result.leaseUntil, replay.leaseUntil);
    const unchanged = await service.recover(b, recover(target, 1)); assert.equal(unchanged.state, "leased"); assert.equal(unchanged.leaseWorkerId, "worker-a"); assert.equal(unchanged.leaseUntil, result.leaseUntil);
    assert.equal(await count("worker_attempts", target), 1);
  });
  await check("expired renew/complete rejected; explicit local recovery and new generation fence old writes", async () => {
    const target = await step("expiry"), originalRequest = claim(target, 1), first = await service.claim(a, originalRequest); await expire(target);
    await reject(service.renew(a, { ...lease(first), leaseSeconds: 5 }), "lease_lost"); await reject(service.completeLocal(a, { ...lease(first), value: "old" }), "lease_lost");
    assert.equal((await service.recover(b, recover(target, 1))).state, "ready");
    const second = await service.claim(b, claim(target)); assert.equal(second.generation, 2);
    await reject(service.completeLocal(a, { ...lease(first), value: "stale" }), "lease_lost");
    const cached = await service.claim(a, originalRequest); assert.equal(cached.generation, 1); assert.equal(cached.currentGeneration, 2); assert.equal(cached.leaseActive, false);
    await reject(service.recover(a, recover(target, 1)), "stale_generation");
    await service.completeLocal(b, { ...lease(second), value: "synthetic-local-result" }); assert.equal(await count("worker_attempts", target), 2); assert.equal(await count("worker_local_results", target), 1);
    assert.equal((await admin.query("SELECT phase,dispatch_allowed FROM media_core.external_intents WHERE operation_id=$1", [target.operationId])).rows[0].phase, "intentRecorded");
  });
  await check("unknown intent cannot be claimed or requeued and budget occupancy remains", async () => {
    const target = await step("unknown-before");
    await admin.query("UPDATE media_core.external_intents SET phase='unknown' WHERE operation_id=$1", [target.operationId]);
    await reject(service.claim(a, claim(target)), "needs_reconciliation");
    const result = await service.recover(b, recover(target, 0)); assert.equal(result.state, "reconcile"); assert.equal(result.requiresReconciliation, true);
    await reject(service.claim(a, claim(target)), "needs_reconciliation"); assert.equal(await count("worker_attempts", target), 0);
    assert.equal((await admin.query("SELECT amount_minor FROM media_core.budget_reservations WHERE operation_id=$1", [target.operationId])).rows[0].amount_minor, "10");
  });
  await check("late unknown fact stops current local lease and cached claim reflects reconciliation", async () => {
    const target = await step("unknown-during"), input = claim(target), first = await service.claim(a, input);
    await admin.query("UPDATE media_core.external_intents SET phase='unknown' WHERE operation_id=$1", [target.operationId]);
    const cached = await service.claim(a, input); assert.equal(cached.requiresReconciliation, true); assert.equal(cached.leaseActive, false);
    await reject(service.completeLocal(a, { ...lease(first), value: "before-recovery" }), "needs_reconciliation");
    const state = await service.recover(b, recover(target, 1)); assert.equal(state.state, "reconcile");
    await reject(service.completeLocal(a, { ...lease(first), value: "late" }), "lease_lost"); assert.equal(await count("worker_local_results", target), 0);
  });
  await check("new Node processes preserve active lease on startup and recover only expired known local step", async () => {
    const active = await step("child-active"), held = await service.claim(a, claim(active, 30));
    const inspected = await child("inspect", locate(active)); assert.equal(inspected.generation, held.generation); assert.equal(inspected.leaseWorkerId, "worker-a");
    const preserved = await child("recover", recover(active, 1)); assert.equal(preserved.state, "leased"); assert.equal(preserved.leaseUntil, held.leaseUntil);
    const expired = await step("child-expired"); await service.claim(a, claim(expired, 1)); await expire(expired);
    assert.equal((await child("recover", recover(expired, 1))).state, "ready"); assert.equal(await count("worker_attempts", expired), 1);
  });
  await check("new worker process classifies unknown for reconciliation without creating attempts", async () => {
    const target = await step("child-unknown"); await admin.query("UPDATE media_core.external_intents SET phase='unknown' WHERE operation_id=$1", [target.operationId]);
    assert.equal((await child("recover", recover(target, 0))).state, "reconcile"); assert.equal(await count("worker_attempts", target), 0);
  });
  await check("claim COMMIT acknowledgement loss is recovered by same backend command without duplicate lease", async () => {
    const target = await step("claim-unknown"), input = claim(target); let commits = 0;
    const faultPool = { connect: async () => { const client = await pool.connect(); return { query: async (sql, values) => {
      const result = await client.query(sql, values); if (sql === "COMMIT") { commits++; throw new Error("synthetic claim acknowledgement loss"); } return result;
    }, release: destroy => client.release(destroy) }; } };
    await assert.rejects(make(faultPool).claim(a, input), { outcome: "unknown" });
    const original = await service.claim(a, input); assert.equal(original.generation, 1); assert.equal(original.leaseActive, true); assert.equal(await count("worker_attempts", target), 1); assert.equal(commits, 1);
  });
  await check("local completion and result/audit/command are atomic and idempotent", async () => {
    const target = await step("complete-atomic"), held = await service.claim(a, claim(target)), input = { ...lease(held), value: "synthetic" };
    const faultPool = { connect: async () => { const client = await pool.connect(); return { query: (sql, values) => {
      if (sql.startsWith("INSERT INTO media_core.worker_events")) throw new Error("synthetic local audit failure"); return client.query(sql, values);
    }, release: destroy => client.release(destroy) }; } };
    await assert.rejects(make(faultPool).completeLocal(a, input), { outcome: "rolled_back" }); assert.equal((await service.inspect(a, locate(target))).state, "leased"); assert.equal(await count("worker_local_results", target), 0);
    const first = await service.completeLocal(a, input), replay = await service.completeLocal(a, input); assert.equal(first.state, "localCompleted"); assert.equal(replay.currentState, "localCompleted"); assert.equal(await count("worker_local_results", target), 1);
    await reject(service.completeLocal(a, { ...input, value: "changed" }), "command_conflict");
    assert.equal((await service.recover(b, recover(target, 1))).state, "localCompleted");
  });
  await check("claim failure after attempt/event writes rolls the entire lease back", async () => {
    const target = await step("claim-rollback");
    const faultPool = { connect: async () => { const client = await pool.connect(); return { query: (sql, values) => {
      if (sql.startsWith("INSERT INTO media_core.worker_commands")) throw new Error("synthetic claim command failure"); return client.query(sql, values);
    }, release: destroy => client.release(destroy) }; } };
    await assert.rejects(make(faultPool).claim(a, claim(target)), { outcome: "rolled_back" });
    const state = await service.inspect(a, locate(target)); assert.equal(state.state, "ready"); assert.equal(state.generation, 0);
    assert.equal(await count("worker_attempts", target), 0); assert.equal(await count("worker_events", target), 0);
  });
  await check("local completion COMMIT response loss returns original result without another application", async () => {
    const target = await step("completion-unknown"), held = await service.claim(a, claim(target)), input = { ...lease(held), value: "one-local-result" }; let commits = 0;
    const faultPool = { connect: async () => { const client = await pool.connect(); return { query: async (sql, values) => {
      const result = await client.query(sql, values); if (sql === "COMMIT") { commits++; throw new Error("synthetic completion acknowledgement loss"); } return result;
    }, release: destroy => client.release(destroy) }; } };
    await assert.rejects(make(faultPool).completeLocal(a, input), { outcome: "unknown" });
    const original = await service.completeLocal(a, input); assert.equal(original.currentState, "localCompleted"); assert.equal(original.leaseActive, false);
    assert.equal(await count("worker_local_results", target), 1); assert.equal(commits, 1);
  });
  await check("different projects remain independent and original current execute grant gates worker operations", async () => {
    const p = await step("parallel-P"), q = await step("parallel-Q", "Q"), concurrency = concurrentPool();
    const results = await Promise.all([make(concurrency.pool).claim(a, claim(p)), make(concurrency.pool).claim(b, claim(q))]); assert.equal(results.length, 2); assert.equal(concurrency.pids.size, 2);
    const version = (await admin.query("SELECT revision FROM media_core.project_policy_guards WHERE space_id='worker-fixture' AND project_id='P'")).rows[0].revision;
    await policy.setGrants(manager, { projectId: "P", commandId: "revoke-task-execute", expectedRevision: version, subject: "operator", actions: actions.filter(action => action !== "task.execute") });
    await reject(service.renew(a, { ...lease(results[0]), leaseSeconds: 5 }), "access_denied");
    await reject(service.recover(a, recover(p, 1)), "access_denied");
    await service.completeLocal(b, { ...lease(results[1]), value: "Q-continues" });
    await policy.setGrants(manager, { projectId: "P", commandId: "restore-task-execute", expectedRevision: version + 1, subject: "operator", actions });
  });
  await check("attempt history/result and step scope cannot be overwritten; missing schema refuses execution", async () => {
    await assert.rejects(pool.query("UPDATE media_core.worker_attempts SET worker_id='other'"), { code: "42501" });
    await assert.rejects(admin.query("DELETE FROM media_core.worker_attempts"), { code: "55000" });
    await assert.rejects(admin.query("UPDATE media_core.worker_steps SET project_id='Q' WHERE project_id='P'"), { code: "55000" });
    const target = await step("missing-schema"); await admin.query("DELETE FROM media_core.worker_schema_meta");
    try { await reject(service.claim(a, claim(target)), "schema_incompatible"); } finally { await admin.query("INSERT INTO media_core.worker_schema_meta VALUES(1)"); }
  });
  const pageRequest = (cursor = null, limit = 2, projectId = "P") => ({ projectId, limit, cursor });
  const queueInput = (target, generation, reason = "synthetic original-operation review") => ({ ...locate(target), commandId: randomUUID(), expectedGeneration: generation, reason });
  const cursorError = promise => assert.rejects(promise, error => error.code === "invalid_cursor" || error.cause?.code === "invalid_cursor");
  async function snapshot() {
    const content = [];
    for (const table of ["worker_steps", "worker_attempts", "worker_commands", "worker_events", "worker_reconciliation_requests"])
      content.push([table, (await admin.query(`SELECT to_jsonb(t) AS row FROM media_core.${table} t WHERE space_id='worker-fixture'`)).rows.map(row => JSON.stringify(row.row)).sort()]);
    return createHash("sha256").update(JSON.stringify(content)).digest("hex");
  }
  let scanUnknown, liveCursor;
  await check("bounded recovery pages classify each original step without mutating leases, attempts or commands", async () => {
    const ready = await step("page-ready"), active = await step("page-active"), expired = await step("page-expired"), completed = await step("page-complete");
    scanUnknown = await step("page-unknown");
    await service.claim(a, claim(active, 30)); await service.claim(a, claim(expired, 1));
    const held = await service.claim(a, claim(completed)); await service.completeLocal(a, { ...lease(held), value: "page-local" });
    await admin.query("UPDATE media_core.external_intents SET phase='unknown' WHERE operation_id=$1", [scanUnknown.operationId]); await expire(expired);
    const before = await snapshot(), entries = []; let cursor = null, pages = 0;
    do {
      const page = await service.listRecovery(a, pageRequest(cursor)); assert.ok(page.entries.length<=2); entries.push(...page.entries);
      if (!liveCursor) liveCursor = page.nextCursor; cursor = page.nextCursor; assert.ok(++pages<100);
    } while (cursor);
    const expected = (await admin.query("SELECT step_id FROM media_core.worker_steps WHERE space_id='worker-fixture' AND project_id='P' ORDER BY step_id")).rows.map(row => row.step_id);
    assert.deepEqual(entries.map(row => row.stepId), expected); assert.equal(new Set(entries.map(row => row.stepId)).size, entries.length);
    const classes = new Map(entries.map(row => [row.stepId, row.classification]));
    assert.equal(classes.get(ready.stepId), "readyLocal"); assert.equal(classes.get(active.stepId), "activeLease"); assert.equal(classes.get(expired.stepId), "expiredLocalLease");
    assert.equal(classes.get(completed.stepId), "localCompleted"); assert.equal(classes.get(scanUnknown.stepId), "reconciliationRequired");
    assert.ok(entries.every(row => !Object.hasOwn(row, "leaseToken"))); assert.equal(await snapshot(), before); report.recoveryPages = pages;
  });
  await check("encrypted cursor binds space/project/view and rejects tamper, expiry, key loss and missing key", async () => {
    assert.ok(liveCursor);
    await cursorError(service.listRecovery(a, pageRequest((liveCursor[0]==='A'?'B':'A')+liveCursor.slice(1))));
    await cursorError(service.listRecovery(a, pageRequest(liveCursor, 2, "Q")));
    await cursorError(service.listRecovery(foreign, pageRequest(liveCursor)));
    await cursorError(service.listReconciliations(a, pageRequest(liveCursor)));
    await cursorError(new PostgresWorker(pool, { ...workerAdapters, cursorKey: randomBytes(32) }).listRecovery(a, pageRequest(liveCursor)));
    await assert.rejects(new PostgresWorker(pool, { ...workerAdapters, cursorKey: undefined }).listRecovery(a, pageRequest()), { code: "cursor_key_unavailable" });
    const expired = encodeRecoveryCursor(cursorKey, { ...decodeRecoveryCursor(cursorKey, liveCursor), expiresAt: "2000-01-01T00:00:00.000Z" });
    await cursorError(service.listRecovery(a, pageRequest(expired)));
  });
  await check("explicit reconciliation request deduplicates original generation and never changes step or budget", async () => {
    const input = queueInput(scanUnknown, 0), before = await service.inspect(a, locate(scanUnknown));
    const first = await service.requestReconciliation(a, input), replay = await service.requestReconciliation(a, input);
    assert.equal(replay.queueId, first.queueId); assert.equal(first.providerQueryAllowed, false); assert.equal(first.dispatchAllowed, false);
    await reject(service.requestReconciliation(a, { ...input, reason: "changed" }), "command_conflict");
    const other = await service.requestReconciliation(b, queueInput(scanUnknown, 0, "additional review request")); assert.equal(other.queueId, first.queueId); assert.equal(other.queueReason, input.reason);
    assert.equal(await count("worker_reconciliation_requests", scanUnknown), 1); assert.equal((await service.inspect(a, locate(scanUnknown))).state, before.state);
    assert.equal(await count("worker_attempts", scanUnknown), 0);
    await reject(service.claim(a, claim(scanUnknown)), "needs_reconciliation");
    assert.equal((await admin.query("SELECT amount_minor FROM media_core.budget_reservations WHERE operation_id=$1", [scanUnknown.operationId])).rows[0].amount_minor, "10");
  });
  await check("non-candidates, stale generation and cross-project requests cannot enter reconciliation queue", async () => {
    const target = await step("queue-invalid");
    await reject(service.requestReconciliation(a, queueInput(target, 0)), "not_reconciliation_candidate");
    await reject(service.requestReconciliation(a, queueInput(scanUnknown, 99)), "stale_generation");
    await reject(service.requestReconciliation(a, { ...queueInput(scanUnknown, 0), projectId: "Q" }), "access_denied");
    assert.equal(await count("worker_reconciliation_requests", target), 0);
  });
  await check("concurrent reconciliation requests create one queue item without an execution attempt", async () => {
    const target = await step("queue-race"); await admin.query("UPDATE media_core.external_intents SET phase='unknown' WHERE operation_id=$1", [target.operationId]);
    const concurrency = concurrentPool();
    const results = await Promise.all([make(concurrency.pool).requestReconciliation(a, queueInput(target, 0)), make(concurrency.pool).requestReconciliation(b, queueInput(target, 0))]);
    assert.equal(results[0].queueId, results[1].queueId); assert.equal(concurrency.pids.size, 2);
    assert.equal(await count("worker_reconciliation_requests", target), 1); assert.equal(await count("worker_attempts", target), 0);
  });
  await check("reconciliation command failure rolls back queue insertion; lost COMMIT response finds same queue", async () => {
    const target = await step("queue-fault"); await admin.query("UPDATE media_core.external_intents SET phase='unknown' WHERE operation_id=$1", [target.operationId]);
    const input = queueInput(target, 0);
    const failurePool = { connect: async () => { const client = await pool.connect(); return { query: (sql, values) => {
      if (sql.startsWith("INSERT INTO media_core.worker_commands")) throw new Error("synthetic queue command failure"); return client.query(sql, values);
    }, release: destroy => client.release(destroy) }; } };
    await assert.rejects(make(failurePool).requestReconciliation(a, input), { outcome: "rolled_back" }); assert.equal(await count("worker_reconciliation_requests", target), 0);
    const lostPool = { connect: async () => { const client = await pool.connect(); return { query: async (sql, values) => {
      const result = await client.query(sql, values); if (sql === "COMMIT") throw new Error("synthetic queue acknowledgement loss"); return result;
    }, release: destroy => client.release(destroy) }; } };
    await assert.rejects(make(lostPool).requestReconciliation(a, input), { outcome: "unknown" });
    const found = await service.requestReconciliation(a, input); assert.ok(found.queueId); assert.equal(await count("worker_reconciliation_requests", target), 1);
  });
  await check("queue listing is bounded/read-only and a fresh Node process sees durable pending requests", async () => {
    const before = await snapshot(), entries = []; let cursor = null;
    do { const page = await service.listReconciliations(a, pageRequest(cursor, 1)); entries.push(...page.entries); cursor = page.nextCursor; assert.ok(entries.length<50); } while (cursor);
    assert.equal(entries.length, 3); assert.ok(entries.every(row => row.reconciliation.state==='pending' && row.reconciliation.providerQueryAllowed===false));
    const page = await child("listReconciliations", pageRequest(null, 2)); assert.equal(page.entries.length, 2);
    assert.equal(await snapshot(), before);
  });
  await check("list/queue authorization is current and request history remains immutable", async () => {
    const version = (await admin.query("SELECT revision FROM media_core.project_policy_guards WHERE space_id='worker-fixture' AND project_id='P'")).rows[0].revision;
    await policy.setGrants(manager, { projectId: "P", commandId: "revoke-recovery-list", expectedRevision: version, subject: "operator", actions: actions.filter(action => action!=='task.execute') });
    assert.equal((await service.listRecovery(a, pageRequest(null, 50))).entries.length, 0);
    assert.equal((await service.listReconciliations(a, pageRequest(null, 50))).entries.length, 0);
    await reject(service.requestReconciliation(a, queueInput(scanUnknown, 0)), "access_denied");
    await policy.setGrants(manager, { projectId: "P", commandId: "restore-recovery-list", expectedRevision: version+1, subject: "operator", actions });
    await assert.rejects(pool.query("DELETE FROM media_core.worker_reconciliation_requests"), { code: "42501" });
    await assert.rejects(admin.query("UPDATE media_core.worker_reconciliation_requests SET state='pending'"), { code: "55000" });
  });
  report.workerChildren = children;
  report.workerBoundary = "explicit single local synthetic preflight only; no daemon, provider submission, external-result application, durable provider query or production identity";
}
