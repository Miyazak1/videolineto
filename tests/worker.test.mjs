import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeWorkerRequest, PostgresWorker } from "../src/postgres/worker.mjs";
const input = () => ({ projectId: "P", stepId: "11111111-1111-4111-8111-111111111111", commandId: "22222222-2222-4222-8222-222222222222", leaseSeconds: 5 });
test("worker request limits lease and disallows caller identity, timestamps and generation overrides", () => {
  for (const change of [{ leaseSeconds: 0 }, { leaseSeconds: 31 }, { leaseSeconds: 1.5 }, { workerId: "owner" }, { spaceId: "other" }, { leaseUntil: "2099" }, { generation: 99 }])
    assert.throws(() => normalizeWorkerRequest("claim", { ...input(), ...change }), { code: "invalid_input" });
  assert.equal(normalizeWorkerRequest("claim", input()).leaseSeconds, 5);
});
test("scoped backend identity is mandatory before querying a lease", async () => {
  assert.throws(() => new PostgresWorker({ connect() {} }), TypeError);
  const service = new PostgresWorker({ connect() { throw new Error("must not connect"); } }, { authenticateWorker: () => ({ kind: "human" }), authorize: () => true });
  await assert.rejects(service.claim({}, input()), { code: "access_denied" });
});
test("completion and recovery cannot omit fence or invent a state", () => {
  assert.throws(() => normalizeWorkerRequest("completeLocal", { projectId: "P", stepId: input().stepId, commandId: input().commandId, value: "fake" }), { code: "invalid_input" });
  assert.throws(() => normalizeWorkerRequest("recover", { projectId: "P", stepId: input().stepId, commandId: input().commandId, expectedGeneration: -1 }), { code: "invalid_input" });
});
