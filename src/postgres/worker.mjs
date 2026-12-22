import { randomUUID } from "node:crypto";
import { AsyncTransactions } from "../async-transactions.mjs";
import { demand, digest } from "../domain.mjs";
import { encodeRecoveryCursor, decodeRecoveryCursor } from "./recovery-cursor.mjs";
const uuid = value => demand(typeof value === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value), "invalid_input", "invalid UUID");
const id = value => demand(typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(value), "invalid_input", "invalid identifier");
const fields = (value, keys) => demand(value && Object.getPrototypeOf(value) === Object.prototype && keys.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => keys.includes(key)), "invalid_input", "invalid envelope");
export function normalizeWorkerRequest(verb, input) {
  const extra = verb === "claim" ? ["leaseSeconds"] : verb === "renew" ? ["generation", "leaseToken", "leaseSeconds"] :
    verb === "completeLocal" ? ["generation", "leaseToken", "value"] : verb === "recover" ? ["expectedGeneration"] : verb === "requestReconciliation" ? ["expectedGeneration", "reason"] : [];
  demand(["claim", "renew", "completeLocal", "recover", "inspect", "requestReconciliation"].includes(verb), "invalid_input", "unknown worker verb");
  fields(input, ["projectId", "stepId", ...(verb === "inspect" ? [] : ["commandId"]), ...extra]); id(input.projectId); uuid(input.stepId);
  if (verb !== "inspect") uuid(input.commandId);
  if (Object.hasOwn(input, "leaseSeconds")) demand(Number.isInteger(input.leaseSeconds) && input.leaseSeconds>=1 && input.leaseSeconds<=30, "invalid_input", "lease must be 1..30 seconds");
  if (Object.hasOwn(input, "generation")) { demand(Number.isSafeInteger(input.generation) && input.generation>0 && input.generation<2147483647, "invalid_input", "invalid generation"); uuid(input.leaseToken); }
  if (["recover", "requestReconciliation"].includes(verb)) demand(Number.isSafeInteger(input.expectedGeneration) && input.expectedGeneration>=0 && input.expectedGeneration<2147483647, "invalid_input", "invalid recovery generation");
  if (verb === "requestReconciliation") demand(typeof input.reason === "string" && input.reason.trim().length>0 && input.reason.length<=500, "invalid_input", "explicit reconciliation reason required");
  if (verb === "completeLocal") demand(typeof input.value === "string" && input.value.length<=2000, "invalid_input", "bounded local result required");
  return { ...input, ...(verb === "requestReconciliation" ? { reason: input.reason.trim() } : {}), stepId: input.stepId.toLowerCase(), ...(input.commandId ? { commandId: input.commandId.toLowerCase() } : {}),
    ...(input.leaseToken ? { leaseToken: input.leaseToken.toLowerCase() } : {}) };
}
export function normalizeRecoveryPage(input) {
  fields(input, ["projectId", "limit", "cursor"]); id(input.projectId);
  demand(Number.isInteger(input.limit) && input.limit>=1 && input.limit<=50, "invalid_input", "page limit must be 1..50");
  demand(input.cursor === null || (typeof input.cursor === "string" && input.cursor.length>40 && input.cursor.length<=2048 && /^[A-Za-z0-9_-]+$/.test(input.cursor)), "invalid_cursor", "opaque cursor required");
  return { projectId: input.projectId, limit: input.limit, cursor: input.cursor };
}
export class PostgresWorker {
  #tx; #authenticate; #authorize; #cursorKey;
  constructor(pool, { authenticateWorker, authorize, cursorKey } = {}) {
    if (typeof authenticateWorker !== "function" || typeof authorize !== "function") throw new TypeError("trusted scoped worker and current policy required");
    this.#tx = new AsyncTransactions(pool); this.#authenticate = authenticateWorker; this.#authorize = authorize;
    this.#cursorKey = Buffer.isBuffer(cursorKey) ? Buffer.from(cursorKey) : null;
    // Construction/startup intentionally does not scan or reset stored task states.
  }
  async #worker(handle, projectId) {
    const worker = await this.#authenticate(handle);
    demand(worker?.kind === "system" && Array.isArray(worker.projectIds) && worker.projectIds.includes(projectId), "access_denied", "scoped backend worker required");
    id(worker.spaceId); id(worker.workerId);
    return Object.freeze({ spaceId: worker.spaceId, workerId: worker.workerId });
  }
  async #load(tx, spaceId, projectId, stepId) {
    return (await tx.query(`SELECT s.*,i.actor,i.phase AS intent_phase,i.dispatch_allowed,c.source_kind,c.dispatch_enabled
      FROM media_core.worker_steps s JOIN media_core.external_intents i ON (i.space_id,i.project_id,i.operation_id)=(s.space_id,s.project_id,s.operation_id)
      JOIN media_core.business_tasks t ON (t.space_id,t.project_id,t.task_id)=(s.space_id,s.project_id,s.task_id)
      JOIN media_core.synthetic_capabilities c ON (c.space_id,c.id,c.version)=(t.space_id,t.capability_id,t.capability_version)
      WHERE s.space_id=$1 AND s.project_id=$2 AND s.step_id=$3`, [spaceId, projectId, stepId])).rows[0];
  }
  async #context(tx, worker, request) {
    const meta = await tx.query("SELECT version FROM media_core.worker_schema_meta");
    demand(meta.rowCount === 1 && meta.rows[0].version === 1, "schema_incompatible", "worker schema incompatible");
    const budget = await tx.query("SELECT version FROM media_core.budget_schema_meta");
    demand(budget.rowCount === 1 && budget.rows[0].version === 1, "schema_incompatible", "budget schema incompatible");
    const first = await this.#load(tx, worker.spaceId, request.projectId, request.stepId);
    demand(first, "access_denied", "step unavailable");
    for (const action of ["task.execute", "task.read", "object.read", "operation.read"])
      demand(await this.#authorize(tx, first.actor, { projectId: request.projectId, action }) === true, "access_denied", "current task policy denied");
    await tx.query("SELECT id FROM media_core.projects WHERE space_id=$1 AND id=$2 FOR UPDATE", [worker.spaceId, request.projectId]);
    await tx.query("SELECT operation_id FROM media_core.external_intents WHERE space_id=$1 AND project_id=$2 AND operation_id=$3 FOR SHARE", [worker.spaceId, request.projectId, first.operation_id]);
    await tx.query("SELECT step_id FROM media_core.worker_steps WHERE space_id=$1 AND project_id=$2 AND step_id=$3 FOR UPDATE", [worker.spaceId, request.projectId, request.stepId]);
    const row = await this.#load(tx, worker.spaceId, request.projectId, request.stepId);
    demand(row?.source_kind === "synthetic" && row.dispatch_enabled === false && row.dispatch_allowed === false, "external_dispatch_disabled", "only synthetic local preflight is supported");
    return row;
  }
  async #active(tx, row) {
    return (await tx.query("SELECT lease_until>clock_timestamp() AS active FROM media_core.worker_steps WHERE space_id=$1 AND project_id=$2 AND step_id=$3",
      [row.space_id, row.project_id, row.step_id])).rows[0]?.active === true;
  }
  async #view(tx, row) {
    return { scope: { spaceId: row.space_id, projectId: row.project_id }, stepId: row.step_id, operationId: row.operation_id, taskId: row.task_id,
      state: row.state, currentState: row.state, generation: row.generation, currentGeneration: row.generation, leaseWorkerId: row.lease_worker_id, leaseUntil: row.lease_until?.toISOString() ?? null,
      leaseActive: row.state === "leased" && row.intent_phase === "intentRecorded" && await this.#active(tx, row), requiresReconciliation: row.intent_phase === "unknown" || row.state === "reconcile", dispatchAllowed: false };
  }
  async #event(tx, row, event) {
    await tx.query("INSERT INTO media_core.worker_events VALUES ($1,$2,$3,$4,$5,$6)", [row.space_id, row.project_id, row.step_id, randomUUID(), row.generation, event]);
  }
  async #operate(handle, input, verb, execute) {
    const request = normalizeWorkerRequest(verb, input), worker = await this.#worker(handle, request.projectId), hash = digest({ verb, worker, ...request });
    return this.#tx.transaction(async tx => {
      const row = await this.#context(tx, worker, request), scope = [worker.spaceId, request.projectId];
      if (verb === "inspect") return this.#view(tx, row);
      const prior = (await tx.query("SELECT * FROM media_core.worker_commands WHERE space_id=$1 AND project_id=$2 AND command_id=$3", [...scope, request.commandId])).rows[0];
      if (prior) {
        demand(prior.worker_id === worker.workerId && prior.input_digest === hash, "command_conflict", "worker command conflict");
        const result = prior.result;
        return { ...result, currentState: row.state, currentGeneration: row.generation, requiresReconciliation: row.intent_phase === "unknown" || row.state === "reconcile",
          leaseActive: row.state === "leased" && row.intent_phase === "intentRecorded" && row.generation === result.generation && row.lease_worker_id === worker.workerId && await this.#active(tx, row) };
      }
      const result = await execute(tx, row, request, worker);
      await tx.query("INSERT INTO media_core.worker_commands VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)", [...scope, request.commandId, request.stepId, worker.workerId, hash, JSON.stringify(result)]);
      return result;
    });
  }
  inspect(handle, input) { return this.#operate(handle, input, "inspect"); }
  listRecovery(handle, input) { return this.#page(handle, input, false); }
  listReconciliations(handle, input) { return this.#page(handle, input, true); }
  async #page(handle, input, queueOnly) {
    const request = normalizeRecoveryPage(input), worker = await this.#worker(handle, request.projectId), view = queueOnly ? "reconciliation" : "recovery";
    demand(this.#cursorKey?.length===32, "cursor_key_unavailable", "backend cursor key required");
    const cursor = request.cursor ? decodeRecoveryCursor(this.#cursorKey, request.cursor) : null;
    if (cursor) {
      fields(cursor, ["spaceId", "projectId", "view", "afterStepId", "upperStepId", "expiresAt"]);
      uuid(cursor.afterStepId); uuid(cursor.upperStepId);
      demand(cursor.spaceId === worker.spaceId && cursor.projectId === request.projectId && cursor.view === view && cursor.afterStepId<=cursor.upperStepId,
        "invalid_cursor", "cursor scope/view mismatch");
    }
    return this.#tx.transaction(async tx => {
      const now = (await tx.query("SELECT clock_timestamp() AS now")).rows[0].now;
      if (cursor) demand(Number.isFinite(Date.parse(cursor.expiresAt)) && Date.parse(cursor.expiresAt)>now.getTime(), "invalid_cursor", "cursor expired");
      const expiresAt = cursor?.expiresAt ?? new Date(now.getTime()+300000).toISOString();
      for (const table of ["worker_schema_meta", "budget_schema_meta"]) {
        const meta = await tx.query(`SELECT version FROM media_core.${table}`);
        demand(meta.rowCount === 1 && meta.rows[0].version === 1, "schema_incompatible", "recovery schema incompatible");
      }
      const scope = [worker.spaceId, request.projectId], predicate = queueOnly ?
        "AND EXISTS (SELECT 1 FROM media_core.worker_reconciliation_requests q WHERE (q.space_id,q.project_id,q.step_id,q.generation)=(s.space_id,s.project_id,s.step_id,s.generation))" : "";
      const upper = cursor?.upperStepId ?? (await tx.query(`SELECT s.step_id FROM media_core.worker_steps s WHERE s.space_id=$1 AND s.project_id=$2 ${predicate} ORDER BY s.step_id DESC LIMIT 1`, scope)).rows[0]?.step_id;
      if (!upper) return { scope: { spaceId: worker.spaceId, projectId: request.projectId }, view, entries: [], nextCursor: null };
      const params = [...scope, cursor?.afterStepId ?? null, upper];
      const first = (await tx.query(`SELECT i.actor FROM media_core.worker_steps s JOIN media_core.external_intents i
        ON (i.space_id,i.project_id,i.operation_id)=(s.space_id,s.project_id,s.operation_id)
        WHERE s.space_id=$1 AND s.project_id=$2 AND ($3::uuid IS NULL OR s.step_id>$3) AND s.step_id<=$4 ${predicate} ORDER BY s.step_id LIMIT 1`, params)).rows[0];
      if (!first) return { scope: { spaceId: worker.spaceId, projectId: request.projectId }, view, entries: [], nextCursor: null };
      const permissions = new Map();
      const allowed = async actor => {
        const key = digest(actor); if (permissions.has(key)) return permissions.get(key);
        for (const action of ["task.execute", "task.read", "object.read", "operation.read"])
          if (await this.#authorize(tx, actor, { projectId: request.projectId, action }) !== true) { permissions.set(key, false); return false; }
        permissions.set(key, true); return true;
      };
      // Acquire the authorization guard before project read locks, matching writer order.
      await allowed(first.actor);
      await tx.query("SELECT id FROM media_core.projects WHERE space_id=$1 AND id=$2 FOR SHARE", scope);
      const page = (await tx.query(`SELECT s.step_id FROM media_core.worker_steps s WHERE s.space_id=$1 AND s.project_id=$2
        AND ($3::uuid IS NULL OR s.step_id>$3) AND s.step_id<=$4 ${predicate} ORDER BY s.step_id LIMIT $5`, [...params, request.limit + 1])).rows;
      const selected = page.slice(0, request.limit), entries = [];
      for (const item of selected) {
        const row = await this.#load(tx, worker.spaceId, request.projectId, item.step_id);
        if (!row || !await allowed(row.actor)) continue;
        demand(row.source_kind === "synthetic" && row.dispatch_enabled === false && row.dispatch_allowed === false, "external_dispatch_disabled", "only local synthetic recovery is supported");
        const entry = await this.#view(tx, row);
        entry.classification = entry.requiresReconciliation ? "reconciliationRequired" : row.state === "localCompleted" ? "localCompleted" : row.state === "leased" ? (entry.leaseActive ? "activeLease" : "expiredLocalLease") : "readyLocal";
        if (queueOnly) {
          const queue = (await tx.query("SELECT queue_id,reason,state FROM media_core.worker_reconciliation_requests WHERE space_id=$1 AND project_id=$2 AND step_id=$3 AND generation=$4", [...scope, row.step_id, row.generation])).rows[0];
          entry.reconciliation = { queueId: queue.queue_id, reason: queue.reason, state: queue.state, providerQueryAllowed: false };
        }
        entries.push(entry);
      }
      return { scope: { spaceId: worker.spaceId, projectId: request.projectId }, view, entries,
        nextCursor: page.length>request.limit ? encodeRecoveryCursor(this.#cursorKey, { spaceId: worker.spaceId, projectId: request.projectId, view, afterStepId: selected.at(-1).step_id, upperStepId: upper, expiresAt }) : null };
    });
  }
  requestReconciliation(handle, input) {
    return this.#operate(handle, input, "requestReconciliation", async (tx, row, request, worker) => {
      demand(row.generation === request.expectedGeneration, "stale_generation", "re-read original step");
      demand(row.intent_phase === "unknown" || row.state === "reconcile", "not_reconciliation_candidate", "explicit unresolved operation required");
      await tx.query(`INSERT INTO media_core.worker_reconciliation_requests(space_id,project_id,step_id,generation,queue_id,worker_id,reason)
        VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(space_id,project_id,step_id,generation) DO NOTHING`,
      [row.space_id, row.project_id, row.step_id, row.generation, randomUUID(), worker.workerId, request.reason]);
      const queued = (await tx.query("SELECT queue_id,reason FROM media_core.worker_reconciliation_requests WHERE space_id=$1 AND project_id=$2 AND step_id=$3 AND generation=$4",
        [row.space_id, row.project_id, row.step_id, row.generation])).rows[0];
      return { ...await this.#view(tx, row), queueId: queued.queue_id, queueState: "pending", queueReason: queued.reason, providerQueryAllowed: false };
    });
  }
  claim(handle, input) {
    return this.#operate(handle, input, "claim", async (tx, row, request, worker) => {
      demand(row.intent_phase === "intentRecorded" && row.state !== "reconcile", "needs_reconciliation", "query original operation; never requeue unknown");
      demand(row.state === "ready", "step_not_ready", "step must be explicitly ready");
      demand(row.generation < 2147483646, "generation_exhausted", "generation exhausted");
      const token = randomUUID(), attempt = randomUUID();
      const updated = (await tx.query(`UPDATE media_core.worker_steps SET state='leased',generation=generation+1,lease_worker_id=$4,lease_token=$5,
        lease_until=clock_timestamp()+$6::integer*interval '1 second' WHERE space_id=$1 AND project_id=$2 AND step_id=$3 RETURNING *`,
      [row.space_id, row.project_id, row.step_id, worker.workerId, token, request.leaseSeconds])).rows[0];
      Object.assign(row, updated);
      await tx.query("INSERT INTO media_core.worker_attempts VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [row.space_id, row.project_id, row.step_id, row.generation, attempt, worker.workerId, token, row.lease_until]);
      await this.#event(tx, row, "claimed");
      return { ...await this.#view(tx, row), attemptId: attempt, leaseToken: token };
    });
  }
  async #lease(tx, row, request, worker) {
    demand(row.state === "leased" && row.generation === request.generation && row.lease_worker_id === worker.workerId && row.lease_token === request.leaseToken && await this.#active(tx, row), "lease_lost", "current unexpired lease required");
    demand(row.intent_phase === "intentRecorded", "needs_reconciliation", "intent requires reconciliation");
  }
  renew(handle, input) {
    return this.#operate(handle, input, "renew", async (tx, row, request, worker) => {
      await this.#lease(tx, row, request, worker);
      const updated = (await tx.query(`UPDATE media_core.worker_steps SET lease_until=GREATEST(lease_until,clock_timestamp()+$4::integer*interval '1 second')
        WHERE space_id=$1 AND project_id=$2 AND step_id=$3 AND lease_until>clock_timestamp() RETURNING *`,
      [row.space_id, row.project_id, row.step_id, request.leaseSeconds])).rows[0];
      demand(updated, "lease_lost", "lease expired before renewal"); Object.assign(row, updated); await this.#event(tx, row, "renewed");
      return this.#view(tx, row);
    });
  }
  completeLocal(handle, input) {
    return this.#operate(handle, input, "completeLocal", async (tx, row, request, worker) => {
      await this.#lease(tx, row, request, worker);
      const updated = (await tx.query(`UPDATE media_core.worker_steps SET state='localCompleted',lease_worker_id=NULL,lease_token=NULL,lease_until=NULL
        WHERE space_id=$1 AND project_id=$2 AND step_id=$3 AND lease_until>clock_timestamp() RETURNING *`, [row.space_id, row.project_id, row.step_id])).rows[0];
      demand(updated, "lease_lost", "lease expired before completion"); Object.assign(row, updated);
      await tx.query("INSERT INTO media_core.worker_local_results VALUES ($1,$2,$3,$4,$5)", [row.space_id, row.project_id, row.step_id, row.generation, request.value]);
      await this.#event(tx, row, "localCompleted"); return this.#view(tx, row);
    });
  }
  recover(handle, input) {
    return this.#operate(handle, input, "recover", async (tx, row, request) => {
      demand(row.generation === request.expectedGeneration, "stale_generation", "re-read original step");
      let state = row.state;
      if (row.intent_phase === "unknown" && row.state !== "localCompleted") state = "reconcile";
      else if (row.state === "leased" && !await this.#active(tx, row)) state = "ready";
      if (state !== row.state) {
        await tx.query("UPDATE media_core.worker_steps SET state=$4,lease_worker_id=NULL,lease_token=NULL,lease_until=NULL WHERE space_id=$1 AND project_id=$2 AND step_id=$3", [row.space_id, row.project_id, row.step_id, state]);
        Object.assign(row, { state, lease_worker_id: null, lease_token: null, lease_until: null }); await this.#event(tx, row, state === "ready" ? "expiredLocalLease" : "requiresReconciliation");
      }
      return this.#view(tx, row);
    });
  }
}
