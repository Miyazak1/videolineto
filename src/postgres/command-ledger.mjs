import { randomUUID } from "node:crypto";
import { AsyncTransactions } from "../async-transactions.mjs";
import { BusinessError, demand, digest } from "../domain.mjs";
import { claimCommand } from "./command-claims.mjs";

const fail = code => { throw new BusinessError(code, code); };
function id(value) {
  demand(typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(value), "invalid_input", "invalid identifier");
  return value;
}
function fields(value, keys) {
  demand(value && Object.getPrototypeOf(value) === Object.prototype &&
    Object.keys(value).every(key => keys.includes(key)) && keys.every(key => Object.hasOwn(value, key)), "invalid_input", "invalid envelope");
}
function json(value, depth = 0) {
  demand(depth <= 30, "invalid_input", "JSON too deep");
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number") { demand(Number.isFinite(value), "invalid_input", "finite number required"); return; }
  if (Array.isArray(value)) {
    demand(Object.keys(value).length === value.length, "invalid_input", "dense JSON array required");
    for (const item of value) json(item, depth + 1);
    return;
  }
  demand(value && Object.getPrototypeOf(value) === Object.prototype, "invalid_input", "plain JSON required");
  for (const item of Object.values(value)) json(item, depth + 1);
}
export function normalizeSave(request) {
  fields(request, ["projectId", "commandId", "objectId", "expectedRevision", "payload"]);
  id(request.projectId); id(request.commandId); id(request.objectId);
  demand(Number.isSafeInteger(request.expectedRevision) && request.expectedRevision >= 0 &&
    request.expectedRevision < 2147483647, "invalid_input", "invalid revision");
  json(request.payload);
  const encoded = JSON.stringify(request.payload);
  demand(Buffer.byteLength(encoded, "utf8") <= 100000, "invalid_input", "payload too large");
  return { projectId: request.projectId, commandId: request.commandId, objectId: request.objectId,
    expectedRevision: request.expectedRevision, payload: JSON.parse(encoded) };
}

// Backend-only substrate. Authentication and current authorization are mandatory,
// injected trusted adapters. This class is not a UI endpoint or an identity source.
export class PostgresCommandLedger {
  #transactions; #authenticate; #authorize;
  constructor(pool, { authenticate, authorize } = {}) {
    if (typeof authenticate !== "function" || typeof authorize !== "function")
      throw new TypeError("trusted authenticate and transaction-aware authorize required");
    this.#transactions = new AsyncTransactions(pool);
    this.#authenticate = authenticate; this.#authorize = authorize;
  }
  async #identity(handle) {
    const result = await this.#authenticate(handle);
    demand(result?.kind === "human" && result.delegationId == null, "unsupported_identity", "this slice accepts humans only");
    return Object.freeze({ spaceId: id(result.spaceId), subject: id(result.subject), kind: "human", delegationId: null });
  }
  async #access(tx, actor, projectId, actions) {
    for (const action of actions)
      if (await this.#authorize(tx, actor, Object.freeze({ projectId, action })) !== true) fail("access_denied");
  }
  async #project(tx, actor, projectId, write) {
    const version = await tx.query("SELECT version FROM media_core.schema_meta");
    if (version.rowCount !== 1 || version.rows[0].version !== 1) fail("schema_incompatible");
    const project = await tx.query(`SELECT id FROM media_core.projects WHERE space_id=$1 AND id=$2 FOR ${write ? "UPDATE" : "SHARE"}`,
      [actor.spaceId, projectId]);
    if (!project.rowCount) fail("access_denied");
  }
  #result(row) {
    return { commandId: row.command_id, operationId: row.operation_id,
      scope: { spaceId: row.space_id, projectId: row.project_id }, businessState: "applied",
      originalTarget: { id: row.object_id }, resultRef: { objectId: row.object_id, revision: row.result_revision },
      observedAt: new Date(row.committed_at).toISOString() };
  }
  async saveObjectVersion(handle, input) {
    const request = normalizeSave(input), actor = await this.#identity(handle);
    // Copy normalized input before any await so callers cannot mutate its digest mid-flight.
    const inputDigest = digest({ commandName: "saveObjectVersion", actor, ...request });
    return this.#transactions.transaction(async tx => {
      await this.#access(tx, actor, request.projectId, ["object.write", "object.read", "operation.read"]);
      await this.#project(tx, actor, request.projectId, true);
      const scope = [actor.spaceId, request.projectId];
      const created = await claimCommand(tx, actor.spaceId, request.projectId, request.commandId, "saveObjectVersion");
      const existing = (await tx.query("SELECT * FROM media_core.command_operations WHERE space_id=$1 AND project_id=$2 AND command_id=$3",
        [...scope, request.commandId])).rows[0];
      if (existing) {
        if (existing.input_digest !== inputDigest || digest(existing.actor) !== digest(actor)) fail("command_conflict");
        return this.#result(existing);
      }
      demand(created, "operation_history_incomplete", "command claim has no authoritative operation");
      const current = (await tx.query("SELECT current_revision FROM media_core.objects WHERE space_id=$1 AND project_id=$2 AND id=$3",
        [...scope, request.objectId])).rows[0];
      if ((current?.current_revision ?? 0) !== request.expectedRevision) fail("revision_conflict");
      const revision = request.expectedRevision + 1;
      if (!current) await tx.query("INSERT INTO media_core.objects VALUES ($1,$2,$3,$4)", [...scope, request.objectId, revision]);
      else await tx.query("UPDATE media_core.objects SET current_revision=$4 WHERE space_id=$1 AND project_id=$2 AND id=$3",
        [...scope, request.objectId, revision]);
      await tx.query("INSERT INTO media_core.object_versions VALUES ($1,$2,$3,$4,$5::jsonb)",
        [...scope, request.objectId, revision, JSON.stringify(request.payload)]);
      const row = (await tx.query(`INSERT INTO media_core.command_operations
        (space_id,project_id,command_id,operation_id,command_name,actor,input_digest,object_id,result_revision)
        VALUES ($1,$2,$3,$4,'saveObjectVersion',$5::jsonb,$6,$7,$8) RETURNING *`,
      [...scope, request.commandId, randomUUID(), JSON.stringify(actor), inputDigest, request.objectId, revision])).rows[0];
      await tx.query("INSERT INTO media_core.audit_events VALUES ($1,$2,$3,'object.version.saved')", [...scope, row.operation_id]);
      return this.#result(row);
    });
  }
  async lookupCommand(handle, request) {
    fields(request, ["projectId", "commandId"]); id(request.projectId); id(request.commandId);
    return this.#lookup(handle, request.projectId, "command_id", request.commandId);
  }
  async lookupOperation(handle, request) {
    fields(request, ["projectId", "operationId"]); id(request.projectId);
    demand(typeof request.operationId === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(request.operationId),
      "invalid_input", "invalid operation UUID");
    return this.#lookup(handle, request.projectId, "operation_id", request.operationId);
  }
  async #lookup(handle, projectId, column, value) {
    const actor = await this.#identity(handle);
    return this.#transactions.transaction(async tx => {
      await this.#access(tx, actor, projectId, ["operation.read", "object.read"]);
      await this.#project(tx, actor, projectId, false);
      // column is a private fixed constant selected by the two entry points above.
      const row = (await tx.query(`SELECT * FROM media_core.command_operations WHERE space_id=$1 AND project_id=$2 AND ${column}=$3`,
        [actor.spaceId, projectId, value])).rows[0];
      // Missing local history never grants permission to resubmit an external operation.
      return row ? this.#result(row) : { scope: { spaceId: actor.spaceId, projectId },
        [column === "command_id" ? "commandId" : "operationId"]: value,
        businessState: "not_found", mayResubmit: false };
    });
  }
  async readVersion(handle, request) {
    fields(request, ["projectId", "objectId", "revision"]); id(request.projectId); id(request.objectId);
    demand(Number.isSafeInteger(request.revision) && request.revision > 0, "invalid_input", "invalid revision");
    const { projectId, objectId, revision } = request, actor = await this.#identity(handle);
    return this.#transactions.transaction(async tx => {
      await this.#access(tx, actor, projectId, ["object.read"]);
      await this.#project(tx, actor, projectId, false);
      const row = (await tx.query("SELECT payload FROM media_core.object_versions WHERE space_id=$1 AND project_id=$2 AND object_id=$3 AND revision=$4",
        [actor.spaceId, projectId, objectId, revision])).rows[0];
      return row ? { objectId, revision, payload: row.payload } : null;
    });
  }
}
