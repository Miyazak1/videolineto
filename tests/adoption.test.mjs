import { test } from "node:test";
import assert from "node:assert/strict";
import { mapConfiguration, normalizeAdoption, PostgresAdoption } from "../src/postgres/adoption.mjs";
const definition = { fields: [{ id: "name", type: "text", required: true }, { id: "count", type: "number", required: false }] };
test("typed mapping requires explicit sources, preserves null and zero without coercion", () => {
  assert.deepEqual(mapConfiguration({ title: "test", n: 0 }, definition, { name: "title", count: "n" }), { name: "test", count: 0 });
  assert.deepEqual(mapConfiguration({ title: "test", n: null }, definition, { name: "title", count: "n" }), { name: "test", count: null });
  for (const [source, mapping] of [[{ title: "" }, { name: "title" }], [{ title: "test", n: "0" }, { name: "title", count: "n" }],
    [{ title: "test" }, { name: "missing" }], [{ title: "test" }, {}], [{ title: "test" }, { name: "title", alien: "title" }]])
    assert.throws(() => mapConfiguration(source, definition, mapping), { code: "invalid_mapping" });
});
test("adoption snapshot rejects self-reported scope and detaches mappings", () => {
  const input = { projectId: "A", commandId: "adopt", sourceSnapshotId: "11111111-1111-4111-8111-111111111111", expectedRevision: 1,
    targetTemplateId: "T", targetTemplateVersion: 2, mapping: { name: "title" } };
  const normalized = normalizeAdoption(input); input.mapping.name = "changed"; assert.equal(normalized.mapping.name, "title");
  const upper = { ...input, sourceSnapshotId: "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA" };
  assert.equal(normalizeAdoption(upper).sourceSnapshotId, upper.sourceSnapshotId.toLowerCase());
  assert.throws(() => normalizeAdoption({ ...input, spaceId: "other" }), { code: "invalid_input" });
});
test("no worker or policy fallback; Agent cannot prepare adoption", async () => {
  assert.throws(() => new PostgresAdoption({ connect() {} }, { authenticate() {}, authorize() {} }), TypeError);
  const service = new PostgresAdoption({ connect() { throw new Error("must not connect"); } }, {
    authenticate: () => ({ kind: "agent" }), authorize: () => true, authenticateWorker: () => null,
  });
  await assert.rejects(service.prepare({}, { projectId: "A", commandId: "c", sourceSnapshotId: "11111111-1111-4111-8111-111111111111",
    expectedRevision: 1, targetTemplateId: "T", targetTemplateVersion: 2, mapping: {} }), { code: "unsupported_identity" });
  await assert.rejects(service.run({}, { projectId: "A", operationId: "11111111-1111-4111-8111-111111111111", expectedGeneration: 1 }), { code: "access_denied" });
});
