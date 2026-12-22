import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PostgresAdoption } from "../../src/postgres/adoption.mjs";
import { PostgresProjectPolicy } from "../../src/postgres/project-policy.mjs";
import { PostgresCommandLedger } from "../../src/postgres/command-ledger.mjs";
const gate = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const reject = (promise, code) => assert.rejects(promise, error => error.outcome === "rolled_back" && error.cause?.code === code);
export async function verifyAdoptResolution({ admin, pool, policyPool, check, report }) {
  const adoptionActions = ["config.adopt", "config.read", "operation.read", "object.read", "object.write"], resolverActions = ["config.resolve", "config.read", "operation.read"];
  for (const [space, project] of [["S", "R"], ["S", "Q"], ["T", "R"]]) {
    const source = randomUUID();
    await admin.query("INSERT INTO media_core.projects(space_id,id) VALUES ($1,$2)", [space, project]);
    await admin.query("INSERT INTO media_core.project_policy_guards(space_id,project_id,revision) VALUES ($1,$2,1)", [space, project]);
    for (const subject of ["old-owner", "new-owner", "third-owner"])
      await admin.query("INSERT INTO media_core.project_grants VALUES ($1,$2,$3,$4)", [space, project, subject, adoptionActions]);
    for (const [subject, actions] of [["resolver", resolverActions], ["manager", ["policy.manage"]], ["read-only", ["config.read", "operation.read"]]])
      await admin.query("INSERT INTO media_core.project_grants VALUES ($1,$2,$3,$4)", [space, project, subject, actions]);
    await admin.query("INSERT INTO media_core.config_snapshots VALUES ($1,$2,$3,1,'template',1,$4::jsonb)", [space, project, source, JSON.stringify({ title: "resolution fixture", n: 0 })]);
    await admin.query("INSERT INTO media_core.project_configs VALUES ($1,$2,$3,1)", [space, project, source]);
  }
  const identities = new WeakMap(), worker = Object.freeze({});
  const person = subject => { const handle = Object.freeze({}); identities.set(handle, { spaceId: "S", subject, kind: "human", delegationId: null }); return handle; };
  const old = person("old-owner"), next = person("new-owner"), resolver = person("resolver"), manager = person("manager");
  const authenticate = handle => { const actor = identities.get(handle); if (!actor) throw new Error("untrusted handle"); return actor; };
  const policy = new PostgresProjectPolicy(policyPool, { authenticate });
  const members = new Map(["old-owner", "new-owner", "third-owner", "read-only"].map(subject => [subject, { spaceId: "S", subject, kind: "human", delegationId: null }]));
  members.set("wrong-space", { spaceId: "T", subject: "wrong-space", kind: "human" });
  const adapters = { authenticate, authorize: policy.authorize.bind(policy),
    authenticateWorker: handle => handle === worker ? { kind: "system", spaceId: "S", projectIds: ["R", "Q"] } : null,
    resolveAssignee: (_tx, { subject }) => members.get(subject) };
  const make = source => new PostgresAdoption(source, adapters), service = make(pool);
  const read = operation => ({ projectId: operation.scope.projectId, operationId: operation.operationId });
  const run = operation => ({ ...read(operation), expectedGeneration: operation.executionGeneration });
  const current = async () => (await admin.query(`SELECT c.*,s.template_version FROM media_core.project_configs c JOIN media_core.config_snapshots s
    ON (s.space_id,s.project_id,s.id)=(c.space_id,c.project_id,c.snapshot_id) WHERE c.space_id='S' AND c.project_id='R'`)).rows[0];
  const begin = async (commandId, handle = next) => {
    const config = await current(), version = config.template_version;
    return service.prepare(handle, { projectId: "R", commandId, sourceSnapshotId: config.snapshot_id, expectedRevision: config.revision,
      targetTemplateId: "template", targetTemplateVersion: version === 2 ? 3 : 2,
      mapping: version === 1 ? { label: "title", count: "n" } : version === 2 ? { caption: "label", count: "count" } : { label: "caption", count: "count" } });
  };
  const disposition = (operation, commandId, decision = "terminate", assigneeSubject = null) => ({ ...read(operation), commandId,
    expectedGeneration: operation.executionGeneration, decision, assigneeSubject, reason: "synthetic explicit disposition" });
  const set = async (subject, actions, commandId) => policy.setGrants(manager, { projectId: "R", subject, actions, commandId,
    expectedRevision: (await admin.query("SELECT revision FROM media_core.project_policy_guards WHERE space_id='S' AND project_id='R'")).rows[0].revision });
  const receipts = async operation => (await admin.query("SELECT count(*)::integer AS n FROM media_core.adopt_resolutions WHERE operation_id=$1", [operation.operationId])).rows[0].n;
  function wrapped(pausePrefix) {
    const connected = gate(), paused = gate(), release = gate();
    return { connected, paused, release, pool: { connect: async () => {
      const client = await pool.connect(); connected.resolve((await client.query("SELECT pg_backend_pid() AS pid")).rows[0].pid);
      return { query: async (sql, values) => { const result = await client.query(sql, values);
        if (pausePrefix && sql.startsWith(pausePrefix)) { paused.resolve(); await release.promise; } return result; }, release: destroy => client.release(destroy) };
    } } };
  }
  const lockObservations = [];
  async function blocked(waiter, blocker) {
    for (let i = 0; i < 200; i++) {
      if ((await admin.query("SELECT $2::integer=ANY(pg_blocking_pids($1::integer)) AS blocked", [waiter, blocker])).rows[0].blocked) {
        lockObservations.push({ waiter, blocker }); return;
      }
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.fail("expected test-backend lock relation not observed");
  }
  await check("adoption right and policy management do not imply disposition right", async () => {
    const operation = await begin("permission-disposition", old);
    await reject(service.resolve(old, disposition(operation, "old-self-resolve")), "access_denied");
    await reject(service.resolve(manager, disposition(operation, "manager-self-resolve")), "access_denied");
    await reject(service.resolve(resolver, { ...disposition(operation, "wrong-project"), projectId: "Q" }), "access_denied");
    await service.resolve(resolver, disposition(operation, "permission-cleanup"));
  });
  await check("revoked applicant can be terminated by authorized resolver; original binding and configuration stay intact", async () => {
    const operation = await begin("revoked-terminate", old), before = await current();
    await set("old-owner", [], "revoke-old-for-termination");
    await reject(service.run(worker, run(operation)), "access_denied");
    const request = disposition(operation, "terminate-revoked"), receipt = await service.resolve(resolver, request);
    assert.deepEqual(await service.resolve(resolver, request), receipt);
    await reject(service.resolve(resolver, { ...request, reason: "changed reason" }), "command_conflict");
    const result = await service.lookup(resolver, read(operation)); assert.equal(result.state, "notAccepted"); assert.equal(result.projectGate.state, "ready");
    assert.equal((await current()).snapshot_id, before.snapshot_id); assert.equal(await receipts(operation), 1);
    assert.equal((await admin.query("SELECT actor->>'subject' AS subject FROM media_core.adopt_operations WHERE operation_id=$1", [operation.operationId])).rows[0].subject, "old-owner");
    await set("old-owner", adoptionActions, "restore-old-after-termination");
  });
  await check("terminating local unknown does not create replacement; old completion cannot clear a new pending operation", async () => {
    let operation = await begin("unknown-terminate", old); operation = await service.markUnknown(worker, run(operation));
    await service.resolve(resolver, disposition(operation, "terminate-unknown"));
    const replacement = await begin("explicit-replacement");
    const late = await service.run(worker, run(operation)); assert.equal(late.state, "notAccepted"); assert.equal(late.projectGate.operationId, replacement.operationId);
    await service.resolve(resolver, disposition(replacement, "replacement-cleanup"));
  });
  await check("transfer keeps original input, advances generation and applies under current qualified assignee", async () => {
    let operation = await begin("revoked-transfer", old); operation = await service.markUnknown(worker, run(operation));
    await set("old-owner", [], "revoke-old-for-transfer");
    const request = disposition(operation, "transfer-to-new", "transfer", "new-owner"), receipt = await service.resolve(resolver, request);
    operation = await service.lookup(resolver, read(operation)); assert.equal(operation.state, "unknown"); assert.equal(operation.executionGeneration, 2); assert.equal(operation.executorSubject, "new-owner");
    await reject(service.run(worker, { ...run(operation), expectedGeneration: 1 }), "stale_execution");
    assert.equal((await service.run(worker, run(operation))).state, "succeeded");
    assert.deepEqual(await service.resolve(resolver, request), receipt);
    assert.equal((await admin.query("SELECT actor->>'subject' AS subject FROM media_core.adopt_operations WHERE operation_id=$1", [operation.operationId])).rows[0].subject, "old-owner");
  });
  await check("unknown, wrong-space, inactive, unchanged or unqualified assignees cannot receive execution", async () => {
    const operation = await begin("invalid-assignees"); members.set("inactive", null);
    for (const subject of ["missing", "inactive", "wrong-space"])
      await reject(service.resolve(resolver, disposition(operation, `target-${subject}`, "transfer", subject)), "assignee_unavailable");
    await reject(service.resolve(resolver, disposition(operation, "target-read-only", "transfer", "read-only")), "access_denied");
    await reject(service.resolve(resolver, disposition(operation, "target-unchanged", "transfer", "new-owner")), "invalid_input");
    assert.equal((await service.lookup(resolver, read(operation))).executionGeneration, 1); assert.equal(await receipts(operation), 0);
    const withoutLookup = new PostgresAdoption(pool, { ...adapters, resolveAssignee: undefined });
    await reject(withoutLookup.resolve(resolver, disposition(operation, "target-no-directory", "transfer", "third-owner")), "assignee_unavailable");
    await service.resolve(resolver, disposition(operation, "invalid-targets-cleanup"));
  });
  await check("failed resolution audit rolls assignment, generation, termination and command claim back", async () => {
    const operation = await begin("resolution-rollback");
    const faultPool = { connect: async () => { const client = await pool.connect(); return {
      query: (sql, values) => { if (sql.startsWith("INSERT INTO media_core.adopt_resolutions")) throw new Error("synthetic resolution audit failure"); return client.query(sql, values); },
      release: destroy => client.release(destroy) }; } };
    for (const decision of ["transfer", "terminate"]) {
      await assert.rejects(make(faultPool).resolve(resolver, disposition(operation, `failed-${decision}`, decision, decision === "transfer" ? "third-owner" : null)), { outcome: "rolled_back" });
      const result = await service.lookup(resolver, read(operation)); assert.equal(result.state, "processing"); assert.equal(result.executionGeneration, 1); assert.equal(result.executorSubject, "new-owner");
    }
    assert.equal(await receipts(operation), 0);
    await service.resolve(resolver, disposition(operation, "rollback-cleanup"));
  });
  await check("lost disposition COMMIT response resolves original receipt without transferring twice", async () => {
    const operation = await begin("resolution-lost-ack"); let commits = 0;
    const faultPool = { connect: async () => { const client = await pool.connect(); return {
      query: async (sql, values) => { const result = await client.query(sql, values); if (sql === "COMMIT") { commits++; throw new Error("synthetic resolution acknowledgement loss"); } return result; },
      release: destroy => client.release(destroy) }; } };
    await assert.rejects(make(faultPool).resolve(resolver, disposition(operation, "lost-transfer", "transfer", "third-owner")), { outcome: "unknown" });
    const receipt = await service.lookupResolution(resolver, { projectId: "R", commandId: "lost-transfer" }); assert.equal(receipt.resultGeneration, 2);
    const latest = await service.lookup(resolver, read(operation)); assert.equal(latest.executionGeneration, 2); assert.equal(await receipts(operation), 1); assert.equal(commits, 1);
    await reject(service.run(worker, run(operation)), "stale_execution"); await service.run(worker, run(latest));
  });
  await check("termination locks first: queued execution observes notAccepted and cannot change configuration", async () => {
    const operation = await begin("terminate-first"), before = await current(), disposer = wrapped("INSERT INTO media_core.adopt_resolutions"), executor = wrapped();
    const terminate = make(disposer.pool).resolve(resolver, disposition(operation, "terminate-first-action"));
    await disposer.paused.promise; const execute = make(executor.pool).run(worker, run(operation));
    try { await blocked(await executor.connected.promise, await disposer.connected.promise); } finally { disposer.release.resolve(); }
    await terminate; assert.equal((await execute).state, "notAccepted"); assert.equal((await current()).revision, before.revision);
  });
  await check("execution locks first: terminal success cannot be rewritten by queued termination", async () => {
    const operation = await begin("execute-first"), executor = wrapped("INSERT INTO media_core.adopt_events VALUES ($1,$2,$3,'succeeded')"), disposer = wrapped();
    const execute = make(executor.pool).run(worker, run(operation)); await executor.paused.promise;
    const terminate = make(disposer.pool).resolve(resolver, disposition(operation, "too-late-termination"));
    const rejected = reject(terminate, "adopt_terminal");
    try { await blocked(await disposer.connected.promise, await executor.connected.promise); } finally { executor.release.resolve(); }
    assert.equal((await execute).state, "succeeded"); await rejected; assert.equal(await receipts(operation), 0);
  });
  await check("transfer commits before waiting execution: stale generation checked again after lock wait", async () => {
    const operation = await begin("transfer-first"), before = await current(), disposer = wrapped("INSERT INTO media_core.adopt_resolutions"), executor = wrapped();
    const transfer = make(disposer.pool).resolve(resolver, disposition(operation, "transfer-first-action", "transfer", "third-owner"));
    await disposer.paused.promise; const execute = make(executor.pool).run(worker, run(operation)); const rejected = reject(execute, "stale_execution");
    try { await blocked(await executor.connected.promise, await disposer.connected.promise); } finally { disposer.release.resolve(); }
    await transfer; await rejected; assert.equal((await current()).revision, before.revision);
    const latest = await service.lookup(resolver, read(operation)); await service.run(worker, run(latest));
  });
  await check("two dispositions with same generation accept only one and do not overwrite each other", async () => {
    const operation = await begin("two-dispositions"); let arrived = 0, open; const both = new Promise(resolve => { open = resolve; }), pids = new Set();
    const concurrentPool = { connect: async () => { const client = await pool.connect(); pids.add((await client.query("SELECT pg_backend_pid() AS pid")).rows[0].pid); if (++arrived === 2) open(); await both; return client; } };
    const results = await Promise.allSettled([make(concurrentPool).resolve(resolver, disposition(operation, "competing-stop")),
      make(concurrentPool).resolve(resolver, disposition(operation, "competing-transfer", "transfer", "third-owner"))]);
    assert.equal(pids.size, 2); assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    assert.ok(["adopt_terminal", "stale_execution"].includes(results.find(result => result.status === "rejected").reason.cause.code));
    assert.equal(await receipts(operation), 1);
    const latest = await service.lookup(resolver, read(operation)); if (latest.state === "processing") await service.resolve(resolver, disposition(latest, "competing-cleanup"));
    report.resolutionConcurrentBackendCount = pids.size;
  });
  await check("resolution shares business command namespace and current privilege controls old receipt reads", async () => {
    const operation = await begin("resolution-namespace");
    await reject(service.resolve(resolver, disposition(operation, operation.commandId)), "command_conflict");
    const request = disposition(operation, "shared-resolution-key"); await service.resolve(resolver, request);
    await reject(new PostgresCommandLedger(pool, adapters).saveObjectVersion(next,
      { projectId: "R", commandId: request.commandId, objectId: "resolution-collision", expectedRevision: 0, payload: {} }), "command_conflict");
    await set("resolver", ["config.read", "operation.read"], "revoke-resolver");
    await reject(service.lookupResolution(resolver, { projectId: "R", commandId: request.commandId }), "access_denied");
    await set("resolver", resolverActions, "restore-resolver");
    const missing = await service.lookupResolution(resolver, { projectId: "Q", commandId: request.commandId }); assert.equal(missing.businessState, "not_found"); assert.equal(missing.mayResubmit, false);
  });
  await check("resolution history and execution scope are immutable; missing schema fails closed", async () => {
    await assert.rejects(pool.query("DELETE FROM media_core.adopt_resolutions"), { code: "42501" });
    await assert.rejects(admin.query("UPDATE media_core.adopt_resolutions SET reason='overwrite'"), { code: "55000" });
    await assert.rejects(admin.query("UPDATE media_core.adopt_execution SET project_id='Q',generation=generation+1 WHERE project_id='R'"), { code: "55000" });
    await admin.query("DELETE FROM media_core.adopt_resolution_meta");
    try { await reject(service.lookupResolution(resolver, { projectId: "R", commandId: "shared-resolution-key" }), "schema_incompatible"); }
    finally { await admin.query("INSERT INTO media_core.adopt_resolution_meta VALUES(1)"); }
  });
  report.resolutionLockObservations = lockObservations;
  report.resolutionBoundary = "local atomic ADOPT only; synthetic member directory and worker handles; no external cancellation or scheduler lease";
}
