import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createSyntheticProvider, invokeSynthetic, syntheticStats } from "../src/postgres/synthetic-provider.mjs";
import { normalizeSyntheticReceipt, SyntheticDispatch } from "../src/postgres/synthetic-dispatch.mjs";
test("closed fixture distinguishes invocation, acceptance and acknowledgement loss", async () => {
  const provider = createSyntheticProvider({spaceId:"S",providerRef:"fixture",accountRef:"account",mode:"accepted-response-lost"});
  await assert.rejects(invokeSynthetic(provider,randomUUID())); const stats = syntheticStats(provider);
  assert.equal(stats.calls,1); assert.equal(stats.accepted,1); assert.equal(stats.receipts.length,1);
  await assert.rejects(invokeSynthetic({},randomUUID()),{code:"unauthenticated_connector"});
});
test("receipts cannot self-report project, space or an unsupported approval status", () => {
  const receipt = {eventId:"event",providerTaskId:"task",correlationId:null,status:"accepted",value:null};
  for (const change of [{projectId:"P"},{spaceId:"S"},{status:"approved"},{value:{role:"admin"}}])
    assert.throws(()=>normalizeSyntheticReceipt({...receipt,...change}),{code:"invalid_input"});
});
test("dispatch requires backend adapters and fixture namespace, not arbitrary URLs", () => {
  assert.throws(()=>new SyntheticDispatch({connect(){}}),TypeError);
  assert.throws(()=>createSyntheticProvider({spaceId:"S",providerRef:"https://vendor.example",accountRef:"a"}),{code:"invalid_input"});
});
