import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeGrantChange, PostgresProjectPolicy } from "../src/postgres/project-policy.mjs";
const input = () => ({ projectId: "A", commandId: "grant", subject: "user", actions: ["object.write", "object.read"], expectedRevision: 1 });
test("grant changes reject self-reported scope, unknown/duplicate/sparse actions and invalid revision", () => {
  for (const change of [{ spaceId: "T" }, { actions: ["review.approve"] }, { actions: ["object.read", "object.read"] },
    { actions: [,] }, { expectedRevision: 0 }, { expectedRevision: 2147483647 }])
    assert.throws(() => normalizeGrantChange({ ...input(), ...change }), { code: "invalid_input" });
});
test("grant action snapshot is copied, sorted and permits explicit empty revocation", () => {
  const request = input(), result = normalizeGrantChange(request);
  request.actions.push("policy.manage"); assert.deepEqual(result.actions, ["object.read", "object.write"]);
  assert.deepEqual(normalizeGrantChange({ ...input(), actions: [] }).actions, []);
});
test("policy management requires a trusted authentication adapter", () => {
  assert.throws(() => new PostgresProjectPolicy({ connect() {} }), TypeError);
});
test("Agent cannot modify project grants before acquiring any connection", async () => {
  let calls = 0;
  const policy = new PostgresProjectPolicy({ connect: () => calls++ }, { authenticate: () => ({ kind: "agent" }) });
  await assert.rejects(policy.setGrants({}, input()), { code: "unsupported_identity" });
  assert.equal(calls, 0);
});
