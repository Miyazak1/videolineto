import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeSave, PostgresCommandLedger } from "../src/postgres/command-ledger.mjs";
const request = () => ({ projectId: "P", commandId: "C", objectId: "O", expectedRevision: 0, payload: { n: null } });
test("envelope rejects self-reported space, revision overflow and non-JSON data", () => {
  for (const change of [{ spaceId: "other" }, { expectedRevision: 2147483647 }, { payload: { n: NaN } },
    { payload: new Date() }, { payload: { n: undefined } }, { payload: [, 1] }, { payload: "a".repeat(100001) }])
    assert.throws(() => normalizeSave({ ...request(), ...change }), { code: "invalid_input" });
});
test("normalized payload is detached before asynchronous identity resolution", () => {
  const input = request(), normalized = normalizeSave(input);
  input.payload.n = "changed"; assert.equal(normalized.payload.n, null);
});
test("missing trusted adapters fail closed", () => {
  assert.throws(() => new PostgresCommandLedger({ connect() {} }), TypeError);
});
test("unsupported Agent identity rejected before any database connection", async () => {
  let connects = 0;
  const ledger = new PostgresCommandLedger({ connect: () => { connects++; } }, {
    authenticate: () => ({ kind: "agent", spaceId: "S", subject: "a", delegationId: "d" }), authorize: () => true,
  });
  await assert.rejects(ledger.saveObjectVersion({}, request()), { code: "unsupported_identity" });
  assert.equal(connects, 0);
});
