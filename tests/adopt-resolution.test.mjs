import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeResolution, PostgresAdoption } from "../src/postgres/adoption.mjs";
const input = () => ({ projectId: "P", operationId: "11111111-1111-4111-8111-111111111111", commandId: "resolve", expectedGeneration: 1,
  decision: "terminate", assigneeSubject: null, reason: "explicit disposition" });
test("resolution requires explicit reason, generation and decision-specific assignee", () => {
  for (const change of [{ reason: " " }, { expectedGeneration: 0 }, { decision: "resume" }, { assigneeSubject: "user" },
    { decision: "transfer" }, { actor: "admin" }, { spaceId: "other" }])
    assert.throws(() => normalizeResolution({ ...input(), ...change }), { code: "invalid_input" });
  assert.equal(normalizeResolution({ ...input(), decision: "transfer", assigneeSubject: "user" }).assigneeSubject, "user");
});
test("Agent cannot resolve and worker must provide an execution generation", async () => {
  const service = new PostgresAdoption({ connect() { throw new Error("must not connect"); } }, {
    authenticate: () => ({ kind: "agent" }), authorize: () => true, authenticateWorker: () => null,
  });
  await assert.rejects(service.resolve({}, input()), { code: "unsupported_identity" });
  await assert.rejects(service.run({}, { projectId: "P", operationId: input().operationId }), { code: "invalid_input" });
});
