import { randomUUID } from "node:crypto";
import { AsyncTransactions, TransactionFailure } from "../async-transactions.mjs";
import { demand, digest } from "../domain.mjs";
import { normalizeWorkerRequest } from "./worker.mjs";
import { syntheticIdentity, invokeSynthetic } from "./synthetic-provider.mjs";
import { minorInteger } from "./task-budget.mjs";
const uuid = value => demand(typeof value === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value), "invalid_input", "invalid UUID");
const text = value => demand(typeof value === "string" && value.length>0 && value.length<=200, "invalid_input", "bounded provider identifier required");
export function normalizeSyntheticReceipt(input) {
  demand(input && Object.getPrototypeOf(input) === Object.prototype && Object.keys(input).length===5 &&
    ["eventId","providerTaskId","correlationId","status","value"].every(key => Object.hasOwn(input,key)), "invalid_input", "fixed receipt envelope required");
  text(input.eventId); text(input.providerTaskId); if (input.correlationId!==null) uuid(input.correlationId);
  demand(["accepted","succeeded","rejected","failed"].includes(input.status) && (input.value===null || (typeof input.value==='string' && input.value.length<=2000)), "invalid_input", "unsupported receipt");
  return { ...input, correlationId: input.correlationId?.toLowerCase() ?? null };
}
export class SyntheticDispatch {
  #tx; #worker; #authorize;
  constructor(pool, { authenticateWorker, authorize } = {}) {
    if (typeof authenticateWorker!=='function' || typeof authorize!=='function') throw new TypeError("trusted backend worker and policy required");
    this.#tx = new AsyncTransactions(pool); this.#worker = authenticateWorker; this.#authorize = authorize;
  }
  #view(row) { return { scope: { spaceId: row.space_id, projectId: row.project_id }, operationId: row.operation_id, state: row.state,
    providerTaskId: row.provider_task_id, simulationOnly: true, businessApplied: false, realDispatchAllowed: false }; }
  async #meta(tx) {
    const meta = await tx.query("SELECT version FROM media_core.synthetic_dispatch_meta");
    demand(meta.rowCount===1 && meta.rows[0].version===1, "schema_incompatible", "synthetic dispatch schema incompatible");
  }
  async submitOnce(workerHandle, connector, input) {
    // Reuse strict lease envelope; no value, URL, provider callback or caller role allowed.
    const request = normalizeWorkerRequest("renew", { ...input, leaseSeconds: 1 });
    demand(Object.keys(input).length===5 && !Object.hasOwn(input,"leaseSeconds"), "invalid_input", "fixed boundary request required");
    const worker = await this.#worker(workerHandle), identity = syntheticIdentity(connector);
    demand(worker?.kind==='system' && worker.spaceId===identity.spaceId && Array.isArray(worker.projectIds) && worker.projectIds.includes(request.projectId), "access_denied", "scoped worker required");
    const hash = digest({ workerId: worker.workerId, ...request });
    const boundary = await this.#tx.transaction(async tx => {
      await this.#meta(tx);
      const row = (await tx.query(`SELECT s.*,i.actor,i.phase,i.amount_minor,i.currency,i.period,i.dispatch_allowed,t.source_object_id,t.source_revision,
        c.provider_ref,c.account_ref,c.source_kind,c.dispatch_enabled,c.upper_bound_minor,c.currency AS capability_currency
        FROM media_core.worker_steps s JOIN media_core.external_intents i ON (i.space_id,i.project_id,i.operation_id)=(s.space_id,s.project_id,s.operation_id)
        JOIN media_core.business_tasks t ON (t.space_id,t.project_id,t.task_id)=(s.space_id,s.project_id,s.task_id)
        JOIN media_core.synthetic_capabilities c ON (c.space_id,c.id,c.version)=(t.space_id,t.capability_id,t.capability_version)
        WHERE s.space_id=$1 AND s.project_id=$2 AND s.step_id=$3`, [worker.spaceId,request.projectId,request.stepId])).rows[0];
      demand(row, "access_denied", "original step unavailable");
      for (const action of ["task.execute","budget.reserve","task.read","object.read","operation.read"])
        demand(await this.#authorize(tx,row.actor,{projectId:request.projectId,action})===true,"access_denied","current boundary policy denied");
      const scope = [worker.spaceId,request.projectId];
      await tx.query("SELECT id FROM media_core.projects WHERE space_id=$1 AND id=$2 FOR UPDATE",scope);
      demand(row.provider_ref===identity.providerRef && row.account_ref===identity.accountRef && row.source_kind==='synthetic' && row.dispatch_enabled===false && row.dispatch_allowed===false,
        "connector_mismatch","synthetic namespace mismatch");
      const prior = (await tx.query("SELECT * FROM media_core.synthetic_dispatches WHERE space_id=$1 AND project_id=$2 AND operation_id=$3 FOR UPDATE",[...scope,row.operation_id])).rows[0];
      if (prior) { demand(prior.input_digest===hash && prior.worker_id===worker.workerId,"boundary_exists","original boundary must be queried, never resubmitted"); return {created:false,row:prior}; }
      const control = (await tx.query("SELECT stopped FROM media_core.synthetic_dispatch_controls WHERE space_id=$1 AND project_id=$2 FOR SHARE",scope)).rows[0];
      demand(control && control.stopped===false,"submission_stopped","explicit synthetic control required");
      const source = (await tx.query("SELECT current_revision FROM media_core.objects WHERE space_id=$1 AND project_id=$2 AND id=$3 FOR SHARE",[...scope,row.source_object_id])).rows[0];
      demand(source?.current_revision===row.source_revision,"stale_basis","source version no longer current");
      const period = (await tx.query("SELECT active_period FROM media_core.budget_windows WHERE space_id=$1 FOR SHARE",[worker.spaceId])).rows[0];
      demand(period?.active_period===row.period,"budget_period_changed","original budget period no longer current");
      demand(row.currency===row.capability_currency && minorInteger(row.amount_minor)>=minorInteger(row.upper_bound_minor),"budget_exceeded","reservation below fixed bound/currency");
      const levels = [
        ["month_budgets","space_id=$1 AND period=$2 AND currency=$3",[worker.spaceId,row.period,row.currency]],
        ["project_budgets","space_id=$1 AND project_id=$2 AND period=$3 AND currency=$4",[...scope,row.period,row.currency]],
        ["task_budgets","space_id=$1 AND project_id=$2 AND task_id=$3 AND period=$4 AND currency=$5",[...scope,row.task_id,row.period,row.currency]],
      ];
      for (const [table,where,values] of levels) {
        const budget = (await tx.query(`SELECT reserved FROM media_core.${table} WHERE ${where} FOR SHARE`,values)).rows[0];
        demand(budget && minorInteger(budget.reserved)>=minorInteger(row.amount_minor),"budget_unavailable","original reservation no longer covered");
      }
      await tx.query("SELECT operation_id FROM media_core.external_intents WHERE space_id=$1 AND project_id=$2 AND operation_id=$3 FOR UPDATE",[...scope,row.operation_id]);
      const current = (await tx.query("SELECT * FROM media_core.worker_steps WHERE space_id=$1 AND project_id=$2 AND step_id=$3 FOR UPDATE",[...scope,request.stepId])).rows[0];
      const phase = (await tx.query("SELECT phase FROM media_core.external_intents WHERE space_id=$1 AND project_id=$2 AND operation_id=$3",[...scope,row.operation_id])).rows[0].phase;
      demand(phase==='intentRecorded',"needs_reconciliation","original intent uncertain");
      demand(current.state==='leased' && current.generation===request.generation && current.lease_worker_id===worker.workerId && current.lease_token===request.leaseToken,"lease_lost","current lease required");
      const updated = await tx.query("UPDATE media_core.worker_steps SET state='reconcile',lease_worker_id=NULL,lease_token=NULL,lease_until=NULL WHERE space_id=$1 AND project_id=$2 AND step_id=$3 AND lease_until>clock_timestamp() RETURNING step_id",[...scope,request.stepId]);
      demand(updated.rowCount===1,"lease_lost","lease expired before boundary");
      await tx.query("UPDATE media_core.external_intents SET phase='unknown' WHERE space_id=$1 AND project_id=$2 AND operation_id=$3",[...scope,row.operation_id]);
      const record = (await tx.query(`INSERT INTO media_core.synthetic_dispatches(space_id,project_id,operation_id,step_id,generation,command_id,worker_id,input_digest,provider_ref,account_ref)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,[...scope,row.operation_id,request.stepId,request.generation,request.commandId,worker.workerId,hash,identity.providerRef,identity.accountRef])).rows[0];
      return {created:true,row:record};
    });
    if (!boundary.created) return this.#view(boundary.row);
    // The permit boundary is committed. No database transaction is held over fixture I/O.
    let response;
    try { response = await invokeSynthetic(connector,boundary.row.operation_id); }
    catch { return this.#view(boundary.row); } // uncertain even when the fixture knows it accepted nothing
    let receipt;
    try { receipt = await this.archiveReceipt(connector,response); }
    catch (error) {
      // A local receipt transaction rollback cannot roll back fixture acceptance.
      throw new TransactionFailure("receipt_archive_unknown","unknown",error);
    }
    return { ...this.#view(boundary.row), state:receipt.state ?? boundary.row.state,
      providerTaskId:receipt.providerTaskId ?? boundary.row.provider_task_id, receiptId:receipt.receiptId, receiptArchived:true };
  }
  async archiveReceipt(connector,input) {
    const identity = syntheticIdentity(connector), payload = normalizeSyntheticReceipt(input), hash = digest(payload);
    return this.#tx.transaction(async tx => {
      await this.#meta(tx);
      await tx.query(`INSERT INTO media_core.synthetic_receipts VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)
        ON CONFLICT(space_id,provider_ref,account_ref,event_id) DO NOTHING`,[identity.spaceId,randomUUID(),identity.providerRef,identity.accountRef,payload.eventId,payload.providerTaskId,payload.correlationId,hash,JSON.stringify(payload)]);
      const receipt = (await tx.query("SELECT * FROM media_core.synthetic_receipts WHERE space_id=$1 AND provider_ref=$2 AND account_ref=$3 AND event_id=$4 FOR UPDATE",[identity.spaceId,identity.providerRef,identity.accountRef,payload.eventId])).rows[0];
      if (receipt.content_digest!==hash) {
        await tx.query("INSERT INTO media_core.synthetic_receipt_variants VALUES ($1,$2,$3,$4::jsonb) ON CONFLICT DO NOTHING",[identity.spaceId,receipt.receipt_id,hash,JSON.stringify(payload)]);
        const link = (await tx.query("SELECT * FROM media_core.synthetic_receipt_links WHERE space_id=$1 AND receipt_id=$2",[identity.spaceId,receipt.receipt_id])).rows[0];
        if (link) await tx.query("UPDATE media_core.synthetic_dispatches SET state='conflict' WHERE space_id=$1 AND project_id=$2 AND operation_id=$3",[identity.spaceId,link.project_id,link.operation_id]);
        return {receiptId:receipt.receipt_id,mapping:"conflict",businessApplied:false};
      }
      return this.#link(tx,identity,receipt);
    });
  }
  async reconcileReceipt(connector,receiptId) {
    uuid(receiptId); const identity = syntheticIdentity(connector);
    return this.#tx.transaction(async tx => {
      await this.#meta(tx);
      const receipt = (await tx.query("SELECT * FROM media_core.synthetic_receipts WHERE space_id=$1 AND receipt_id=$2 AND provider_ref=$3 AND account_ref=$4 FOR UPDATE",[identity.spaceId,receiptId,identity.providerRef,identity.accountRef])).rows[0];
      demand(receipt,"access_denied","receipt unavailable in connector namespace"); return this.#link(tx,identity,receipt);
    });
  }
  async #link(tx,identity,receipt) {
    let dispatch;
    if (receipt.correlation_id) dispatch = (await tx.query("SELECT * FROM media_core.synthetic_dispatches WHERE space_id=$1 AND operation_id=$2 AND provider_ref=$3 AND account_ref=$4 FOR UPDATE",[identity.spaceId,receipt.correlation_id,identity.providerRef,identity.accountRef])).rows[0];
    else dispatch = (await tx.query(`SELECT d.* FROM media_core.synthetic_provider_tasks p JOIN media_core.synthetic_dispatches d
      ON (d.space_id,d.project_id,d.operation_id)=(p.space_id,p.project_id,p.operation_id)
      WHERE p.space_id=$1 AND p.provider_ref=$2 AND p.account_ref=$3 AND p.provider_task_id=$4 FOR UPDATE OF d`,[identity.spaceId,identity.providerRef,identity.accountRef,receipt.provider_task_id])).rows[0];
    if (!dispatch) return {receiptId:receipt.receipt_id,mapping:"quarantined",businessApplied:false};
    if (dispatch.provider_task_id && dispatch.provider_task_id!==receipt.provider_task_id) return {receiptId:receipt.receipt_id,mapping:"conflict",businessApplied:false};
    await tx.query(`INSERT INTO media_core.synthetic_provider_tasks VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,[identity.spaceId,identity.providerRef,identity.accountRef,receipt.provider_task_id,dispatch.project_id,dispatch.operation_id]);
    const mapping = (await tx.query("SELECT project_id,operation_id FROM media_core.synthetic_provider_tasks WHERE space_id=$1 AND provider_ref=$2 AND account_ref=$3 AND provider_task_id=$4",[identity.spaceId,identity.providerRef,identity.accountRef,receipt.provider_task_id])).rows[0];
    if (mapping.project_id!==dispatch.project_id || mapping.operation_id!==dispatch.operation_id) return {receiptId:receipt.receipt_id,mapping:"conflict",businessApplied:false};
    await tx.query("INSERT INTO media_core.synthetic_receipt_links VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING",[identity.spaceId,receipt.receipt_id,dispatch.project_id,dispatch.operation_id]);
    const incoming = receipt.payload.status, terminal = ["succeeded","rejected","failed"], variants = await tx.query("SELECT content_digest FROM media_core.synthetic_receipt_variants WHERE space_id=$1 AND receipt_id=$2 LIMIT 1",[identity.spaceId,receipt.receipt_id]);
    let state = dispatch.state;
    if (variants.rowCount || state==='conflict' || (terminal.includes(state) && terminal.includes(incoming) && state!==incoming)) state='conflict';
    else if (!terminal.includes(state) && !(state==='accepted' && incoming==='accepted')) state=incoming;
    await tx.query("UPDATE media_core.synthetic_dispatches SET state=$4,provider_task_id=COALESCE(provider_task_id,$5) WHERE space_id=$1 AND project_id=$2 AND operation_id=$3",[identity.spaceId,dispatch.project_id,dispatch.operation_id,state,receipt.provider_task_id]);
    return {receiptId:receipt.receipt_id,mapping:"linked",operationId:dispatch.operation_id,providerTaskId:receipt.provider_task_id,state,businessApplied:false};
  }
}
