import { randomUUID } from "node:crypto";
import { AsyncTransactions } from "../async-transactions.mjs";
import { demand, digest } from "../domain.mjs";
import { claimCommand } from "./command-claims.mjs";
const id = value => demand(typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(value), "invalid_input", "invalid identifier");
const uuid = value => demand(typeof value === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value), "invalid_input", "invalid UUID");
const fields = (value, keys) => demand(value && Object.getPrototypeOf(value) === Object.prototype && Object.keys(value).every(key => keys.includes(key)) && keys.every(key => Object.hasOwn(value, key)), "invalid_input", "invalid envelope");
export function minorInteger(value) {
  demand(typeof value === "string" && /^(0|[1-9][0-9]*)$/.test(value) && BigInt(value) <= 9223372036854775807n,
    "invalid_database_amount", "driver must return exact nonnegative int8 strings");
  return BigInt(value);
}
export function normalizeTask(input) {
  fields(input, ["projectId", "commandId", "businessKey", "sourceObjectId", "sourceRevision", "capabilityId", "capabilityVersion", "priceVersion"]);
  for (const key of ["projectId", "commandId", "businessKey", "sourceObjectId", "capabilityId", "priceVersion"]) id(input[key]);
  for (const key of ["sourceRevision", "capabilityVersion"]) demand(Number.isSafeInteger(input[key]) && input[key]>0 && input[key]<=2147483647, "invalid_input", "invalid version");
  return { ...input };
}
export class PostgresTaskBudget {
  #tx; #authenticate; #authorize;
  constructor(pool, { authenticate, authorize } = {}) {
    if (typeof authenticate !== "function" || typeof authorize !== "function") throw new TypeError("trusted identity/policy required");
    this.#tx = new AsyncTransactions(pool); this.#authenticate = authenticate; this.#authorize = authorize;
  }
  async #actor(handle) {
    const actor = await this.#authenticate(handle);
    demand(actor?.kind === "human" && actor.delegationId == null, "unsupported_identity", "human identity required"); id(actor.spaceId); id(actor.subject);
    return { spaceId: actor.spaceId, subject: actor.subject, kind: "human", delegationId: null };
  }
  async #access(tx, actor, projectId, action) {
    for (const required of [action, "task.read", "object.read", "operation.read"])
      demand(await this.#authorize(tx, actor, { projectId, action: required }) === true, "access_denied", "access denied");
    const meta = await tx.query("SELECT version FROM media_core.budget_schema_meta");
    demand(meta.rowCount === 1 && meta.rows[0].version === 1, "schema_incompatible", "budget schema incompatible");
    const project = await tx.query("SELECT id FROM media_core.projects WHERE space_id=$1 AND id=$2 FOR UPDATE", [actor.spaceId, projectId]);
    demand(project.rowCount, "access_denied", "access denied");
  }
  #taskView(row) {
    return { scope: { spaceId: row.space_id, projectId: row.project_id }, commandId: row.command_id, taskId: row.task_id, businessKey: row.business_key,
      sourceRef: { objectId: row.source_object_id, revision: row.source_revision }, capabilityRef: { id: row.capability_id, version: row.capability_version }, workflowVersion: row.workflow_version };
  }
  #intentView(row) {
    return { scope: { spaceId: row.space_id, projectId: row.project_id }, operationId: row.operation_id, commandId: row.command_id, taskId: row.task_id,
      phase: row.phase, reservation: { period: row.period, currency: row.currency, amountMinor: minorInteger(row.amount_minor).toString() }, dispatchAllowed: false };
  }
  async createTask(handle, input) {
    const request = normalizeTask(input), actor = await this.#actor(handle), hash = digest({ actor, ...request });
    return this.#tx.transaction(async tx => {
      await this.#access(tx, actor, request.projectId, "task.create"); const scope = [actor.spaceId, request.projectId];
      const created = await claimCommand(tx, actor.spaceId, request.projectId, request.commandId, "createBusinessTask");
      const prior = (await tx.query("SELECT * FROM media_core.business_tasks WHERE space_id=$1 AND project_id=$2 AND command_id=$3", [...scope, request.commandId])).rows[0];
      if (prior) { demand(prior.input_digest === hash && digest(prior.actor) === digest(actor), "command_conflict", "command conflict"); return this.#taskView(prior); }
      demand(created, "operation_history_incomplete", "task history missing");
      const duplicate = await tx.query("SELECT task_id FROM media_core.business_tasks WHERE space_id=$1 AND project_id=$2 AND business_key=$3", [...scope, request.businessKey]);
      demand(!duplicate.rowCount, "business_task_exists", "original business task already exists");
      const source = await tx.query("SELECT revision FROM media_core.object_versions WHERE space_id=$1 AND project_id=$2 AND object_id=$3 AND revision=$4", [...scope, request.sourceObjectId, request.sourceRevision]);
      demand(source.rowCount, "source_unavailable", "fixed source unavailable");
      const cap = (await tx.query("SELECT * FROM media_core.synthetic_capabilities WHERE space_id=$1 AND id=$2 AND version=$3", [actor.spaceId, request.capabilityId, request.capabilityVersion])).rows[0];
      demand(cap?.source_kind === "synthetic" && cap.dispatch_enabled === false && cap.price_version === request.priceVersion, "capability_unavailable", "fixed synthetic price/capability unavailable");
      const sameUnit = await tx.query(`SELECT task_id FROM media_core.business_tasks WHERE space_id=$1 AND project_id=$2
        AND source_object_id=$3 AND source_revision=$4 AND capability_id=$5 AND capability_version=$6 AND workflow_version='single-intent-v1'`,
      [...scope, request.sourceObjectId, request.sourceRevision, request.capabilityId, request.capabilityVersion]);
      demand(!sameUnit.rowCount, "business_task_exists", "original fixed-input task already exists");
      const row = (await tx.query(`INSERT INTO media_core.business_tasks
        (space_id,project_id,task_id,business_key,command_id,actor,input_digest,source_object_id,source_revision,capability_id,capability_version,workflow_version)
        VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,'single-intent-v1') RETURNING *`,
      [...scope, randomUUID(), request.businessKey, request.commandId, JSON.stringify(actor), hash, request.sourceObjectId, request.sourceRevision, request.capabilityId, request.capabilityVersion])).rows[0];
      return this.#taskView(row);
    });
  }
  async reserveIntent(handle, input) {
    fields(input, ["projectId", "commandId", "taskId"]); id(input.projectId); id(input.commandId); uuid(input.taskId);
    const request = { ...input, taskId: input.taskId.toLowerCase() }, actor = await this.#actor(handle), hash = digest({ actor, ...request });
    return this.#tx.transaction(async tx => {
      await this.#access(tx, actor, request.projectId, "budget.reserve"); const scope = [actor.spaceId, request.projectId];
      const created = await claimCommand(tx, actor.spaceId, request.projectId, request.commandId, "reserveExternalIntent");
      const prior = (await tx.query("SELECT * FROM media_core.external_intents WHERE space_id=$1 AND project_id=$2 AND command_id=$3", [...scope, request.commandId])).rows[0];
      if (prior) { demand(prior.input_digest === hash && digest(prior.actor) === digest(actor), "command_conflict", "command conflict"); return this.#intentView(prior); }
      demand(created, "operation_history_incomplete", "intent history missing");
      const task = (await tx.query("SELECT * FROM media_core.business_tasks WHERE space_id=$1 AND project_id=$2 AND task_id=$3", [...scope, request.taskId])).rows[0];
      demand(task, "access_denied", "task unavailable");
      const duplicate = await tx.query("SELECT operation_id FROM media_core.external_intents WHERE space_id=$1 AND project_id=$2 AND task_id=$3", [...scope, request.taskId]);
      demand(!duplicate.rowCount, "intent_exists", "query original intent; do not repeat the business step");
      const workerSchema = await tx.query("SELECT version FROM media_core.worker_schema_meta");
      demand(workerSchema.rowCount === 1 && workerSchema.rows[0].version === 1, "schema_incompatible", "worker schema incompatible");
      const cap = (await tx.query("SELECT * FROM media_core.synthetic_capabilities WHERE space_id=$1 AND id=$2 AND version=$3", [actor.spaceId, task.capability_id, task.capability_version])).rows[0];
      demand(cap?.source_kind === "synthetic" && cap.dispatch_enabled === false, "capability_unavailable", "no enabled provider submission");
      const window = (await tx.query("SELECT active_period FROM media_core.budget_windows WHERE space_id=$1 FOR SHARE", [actor.spaceId])).rows[0];
      demand(window, "budget_not_configured", "budget calendar missing");
      const period = window.active_period, currency = cap.currency, amount = minorInteger(cap.upper_bound_minor);
      const levels = [
        { table: "month_budgets", where: "space_id=$1 AND period=$2 AND currency=$3", values: [actor.spaceId, period, currency] },
        { table: "project_budgets", where: "space_id=$1 AND project_id=$2 AND period=$3 AND currency=$4", values: [...scope, period, currency] },
        { table: "task_budgets", where: "space_id=$1 AND project_id=$2 AND task_id=$3 AND period=$4 AND currency=$5", values: [...scope, request.taskId, period, currency] },
      ];
      // Always acquire month -> project -> task; all amounts remain bigint minor units.
      for (const level of levels) {
        const row = (await tx.query(`SELECT ceiling,reserved FROM media_core.${level.table} WHERE ${level.where} FOR UPDATE`, level.values)).rows[0];
        demand(row, "budget_not_configured", "every budget level must be configured");
        demand(minorInteger(row.reserved) + amount <= minorInteger(row.ceiling), "budget_exceeded", "reservation exceeds configured ceiling");
      }
      for (const level of levels)
        await tx.query(`UPDATE media_core.${level.table} SET reserved=reserved+$${level.values.length + 1}::bigint WHERE ${level.where}`, [...level.values, amount.toString()]);
      const row = (await tx.query(`INSERT INTO media_core.external_intents
        (space_id,project_id,operation_id,task_id,command_id,actor,input_digest,period,currency,amount_minor)
        VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10::bigint) RETURNING *`,
      [...scope, randomUUID(), request.taskId, request.commandId, JSON.stringify(actor), hash, period, currency, amount.toString()])).rows[0];
      await tx.query("INSERT INTO media_core.budget_reservations VALUES ($1,$2,$3,$4,$5,$6,$7::bigint)", [...scope, row.operation_id, request.taskId, period, currency, amount.toString()]);
      await tx.query("INSERT INTO media_core.intent_pending VALUES ($1,$2,$3)", [...scope, row.operation_id]);
      await tx.query("INSERT INTO media_core.worker_steps(space_id,project_id,step_id,operation_id,task_id) VALUES ($1,$2,$3,$4,$5)",
        [...scope, randomUUID(), row.operation_id, request.taskId]);
      await tx.query("INSERT INTO media_core.budget_audit VALUES ($1,$2,$3)", [...scope, row.operation_id]);
      return this.#intentView(row);
    });
  }
  async lookupTask(handle, input) {
    fields(input, ["projectId", "taskId"]); id(input.projectId); uuid(input.taskId);
    const { projectId, taskId } = input, actor = await this.#actor(handle);
    return this.#tx.transaction(async tx => {
      await this.#access(tx, actor, projectId, "task.read");
      const row = (await tx.query("SELECT * FROM media_core.business_tasks WHERE space_id=$1 AND project_id=$2 AND task_id=$3", [actor.spaceId, projectId, taskId])).rows[0];
      return row ? this.#taskView(row) : null;
    });
  }
  async lookupTaskCommand(handle, input) {
    fields(input, ["projectId", "commandId"]); id(input.projectId); id(input.commandId);
    const { projectId, commandId } = input, actor = await this.#actor(handle);
    return this.#tx.transaction(async tx => {
      await this.#access(tx, actor, projectId, "task.read");
      const row = (await tx.query("SELECT * FROM media_core.business_tasks WHERE space_id=$1 AND project_id=$2 AND command_id=$3", [actor.spaceId, projectId, commandId])).rows[0];
      return row ? this.#taskView(row) : { scope: { spaceId: actor.spaceId, projectId }, commandId, businessState: "not_found", mayResubmit: false };
    });
  }
  async lookupIntent(handle, input) {
    fields(input, ["projectId", "operationId"]); id(input.projectId); uuid(input.operationId);
    return this.#lookup(handle, input.projectId, "operation_id", input.operationId);
  }
  async lookupCommand(handle, input) {
    fields(input, ["projectId", "commandId"]); id(input.projectId); id(input.commandId);
    return this.#lookup(handle, input.projectId, "command_id", input.commandId);
  }
  async #lookup(handle, projectId, column, value) {
    const actor = await this.#actor(handle);
    return this.#tx.transaction(async tx => {
      await this.#access(tx, actor, projectId, "task.read");
      const row = (await tx.query(`SELECT * FROM media_core.external_intents WHERE space_id=$1 AND project_id=$2 AND ${column}=$3`, [actor.spaceId, projectId, value])).rows[0];
      return row ? this.#intentView(row) : { scope: { spaceId: actor.spaceId, projectId }, [column === "command_id" ? "commandId" : "operationId"]: value,
        phase: "not_found", mayResubmit: false, dispatchAllowed: false };
    });
  }
}
