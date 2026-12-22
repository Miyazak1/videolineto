import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AccessAuthority } from "../src/access.mjs";
import { createApplication } from "../src/application.mjs";
import { MediaService } from "../src/service.mjs";
import { Store } from "../src/store.mjs";

const basis = { name: "合成项目", productName: "合成服务", audience: "测试", sellingPoints: "合成事实" };
function fixture(t) {
  let now = 1000;
  const authority = new AccessAuthority({ clock: () => now });
  const root = mkdtempSync(join(tmpdir(), "media-access-"));
  const store = new Store(root);
  const service = new MediaService(store, { authority });
  t.after(() => service.close());
  const human = authority.issueHuman({ spaceId: "S", subject: "u", expiresAt: 10000 });
  authority.setGrants({ spaceId: "S", subject: "u", actions: ["project.create", "capabilities.read"] });
  const project = service.execute(human, "createProject", { ...basis, operationId: "create" }).projectId;
  const grant = (actions, subject = "u", projectId = project) => authority.setGrants({
    spaceId: "S", subject, projectId, actions,
  });
  grant(["project.read", "fact.edit", "fact.confirm", "candidate.import", "draft.read", "draft.write", "review.request"]);
  return { authority, store, service, human, project, grant, root, time: value => { now = value; } };
}

test("strict core rejects forged handles and does not inherit owner or creator rights", t => {
  const f = fixture(t);
  assert.throws(() => f.service.execute({ id: "u", channel: "ui", role: "admin" }, "snapshot", {}),
    { code: "unauthenticated" });
  const other = f.authority.issueHuman({ spaceId: "S", subject: "other", expiresAt: 10000 });
  assert.deepEqual(f.service.execute(other, "snapshot", {}).projects, []);
  assert.throws(() => f.service.snapshot(other, f.project), { code: "forbidden" });
  f.grant([]);
  assert.deepEqual(f.service.execute(f.human, "snapshot", {}).projects, []);
  assert.throws(() => f.service.snapshot(f.human, f.project), { code: "forbidden" });
});

test("project read does not grant writes or draft access; direct service writes also check grants", t => {
  const f = fixture(t);
  assert.equal(f.service.snapshot(f.human, f.project).product.data.confirmed, false);
  const confirm = f.service.execute(f.human, "confirmProduct", {
    operationId: "confirm", projectId: f.project, expectedVersion: 1,
  });
  assert.equal(confirm.productVersion, 2);
  f.service.execute(f.human, "saveDocument", {
    operationId: "draft", projectId: f.project, productVersion: 2,
    kind: "script", title: "合成草稿", body: "私有合成正文",
  });
  f.grant(["project.read"]);
  const view = f.service.snapshot(f.human, f.project);
  assert.deepEqual(view.documents, []);
  assert.deepEqual(view.reviews, []);
  assert.deepEqual(view.approvals, []);
  assert.throws(() => f.service.updateProduct(f.human, {
    projectId: f.project, expectedVersion: 2, ...basis,
  }), { code: "forbidden" });
});

test("cached commands recheck current read rights; revoked write can still query original result", t => {
  const f = fixture(t);
  const command = { operationId: "import", projectId: f.project, source: "合成", rows: [] };
  // Empty batches are invalid: use a stable synthetic identity.
  command.rows.push({ platform: "bilibili", stableId: "synthetic", name: "合成", profileUrl: "https://space.bilibili.com/123" });
  const result = f.service.execute(f.human, "importCandidates", command);
  f.grant(["project.read"]);
  assert.deepEqual(f.service.execute(f.human, "importCandidates", command), result);
  assert.throws(() => f.service.execute(f.human, "importCandidates", { ...command, operationId: "new" }), { code: "forbidden" });
  f.grant([]);
  assert.throws(() => f.service.execute(f.human, "importCandidates", command), { code: "forbidden" });
  assert.equal(f.store.one("SELECT COUNT(*) AS n FROM candidates").n, 1);
});

test("draft cache requires draft read; altered input conflicts without a second write", t => {
  const f = fixture(t);
  const command = { operationId: "edit", projectId: f.project, expectedVersion: 1, ...basis };
  f.service.execute(f.human, "updateProduct", command);
  assert.throws(() => f.service.execute(f.human, "updateProduct", { ...command, audience: "different" }),
    { code: "idempotency_conflict" });
  f.service.execute(f.human, "confirmProduct", { operationId: "confirm", projectId: f.project, expectedVersion: 2 });
  const draft = { operationId: "draft", projectId: f.project, productVersion: 3, kind: "script", title: "合成", body: "正文" };
  f.service.execute(f.human, "saveDocument", draft);
  f.grant(["project.read"]);
  assert.throws(() => f.service.execute(f.human, "saveDocument", draft), { code: "forbidden" });
  assert.equal(f.store.one("SELECT COUNT(*) AS n FROM documents").n, 1);
});

test("Agent is bound to a backend reference; grants and parent logout are checked on every call", t => {
  const f = fixture(t);
  const ref = {};
  const delegated = f.authority.delegate(f.human, { agentRef: ref, projectIds: [f.project],
    actions: ["project.read", "fact.edit"], expiresAt: 8000 });
  assert.equal(f.authority.forAgent(ref), delegated);
  assert.throws(() => f.authority.forAgent({ sessionId: "copied" }), { code: "unauthenticated" });
  assert.throws(() => f.authority.delegate(f.human, { agentRef: {}, projectIds: [f.project],
    actions: ["fact.confirm"], expiresAt: 8000 }), { code: "forbidden" });
  assert.throws(() => f.service.execute(delegated, "confirmProduct", {
    operationId: "bad", projectId: f.project, expectedVersion: 1,
  }), { code: "human_required" });
  f.grant(["project.read"]);
  assert.throws(() => f.service.execute(delegated, "updateProduct", {
    operationId: "edit", projectId: f.project, expectedVersion: 1, ...basis,
  }), { code: "forbidden" });
  f.authority.revoke(f.human);
  assert.throws(() => f.authority.forAgent(ref), { code: "unauthenticated" });
});

test("session expiration and cross-space project rebinding fail closed", t => {
  const f = fixture(t);
  const outsider = f.authority.issueHuman({ spaceId: "T", subject: "u", expiresAt: 10000 });
  assert.throws(() => f.authority.bindProject("T", f.project), { code: "scope_conflict" });
  assert.throws(() => f.service.snapshot(outsider, f.project), { code: "forbidden" });
  f.time(10000);
  assert.throws(() => f.service.snapshot(f.human, f.project), { code: "unauthenticated" });
});

test("UI and limited tool adapters share the service without accepting input identity", async t => {
  const f = fixture(t);
  const ref = {};
  f.authority.delegate(f.human, { agentRef: ref, projectIds: [f.project], actions: ["project.read"], expiresAt: 8000 });
  const app = createApplication({ store: f.store, authority: f.authority, authenticateUi: async req => req === "authenticated" ? f.human : { id: "u", channel: "ui" } });
  t.after(() => app.close());
  const input = { projectId: f.project, actor: { id: "admin", role: "owner" } };
  assert.equal((await app.executeUi("authenticated", "snapshot", input)).project.id, f.project);
  assert.equal(app.executeTool("snapshot", input, { agent: ref }).project.id, f.project);
  await assert.rejects(app.executeUi("forged", "snapshot", input), { code: "unauthenticated" });
  assert.throws(() => app.executeTool("snapshot", input, { agent: {} }), { code: "unauthenticated" });
});

test("strict service startup does not reset another worker's running state", t => {
  const f = fixture(t);
  f.store.run("INSERT INTO tasks VALUES(?,?,?,?,?)", "t", f.project, "running", null, "{}");
  const second = new MediaService(f.store, { authority: f.authority });
  assert.equal(second.store.one("SELECT state FROM tasks WHERE id='t'").state, "running");
});
