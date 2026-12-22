import { randomUUID } from "node:crypto";
import { demand, text } from "./domain.mjs";

const commands = Object.freeze({
  capabilities: "capabilities.read",
  createProject: "project.create",
  snapshot: "project.read",
  updateProduct: "fact.edit",
  confirmProduct: "fact.confirm",
  importCandidates: "candidate.import",
  submitAnalysis: "analysis.write",
  decideCandidate: "candidate.confirm",
  recordContact: "contact.record",
  saveDocument: "draft.write",
  requestReview: "review.request",
  approveReview: "review.approve",
});
const humanOnly = new Set([
  "fact.confirm", "candidate.confirm", "contact.record", "review.approve",
]);
const knownActions = new Set([...Object.values(commands), "draft.read"]);

// Backend authority only. Handles and live Agent references never come from
// tool arguments. This in-process policy is the isolated B kernel, not a
// persistent identity provider or a replacement for central database policy.
export class AccessAuthority {
  #handles = new WeakMap();
  #agents = new WeakMap();
  #grants = new Map();
  #projects = new Map();
  #clock;
  constructor({ clock = Date.now } = {}) { this.#clock = clock; }

  #key(spaceId, subject, projectId) {
    return JSON.stringify([spaceId, subject, projectId ?? null]);
  }
  bindProject(spaceId, projectId) {
    text(spaceId, "空间", 200); text(projectId, "项目", 200);
    const existing = this.#projects.get(projectId);
    demand(existing === undefined || existing === spaceId, "scope_conflict", "项目空间不可换绑");
    this.#projects.set(projectId, spaceId);
  }
  setGrants({ spaceId, subject, projectId = null, actions }) {
    text(spaceId, "空间", 200); text(subject, "成员", 200);
    demand(Array.isArray(actions) && actions.every(a => knownActions.has(a)), "invalid_policy", "权限无效");
    if (projectId !== null)
      demand(this.#projects.get(projectId) === spaceId, "scope_conflict", "项目范围无效");
    this.#grants.set(this.#key(spaceId, subject, projectId), new Set(actions));
  }
  issueHuman({ spaceId, subject, expiresAt }) {
    text(spaceId, "空间", 200); text(subject, "成员", 200);
    demand(Number.isFinite(expiresAt) && expiresAt > this.#clock(), "invalid_session", "会话有效期无效");
    const handle = Object.freeze({ id: subject, channel: "ui" });
    this.#handles.set(handle, { spaceId, subject, expiresAt, active: true, kind: "human" });
    return handle;
  }
  resolve(handle) {
    const record = handle && typeof handle === "object" ? this.#handles.get(handle) : undefined;
    demand(record?.active && record.expiresAt > this.#clock(), "unauthenticated", "业务身份不可用");
    if (record.kind === "agent") this.resolve(record.parent);
    return Object.freeze({
      spaceId: record.spaceId, subject: record.subject, kind: record.kind,
      delegationId: record.delegationId ?? null,
    });
  }
  revoke(handle) {
    const record = this.#handles.get(handle);
    demand(record, "unauthenticated", "业务身份不可用");
    record.active = false;
  }
  can(handle, action, projectId = null) {
    const identity = this.resolve(handle);
    if (projectId !== null && this.#projects.get(projectId) !== identity.spaceId) return false;
    const grant = this.#grants.get(this.#key(identity.spaceId, identity.subject, projectId));
    if (!grant?.has(action)) return false;
    if (identity.kind !== "agent") return true;
    const record = this.#handles.get(handle);
    return !humanOnly.has(action) && record.actions.has(action) && record.projects.has(projectId);
  }
  require(handle, action, projectId = null) {
    demand(this.can(handle, action, projectId), "forbidden", "无权执行该操作");
  }
  command(handle, command, projectId = null) {
    this.resolve(handle);
    demand(Object.hasOwn(commands, command), "unknown_command", "未开放的业务命令");
    this.require(handle, commands[command], projectId);
  }
  replay(handle, command, projectId) {
    this.require(handle, "project.read", projectId);
    if (["saveDocument", "requestReview", "approveReview"].includes(command))
      this.require(handle, "draft.read", projectId);
  }
  requireHuman(handle) {
    demand(this.resolve(handle).kind === "human", "human_required", "此操作需要有权人员执行");
  }
  bindCreatedProject(handle, projectId) {
    const identity = this.resolve(handle);
    this.bindProject(identity.spaceId, projectId);
    // No implicit creator/owner/draft permissions. Trusted provisioning must
    // grant project access explicitly after creation.
  }
  delegate(parent, { agentRef, projectIds, actions, expiresAt }) {
    this.requireHuman(parent);
    const identity = this.resolve(parent);
    demand(agentRef && typeof agentRef === "object" && !this.#agents.has(agentRef), "invalid_delegation", "Agent绑定无效");
    demand(Array.isArray(projectIds) && projectIds.length > 0 && Array.isArray(actions) && actions.length > 0,
      "invalid_delegation", "委托范围不能为空");
    demand(actions.every(a => knownActions.has(a) && !humanOnly.has(a)), "forbidden", "Agent不能取得人员权限");
    for (const projectId of projectIds)
      for (const action of actions) this.require(parent, action, projectId);
    const parentRecord = this.#handles.get(parent);
    demand(Number.isFinite(expiresAt) && expiresAt > this.#clock() && expiresAt <= parentRecord.expiresAt,
      "invalid_delegation", "委托有效期无效");
    const handle = Object.freeze({ id: identity.subject, channel: "agent" });
    this.#handles.set(handle, {
      ...identity, kind: "agent", parent, active: true, expiresAt,
      delegationId: randomUUID(), projects: new Set(projectIds), actions: new Set(actions),
    });
    this.#agents.set(agentRef, handle);
    return handle;
  }
  forAgent(agentRef) {
    const handle = agentRef && typeof agentRef === "object" ? this.#agents.get(agentRef) : undefined;
    this.resolve(handle);
    return handle;
  }
}
