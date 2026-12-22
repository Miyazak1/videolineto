import { test } from "node:test";
import assert from "node:assert/strict";
import { AsyncTransactions } from "../src/async-transactions.mjs";

function fixture(query = async text => ({ command: text })) {
  const calls = [], releases = [];
  let connections = 0;
  const runner = new AsyncTransactions({ connect: async () => {
    connections++;
    return { query: async (text, values) => { calls.push(text); return query(text, values); },
      release: destroy => releases.push(destroy) };
  } });
  return { runner, calls, releases, connections: () => connections };
}
const deferred = () => {
  let resolve; const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
};

test("awaits callback; scoped client closes after commit", async () => {
  const f = fixture(), gate = deferred(), entered = deferred(); let escaped;
  const result = f.runner.transaction(async tx => {
    escaped = tx; entered.resolve(); await gate.promise;
    await tx.query("SELECT $1", [7]); return 7;
  });
  await entered.promise;
  assert.deepEqual(f.calls, ["BEGIN"]);
  gate.resolve(); assert.equal(await result, 7);
  assert.deepEqual(f.calls, ["BEGIN", "SELECT $1", "COMMIT"]);
  assert.throws(() => escaped.query("SELECT 1"), { code: "transaction_closed" });
  assert.deepEqual(f.releases, [false]);
});

test("callback failure rolls back and retains original cause", async () => {
  const f = fixture(), cause = new Error("business failure");
  await assert.rejects(f.runner.transaction(async tx => {
    await tx.query("INSERT INTO fixture VALUES ($1)", [1]); throw cause;
  }), error => error.outcome === "rolled_back" && error.cause === cause);
  assert.equal(f.calls.at(-1), "ROLLBACK"); assert.deepEqual(f.releases, [false]);
});

test("caught SQL error cannot be returned as successful transaction", async () => {
  const cause = new Error("query failure");
  const f = fixture(async text => { if (text.startsWith("SELECT")) throw cause; return { command: text }; });
  await assert.rejects(f.runner.transaction(async tx => {
    try { await tx.query("SELECT fail"); } catch {}
    return "apparently okay";
  }), error => error.outcome === "rolled_back" && error.cause === cause);
  assert.ok(!f.calls.includes("COMMIT"));
});

test("unfinished query drains before rollback, never leaks into reused connection", async () => {
  const gate = deferred(), entered = deferred();
  const f = fixture(async text => {
    if (text.startsWith("SELECT")) { entered.resolve(); await gate.promise; }
    return { command: text };
  });
  const result = f.runner.transaction(tx => { tx.query("SELECT slow"); });
  const rejected = assert.rejects(result, error => error.outcome === "rolled_back" &&
    error.cause.code === "transaction_work_unfinished");
  await entered.promise; assert.deepEqual(f.releases, []);
  gate.resolve(); await rejected;
  assert.deepEqual(f.calls, ["BEGIN", "SELECT slow", "ROLLBACK"]);
});

test("lost commit response destroys client, outcome unknown, no retry/rollback", async () => {
  const f = fixture(async text => { if (text === "COMMIT") throw new Error("socket lost"); return { command: text }; });
  await assert.rejects(f.runner.transaction(async tx => tx.query("SELECT 1")), { code: "commit_unknown", outcome: "unknown" });
  assert.equal(f.connections(), 1); assert.deepEqual(f.releases, [true]);
  assert.ok(!f.calls.includes("ROLLBACK"));
});

test("COMMIT returning ROLLBACK cannot be reported as success", async () => {
  const f = fixture(async text => ({ command: text === "COMMIT" ? "ROLLBACK" : text }));
  await assert.rejects(f.runner.transaction(() => 1), { code: "commit_not_confirmed", outcome: "unknown" });
  assert.deepEqual(f.releases, [true]);
});

test("independent concurrent calls acquire distinct clients without false nesting", async () => {
  const f = fixture(), gate = deferred(), entered = deferred();
  const first = f.runner.transaction(async () => { entered.resolve(); await gate.promise; });
  await entered.promise;
  await f.runner.transaction(tx => tx.query("SELECT 2"));
  gate.resolve(); await first;
  assert.equal(f.connections(), 2); assert.deepEqual(f.releases, [false, false]);
});

test("rollback failure retains both errors and destroys client", async () => {
  const original = new Error("work"), rollback = new Error("socket");
  const f = fixture(async text => { if (text === "ROLLBACK") throw rollback; return { command: text }; });
  await assert.rejects(f.runner.transaction(() => { throw original; }), error =>
    error.code === "rollback_failed" && error.cause === original && error.rollbackError === rollback);
  assert.deepEqual(f.releases, [true]);
});

test("nested same-runner transaction rejected before acquiring another client", async () => {
  const f = fixture();
  await assert.rejects(f.runner.transaction(() => f.runner.transaction(() => {})), error =>
    error.outcome === "rolled_back" && error.cause.code === "nested_transaction");
  assert.equal(f.connections(), 1);
});

test("connection/begin failures do not execute callback", async () => {
  let ran = false;
  const disconnected = new AsyncTransactions({ connect: async () => { throw new Error("offline"); } });
  await assert.rejects(disconnected.transaction(() => { ran = true; }), { code: "connection_failed", outcome: "not_started" });
  const f = fixture(async () => { throw new Error("begin failed"); });
  await assert.rejects(f.runner.transaction(() => { ran = true; }), { code: "begin_failed" });
  assert.equal(ran, false); assert.deepEqual(f.releases, [true]);
});

test("repository API refuses transaction controls and multiple statements", async () => {
  const f = fixture();
  for (const sql of ["COMMIT", "BEGIN", "SELECT 1; SELECT 2", "SET ROLE other"]) {
    await assert.rejects(f.runner.transaction(tx => tx.query(sql)), { outcome: "rolled_back" });
  }
  assert.ok(!f.calls.includes("COMMIT"));
});
