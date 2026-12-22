import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { encodeRecoveryCursor, decodeRecoveryCursor } from "../src/postgres/recovery-cursor.mjs";
import { normalizeRecoveryPage, normalizeWorkerRequest } from "../src/postgres/worker.mjs";
test("cursor encrypts metadata and fails on tamper, wrong or missing backend key", () => {
  const key = randomBytes(32), payload = { spaceId: "private-space", projectId: "P" }, token = encodeRecoveryCursor(key, payload);
  assert.deepEqual(decodeRecoveryCursor(key, token), payload); assert.ok(!Buffer.from(token, "base64url").includes(Buffer.from("private-space")));
  assert.throws(() => decodeRecoveryCursor(randomBytes(32), token), { code: "invalid_cursor" });
  assert.throws(() => decodeRecoveryCursor(key, (token[0]==='A'?'B':'A')+token.slice(1)), { code: "invalid_cursor" });
  assert.throws(() => encodeRecoveryCursor(null, payload), { code: "cursor_key_unavailable" });
});
test("pages reject unbounded limits, raw cursors and caller authorization fields", () => {
  for (const change of [{ limit: 0 }, { limit: 51 }, { limit: 1.5 }, { cursor: {} }, { spaceId: "other" }])
    assert.throws(() => normalizeRecoveryPage({ projectId: "P", limit: 2, cursor: null, ...change }));
});
test("queue request requires an original generation and explicit bounded reason", () => {
  const input = { projectId: "P", stepId: "11111111-1111-4111-8111-111111111111", commandId: "22222222-2222-4222-8222-222222222222", expectedGeneration: 0, reason: "review" };
  assert.equal(normalizeWorkerRequest("requestReconciliation", input).reason, "review");
  for (const change of [{ expectedGeneration: -1 }, { reason: " " }, { reason: "x".repeat(501) }, { providerQuery: true }])
    assert.throws(() => normalizeWorkerRequest("requestReconciliation", { ...input, ...change }), { code: "invalid_input" });
});
