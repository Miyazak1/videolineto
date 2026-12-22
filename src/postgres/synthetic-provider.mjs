import { randomUUID } from "node:crypto";
import { demand } from "../domain.mjs";
const providers = new WeakMap();
const id = value => demand(typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(value), "invalid_input", "fixture namespace required");
// Closed in-memory fixture. No callbacks, URLs, SDKs, HTTP or credentials accepted.
export function createSyntheticProvider({ spaceId, providerRef, accountRef, mode = "accepted", paused = false, pauseAfterAccept = false, taskId = null }) {
  for (const value of [spaceId, providerRef, accountRef]) id(value);
  demand(["accepted", "rejected", "accepted-response-lost", "throw-before-accept"].includes(mode), "invalid_input", "unsupported synthetic scenario");
  demand(!(paused && pauseAfterAccept),"invalid_input","one synthetic barrier at a time");
  if (taskId!==null) demand(typeof taskId==='string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(taskId),"invalid_input","synthetic task UUID required");
  let release; const gate = paused || pauseAfterAccept ? new Promise(resolve => { release = resolve; }) : Promise.resolve();
  const handle = Object.freeze({}); providers.set(handle, { spaceId, providerRef, accountRef, mode, gate, release, pauseAfterAccept, taskId, calls: 0, accepted: 0, receipts: [] }); return handle;
}
export function syntheticIdentity(handle) {
  const state = providers.get(handle); demand(state, "unauthenticated_connector", "trusted synthetic connector required");
  return Object.freeze({ spaceId: state.spaceId, providerRef: state.providerRef, accountRef: state.accountRef });
}
export function syntheticStats(handle) {
  syntheticIdentity(handle); const state = providers.get(handle);
  return { calls: state.calls, accepted: state.accepted, receipts: state.receipts.map(receipt => ({ ...receipt })) };
}
export function resumeSynthetic(handle) { syntheticIdentity(handle); providers.get(handle).release?.(); }
export async function invokeSynthetic(handle, operationId) {
  syntheticIdentity(handle); const state = providers.get(handle); state.calls++; if (!state.pauseAfterAccept) await state.gate;
  if (state.mode === "throw-before-accept") throw new Error("synthetic transport uncertainty");
  const rejected = state.mode === "rejected";
  if (!rejected) state.accepted++;
  const receipt = { eventId: randomUUID(), providerTaskId: state.taskId ?? randomUUID(), correlationId: operationId,
    status: rejected ? "rejected" : "accepted", value: null };
  state.receipts.push(receipt);
  if (state.pauseAfterAccept) await state.gate;
  if (state.mode === "accepted-response-lost") throw new Error("synthetic acknowledgement lost after acceptance");
  return { ...receipt };
}
