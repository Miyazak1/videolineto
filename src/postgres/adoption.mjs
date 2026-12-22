import { randomUUID } from "node:crypto";
import { AsyncTransactions } from "../async-transactions.mjs";
import { demand, digest } from "../domain.mjs";
import { claimCommand } from "./command-claims.mjs";
const id = v => demand(typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(v), "invalid_input", "invalid identifier");
const uuid = v => demand(typeof v === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v), "invalid_input", "invalid UUID");
const fields = (v, keys) => demand(v && Object.getPrototypeOf(v) === Object.prototype && Object.keys(v).every(k => keys.includes(k)) && keys.every(k => Object.hasOwn(v, k)), "invalid_input", "invalid envelope");
const positive = v => demand(Number.isSafeInteger(v) && v > 0 && v < 2147483647, "invalid_input", "invalid revision");

// Deliberately limited typed mapping: no expressions, defaults, scripts or implicit conversion.
export function mapConfiguration(source, definition, mapping) {
  fields(definition, ["fields"]);
  demand(Array.isArray(definition.fields) && definition.fields.length <= 100, "invalid_mapping", "invalid field definitions");
  demand(source && Object.getPrototypeOf(source) === Object.prototype && mapping && Object.getPrototypeOf(mapping) === Object.prototype,
    "invalid_mapping", "plain values/mapping required");
  const result = {}, seen = new Set();
  for (const field of definition.fields) {
    fields(field, ["id", "type", "required"]); id(field.id);
    demand(!["__proto__", "constructor", "prototype"].includes(field.id) && !seen.has(field.id) &&
      ["text", "number", "boolean"].includes(field.type) && typeof field.required === "boolean", "invalid_mapping", "invalid definition");
    seen.add(field.id);
    const from = Object.hasOwn(mapping, field.id) ? mapping[field.id] : undefined;
    if (from === undefined) { demand(!field.required, "invalid_mapping", "required target unmapped"); continue; }
    id(from); demand(Object.hasOwn(source, from), "invalid_mapping", "source field missing");
    const value = source[from];
    demand(value === null ? !field.required : (field.type === "text" ? typeof value === "string" && (!field.required || value.trim().length > 0) :
      field.type === "number" ? typeof value === "number" && Number.isFinite(value) : typeof value === "boolean"), "invalid_mapping", "value type mismatch");
    Object.defineProperty(result, field.id, { value, enumerable: true });
  }
  demand(Object.keys(mapping).every(key => seen.has(key)), "invalid_mapping", "unknown target field");
  return result;
}
export function normalizeAdoption(input) {
  fields(input, ["projectId", "commandId", "sourceSnapshotId", "expectedRevision", "targetTemplateId", "targetTemplateVersion", "mapping"]);
  id(input.projectId); id(input.commandId); uuid(input.sourceSnapshotId); positive(input.expectedRevision);
  id(input.targetTemplateId); positive(input.targetTemplateVersion);
  demand(input.mapping && Object.getPrototypeOf(input.mapping) === Object.prototype && Object.keys(input.mapping).length <= 100, "invalid_input", "invalid mapping");
  for (const [key, value] of Object.entries(input.mapping)) { id(key); id(value); }
  return { ...input, sourceSnapshotId: input.sourceSnapshotId.toLowerCase(), mapping: JSON.parse(JSON.stringify(input.mapping)) };
}
export function normalizeResolution(input) {
  fields(input, ["projectId", "operationId", "commandId", "expectedGeneration", "decision", "assigneeSubject", "reason"]);
  id(input.projectId); id(input.commandId); uuid(input.operationId); positive(input.expectedGeneration);
  demand(["terminate", "transfer"].includes(input.decision), "invalid_input", "invalid disposition");
  if (input.decision === "transfer") id(input.assigneeSubject);
  else demand(input.assigneeSubject === null, "invalid_input", "termination cannot assign a person");
  demand(typeof input.reason === "string" && input.reason.trim().length > 0 && input.reason.length <= 1000, "invalid_input", "reason required");
  return { ...input, operationId: input.operationId.toLowerCase(), reason: input.reason.trim() };
}
export class PostgresAdoption {
  #transactions; #authenticate; #authorize; #worker; #assignee;
  constructor(pool, { authenticate, authorize, authenticateWorker, resolveAssignee } = {}) {
    if (![authenticate, authorize, authenticateWorker].every(fn => typeof fn === "function")) throw new TypeError("trusted identity, policy and scoped worker adapters required");
    this.#transactions = new AsyncTransactions(pool); this.#authenticate = authenticate; this.#authorize = authorize; this.#worker = authenticateWorker;
    this.#assignee = resolveAssignee;
  }
  async #actor(handle) {
    const actor = await this.#authenticate(handle);
    demand(actor?.kind === "human" && actor.delegationId == null, "unsupported_identity", "human identity required");
    id(actor.spaceId); id(actor.subject);
    return { spaceId: actor.spaceId, subject: actor.subject, kind: "human", delegationId: null };
  }
  async #access(tx, actor, projectId, actions) {
    for (const action of actions) demand(await this.#authorize(tx, actor, { projectId, action }) === true, "access_denied", "access denied");
  }
  async #config(tx, spaceId, projectId) {
    const meta = await tx.query("SELECT version FROM media_core.adopt_schema_meta");
    demand(meta.rowCount === 1 && meta.rows[0].version === 1, "schema_incompatible", "adopt schema incompatible");
    const resolution = await tx.query("SELECT version FROM media_core.adopt_resolution_meta");
    demand(resolution.rowCount === 1 && resolution.rows[0].version === 1, "schema_incompatible", "adopt resolution schema incompatible");
    // Same lock order as generic commands, before any shared command-key insertion.
    // Otherwise an FK key-share wait and a unique-key wait can form a deadlock.
    const project = await tx.query("SELECT id FROM media_core.projects WHERE space_id=$1 AND id=$2 FOR UPDATE", [spaceId, projectId]);
    demand(project.rowCount === 1, "access_denied", "access denied");
    const config = (await tx.query("SELECT * FROM media_core.project_configs WHERE space_id=$1 AND project_id=$2 FOR UPDATE", [spaceId, projectId])).rows[0];
    demand(config, "access_denied", "access denied"); return config;
  }
  async #original(tx, spaceId, projectId, operationId) {
    return (await tx.query("SELECT * FROM media_core.adopt_operations WHERE space_id=$1 AND project_id=$2 AND operation_id=$3", [spaceId, projectId, operationId])).rows[0];
  }
  async #mapped(tx, row) {
    const source = (await tx.query("SELECT field_values FROM media_core.config_snapshots WHERE space_id=$1 AND project_id=$2 AND id=$3", [row.space_id, row.project_id, row.source_snapshot_id])).rows[0];
    const template = (await tx.query("SELECT definition FROM media_core.template_versions WHERE space_id=$1 AND template_id=$2 AND version=$3", [row.space_id, row.target_template_id, row.target_template_version])).rows[0];
    demand(source && template, "invalid_mapping", "missing fixed source/target");
    return mapConfiguration(source.field_values, template.definition, row.mapping);
  }
  async #view(tx, row, config) {
    const execution = await this.#execution(tx, row.space_id, row.project_id, row.operation_id);
    const pending = (await tx.query("SELECT operation_id FROM media_core.adopt_operations WHERE space_id=$1 AND project_id=$2 AND state IN ('processing','unknown')", [row.space_id, row.project_id])).rows[0];
    return { scope: { spaceId: row.space_id, projectId: row.project_id }, operationId: row.operation_id, commandId: row.command_id,
      state: row.state, sourceSnapshotId: row.source_snapshot_id, targetTemplate: { id: row.target_template_id, version: row.target_template_version },
      executionGeneration: execution.generation, executorSubject: execution.executor_actor.subject,
      resultRef: row.result_snapshot_id ? { snapshotId: row.result_snapshot_id, revision: row.result_revision } : null,
      applicability: row.result_snapshot_id ? (config.snapshot_id === row.result_snapshot_id ? "current" : "historical") :
        (["processing", "unknown"].includes(row.state) ? "needsReconciliation" : "notApplied"),
      projectGate: pending ? { state: "pending", operationId: pending.operation_id } : { state: "ready" } };
  }
  async prepare(handle, input) {
    const request = normalizeAdoption(input), actor = await this.#actor(handle), hash = digest({ actor, ...request });
    return this.#transactions.transaction(async tx => {
      await this.#access(tx, actor, request.projectId, ["config.adopt", "config.read", "operation.read"]);
      const config = await this.#config(tx, actor.spaceId, request.projectId), scope = [actor.spaceId, request.projectId];
      const created = await claimCommand(tx, actor.spaceId, request.projectId, request.commandId, "adoptConfiguration");
      const prior = (await tx.query("SELECT * FROM media_core.adopt_operations WHERE space_id=$1 AND project_id=$2 AND command_id=$3", [...scope, request.commandId])).rows[0];
      if (prior) { demand(prior.input_digest === hash && digest(prior.actor) === digest(actor), "command_conflict", "command conflict"); return this.#view(tx, prior, config); }
      demand(created, "operation_history_incomplete", "command claim has no authoritative operation");
      const pending = await tx.query("SELECT operation_id FROM media_core.adopt_operations WHERE space_id=$1 AND project_id=$2 AND state IN ('processing','unknown')", scope);
      demand(!pending.rowCount, "adopt_pending", "original adoption unresolved");
      demand(config.snapshot_id === request.sourceSnapshotId && config.revision === request.expectedRevision, "revision_conflict", "configuration changed");
      const row = { space_id: actor.spaceId, project_id: request.projectId, source_snapshot_id: request.sourceSnapshotId,
        target_template_id: request.targetTemplateId, target_template_version: request.targetTemplateVersion, mapping: request.mapping };
      await this.#mapped(tx, row);
      const operation = (await tx.query(`INSERT INTO media_core.adopt_operations
        (space_id,project_id,operation_id,command_id,actor,input_digest,source_snapshot_id,expected_revision,target_template_id,target_template_version,mapping,state)
        VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11::jsonb,'processing') RETURNING *`,
      [...scope, randomUUID(), request.commandId, JSON.stringify(actor), hash, request.sourceSnapshotId, request.expectedRevision, request.targetTemplateId, request.targetTemplateVersion, JSON.stringify(request.mapping)])).rows[0];
      await tx.query("INSERT INTO media_core.adopt_execution VALUES ($1,$2,$3,$4::jsonb,1)", [...scope, operation.operation_id, JSON.stringify(actor)]);
      await tx.query("INSERT INTO media_core.adopt_events VALUES ($1,$2,$3,'prepared')", [...scope, operation.operation_id]);
      return this.#view(tx, operation, config);
    });
  }
  async lookup(handle, input) {
    fields(input, ["projectId", "operationId"]); id(input.projectId); uuid(input.operationId);
    return this.#lookup(handle, input.projectId, "operation_id", input.operationId);
  }
  async lookupCommand(handle, input) {
    fields(input, ["projectId", "commandId"]); id(input.projectId); id(input.commandId);
    return this.#lookup(handle, input.projectId, "command_id", input.commandId);
  }
  async #lookup(handle, projectId, column, value) {
    const actor = await this.#actor(handle);
    return this.#transactions.transaction(async tx => {
      await this.#access(tx, actor, projectId, ["config.read", "operation.read"]);
      const config = await this.#config(tx, actor.spaceId, projectId);
      const row = (await tx.query(`SELECT * FROM media_core.adopt_operations WHERE space_id=$1 AND project_id=$2 AND ${column}=$3`, [actor.spaceId, projectId, value])).rows[0];
      return row ? this.#view(tx, row, config) : { scope: { spaceId: actor.spaceId, projectId }, [column === "command_id" ? "commandId" : "operationId"]: value, state: "not_found", mayResubmit: false };
    });
  }
  async run(workerHandle, input) { return this.#execute(workerHandle, input, false); }
  async markUnknown(workerHandle, input) { return this.#execute(workerHandle, input, true); }
  async #execution(tx, spaceId, projectId, operationId) {
    const row = (await tx.query("SELECT * FROM media_core.adopt_execution WHERE space_id=$1 AND project_id=$2 AND operation_id=$3", [spaceId, projectId, operationId])).rows[0];
    demand(row, "operation_history_incomplete", "execution binding missing"); return row;
  }
  #resolutionView(row) {
    return { scope: { spaceId: row.space_id, projectId: row.project_id }, commandId: row.command_id, operationId: row.operation_id,
      resolutionId: row.resolution_id, decision: row.decision, assigneeSubject: row.assignee_subject,
      resultGeneration: row.result_generation, businessState: "applied" };
  }
  async resolve(handle, input) {
    const request = normalizeResolution(input), actor = await this.#actor(handle), hash = digest({ actor, ...request });
    return this.#transactions.transaction(async tx => {
      await this.#access(tx, actor, request.projectId, ["config.resolve", "config.read", "operation.read"]);
      await this.#config(tx, actor.spaceId, request.projectId);
      const scope = [actor.spaceId, request.projectId];
      const created = await claimCommand(tx, actor.spaceId, request.projectId, request.commandId, "resolveAdoption");
      const prior = (await tx.query("SELECT * FROM media_core.adopt_resolutions WHERE space_id=$1 AND project_id=$2 AND command_id=$3", [...scope, request.commandId])).rows[0];
      if (prior) { demand(prior.input_digest === hash && digest(prior.actor) === digest(actor), "command_conflict", "command conflict"); return this.#resolutionView(prior); }
      demand(created, "operation_history_incomplete", "resolution history missing");
      const original = await this.#original(tx, actor.spaceId, request.projectId, request.operationId);
      demand(original, "access_denied", "original operation unavailable");
      demand(["processing", "unknown"].includes(original.state), "adopt_terminal", "adoption already terminal");
      const execution = await this.#execution(tx, actor.spaceId, request.projectId, request.operationId);
      demand(execution.generation === request.expectedGeneration, "stale_execution", "execution generation changed");
      let generation = execution.generation;
      if (request.decision === "transfer") {
        demand(typeof this.#assignee === "function", "assignee_unavailable", "trusted member lookup unavailable");
        const target = await this.#assignee(tx, { spaceId: actor.spaceId, projectId: request.projectId, subject: request.assigneeSubject });
        demand(target?.kind === "human" && target.spaceId === actor.spaceId && target.subject === request.assigneeSubject && target.delegationId == null,
          "assignee_unavailable", "eligible member unavailable");
        demand(target.subject !== execution.executor_actor.subject, "invalid_input", "assignee is unchanged");
        await this.#access(tx, target, request.projectId, ["config.adopt", "config.read", "operation.read"]);
        demand(generation < 2147483646, "generation_exhausted", "execution generation exhausted"); generation++;
        const targetActor = { spaceId: target.spaceId, subject: target.subject, kind: "human", delegationId: null };
        await tx.query("UPDATE media_core.adopt_execution SET executor_actor=$4::jsonb,generation=$5 WHERE space_id=$1 AND project_id=$2 AND operation_id=$3",
          [...scope, request.operationId, JSON.stringify(targetActor), generation]);
      } else {
        await tx.query("UPDATE media_core.adopt_operations SET state='notAccepted' WHERE space_id=$1 AND project_id=$2 AND operation_id=$3", [...scope, request.operationId]);
        await tx.query("INSERT INTO media_core.adopt_events VALUES ($1,$2,$3,'terminated')", [...scope, request.operationId]);
      }
      const row = (await tx.query(`INSERT INTO media_core.adopt_resolutions
        (space_id,project_id,command_id,operation_id,resolution_id,actor,input_digest,decision,assignee_subject,previous_generation,result_generation,reason)
        VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [...scope, request.commandId, request.operationId, randomUUID(), JSON.stringify(actor), hash, request.decision, request.assigneeSubject, execution.generation, generation, request.reason])).rows[0];
      return this.#resolutionView(row);
    });
  }
  async lookupResolution(handle, input) {
    fields(input, ["projectId", "commandId"]); id(input.projectId); id(input.commandId);
    const { projectId, commandId } = input, actor = await this.#actor(handle);
    return this.#transactions.transaction(async tx => {
      await this.#access(tx, actor, projectId, ["config.resolve", "config.read", "operation.read"]);
      await this.#config(tx, actor.spaceId, projectId);
      const row = (await tx.query("SELECT * FROM media_core.adopt_resolutions WHERE space_id=$1 AND project_id=$2 AND command_id=$3", [actor.spaceId, projectId, commandId])).rows[0];
      return row ? this.#resolutionView(row) : { scope: { spaceId: actor.spaceId, projectId }, commandId, businessState: "not_found", mayResubmit: false };
    });
  }
  async #execute(workerHandle, input, unknown) {
    fields(input, ["projectId", "operationId", "expectedGeneration"]); id(input.projectId); uuid(input.operationId); positive(input.expectedGeneration);
    const expectedGeneration = input.expectedGeneration;
    const { projectId, operationId } = input, worker = await this.#worker(workerHandle);
    demand(worker?.kind === "system" && Array.isArray(worker.projectIds) && worker.projectIds.includes(projectId), "access_denied", "scoped backend worker required"); id(worker.spaceId);
    return this.#transactions.transaction(async tx => {
      // Read fixed actor first, then acquire its policy guard before the config lock.
      const original = await this.#original(tx, worker.spaceId, projectId, operationId);
      demand(original, "access_denied", "original operation unavailable");
      const firstExecution = await this.#execution(tx, worker.spaceId, projectId, operationId);
      demand(firstExecution.generation === expectedGeneration, "stale_execution", "execution generation changed");
      await this.#access(tx, firstExecution.executor_actor, projectId, ["config.adopt"]);
      const config = await this.#config(tx, worker.spaceId, projectId), row = await this.#original(tx, worker.spaceId, projectId, operationId);
      const execution = await this.#execution(tx, worker.spaceId, projectId, operationId);
      demand(execution.generation === expectedGeneration && digest(execution.executor_actor) === digest(firstExecution.executor_actor), "stale_execution", "execution binding changed");
      if (!["processing", "unknown"].includes(row.state)) return this.#view(tx, row, config);
      const scope = [worker.spaceId, projectId, operationId];
      if (unknown) {
        if (row.state !== "unknown") {
          await tx.query("UPDATE media_core.adopt_operations SET state='unknown' WHERE space_id=$1 AND project_id=$2 AND operation_id=$3", scope);
          await tx.query("INSERT INTO media_core.adopt_events VALUES ($1,$2,$3,'unknown')", scope); row.state = "unknown";
        }
      } else {
        const matches = config.snapshot_id === row.source_snapshot_id && config.revision === row.expected_revision;
        if (!matches) {
          await tx.query("UPDATE media_core.adopt_operations SET state='conflict' WHERE space_id=$1 AND project_id=$2 AND operation_id=$3", scope);
          await tx.query("INSERT INTO media_core.adopt_events VALUES ($1,$2,$3,'conflict')", scope); row.state = "conflict";
        } else {
          const values = await this.#mapped(tx, row), snapshot = randomUUID(), revision = row.expected_revision + 1;
          await tx.query("INSERT INTO media_core.config_snapshots VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)",
            [worker.spaceId, projectId, snapshot, revision, row.target_template_id, row.target_template_version, JSON.stringify(values)]);
          await tx.query("UPDATE media_core.project_configs SET snapshot_id=$3,revision=$4 WHERE space_id=$1 AND project_id=$2", [worker.spaceId, projectId, snapshot, revision]);
          await tx.query("UPDATE media_core.adopt_operations SET state='succeeded',result_snapshot_id=$4,result_revision=$5 WHERE space_id=$1 AND project_id=$2 AND operation_id=$3", [...scope, snapshot, revision]);
          await tx.query("INSERT INTO media_core.adopt_events VALUES ($1,$2,$3,'succeeded')", scope);
          Object.assign(row, { state: "succeeded", result_snapshot_id: snapshot, result_revision: revision });
          Object.assign(config, { snapshot_id: snapshot, revision });
        }
      }
      return this.#view(tx, row, config);
    });
  }
}
