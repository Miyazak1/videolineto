import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { PostgresAdoption } from "../../src/postgres/adoption.mjs";
import { PostgresCommandLedger } from "../../src/postgres/command-ledger.mjs";
import { PostgresProjectPolicy } from "../../src/postgres/project-policy.mjs";
const rootCode = error => error.cause?.code;
const rejected = (promise, code) => assert.rejects(promise, error => error.outcome === "rolled_back" && rootCode(error) === code);

export async function verifyAdoption({ admin, pool, policyPool, check, report }) {
  await admin.query(`BEGIN; ${fs.readFileSync(new URL("../../src/postgres/adopt-v1.sql", import.meta.url), "utf8")}
    ${fs.readFileSync(new URL("../../src/postgres/adopt-resolution-v1.sql", import.meta.url), "utf8")} COMMIT;`);
  await admin.query(`GRANT SELECT ON media_core.adopt_schema_meta,media_core.template_versions,media_core.config_snapshots,media_core.project_configs,media_core.adopt_operations,media_core.adopt_events TO media_fixture_runtime;
    GRANT SELECT ON media_core.adopt_resolution_meta,media_core.adopt_execution,media_core.adopt_resolutions TO media_fixture_runtime;
    GRANT INSERT ON media_core.config_snapshots,media_core.adopt_operations,media_core.adopt_events,media_core.adopt_execution,media_core.adopt_resolutions TO media_fixture_runtime;
    GRANT UPDATE(executor_actor,generation) ON media_core.adopt_execution TO media_fixture_runtime;
    GRANT UPDATE(snapshot_id,revision) ON media_core.project_configs TO media_fixture_runtime;
    GRANT UPDATE(state,result_snapshot_id,result_revision) ON media_core.adopt_operations TO media_fixture_runtime;
    UPDATE media_core.project_grants SET actions=ARRAY['object.read','object.write','operation.read','config.read','config.adopt'] WHERE subject='bob';
    INSERT INTO media_core.project_grants VALUES ('S','A','reader',ARRAY['config.read','operation.read']);`);
  const definitions = [
    { fields: [{ id: "title", type: "text", required: true }, { id: "n", type: "number", required: false }] },
    { fields: [{ id: "label", type: "text", required: true }, { id: "count", type: "number", required: false }] },
    { fields: [{ id: "caption", type: "text", required: true }, { id: "count", type: "number", required: false }] },
  ];
  for (const space of ["S", "T"]) for (let index = 0; index < definitions.length; index++)
    await admin.query("INSERT INTO media_core.template_versions VALUES ($1,'template',$2,$3::jsonb)", [space, index + 1, JSON.stringify(definitions[index])]);
  const initial = {};
  for (const [space, project] of [["S", "A"], ["S", "B"], ["T", "A"]]) {
    const snapshot = randomUUID(); initial[`${space}/${project}`] = snapshot;
    await admin.query("INSERT INTO media_core.config_snapshots VALUES ($1,$2,$3,1,'template',1,$4::jsonb)", [space, project, snapshot, JSON.stringify({ title: "合成配置", n: 0 })]);
    await admin.query("INSERT INTO media_core.project_configs VALUES ($1,$2,$3,1)", [space, project, snapshot]);
  }
  const identities = new WeakMap(), workers = new WeakMap();
  const human = (spaceId, subject) => { const handle = Object.freeze({}); identities.set(handle, { spaceId, subject, kind: "human", delegationId: null }); return handle; };
  const bob = human("S", "bob"), reader = human("S", "reader"), otherBob = human("T", "bob"), manager = human("S", "manager");
  const worker = Object.freeze({}), otherWorker = Object.freeze({});
  workers.set(worker, { kind: "system", spaceId: "S", projectIds: ["A", "B"] });
  workers.set(otherWorker, { kind: "system", spaceId: "T", projectIds: ["A"] });
  const authenticate = handle => { const actor = identities.get(handle); if (!actor) throw new Error("untrusted handle"); return actor; };
  const policy = new PostgresProjectPolicy(policyPool, { authenticate });
  const adapters = { authenticate, authorize: policy.authorize.bind(policy), authenticateWorker: handle => workers.get(handle) };
  const makeService = source => new PostgresAdoption(source, adapters), service = makeService(pool);
  const current = async (project = "A", space = "S") => (await admin.query("SELECT * FROM media_core.project_configs WHERE space_id=$1 AND project_id=$2", [space, project])).rows[0];
  const prepare = (commandId, source, revision = 1, projectId = "A", target = 2, mapping = { label: "title", count: "n" }) =>
    ({ projectId, commandId, sourceSnapshotId: source, expectedRevision: revision, targetTemplateId: "template", targetTemplateVersion: target, mapping });
  const locator = operation => ({ projectId: operation.scope.projectId, operationId: operation.operationId, expectedGeneration: operation.executionGeneration });
  const readLocator = operation => ({ projectId: operation.scope.projectId, operationId: operation.operationId });
  const operations = async () => (await admin.query("SELECT count(*)::integer AS n FROM media_core.adopt_operations WHERE space_id='S' AND project_id='A'")).rows[0].n;
  let first, second, third, fourth, firstInput;
  await check("typed mapping errors do not create a pending adoption", async () => {
    await rejected(service.prepare(bob, prepare("bad-mapping", initial["S/A"], 1, "A", 2, { count: "n" })), "invalid_mapping");
    assert.equal(await operations(), 0);
  });
  await check("two backend connections compete for different ADOPT requests: exactly one pending and no queued second", async () => {
    let arrived = 0, open; const both = new Promise(resolve => { open = resolve; }), pids = new Set();
    const concurrentPool = { connect: async () => {
      const client = await pool.connect(); pids.add((await client.query("SELECT pg_backend_pid() AS pid")).rows[0].pid);
      if (++arrived === 2) open(); await both; return client;
    } };
    const inputs = [prepare("adopt-race-1", initial["S/A"]), prepare("adopt-race-2", initial["S/A"])];
    const results = await Promise.allSettled(inputs.map(input => makeService(concurrentPool).prepare(bob, input)));
    const index = results.findIndex(result => result.status === "fulfilled"); first = results[index].value; firstInput = inputs[index];
    assert.equal(results.filter(result => result.status === "fulfilled").length, 1); assert.equal(pids.size, 2);
    assert.equal(rootCode(results.find(result => result.status === "rejected").reason), "adopt_pending");
    assert.equal(await operations(), 1); report.adoptConcurrentBackendCount = pids.size;
  });
  await check("same command replays fixed binding; changed mapping conflicts before a new operation", async () => {
    assert.deepEqual(await service.prepare(bob, firstInput), first);
    assert.deepEqual(await service.prepare(bob, { ...firstInput, sourceSnapshotId: firstInput.sourceSnapshotId.toUpperCase() }), first);
    await rejected(service.prepare(bob, { ...firstInput, mapping: { label: "title" } }), "command_conflict");
    assert.equal(await operations(), 1);
  });
  await check("unknown retains project gate and database unique index blocks even direct duplicate pending SQL", async () => {
    first = await service.markUnknown(worker, locator(first)); assert.equal(first.state, "unknown");
    await rejected(service.prepare(bob, prepare("new-key-while-unknown", initial["S/A"])), "adopt_pending");
    assert.equal((await admin.query("SELECT count(*)::integer AS n FROM media_core.command_claims WHERE command_id='new-key-while-unknown'")).rows[0].n, 0);
    await assert.rejects(pool.query(`INSERT INTO media_core.adopt_operations
      (space_id,project_id,operation_id,command_id,actor,input_digest,source_snapshot_id,expected_revision,target_template_id,target_template_version,mapping,state,result_snapshot_id,result_revision)
      SELECT space_id,project_id,$1,'direct-duplicate',actor,input_digest,source_snapshot_id,expected_revision,
        target_template_id,target_template_version,mapping,'processing',NULL,NULL FROM media_core.adopt_operations WHERE operation_id=$2`,
    [randomUUID(), first.operationId]), { code: "23505" });
    assert.equal(await operations(), 1);
  });
  await check("independent project adoption and A fact drafts continue while A adoption remains unknown", async () => {
    const operation = await service.prepare(bob, prepare("B-independent", initial["S/B"], 1, "B"));
    assert.equal((await service.run(worker, locator(operation))).state, "succeeded");
    await new PostgresCommandLedger(pool, adapters).saveObjectVersion(bob,
      { projectId: "A", commandId: "facts-during-adopt", objectId: "facts-during-adopt", expectedRevision: 0, payload: { draft: true } });
    assert.equal((await service.lookup(bob, readLocator(first))).state, "unknown");
  });
  await check("publishing another template does not change fixed target; explicit original recovery applies once", async () => {
    await admin.query("INSERT INTO media_core.template_versions VALUES ('S','template',4,$1::jsonb)", [JSON.stringify(definitions[2])]);
    let arrived = 0, open; const both = new Promise(resolve => { open = resolve; }), pids = new Set();
    const concurrentPool = { connect: async () => {
      const client = await pool.connect(); pids.add((await client.query("SELECT pg_backend_pid() AS pid")).rows[0].pid);
      if (++arrived === 2) open(); await both; return client;
    } };
    const results = await Promise.all([makeService(concurrentPool).run(worker, locator(first)), makeService(concurrentPool).run(worker, locator(first))]);
    assert.deepEqual(results[0], results[1]); assert.equal(pids.size, 2); report.adoptApplyBackendCount = pids.size;
    first = results[0]; assert.equal(first.state, "succeeded"); assert.equal(first.targetTemplate.version, 2);
    const snapshot = (await admin.query("SELECT * FROM media_core.config_snapshots WHERE space_id='S' AND project_id='A' AND id=$1", [first.resultRef.snapshotId])).rows[0];
    assert.deepEqual(snapshot.field_values, { label: "合成配置", count: 0 }); assert.equal(snapshot.template_version, 2);
    assert.deepEqual(await service.run(worker, locator(first)), first);
    assert.equal((await current()).revision, 2);
  });
  await check("read-only lookup never applies adoption and human handles cannot execute worker entry", async () => {
    second = await service.prepare(bob, prepare("second-adopt", first.resultRef.snapshotId, 2, "A", 3, { caption: "label", count: "count" }));
    assert.equal((await service.lookup(reader, readLocator(second))).state, "processing"); assert.equal((await current()).revision, 2);
    await assert.rejects(pool.query("UPDATE media_core.adopt_operations SET state='succeeded',result_snapshot_id=$2,result_revision=NULL WHERE operation_id=$1", [second.operationId, first.resultRef.snapshotId]), { code: "23514" });
    await rejected(service.prepare(reader, prepare("reader-write", first.resultRef.snapshotId, 2, "A", 3, { caption: "label" })), "access_denied");
    await assert.rejects(service.run(reader, locator(second)), { code: "access_denied" });
  });
  await check("old terminal completion cannot clear a newer unknown gate; old result becomes historical after second apply", async () => {
    second = await service.markUnknown(worker, locator(second));
    const late = await service.run(worker, locator(first)); assert.equal(late.projectGate.operationId, second.operationId);
    assert.equal((await service.markUnknown(worker, locator(first))).state, "succeeded");
    second = await service.run(worker, locator(second)); assert.equal(second.resultRef.revision, 3);
    const historical = await service.run(worker, locator(first)); assert.equal(historical.applicability, "historical");
    assert.equal(historical.resultRef.snapshotId, first.resultRef.snapshotId); assert.equal((await current()).snapshot_id, second.resultRef.snapshotId);
  });
  await check("prepare and apply COMMIT acknowledgement loss each recover by original ID without extra revision", async () => {
    let commits = 0;
    const faultPool = { connect: async () => { const client = await pool.connect(); return {
      query: async (sql, values) => { const result = await client.query(sql, values); if (sql === "COMMIT") { commits++; throw new Error("synthetic adopt acknowledgement loss"); } return result; },
      release: destroy => client.release(destroy) }; } };
    const fault = makeService(faultPool), input = prepare("lost-adopt-ack", second.resultRef.snapshotId, 3, "A", 2, { label: "caption", count: "count" });
    await assert.rejects(fault.prepare(bob, input), { outcome: "unknown" });
    third = await service.lookupCommand(bob, { projectId: "A", commandId: input.commandId }); assert.equal(third.state, "processing");
    assert.equal((await current()).revision, 3);
    await assert.rejects(fault.run(worker, locator(third)), { outcome: "unknown" });
    third = await service.lookup(bob, readLocator(third)); assert.equal(third.state, "succeeded"); assert.equal((await current()).revision, 4);
    assert.equal((await service.markUnknown(worker, locator(third))).state, "succeeded"); assert.equal(commits, 2);
  });
  await check("failed impact audit rolls snapshot, pointer and terminal back; original explicit execution then succeeds", async () => {
    fourth = await service.prepare(bob, prepare("apply-failure", third.resultRef.snapshotId, 4, "A", 3, { caption: "label", count: "count" }));
    const faultPool = { connect: async () => { const client = await pool.connect(); return {
      query: (sql, values) => { if (sql === "INSERT INTO media_core.adopt_events VALUES ($1,$2,$3,'succeeded')") throw new Error("synthetic impact audit failure"); return client.query(sql, values); },
      release: destroy => client.release(destroy) }; } };
    await assert.rejects(makeService(faultPool).run(worker, locator(fourth)), { outcome: "rolled_back" });
    assert.equal((await current()).revision, 4); assert.equal((await service.lookup(bob, readLocator(fourth))).state, "processing");
    assert.equal((await admin.query("SELECT count(*)::integer AS n FROM media_core.config_snapshots WHERE space_id='S' AND project_id='A' AND revision=5")).rows[0].n, 0);
    fourth = await service.run(worker, locator(fourth)); assert.equal(fourth.resultRef.revision, 5);
  });
  await check("cross-project/space operation lookup has no fallback and worker cannot remap original operation", async () => {
    for (const [handle, projectId] of [[bob, "B"], [otherBob, "A"]]) {
      const result = await service.lookup(handle, { projectId, operationId: first.operationId });
      assert.equal(result.state, "not_found"); assert.equal(result.mayResubmit, false);
    }
    await rejected(service.run(worker, { projectId: "B", operationId: first.operationId, expectedGeneration: first.executionGeneration }), "access_denied");
    await rejected(service.run(otherWorker, { projectId: "A", operationId: first.operationId, expectedGeneration: first.executionGeneration }), "access_denied");
  });
  await check("bindings and historical snapshots are immutable; stale original source cannot create adoption", async () => {
    await assert.rejects(admin.query("UPDATE media_core.adopt_operations SET target_template_version=4 WHERE operation_id=$1", [first.operationId]), { code: "55000" });
    await assert.rejects(admin.query("DELETE FROM media_core.adopt_operations WHERE operation_id=$1", [first.operationId]), { code: "55000" });
    await assert.rejects(admin.query("UPDATE media_core.config_snapshots SET field_values='{}' WHERE id=$1", [first.resultRef.snapshotId]), { code: "55000" });
    await rejected(service.prepare(bob, prepare("stale-source", initial["S/A"])), "revision_conflict");
  });
  await check("revoking adoption permission blocks backend apply and leaves original pending for disposition", async () => {
    const original = await service.prepare(bob, prepare("revoked-adopt", fourth.resultRef.snapshotId, 5, "A", 2, { label: "caption", count: "count" }));
    const policyRevision = async () => (await admin.query("SELECT revision FROM media_core.project_policy_guards WHERE space_id='S' AND project_id='A'")).rows[0].revision;
    await policy.setGrants(manager, { projectId: "A", subject: "bob", commandId: "revoke-adopt", expectedRevision: await policyRevision(), actions: ["config.read", "operation.read"] });
    await rejected(service.run(worker, locator(original)), "access_denied");
    assert.equal((await service.lookup(bob, readLocator(original))).state, "processing"); assert.equal((await current()).revision, 5);
    await policy.setGrants(manager, { projectId: "A", subject: "bob", commandId: "restore-adopt", expectedRevision: await policyRevision(), actions: ["config.read", "config.adopt", "operation.read"] });
    await service.run(worker, locator(original));
  });
  await check("current source changed by controlled maintenance: original execution conflicts without overwriting it", async () => {
    const config = await current(), operation = await service.prepare(bob, prepare("source-changed", config.snapshot_id, config.revision, "A", 3, { caption: "label", count: "count" }));
    const replacement = randomUUID();
    await admin.query(`BEGIN; INSERT INTO media_core.config_snapshots SELECT space_id,project_id,'${replacement}',revision+1,'template',2,'{"label":"maintenance","count":0}' FROM media_core.project_configs WHERE space_id='S' AND project_id='A';
      UPDATE media_core.project_configs SET snapshot_id='${replacement}',revision=revision+1 WHERE space_id='S' AND project_id='A'; COMMIT;`);
    const result = await service.run(worker, locator(operation)); assert.equal(result.state, "conflict"); assert.equal(result.applicability, "notApplied");
    assert.equal((await current()).snapshot_id, replacement); assert.equal(result.resultRef, null);
  });
  await check("missing adoption schema refuses writes; new adapter retrieves original historical result", async () => {
    await admin.query("DELETE FROM media_core.adopt_schema_meta");
    try { await rejected(service.lookup(bob, readLocator(first)), "schema_incompatible"); }
    finally { await admin.query("INSERT INTO media_core.adopt_schema_meta VALUES(1)"); }
    const result = await makeService(pool).lookupCommand(bob, { projectId: "A", commandId: first.commandId });
    assert.equal(result.applicability, "historical"); assert.equal(result.resultRef.snapshotId, first.resultRef.snapshotId);
  });
  await check("two different target versions compete in another project: one fixed target and no executable queue", async () => {
    const source = randomUUID();
    await admin.query(`INSERT INTO media_core.projects(space_id,id) VALUES ('S','C');
      INSERT INTO media_core.project_policy_guards(space_id,project_id,revision) VALUES ('S','C',1);
      INSERT INTO media_core.project_grants VALUES ('S','C','bob',ARRAY['config.read','config.adopt','operation.read'])`);
    await admin.query("INSERT INTO media_core.config_snapshots VALUES ('S','C',$1,1,'template',1,$2::jsonb)", [source, JSON.stringify({ title: "different targets", n: 0 })]);
    await admin.query("INSERT INTO media_core.project_configs VALUES ('S','C',$1,1)", [source]);
    let arrived = 0, open; const both = new Promise(resolve => { open = resolve; }), pids = new Set();
    const concurrentPool = { connect: async () => {
      const client = await pool.connect(); pids.add((await client.query("SELECT pg_backend_pid() AS pid")).rows[0].pid);
      if (++arrived === 2) open(); await both; return client;
    } };
    const results = await Promise.allSettled([
      makeService(concurrentPool).prepare(bob, prepare("C-target-2", source, 1, "C", 2, { label: "title", count: "n" })),
      makeService(concurrentPool).prepare(bob, prepare("C-target-3", source, 1, "C", 3, { caption: "title", count: "n" })),
    ]);
    assert.equal(pids.size, 2); assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    assert.equal(rootCode(results.find(result => result.status === "rejected").reason), "adopt_pending");
    const operation = results.find(result => result.status === "fulfilled").value;
    assert.ok([2, 3].includes(operation.targetTemplate.version));
    assert.equal((await admin.query("SELECT count(*)::integer AS n FROM media_core.adopt_operations WHERE space_id='S' AND project_id='C'")).rows[0].n, 1);
    report.adoptDifferentTargetsBackendCount = pids.size;
  });
  await check("save and adoption share a command namespace in both submission orders", async () => {
    const ledger = new PostgresCommandLedger(pool, adapters), config = await current("B");
    const saveInput = commandId => ({ projectId: "B", commandId, objectId: commandId, expectedRevision: 0, payload: { synthetic: true } });
    await ledger.saveObjectVersion(bob, saveInput("family-save-first"));
    await rejected(service.prepare(bob, prepare("family-save-first", config.snapshot_id, config.revision, "B", 3, { caption: "label", count: "count" })), "command_conflict");
    const operation = await service.prepare(bob, prepare("family-adopt-first", config.snapshot_id, config.revision, "B", 3, { caption: "label", count: "count" }));
    await rejected(ledger.saveObjectVersion(bob, saveInput("family-adopt-first")), "command_conflict");
    assert.equal((await current("B")).revision, config.revision);
    await service.run(worker, locator(operation));
  });
  await check("overlapping save and adoption with same key yield one business application and one family conflict", async () => {
    const source = randomUUID();
    await admin.query(`INSERT INTO media_core.projects(space_id,id) VALUES ('S','D');
      INSERT INTO media_core.project_policy_guards(space_id,project_id,revision) VALUES ('S','D',1);
      INSERT INTO media_core.project_grants VALUES ('S','D','bob',ARRAY['object.read','object.write','config.read','config.adopt','operation.read'])`);
    await admin.query("INSERT INTO media_core.config_snapshots VALUES ('S','D',$1,1,'template',1,$2::jsonb)", [source, JSON.stringify({ title: "cross family", n: 0 })]);
    await admin.query("INSERT INTO media_core.project_configs VALUES ('S','D',$1,1)", [source]);
    let arrived = 0, open; const both = new Promise(resolve => { open = resolve; }), pids = new Set();
    const concurrentPool = { connect: async () => {
      const client = await pool.connect(); pids.add((await client.query("SELECT pg_backend_pid() AS pid")).rows[0].pid);
      if (++arrived === 2) open(); await both; return client;
    } };
    const results = await Promise.allSettled([
      new PostgresCommandLedger(concurrentPool, adapters).saveObjectVersion(bob,
        { projectId: "D", commandId: "two-families", objectId: "two-families", expectedRevision: 0, payload: {} }),
      makeService(concurrentPool).prepare(bob, prepare("two-families", source, 1, "D")),
    ]);
    assert.equal(pids.size, 2); assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    assert.equal(rootCode(results.find(result => result.status === "rejected").reason), "command_conflict");
    const count = (await admin.query(`SELECT (SELECT count(*) FROM media_core.command_operations WHERE space_id='S' AND project_id='D') +
      (SELECT count(*) FROM media_core.adopt_operations WHERE space_id='S' AND project_id='D') AS n`)).rows[0].n;
    assert.equal(Number(count), 1); report.crossFamilyBackendCount = pids.size;
  });
  await check("orphan command claim never authorizes recreating a missing original operation", async () => {
    const config = await current("B");
    await admin.query("INSERT INTO media_core.command_claims VALUES ('S','B','orphan-claim','adoptConfiguration')");
    await rejected(service.prepare(bob, prepare("orphan-claim", config.snapshot_id, config.revision, "B", 2, { label: "caption", count: "count" })), "operation_history_incomplete");
    const result = await service.lookupCommand(bob, { projectId: "B", commandId: "orphan-claim" });
    assert.equal(result.state, "not_found"); assert.equal(result.mayResubmit, false);
    assert.equal((await current("B")).revision, config.revision);
  });
  report.adoptBoundary = "local atomic typed mapping only; scoped synthetic backend worker, no scheduler, publish UI, business impact engine or external result ingestion";
}
