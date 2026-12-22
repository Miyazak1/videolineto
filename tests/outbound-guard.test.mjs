import { test } from "node:test";
import assert from "node:assert/strict";
import { Socket } from "node:net";
import { denyOutboundNetwork } from "../scripts/lib/outbound-guard.mjs";

test("isolated host blocks fetch and TCP before any connection, and restores test hooks", async t => {
  const before = globalThis.fetch, connectBefore = Socket.prototype.connect;
  const guard = denyOutboundNetwork(); t.after(() => guard.restore());
  await assert.rejects(fetch("https://untrusted.example"), /disabled/);
  const socket = new Socket(); t.after(() => socket.destroy());
  assert.throws(() => socket.connect({ host: "untrusted.example", port: 443 }), /disabled/);
  assert.deepEqual(guard.snapshot(), { policy: "deny-client-tcp-and-fetch", socketAttempts: 1, fetchAttempts: 1 });
  guard.restore(); assert.equal(globalThis.fetch, before); assert.equal(Socket.prototype.connect, connectBefore);
});
