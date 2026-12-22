import assert from "node:assert/strict";
import fs from "node:fs";
import { PostgresTaskBudget } from "../../src/postgres/task-budget.mjs";
import { PostgresCommandLedger } from "../../src/postgres/command-ledger.mjs";
import { PostgresProjectPolicy } from "../../src/postgres/project-policy.mjs";
const reject = (promise, code) => assert.rejects(promise, error => error.outcome === "rolled_back" && error.cause?.code === code);
export async function verifyTaskBudget({ admin, pool, policyPool, check, report }) {
  await admin.query(`BEGIN; ${fs.readFileSync(new URL("../../src/postgres/budget-v1.sql", import.meta.url), "utf8")}
    ${fs.readFileSync(new URL("../../src/postgres/worker-v1.sql", import.meta.url), "utf8")} COMMIT;`);
  await admin.query(`GRANT SELECT ON media_core.budget_schema_meta,media_core.synthetic_capabilities,media_core.business_tasks,media_core.budget_windows,
    media_core.month_budgets,media_core.project_budgets,media_core.task_budgets,media_core.external_intents,media_core.budget_reservations,media_core.intent_pending,media_core.budget_audit TO media_fixture_runtime;
    GRANT INSERT ON media_core.business_tasks,media_core.external_intents,media_core.budget_reservations,media_core.intent_pending,media_core.budget_audit TO media_fixture_runtime;
    GRANT SELECT ON media_core.worker_schema_meta,media_core.worker_steps TO media_fixture_runtime;
    GRANT INSERT ON media_core.worker_steps TO media_fixture_runtime;
    GRANT UPDATE(reserved) ON media_core.month_budgets,media_core.project_budgets,media_core.task_budgets TO media_fixture_runtime;
    GRANT UPDATE(lock_token) ON media_core.budget_windows TO media_fixture_runtime`);
  const identities = new WeakMap(), all = ["object.read", "object.write", "operation.read", "task.create", "task.read", "budget.reserve"];
  const person = (spaceId, subject) => { const handle = Object.freeze({}); identities.set(handle, { spaceId, subject, kind: "human", delegationId: null }); return handle; };
  const authenticate = handle => { const actor = identities.get(handle); if (!actor) throw new Error("untrusted handle"); return actor; };
  const policy = new PostgresProjectPolicy(policyPool, { authenticate }), adapters = { authenticate, authorize: policy.authorize.bind(policy) };
  const make = source => new PostgresTaskBudget(source, adapters), service = make(pool), ledger = new PostgresCommandLedger(pool, adapters);
  async function context(name, options = {}) {
    const space = `budget-${name}`, operator = person(space, "operator"), colleague = person(space, "colleague"), reader = person(space, "reader"), manager = person(space, "manager");
    const ceiling = options.month ?? "1000", amount = options.amount ?? "70";
    if (!options.noWindow) await admin.query("INSERT INTO media_core.budget_windows(space_id,active_period) VALUES ($1,'2026-12')", [space]);
    await admin.query("INSERT INTO media_core.synthetic_capabilities VALUES ($1,'cap',1,'fixture-provider','fixture-account','fixture-submit','CNY','price-1',$2::bigint,'synthetic',false)", [space, amount]);
    if (!options.noMonth) await admin.query("INSERT INTO media_core.month_budgets VALUES ($1,'2026-12','CNY',$2::bigint,0)", [space, ceiling]);
    for (const project of ["P", "Q"]) {
      await admin.query("INSERT INTO media_core.projects(space_id,id) VALUES ($1,$2)", [space, project]);
      await admin.query("INSERT INTO media_core.project_policy_guards(space_id,project_id,revision) VALUES ($1,$2,1)", [space, project]);
      for (const [subject, actions] of [["operator", all], ["colleague", all], ["reader", ["object.read", "operation.read", "task.read"]], ["manager", ["policy.manage"]]])
        await admin.query("INSERT INTO media_core.project_grants VALUES ($1,$2,$3,$4)", [space, project, subject, actions]);
      await ledger.saveObjectVersion(operator, { projectId: project, commandId: "initial-source", objectId: "source", expectedRevision: 0, payload: { synthetic: true } });
      if (!options.noMonth && !options.noProject) await admin.query("INSERT INTO media_core.project_budgets VALUES ($1,$2,'2026-12','CNY',$3::bigint,0)", [space, project, options.project ?? "1000"]);
    }
    return { space, operator, colleague, reader, manager, amount };
  }
  const taskInput = (key, projectId = "P", capabilityId = "cap") => ({ projectId, commandId: `create-${key}`, businessKey: key, sourceObjectId: "source", sourceRevision: 1,
    capabilityId, capabilityVersion: 1, priceVersion: "price-1" });
  async function task(ctx, key, { project = "P", ceiling = "1000", fund = true, capability = "cap", currency = "CNY" } = {}) {
    const sourceId = `basis-${key}`;
    await ledger.saveObjectVersion(ctx.operator, { projectId: project, commandId: `source-${key}`, objectId: sourceId, expectedRevision: 0, payload: { syntheticUnit: key } });
    const result = await service.createTask(ctx.operator, { ...taskInput(key, project, capability), sourceObjectId: sourceId });
    if (fund) await admin.query("INSERT INTO media_core.task_budgets VALUES ($1,$2,$3,'2026-12',$4,$5::bigint,0)", [ctx.space, project, result.taskId, currency, ceiling]);
    return result;
  }
  const request = (task, commandId) => ({ projectId: task.scope.projectId, taskId: task.taskId, commandId });
  async function counts(ctx) {
    const result = {};
    for (const table of ["external_intents", "budget_reservations", "intent_pending", "budget_audit"])
      result[table] = (await admin.query(`SELECT count(*)::integer AS n FROM media_core.${table} WHERE space_id=$1`, [ctx.space])).rows[0].n;
    return result;
  }
  const month = async ctx => (await admin.query("SELECT reserved FROM media_core.month_budgets WHERE space_id=$1 AND period='2026-12' AND currency='CNY'", [ctx.space])).rows[0]?.reserved;
  function concurrentPool() {
    let arrived = 0, open; const both = new Promise(resolve => { open = resolve; }), pids = new Set();
    return { pids, pool: { connect: async () => { const client = await pool.connect(); pids.add((await client.query("SELECT pg_backend_pid() AS pid")).rows[0].pid);
      if (++arrived === 2) open(); await both; return client; } } };
  }
  await check("tasks bind immutable source/capability/price, replay safely and reject business-key bypass", async () => {
    const ctx = await context("task"), input = taskInput("fixed"), first = await service.createTask(ctx.operator, input);
    assert.deepEqual(await service.createTask(ctx.operator, input), first);
    await reject(service.createTask(ctx.operator, { ...input, businessKey: "changed" }), "command_conflict");
    await reject(service.createTask(ctx.operator, { ...input, commandId: "new-task-key" }), "business_task_exists");
    await reject(service.createTask(ctx.operator, { ...input, commandId: "fresh-key-same-input", businessKey: "fresh-key-same-input" }), "business_task_exists");
    await reject(service.createTask(ctx.operator, { ...taskInput("wrong-price"), priceVersion: "other-price" }), "capability_unavailable");
    await reject(service.createTask(ctx.operator, { ...taskInput("missing-source"), sourceRevision: 99 }), "source_unavailable");
    await ledger.saveObjectVersion(ctx.operator, { projectId: "P", commandId: "source-v2", objectId: "source", expectedRevision: 1, payload: { changed: true } });
    assert.equal((await service.lookupTask(ctx.operator, { projectId: "P", taskId: first.taskId })).sourceRef.revision, 1);
  });
  await check("reservation commits all three counters, original intent, paired reservation, pending and audit once", async () => {
    const ctx = await context("once"), originalTask = await task(ctx, "once"), input = request(originalTask, "reserve-once");
    const first = await service.reserveIntent(ctx.operator, input); assert.deepEqual(await service.reserveIntent(ctx.operator, input), first);
    assert.equal(first.reservation.amountMinor, "70"); assert.equal(first.dispatchAllowed, false); assert.equal(await month(ctx), "70");
    for (const table of ["project_budgets", "task_budgets"]) assert.equal((await admin.query(`SELECT reserved FROM media_core.${table} WHERE space_id=$1 AND project_id='P'`, [ctx.space])).rows[0].reserved, "70");
    assert.deepEqual(await counts(ctx), { external_intents: 1, budget_reservations: 1, intent_pending: 1, budget_audit: 1 });
    await reject(service.reserveIntent(ctx.colleague, input), "command_conflict");
    await reject(service.reserveIntent(ctx.operator, request(originalTask, "new-key-same-step")), "intent_exists");
  });
  await check("task registration COMMIT response loss is queried by original command without creating another task", async () => {
    const ctx = await context("task-unknown"), input = taskInput("unknown-task"); let commits = 0;
    const faultPool = { connect: async () => { const client = await pool.connect(); return {
      query: async (sql, values) => { const result = await client.query(sql, values); if (sql === "COMMIT") { commits++; throw new Error("synthetic task acknowledgement loss"); } return result; }, release: destroy => client.release(destroy) }; } };
    await assert.rejects(make(faultPool).createTask(ctx.operator, input), { outcome: "unknown" });
    const result = await service.lookupTaskCommand(ctx.operator, { projectId: "P", commandId: input.commandId }); assert.equal(result.businessKey, input.businessKey); assert.ok(result.taskId); assert.equal(commits, 1);
    await reject(service.createTask(ctx.operator, { ...input, commandId: "replacement-task-command" }), "business_task_exists");
    assert.equal((await service.lookupTaskCommand(ctx.operator, { projectId: "P", commandId: "missing-task-command" })).mayResubmit, false);
  });
  await check("task and reservation command families cannot reuse each other's original key", async () => {
    const ctx = await context("command-family"), originalTask = await task(ctx, "family");
    await reject(service.reserveIntent(ctx.operator, request(originalTask, originalTask.commandId)), "command_conflict");
    await service.reserveIntent(ctx.operator, request(originalTask, "reserved-family-key"));
    await reject(service.createTask(ctx.operator, { ...taskInput("another-family-task"), commandId: "reserved-family-key" }), "command_conflict");
    assert.equal(await month(ctx), "70");
  });
  await check("different projects contend for same monthly currency budget: one wins, losing side leaves no intent/claim", async () => {
    const ctx = await context("month-race", { month: "120", project: "100" }), a = await task(ctx, "a", { ceiling: "100" }), b = await task(ctx, "b", { project: "Q", ceiling: "100" });
    const concurrency = concurrentPool(), inputs = [request(a, "month-a"), request(b, "month-b")];
    const results = await Promise.allSettled(inputs.map(input => make(concurrency.pool).reserveIntent(ctx.operator, input)));
    assert.equal(concurrency.pids.size, 2); assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    const index = results.findIndex(result => result.status === "rejected"); assert.equal(results[index].reason.cause.code, "budget_exceeded");
    assert.equal(await month(ctx), "70"); assert.deepEqual(await counts(ctx), { external_intents: 1, budget_reservations: 1, intent_pending: 1, budget_audit: 1 });
    assert.equal((await admin.query("SELECT count(*)::integer AS n FROM media_core.command_claims WHERE space_id=$1 AND command_id=$2", [ctx.space, inputs[index].commandId])).rows[0].n, 0);
    const counters = (await admin.query("SELECT reserved FROM media_core.project_budgets WHERE space_id=$1 ORDER BY reserved", [ctx.space])).rows.map(row => row.reserved); assert.deepEqual(counters, ["0", "70"]);
    report.monthBudgetConcurrentBackendCount = concurrency.pids.size;
  });
  await check("same-project tasks compete for project ceiling even when monthly budget is sufficient", async () => {
    const ctx = await context("project-race", { project: "100" }), a = await task(ctx, "a", { ceiling: "100" }), b = await task(ctx, "b", { ceiling: "100" });
    const concurrency = concurrentPool(), results = await Promise.allSettled([make(concurrency.pool).reserveIntent(ctx.operator, request(a, "project-a")), make(concurrency.pool).reserveIntent(ctx.operator, request(b, "project-b"))]);
    assert.equal(concurrency.pids.size, 2); assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    assert.equal(results.find(result => result.status === "rejected").reason.cause.code, "budget_exceeded"); assert.equal(await month(ctx), "70");
    assert.equal((await counts(ctx)).external_intents, 1);
  });
  await check("task ceiling and zero ceiling reject before any reservation is retained", async () => {
    for (const [name, options, limit] of [["task-limit", {}, "69"], ["zero", { month: "0" }, "100"]]) {
      const ctx = await context(name, options), originalTask = await task(ctx, "limit", { ceiling: limit });
      await reject(service.reserveIntent(ctx.operator, request(originalTask, "over-limit")), "budget_exceeded");
      assert.equal(await month(ctx), "0"); assert.equal((await counts(ctx)).external_intents, 0);
    }
  });
  await check("missing calendar/month/project/task budget refuses local admission without defaults", async () => {
    for (const [name, options] of [["window", { noWindow: true }], ["month", { noMonth: true }], ["project", { noProject: true }], ["task", {}]]) {
      const ctx = await context(`missing-${name}`, options), originalTask = await task(ctx, "missing", { fund: false });
      await reject(service.reserveIntent(ctx.operator, request(originalTask, "missing-reserve")), "budget_not_configured");
      assert.equal((await counts(ctx)).external_intents, 0); assert.ok([undefined, "0"].includes(await month(ctx)));
    }
  });
  await check("currency ceilings are independent; spare USD never pays a CNY shortfall", async () => {
    const ctx = await context("currency", { month: "0" });
    await admin.query("INSERT INTO media_core.synthetic_capabilities VALUES ($1,'usd',1,'fixture-provider','fixture-account','fixture-submit','USD','price-1',70,'synthetic',false)", [ctx.space]);
    await admin.query("INSERT INTO media_core.month_budgets VALUES ($1,'2026-12','USD',1000,0)", [ctx.space]);
    await admin.query("INSERT INTO media_core.project_budgets VALUES ($1,'P','2026-12','USD',1000,0)", [ctx.space]);
    const cny = await task(ctx, "cny"), usd = await task(ctx, "usd", { capability: "usd", currency: "USD" });
    await reject(service.reserveIntent(ctx.operator, request(cny, "cannot-convert")), "budget_exceeded");
    assert.equal((await service.reserveIntent(ctx.operator, request(usd, "usd-only"))).reservation.currency, "USD"); assert.equal(await month(ctx), "0");
  });
  await check("minor-unit arithmetic stays exact beyond JavaScript safe integer range", async () => {
    const amount = "9007199254740993", ctx = await context("bigint", { amount, month: amount, project: amount }), originalTask = await task(ctx, "big", { ceiling: amount });
    const intent = await service.reserveIntent(ctx.operator, request(originalTask, "big-reserve")); assert.equal(intent.reservation.amountMinor, amount); assert.equal(await month(ctx), amount);
    await assert.rejects(pool.query("UPDATE media_core.month_budgets SET reserved=ceiling+1 WHERE space_id=$1", [ctx.space]), { code: "23514" });
  });
  await check("audit failure rolls all counters and all intent records back atomically", async () => {
    const ctx = await context("rollback"), originalTask = await task(ctx, "rollback"), input = request(originalTask, "failed-reserve");
    const faultPool = { connect: async () => { const client = await pool.connect(); return {
      query: (sql, values) => { if (sql.startsWith("INSERT INTO media_core.budget_audit")) throw new Error("synthetic budget audit failure"); return client.query(sql, values); }, release: destroy => client.release(destroy) }; } };
    await assert.rejects(make(faultPool).reserveIntent(ctx.operator, input), { outcome: "rolled_back" });
    assert.equal(await month(ctx), "0"); assert.deepEqual(await counts(ctx), { external_intents: 0, budget_reservations: 0, intent_pending: 0, budget_audit: 0 });
    assert.equal((await admin.query("SELECT count(*)::integer AS n FROM media_core.command_claims WHERE space_id=$1 AND command_id=$2", [ctx.space, input.commandId])).rows[0].n, 0);
  });
  await check("lost COMMIT acknowledgement keeps one reservation, found by original command without resubmitting", async () => {
    const ctx = await context("lost"), originalTask = await task(ctx, "lost"), input = request(originalTask, "lost-reserve"); let commits = 0;
    const faultPool = { connect: async () => { const client = await pool.connect(); return {
      query: async (sql, values) => { const result = await client.query(sql, values); if (sql === "COMMIT") { commits++; throw new Error("synthetic budget acknowledgement loss"); } return result; }, release: destroy => client.release(destroy) }; } };
    await assert.rejects(make(faultPool).reserveIntent(ctx.operator, input), { outcome: "unknown" });
    const intent = await service.lookupCommand(ctx.operator, { projectId: "P", commandId: input.commandId }); assert.equal(intent.phase, "intentRecorded"); assert.equal(await month(ctx), "70"); assert.equal(commits, 1);
    await reject(service.reserveIntent(ctx.operator, request(originalTask, "new-key-after-unknown")), "intent_exists");
    const originalFetch = globalThis.fetch; let fetchCalls = 0;
    globalThis.fetch = () => { fetchCalls++; throw new Error("provider calls forbidden"); };
    try { for (let i = 0; i < 3; i++) assert.deepEqual(await service.lookupIntent(ctx.operator, { projectId: "P", operationId: intent.operationId }), intent); }
    finally { globalThis.fetch = originalFetch; }
    assert.equal(fetchCalls, 0); assert.equal((await counts(ctx)).budget_reservations, 1);
  });
  await check("unknown and billing rollover retain original currency/period occupancy and block a replacement step", async () => {
    const ctx = await context("rollover"), originalTask = await task(ctx, "original"), intent = await service.reserveIntent(ctx.operator, request(originalTask, "original-intent"));
    // Controlled synthetic observation only, not a real provider response or Worker API.
    await admin.query("UPDATE media_core.external_intents SET phase='unknown' WHERE operation_id=$1", [intent.operationId]);
    await admin.query("UPDATE media_core.budget_windows SET active_period='2027-01' WHERE space_id=$1", [ctx.space]);
    await admin.query("INSERT INTO media_core.month_budgets VALUES ($1,'2027-01','CNY',1000,0)", [ctx.space]);
    await admin.query("INSERT INTO media_core.project_budgets VALUES ($1,'P','2027-01','CNY',1000,0)", [ctx.space]);
    await admin.query("INSERT INTO media_core.task_budgets VALUES ($1,'P',$2,'2027-01','CNY',1000,0)", [ctx.space, originalTask.taskId]);
    const result = await service.lookupIntent(ctx.operator, { projectId: "P", operationId: intent.operationId }); assert.equal(result.phase, "unknown"); assert.equal(result.reservation.period, "2026-12"); assert.equal(await month(ctx), "70");
    await reject(service.reserveIntent(ctx.operator, request(originalTask, "rollover-replacement")), "intent_exists");
    assert.equal((await admin.query("SELECT reserved FROM media_core.month_budgets WHERE space_id=$1 AND period='2027-01'", [ctx.space])).rows[0].reserved, "0");
  });
  await check("scope and current read/reserve permissions are checked on original intent replay and lookup", async () => {
    const ctx = await context("access"), other = await context("other"), originalTask = await task(ctx, "access"), input = request(originalTask, "access-reserve");
    const intent = await service.reserveIntent(ctx.operator, input);
    await reject(service.reserveIntent(ctx.reader, input), "access_denied");
    await reject(service.reserveIntent(other.operator, input), "access_denied");
    for (const [handle, projectId] of [[ctx.operator, "Q"], [other.operator, "P"]]) {
      const result = await service.lookupIntent(handle, { projectId, operationId: intent.operationId }); assert.equal(result.phase, "not_found"); assert.equal(result.mayResubmit, false);
    }
    const version = (await admin.query("SELECT revision FROM media_core.project_policy_guards WHERE space_id=$1 AND project_id='P'", [ctx.space])).rows[0].revision;
    await policy.setGrants(ctx.manager, { projectId: "P", commandId: "revoke-original-read", subject: "operator", actions: [], expectedRevision: version });
    await reject(service.lookupIntent(ctx.operator, { projectId: "P", operationId: intent.operationId }), "access_denied");
    await reject(service.reserveIntent(ctx.operator, input), "access_denied");
  });
  await check("database prevents committing an intent without its exact paired reservation", async () => {
    const ctx = await context("paired"), originalTask = await task(ctx, "paired"), client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("INSERT INTO media_core.command_claims VALUES ($1,'P','unpaired','reserveExternalIntent')", [ctx.space]);
      await client.query(`INSERT INTO media_core.external_intents(space_id,project_id,operation_id,task_id,command_id,actor,input_digest,period,currency,amount_minor)
        VALUES ($1,'P','11111111-1111-4111-8111-111111111111',$2,'unpaired','{}',repeat('a',64),'2026-12','CNY',70)`, [ctx.space, originalTask.taskId]);
      await assert.rejects(client.query("COMMIT"), { code: "23503" });
    } finally { await client.query("ROLLBACK"); client.release(); }
    assert.equal((await counts(ctx)).external_intents, 0);
  });
  await check("fixed capability, intent binding and reservations cannot be rewritten or enabled for real dispatch", async () => {
    const ctx = await context("immutable"), originalTask = await task(ctx, "immutable"), intent = await service.reserveIntent(ctx.operator, request(originalTask, "immutable-intent"));
    await assert.rejects(pool.query("UPDATE media_core.synthetic_capabilities SET upper_bound_minor=1 WHERE space_id=$1", [ctx.space]), { code: "42501" });
    await assert.rejects(admin.query("UPDATE media_core.synthetic_capabilities SET upper_bound_minor=1 WHERE space_id=$1", [ctx.space]), { code: "55000" });
    await assert.rejects(pool.query("DELETE FROM media_core.budget_reservations WHERE operation_id=$1", [intent.operationId]), { code: "42501" });
    await assert.rejects(admin.query("UPDATE media_core.external_intents SET dispatch_allowed=true WHERE operation_id=$1", [intent.operationId]), { code: "55000" });
    await admin.query("DELETE FROM media_core.budget_schema_meta");
    try { await reject(service.lookupIntent(ctx.operator, { projectId: "P", operationId: intent.operationId }), "schema_incompatible"); }
    finally { await admin.query("INSERT INTO media_core.budget_schema_meta VALUES(1)"); }
  });
  report.budgetBoundary = "synthetic single-intent tasks only; configured active billing period; no dispatch, approval integration, scheduler, settlement, release or real budget configuration";
}
