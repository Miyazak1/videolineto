import assert from "node:assert/strict";
import fs from "node:fs";
import { PostgresCommandLedger } from "../../src/postgres/command-ledger.mjs";
import { PostgresProjectPolicy } from "../../src/postgres/project-policy.mjs";

const gate = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const rootCode = error => error.cause?.code;
const denied = promise => assert.rejects(promise, error => error.outcome === "rolled_back" && rootCode(error) === "access_denied");
export async function verifyProjectPolicy({ admin, pool, policyPool, check, report }) {
  const sql = fs.readFileSync(new URL("../../src/postgres/policy-v1.sql", import.meta.url), "utf8");
  await admin.query(`BEGIN; ${sql} COMMIT;`);
  await admin.query(`INSERT INTO media_core.project_policy_guards(space_id,project_id,revision) VALUES ('S','A',1),('S','B',1),('T','A',1);
    INSERT INTO media_core.project_grants VALUES
      ('S','A','manager',ARRAY['policy.manage']),('S','B','manager',ARRAY['policy.manage']),('T','A','manager',ARRAY['policy.manage']),
      ('S','A','bob',ARRAY['object.read','object.write','operation.read']),('S','B','bob',ARRAY['object.read','object.write','operation.read']),
      ('T','A','bob',ARRAY['object.read','object.write','operation.read']);
    GRANT SELECT ON media_core.policy_schema_meta,media_core.project_policy_guards,media_core.project_grants TO media_fixture_runtime;
    GRANT UPDATE(lock_token) ON media_core.project_policy_guards TO media_fixture_runtime;
    GRANT USAGE ON SCHEMA media_core TO media_policy_runtime;
    GRANT SELECT ON media_core.schema_meta,media_core.policy_schema_meta,media_core.project_policy_guards,media_core.project_grants,media_core.policy_changes TO media_policy_runtime;
    GRANT UPDATE(revision) ON media_core.project_policy_guards TO media_policy_runtime;
    GRANT INSERT,UPDATE(actions) ON media_core.project_grants TO media_policy_runtime;
    GRANT INSERT ON media_core.policy_changes TO media_policy_runtime`);
  const handles = new WeakMap();
  const human = (spaceId, subject) => { const handle = Object.freeze({}); handles.set(handle, { spaceId, subject, kind: "human", delegationId: null }); return handle; };
  const manager = human("S", "manager"), bob = human("S", "bob"), otherBob = human("T", "bob");
  const authenticate = handle => { const identity = handles.get(handle); if (!identity) throw new Error("untrusted handle"); return identity; };
  const policy = new PostgresProjectPolicy(policyPool, { authenticate });
  const makeLedger = businessPool => new PostgresCommandLedger(businessPool, { authenticate, authorize: policy.authorize.bind(policy) });
  const ledger = makeLedger(pool), actions = ["object.read", "object.write", "operation.read"];
  const revision = async () => (await admin.query("SELECT revision FROM media_core.project_policy_guards WHERE space_id='S' AND project_id='A'")).rows[0].revision;
  const change = async (commandId, nextActions, service = policy) => service.setGrants(manager,
    { projectId: "A", subject: "bob", commandId, actions: nextActions, expectedRevision: await revision() });
  const save = (commandId, projectId = "A") => ({ commandId, projectId, objectId: commandId, expectedRevision: 0, payload: { synthetic: true } });
  const exists = async commandId => (await admin.query("SELECT count(*)::integer AS n FROM media_core.command_operations WHERE space_id='S' AND project_id='A' AND command_id=$1", [commandId])).rows[0].n;
  const observedLocks = [];
  async function blocked(waiter, blocker) {
    // Observe ONLY the two backend IDs acquired by this test, no other sessions/configs.
    for (let attempt = 0; attempt < 200; attempt++) {
      const row = (await admin.query("SELECT $2::integer=ANY(pg_blocking_pids($1::integer)) AS blocked", [waiter, blocker])).rows[0];
      if (row.blocked) { observedLocks.push({ waiter, blocker }); return; }
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.fail("expected own-backend lock wait not observed");
  }
  function wrapped(sourcePool, pausePrefix) {
    const connected = gate(), paused = gate(), release = gate();
    return { connected, paused, release, pool: { connect: async () => {
      const client = await sourcePool.connect();
      const pid = (await client.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
      connected.resolve(pid);
      return { query: async (text, values) => {
        const result = await client.query(text, values);
        if (pausePrefix && text.startsWith(pausePrefix)) { paused.resolve(); await release.promise; }
        return result;
      }, release: destroy => client.release(destroy) };
    } } };
  }

  await check("separate runtime roles cannot self-grant or read business bodies through policy connection", async () => {
    await assert.rejects(pool.query("UPDATE media_core.project_grants SET actions=ARRAY['policy.manage']"), { code: "42501" });
    await assert.rejects(pool.query("UPDATE media_core.project_policy_guards SET revision=100"), { code: "42501" });
    await assert.rejects(policyPool.query("SELECT payload FROM media_core.object_versions"), { code: "42501" });
    const role = (await policyPool.query("SELECT current_user,rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user")).rows[0];
    assert.equal(role.current_user, "media_policy_runtime"); assert.equal(role.rolsuper, false); assert.equal(role.rolbypassrls, false);
    await denied(ledger.readVersion(manager, { projectId: "A", objectId: "object", revision: 1 }));
    await denied(policy.setGrants(bob, { projectId: "A", commandId: "self-grant", subject: "bob", actions: ["policy.manage"], expectedRevision: 1 }));
  });
  await check("persisted grant changes are versioned, idempotent and reject conflicting input", async () => {
    const request = { projectId: "A", commandId: "grant-once", subject: "new-reader", actions: ["object.read"], expectedRevision: await revision() };
    const first = await policy.setGrants(manager, request);
    assert.deepEqual(await policy.setGrants(manager, request), first);
    assert.deepEqual(await policy.lookupChange(manager, { projectId: "A", commandId: "grant-once" }), first);
    await assert.rejects(policy.setGrants(manager, { ...request, actions: [] }), error => rootCode(error) === "command_conflict");
    await assert.rejects(policy.setGrants(manager, { ...request, commandId: "stale-grant" }), error => rootCode(error) === "revision_conflict");
    await denied(policy.lookupChange(bob, { projectId: "A", commandId: "grant-once" }));
  });
  await check("revocation locks first: waiting business write fails after revoke commits; project B remains usable", async () => {
    const revoker = wrapped(policyPool, "INSERT INTO media_core.policy_changes"), writer = wrapped(pool);
    const pendingRevoke = change("revoke-first", [], new PostgresProjectPolicy(revoker.pool, { authenticate }));
    await revoker.paused.promise;
    const work = makeLedger(writer.pool).saveObjectVersion(bob, save("revocation-wins"));
    const rejected = denied(work);
    try {
      await blocked(await writer.connected.promise, await revoker.connected.promise);
      await ledger.saveObjectVersion(bob, save("independent-B", "B"));
    } finally { revoker.release.resolve(); }
    await pendingRevoke; await rejected;
    assert.equal(await exists("revocation-wins"), 0);
    await change("restore-for-write-race", actions);
  });
  await check("business locks first: revocation waits for commit, preserves fact, subsequent reads/replay denied", async () => {
    const writer = wrapped(pool, "INSERT INTO media_core.audit_events"), revoker = wrapped(policyPool);
    const work = makeLedger(writer.pool).saveObjectVersion(bob, save("business-wins"));
    await writer.paused.promise;
    const pendingRevoke = change("revoke-after-write", [], new PostgresProjectPolicy(revoker.pool, { authenticate }));
    try { await blocked(await revoker.connected.promise, await writer.connected.promise); }
    finally { writer.release.resolve(); }
    const result = await work; await pendingRevoke;
    assert.equal(await exists("business-wins"), 1);
    await denied(ledger.lookupCommand(bob, { projectId: "A", commandId: "business-wins" }));
    await denied(ledger.lookupOperation(bob, { projectId: "A", operationId: result.operationId }));
    await denied(ledger.readVersion(bob, { projectId: "A", objectId: "business-wins", revision: 1 }));
    await denied(ledger.saveObjectVersion(bob, save("business-wins")));
  });
  await check("revoked S/A grants do not revoke same subject under S/B or T/A", async () => {
    await ledger.saveObjectVersion(bob, save("same-subject-B", "B"));
    await ledger.saveObjectVersion(otherBob, save("same-subject-T"));
    await denied(ledger.saveObjectVersion(bob, save("still-revoked")));
  });
  await check("failed policy audit rolls grant/revision/change back atomically", async () => {
    const before = await revision();
    const faultPool = { connect: async () => {
      const client = await policyPool.connect(); return { query: (text, values) => {
        if (text.startsWith("INSERT INTO media_core.policy_changes")) throw new Error("synthetic policy audit failure");
        return client.query(text, values);
      }, release: destroy => client.release(destroy) };
    } };
    await assert.rejects(change("failed-restore", actions, new PostgresProjectPolicy(faultPool, { authenticate })), { outcome: "rolled_back" });
    assert.equal(await revision(), before);
    assert.equal((await policy.lookupChange(manager, { projectId: "A", commandId: "failed-restore" })).businessState, "not_found");
    await denied(ledger.saveObjectVersion(bob, save("after-failed-restore")));
  });
  await check("lost policy commit acknowledgement is queried by original command without a second change", async () => {
    const before = await revision(); let commits = 0;
    const faultPool = { connect: async () => {
      const client = await policyPool.connect(); return { query: async (text, values) => {
        const result = await client.query(text, values);
        if (text === "COMMIT") { commits++; throw new Error("synthetic policy acknowledgement loss"); }
        return result;
      }, release: destroy => client.release(destroy) };
    } };
    await assert.rejects(change("restore-unknown", actions, new PostgresProjectPolicy(faultPool, { authenticate })), { code: "commit_unknown", outcome: "unknown" });
    const original = await policy.lookupChange(manager, { projectId: "A", commandId: "restore-unknown" });
    assert.equal(original.policyRevision, before + 1); assert.equal(await revision(), before + 1); assert.equal(commits, 1);
    await ledger.saveObjectVersion(bob, save("after-restore"));
  });
  await check("new policy adapter reads durable grants; histories are immutable and cross-scope grants rejected", async () => {
    const fresh = new PostgresProjectPolicy(policyPool, { authenticate });
    const newLedger = new PostgresCommandLedger(pool, { authenticate, authorize: fresh.authorize.bind(fresh) });
    assert.equal((await newLedger.lookupCommand(bob, { projectId: "A", commandId: "business-wins" })).businessState, "applied");
    await assert.rejects(policyPool.query("UPDATE media_core.policy_changes SET subject='other'"), { code: "42501" });
    await assert.rejects(admin.query("DELETE FROM media_core.policy_changes"), { code: "55000" });
    await assert.rejects(policyPool.query("INSERT INTO media_core.project_grants VALUES ('T','B','bob',ARRAY['object.read'])"), { code: "23503" });
  });
  await check("missing project guard, missing policy version and forged handle fail closed", async () => {
    await admin.query("INSERT INTO media_core.projects(space_id,id) VALUES ('S','no-guard')");
    await denied(ledger.saveObjectVersion(bob, save("no-guard", "no-guard")));
    await admin.query("DELETE FROM media_core.policy_schema_meta");
    try {
      await assert.rejects(ledger.saveObjectVersion(bob, save("no-policy-schema")), error => rootCode(error) === "schema_incompatible");
    } finally { await admin.query("INSERT INTO media_core.policy_schema_meta VALUES(1)"); }
    await assert.rejects(policy.setGrants({}, { projectId: "A", commandId: "forged", subject: "bob", actions: [], expectedRevision: await revision() }), /untrusted handle/);
  });
  await check("core schema version missing also blocks policy management, with no partial grant change", async () => {
    const before = await revision();
    await admin.query("DELETE FROM media_core.schema_meta");
    try {
      await assert.rejects(change("core-incompatible", [], policy), error => rootCode(error) === "schema_incompatible");
      await assert.rejects(ledger.saveObjectVersion(bob, save("core-incompatible")), error => rootCode(error) === "schema_incompatible");
    } finally { await admin.query("INSERT INTO media_core.schema_meta VALUES(1)"); }
    assert.equal(await revision(), before);
  });
  report.policyLockObservations = observedLocks;
  report.identityBoundary = "synthetic opaque human handles; project grants persisted; no IdP/session/Agent revocation proof";
}
