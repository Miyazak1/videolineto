import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeTask, PostgresTaskBudget, minorInteger } from "../src/postgres/task-budget.mjs";
const input = () => ({ projectId: "P", commandId: "create", businessKey: "task", sourceObjectId: "source", sourceRevision: 1, capabilityId: "cap", capabilityVersion: 1, priceVersion: "price-1" });
test("database amounts fail closed if a driver returns rounded numbers or noncanonical strings", () => {
  assert.equal(minorInteger("9007199254740993"), 9007199254740993n);
  for (const value of [9007199254740993, 1, "1.5", "01", "-1", "9223372036854775808"])
    assert.throws(() => minorInteger(value), { code: "invalid_database_amount" });
});
test("task input pins versions and rejects client scope, budget amount and billing period", () => {
  for (const change of [{ spaceId: "other" }, { amountMinor: 1 }, { currency: "USD" }, { period: "2026-01" }, { sourceRevision: 0 }, { capabilityVersion: 1.5 }])
    assert.throws(() => normalizeTask({ ...input(), ...change }), { code: "invalid_input" });
});
test("no identity/policy fallback and Agent cannot register a chargeable task", async () => {
  assert.throws(() => new PostgresTaskBudget({ connect() {} }), TypeError);
  const service = new PostgresTaskBudget({ connect() { throw new Error("must not connect"); } }, { authenticate: () => ({ kind: "agent" }), authorize: () => true });
  await assert.rejects(service.createTask({}, input()), { code: "unsupported_identity" });
});
test("reservation accepts only original task and command, never a cheaper client estimate", async () => {
  const service = new PostgresTaskBudget({ connect() { throw new Error("must not connect"); } }, { authenticate: () => null, authorize: () => true });
  await assert.rejects(service.reserveIntent({}, { projectId: "P", commandId: "reserve", taskId: "11111111-1111-4111-8111-111111111111", amountMinor: "1" }), { code: "invalid_input" });
});
