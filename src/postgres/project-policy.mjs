import { randomUUID } from "node:crypto";
import { AsyncTransactions } from "../async-transactions.mjs";
import { demand, digest } from "../domain.mjs";

const known = new Set(["object.read", "object.write", "operation.read", "policy.manage", "config.read", "config.adopt", "config.resolve", "task.create", "task.read", "budget.reserve", "task.execute"]);
const identifier = value => demand(typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(value), "invalid_input", "invalid identifier");
const envelope = (input, keys) => demand(input && Object.getPrototypeOf(input) === Object.prototype &&
  Object.keys(input).every(key => keys.includes(key)) && keys.every(key => Object.hasOwn(input, key)), "invalid_input", "invalid envelope");

export function normalizeGrantChange(input) {
  envelope(input, ["projectId", "commandId", "subject", "actions", "expectedRevision"]);
  for (const field of ["projectId", "commandId", "subject"]) identifier(input[field]);
  demand(Number.isSafeInteger(input.expectedRevision) && input.expectedRevision > 0 && input.expectedRevision < 2147483647,
    "invalid_input", "invalid policy revision");
  demand(Array.isArray(input.actions) && Object.keys(input.actions).length === input.actions.length && input.actions.every(action => known.has(action)) &&
    new Set(input.actions).size === input.actions.length, "invalid_input", "invalid actions");
  return { projectId: input.projectId, commandId: input.commandId, subject: input.subject,
    actions: [...input.actions].sort(), expectedRevision: input.expectedRevision };
}

/** Backend adapter: persisted project grants only; not an IdP or Agent delegation store. */
export class PostgresProjectPolicy {
  #transactions; #authenticate;
  constructor(policyPool, { authenticate } = {}) {
    if (typeof authenticate !== "function") throw new TypeError("trusted authenticate required");
    this.#transactions = new AsyncTransactions(policyPool); this.#authenticate = authenticate;
  }
  async #actor(handle) {
    const actor = await this.#authenticate(handle);
    demand(actor?.kind === "human" && actor.delegationId == null, "unsupported_identity", "human identity required");
    identifier(actor.spaceId); identifier(actor.subject);
    return Object.freeze({ spaceId: actor.spaceId, subject: actor.subject, kind: "human", delegationId: null });
  }
  async #lock(tx, actor, projectId, exclusive) {
    const core = await tx.query("SELECT version FROM media_core.schema_meta");
    demand(core.rowCount === 1 && core.rows[0].version === 1, "schema_incompatible", "core schema incompatible");
    const schema = await tx.query("SELECT version FROM media_core.policy_schema_meta");
    demand(schema.rowCount === 1 && schema.rows[0].version === 1, "schema_incompatible", "policy schema incompatible");
    const guard = (await tx.query(`SELECT revision FROM media_core.project_policy_guards
      WHERE space_id=$1 AND project_id=$2 FOR ${exclusive ? "UPDATE" : "SHARE"}`, [actor.spaceId, projectId])).rows[0];
    demand(guard, "access_denied", "access denied");
    return guard;
  }
  async #allowed(tx, actor, projectId, action) {
    const grant = (await tx.query("SELECT actions FROM media_core.project_grants WHERE space_id=$1 AND project_id=$2 AND subject=$3",
      [actor.spaceId, projectId, actor.subject])).rows[0];
    return grant?.actions.includes(action) === true;
  }
  // Use only as a trusted backend ledger adapter. Identity here is already resolved.
  // The shared guard stays locked until the caller's entire business transaction ends.
  async authorize(tx, actor, { projectId, action }) {
    demand(actor?.kind === "human" && actor.delegationId == null, "unsupported_identity", "human identity required");
    identifier(actor.spaceId); identifier(actor.subject); identifier(projectId);
    if (!known.has(action)) return false;
    await this.#lock(tx, actor, projectId, false);
    return this.#allowed(tx, actor, projectId, action);
  }
  #result(row) {
    return { commandId: row.command_id, operationId: row.operation_id,
      scope: { spaceId: row.space_id, projectId: row.project_id }, policyRevision: row.revision,
      subject: row.subject, actions: row.actions, businessState: "applied" };
  }
  async setGrants(handle, input) {
    const request = normalizeGrantChange(input), actor = await this.#actor(handle);
    const hash = digest({ actor, ...request });
    return this.#transactions.transaction(async tx => {
      const guard = await this.#lock(tx, actor, request.projectId, true);
      demand(await this.#allowed(tx, actor, request.projectId, "policy.manage"), "access_denied", "access denied");
      const scope = [actor.spaceId, request.projectId];
      const prior = (await tx.query("SELECT * FROM media_core.policy_changes WHERE space_id=$1 AND project_id=$2 AND command_id=$3",
        [...scope, request.commandId])).rows[0];
      if (prior) {
        demand(prior.input_digest === hash && digest(prior.actor) === digest(actor), "command_conflict", "command conflict");
        return this.#result(prior);
      }
      demand(guard.revision === request.expectedRevision, "revision_conflict", "policy revision conflict");
      await tx.query(`INSERT INTO media_core.project_grants(space_id,project_id,subject,actions) VALUES ($1,$2,$3,$4)
        ON CONFLICT(space_id,project_id,subject) DO UPDATE SET actions=excluded.actions`, [...scope, request.subject, request.actions]);
      const revision = guard.revision + 1;
      await tx.query("UPDATE media_core.project_policy_guards SET revision=$3 WHERE space_id=$1 AND project_id=$2", [...scope, revision]);
      const row = (await tx.query(`INSERT INTO media_core.policy_changes
        (space_id,project_id,command_id,operation_id,actor,input_digest,subject,actions,revision)
        VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9) RETURNING *`,
      [...scope, request.commandId, randomUUID(), JSON.stringify(actor), hash, request.subject, request.actions, revision])).rows[0];
      return this.#result(row);
    });
  }
  async lookupChange(handle, input) {
    envelope(input, ["projectId", "commandId"]); identifier(input.projectId); identifier(input.commandId);
    const { projectId, commandId } = input, actor = await this.#actor(handle);
    return this.#transactions.transaction(async tx => {
      await this.#lock(tx, actor, projectId, false);
      demand(await this.#allowed(tx, actor, projectId, "policy.manage"), "access_denied", "access denied");
      const row = (await tx.query("SELECT * FROM media_core.policy_changes WHERE space_id=$1 AND project_id=$2 AND command_id=$3",
        [actor.spaceId, projectId, commandId])).rows[0];
      return row ? this.#result(row) : { scope: { spaceId: actor.spaceId, projectId }, commandId, businessState: "not_found", mayResubmit: false };
    });
  }
}
