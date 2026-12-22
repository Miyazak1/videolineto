import assert from "node:assert/strict";
import fs from "node:fs";
import { PostgresCommandLedger } from "../../src/postgres/command-ledger.mjs";

export async function verifyCommandLedger({ admin, pool, check, report }) {
  const sql = fs.readFileSync(new URL("../../src/postgres/schema-v1.sql", import.meta.url), "utf8");
  await admin.query(`BEGIN; ${sql} COMMIT;`);
  await admin.query(`INSERT INTO media_core.projects(space_id,id) VALUES ('S','A'),('S','B'),('T','A');
    GRANT USAGE ON SCHEMA media_core TO media_fixture_runtime;
    GRANT SELECT ON ALL TABLES IN SCHEMA media_core TO media_fixture_runtime;
    GRANT INSERT ON media_core.command_claims,media_core.objects,media_core.object_versions,media_core.command_operations,media_core.audit_events TO media_fixture_runtime;
    GRANT UPDATE(current_revision) ON media_core.objects TO media_fixture_runtime;
    GRANT UPDATE(lock_token) ON media_core.projects TO media_fixture_runtime`);
  const identities = new WeakMap(), allowed = new Set();
  const human = (spaceId, subject) => { const handle = Object.freeze({}); identities.set(handle, { spaceId, subject, kind: "human", delegationId: null }); return handle; };
  const alice = human("S", "alice"), bob = human("S", "bob"), other = human("T", "alice");
  const actions = ["object.write", "object.read", "operation.read"];
  const grant = (space, subject, project, action) => allowed.add(JSON.stringify([space, subject, project, action]));
  for (const [space, subject, project] of [["S", "alice", "A"], ["S", "alice", "B"], ["S", "bob", "A"], ["T", "alice", "A"]])
    for (const action of actions) grant(space, subject, project, action);
  const adapters = { authenticate: handle => {
    const actor = identities.get(handle); if (!actor) throw new Error("untrusted handle"); return actor;
  }, authorize: async (_tx, actor, { projectId, action }) => allowed.has(JSON.stringify([actor.spaceId, actor.subject, projectId, action])) };
  // In-memory policy is a synthetic adapter, NOT a central authorization/revocation proof.
  const ledger = new PostgresCommandLedger(pool, adapters);
  const input = (commandId, objectId, expectedRevision = 0, payload = { text: "合成内容", unknown: null }) =>
    ({ projectId: "A", commandId, objectId, expectedRevision, payload });
  const rejected = (promise, code) => assert.rejects(promise, error => error.outcome === "rolled_back" && error.cause?.code === code);
  const count = async table => (await admin.query(`SELECT count(*)::integer AS n FROM media_core.${table}`)).rows[0].n;

  await check("first command commits version, result and audit together; equivalent JSON replays original result", async () => {
    const first = await ledger.saveObjectVersion(alice, input("first", "object"));
    const replay = await ledger.saveObjectVersion(alice, input("first", "object", 0, { unknown: null, text: "合成内容" }));
    assert.deepEqual(replay, first);
    assert.deepEqual(await ledger.readVersion(alice, { projectId: "A", objectId: "object", revision: 1 }),
      { objectId: "object", revision: 1, payload: { text: "合成内容", unknown: null } });
    assert.equal(await count("object_versions"), 1); assert.equal(await count("command_operations"), 1); assert.equal(await count("audit_events"), 1);
  });
  await check("same key different payload, actor or original target rejected before a new version", async () => {
    await rejected(ledger.saveObjectVersion(alice, input("first", "object", 0, { text: "different" })), "command_conflict");
    await rejected(ledger.saveObjectVersion(bob, input("first", "object")), "command_conflict");
    await rejected(ledger.saveObjectVersion(alice, input("first", "other-object")), "command_conflict");
    assert.equal(await count("object_versions"), 1);
  });
  await check("two overlapping backend connections submit identical command: one result, version and audit", async () => {
    const clients = new Set(), pids = new Set();
    // Both connect before either callback can complete. No scheduling sleeps.
    let arrived = 0, open; const both = new Promise(resolve => { open = resolve; });
    const concurrentPool = { connect: async () => {
      const client = await pool.connect(); clients.add(client);
      pids.add((await client.query("SELECT pg_backend_pid() AS pid")).rows[0].pid);
      if (++arrived === 2) open(); await both; return client;
    } };
    const concurrent = new PostgresCommandLedger(concurrentPool, adapters);
    const results = await Promise.all([concurrent.saveObjectVersion(alice, input("parallel", "parallel")),
      concurrent.saveObjectVersion(alice, input("parallel", "parallel"))]);
    assert.equal(clients.size, 2); assert.equal(pids.size, 2); assert.deepEqual(results[0], results[1]);
    assert.equal(await count("object_versions"), 2); assert.equal(await count("command_operations"), 2); assert.equal(await count("audit_events"), 2);
    report.concurrentBackendCount = pids.size;
  });
  await check("new command key cannot bypass optimistic object revision", async () => {
    await rejected(ledger.saveObjectVersion(alice, input("new-key", "object", 0)), "revision_conflict");
    const second = await ledger.saveObjectVersion(alice, input("second", "object", 1, { version: 2 }));
    assert.equal(second.resultRef.revision, 2);
    assert.equal((await ledger.lookupCommand(alice, { projectId: "A", commandId: "first" })).resultRef.revision, 1);
    assert.equal((await ledger.readVersion(alice, { projectId: "A", objectId: "object", revision: 1 })).payload.text, "合成内容");
  });
  await check("competing different input under one command key: one application and one conflict", async () => {
    const before = await count("command_operations");
    const results = await Promise.allSettled([ledger.saveObjectVersion(alice, input("conflict-race", "conflict-race", 0, { n: 1 })),
      ledger.saveObjectVersion(alice, input("conflict-race", "conflict-race", 0, { n: 2 }))]);
    assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    assert.equal(results.find(result => result.status === "rejected").reason.cause.code, "command_conflict");
    assert.equal(await count("command_operations"), before + 1);
  });
  await check("two fresh command keys cannot both create the same object revision", async () => {
    const results = await Promise.allSettled([ledger.saveObjectVersion(alice, input("object-race-1", "object-race")),
      ledger.saveObjectVersion(alice, input("object-race-2", "object-race"))]);
    assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    assert.equal(results.find(result => result.status === "rejected").reason.cause.code, "revision_conflict");
  });
  await check("same command/object identifiers remain independent across project and space", async () => {
    await ledger.saveObjectVersion(alice, { ...input("first", "object"), projectId: "B" });
    await ledger.saveObjectVersion(other, input("first", "object"));
    assert.equal((await ledger.lookupCommand(alice, { projectId: "B", commandId: "first" })).scope.projectId, "B");
    assert.equal((await ledger.lookupCommand(other, { projectId: "A", commandId: "first" })).scope.spaceId, "T");
  });
  await check("unknown original command returns not_found without latest fallback or resubmit permission", async () => {
    const missing = await ledger.lookupCommand(alice, { projectId: "A", commandId: "does-not-exist" });
    assert.equal(missing.businessState, "not_found"); assert.equal(missing.mayResubmit, false);
    assert.equal(missing.operationId, undefined);
  });
  await check("operation UUID lookup requires original project and space, never remaps to another scope", async () => {
    const first = await ledger.lookupCommand(alice, { projectId: "A", commandId: "first" });
    assert.deepEqual(await ledger.lookupOperation(alice, { projectId: "A", operationId: first.operationId }), first);
    for (const [handle, projectId] of [[alice, "B"], [other, "A"]]) {
      const result = await ledger.lookupOperation(handle, { projectId, operationId: first.operationId });
      assert.equal(result.businessState, "not_found"); assert.equal(result.mayResubmit, false);
      assert.equal(result.resultRef, undefined);
    }
  });
  await check("lost real commit acknowledgement is resolved by original command lookup without executing again", async () => {
    let commits = 0;
    const faultPool = { connect: async () => {
      const client = await pool.connect(); return { query: async (text, values) => {
        const result = await client.query(text, values);
        if (text === "COMMIT") { commits++; throw new Error("synthetic acknowledgement loss"); }
        return result;
      }, release: destroy => client.release(destroy) };
    } };
    const before = await count("object_versions");
    await assert.rejects(new PostgresCommandLedger(faultPool, adapters).saveObjectVersion(alice, input("lost-ack", "lost-ack")),
      { code: "commit_unknown", outcome: "unknown" });
    const original = await ledger.lookupCommand(alice, { projectId: "A", commandId: "lost-ack" });
    assert.equal(original.businessState, "applied"); assert.equal(original.originalTarget.id, "lost-ack");
    assert.equal(await count("object_versions"), before + 1); assert.equal(commits, 1);
  });
  await check("failure after business writes rolls back object, command and audit together", async () => {
    const before = await count("object_versions"), beforeOps = await count("command_operations");
    const faultPool = { connect: async () => {
      const client = await pool.connect(); return { query: (text, values) => {
        if (text.startsWith("INSERT INTO media_core.audit_events")) throw new Error("synthetic audit failure");
        return client.query(text, values);
      }, release: destroy => client.release(destroy) };
    } };
    await assert.rejects(new PostgresCommandLedger(faultPool, adapters).saveObjectVersion(alice, input("fail", "fail")), { outcome: "rolled_back" });
    assert.equal(await count("object_versions"), before); assert.equal(await count("command_operations"), beforeOps);
    assert.equal((await ledger.lookupCommand(alice, { projectId: "A", commandId: "fail" })).businessState, "not_found");
  });
  await check("current access checked on replay, lookup and immutable version read", async () => {
    const key = JSON.stringify(["S", "alice", "A", "object.read"]); allowed.delete(key);
    try {
      await rejected(ledger.saveObjectVersion(alice, input("first", "object")), "access_denied");
      await rejected(ledger.lookupCommand(alice, { projectId: "A", commandId: "first" }), "access_denied");
      await rejected(ledger.lookupOperation(alice, { projectId: "A", operationId: "11111111-1111-4111-8111-111111111111" }), "access_denied");
      await rejected(ledger.readVersion(alice, { projectId: "A", objectId: "object", revision: 1 }), "access_denied");
    } finally { allowed.add(key); }
    await assert.rejects(ledger.lookupCommand({}, { projectId: "A", commandId: "first" }), /untrusted handle/);
  });
  await check("database rejects cross-scope version/result/audit references atomically", async () => {
    // Existing object only under S/A; S/B and T/A projects exist but cannot be substituted.
    for (const scope of [["S", "B"], ["T", "A"]]) {
      await assert.rejects(pool.query("INSERT INTO media_core.object_versions VALUES ($1,$2,'parallel',2,'{}')", scope), { code: "23503" });
      await assert.rejects(pool.query(`INSERT INTO media_core.command_operations
        VALUES ($1,$2,'foreign','11111111-1111-4111-8111-111111111111','saveObjectVersion','{}',repeat('a',64),'parallel',1,now())`, scope), { code: "23503" });
    }
    const first = await ledger.lookupCommand(alice, { projectId: "A", commandId: "first" });
    await assert.rejects(pool.query("INSERT INTO media_core.audit_events VALUES ('S','B',$1,'object.version.saved')", [first.operationId]), { code: "23503" });
  });
  await check("runtime cannot rewrite history or scope; even owner is blocked by immutable triggers", async () => {
    await assert.rejects(pool.query("UPDATE media_core.object_versions SET payload='{}'"), { code: "42501" });
    await assert.rejects(pool.query("DELETE FROM media_core.command_operations"), { code: "42501" });
    await assert.rejects(pool.query("UPDATE media_core.objects SET project_id='B'"), { code: "42501" });
    await assert.rejects(admin.query("UPDATE media_core.object_versions SET payload='{}' WHERE object_id='object'"), { code: "55000" });
    await assert.rejects(admin.query("DELETE FROM media_core.command_operations WHERE command_id='first'"), { code: "55000" });
    await assert.rejects(admin.query("DELETE FROM media_core.audit_events"), { code: "55000" });
  });
  await check("invalid current-version pointer cannot commit", async () => {
    await assert.rejects(pool.query("UPDATE media_core.objects SET current_revision=999 WHERE space_id='S' AND project_id='A' AND id='object'"), { code: "23503" });
    assert.equal((await pool.query("SELECT current_revision FROM media_core.objects WHERE space_id='S' AND project_id='A' AND id='object'")).rows[0].current_revision, 2);
  });
  await check("new ledger instance recovers original command and exact result version", async () => {
    const fresh = new PostgresCommandLedger(pool, adapters);
    assert.deepEqual(await fresh.lookupCommand(alice, { projectId: "A", commandId: "first" }),
      await ledger.lookupCommand(alice, { projectId: "A", commandId: "first" }));
  });
  await check("missing schema version refuses writes", async () => {
    await admin.query("DELETE FROM media_core.schema_meta");
    try {
      await rejected(ledger.saveObjectVersion(alice, input("schema-denied", "schema-denied")), "schema_incompatible");
    } finally { await admin.query("INSERT INTO media_core.schema_meta VALUES (1)"); }
  });
}
