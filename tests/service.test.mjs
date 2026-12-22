import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../src/store.mjs";
import { MediaService } from "../src/service.mjs";
const human = { id: "owner", channel: "ui" },
  agent = { id: "owner", channel: "agent" };
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "media-ops-test-"));
  const service = new MediaService(new Store(root));
  return { root, service };
}
const project = (s, operationId = "project") =>
  s.execute(human, "createProject", {
    operationId,
    name: "验证项目",
    productName: "收纳盒",
    audience: "小空间使用者",
    sellingPoints: "尺寸见产品规格表",
  }).projectId;
const row = {
  platform: "bilibili",
  stableId: "123",
  name: "审计用合成候选",
  profileUrl: "https://space.bilibili.com/123",
  works: [
    {
      externalId: "BV-test",
      title: "测试作品",
      url: "https://www.bilibili.com/video/BV-test",
      observedAt: "2026-11-24T10:00:00+08:00",
    },
  ],
};
test("import is atomic, idempotent, deduplicated and preserves unknown metrics after reopen", () => {
  const { root, service: s } = fixture();
  const projectId = project(s);
  const command = {
    projectId,
    operationId: "import",
    source: "合成单元测试，不是平台调用",
    rows: [row, row],
  };
  const r = s.execute(agent, "importCandidates", command);
  assert.equal(r.added, 1);
  assert.equal(r.duplicates, 1);
  assert.deepEqual(s.execute(agent, "importCandidates", command), r);
  assert.deepEqual(
    s.execute(human, "importCandidates", command),
    r,
    "UI and Agent use one idempotency ledger",
  );
  assert.throws(
    () =>
      s.execute(agent, "importCandidates", { ...command, source: "changed" }),
    { code: "idempotency_conflict" },
  );
  assert.equal(
    s.snapshot(human, projectId).candidates[0].evidence[0].data.views,
    null,
  );
  s.close();
  const restored = new MediaService(new Store(root));
  assert.deepEqual(restored.execute(agent, "importCandidates", command), r);
  assert.equal(restored.snapshot(human, projectId).tasks.length, 1);
  restored.close();
});
test("legacy cached result cannot bypass a changed project owner", () => {
  const { service: s } = fixture();
  const projectId = project(s);
  const input = { operationId: "owned-import", projectId, source: "合成", rows: [row] };
  s.execute(human, "importCandidates", input);
  s.store.run("UPDATE projects SET owner=? WHERE id=?", "another-owner", projectId);
  assert.throws(() => s.execute(human, "importCandidates", input), { code: "forbidden" });
  assert.equal(s.store.one("SELECT COUNT(*) AS n FROM candidates").n, 1);
  s.close();
});
test("invalid batch rolls back everything and another principal cannot read project", () => {
  const { service: s } = fixture();
  const projectId = project(s);
  assert.throws(
    () =>
      s.execute(human, "importCandidates", {
        projectId,
        operationId: "bad",
        source: "test",
        rows: [row, { ...row, platform: "unknown" }],
      }),
    { code: "invalid_input" },
  );
  assert.equal(s.snapshot(human, projectId).candidates.length, 0);
  assert.throws(() => s.snapshot({ id: "other", channel: "ui" }, projectId), {
    code: "forbidden",
  });
  s.close();
});
test("analysis validates evidence; stale edits conflict; agent cannot confirm or record contact", () => {
  const { service: s } = fixture();
  const projectId = project(s);
  s.execute(human, "importCandidates", {
    projectId,
    operationId: "i",
    source: "test",
    rows: [row],
  });
  let c = s.snapshot(human, projectId).candidates[0];
  const analysis = {
    projectId,
    candidateId: c.id,
    operationId: "a",
    expectedVersion: 1,
    productVersion: 1,
    evidenceIds: ["invented"],
    reason: "test",
    limitations: "title only",
  };
  assert.throws(() => s.execute(agent, "submitAnalysis", analysis), {
    code: "invalid_evidence",
  });
  s.execute(agent, "submitAnalysis", {
    ...analysis,
    evidenceIds: [c.evidence[0].id],
  });
  const decision = {
    projectId,
    candidateId: c.id,
    operationId: "d",
    expectedVersion: 1,
    status: "confirmed",
    reason: "reviewed",
  };
  assert.throws(() => s.execute(human, "decideCandidate", decision), {
    code: "version_conflict",
  });
  assert.throws(
    () =>
      s.execute(agent, "decideCandidate", { ...decision, expectedVersion: 2 }),
    { code: "human_required" },
  );
  s.execute(human, "decideCandidate", { ...decision, expectedVersion: 2 });
  c = s.snapshot(human, projectId).candidates[0];
  assert.equal(c.collaboration.data.stage, "pending_contact");
  assert.throws(
    () =>
      s.execute(agent, "recordContact", {
        projectId,
        operationId: "contact",
        candidateId: c.id,
      }),
    { code: "human_required" },
  );
  s.close();
});
test("restart fences interrupted work and retains provider identity without creating another operation", () => {
  const { root, service: s } = fixture();
  const projectId = project(s);
  const db = s.store;
  db.run(
    "INSERT INTO tasks VALUES(?,?,?,?,?)",
    "t",
    projectId,
    "running",
    null,
    "{}",
  );
  db.run(
    "INSERT INTO steps VALUES(?,?,?,?,?,?)",
    "s",
    "t",
    "running",
    7,
    "external_submit",
    "{}",
  );
  db.run(
    "INSERT INTO external_operations VALUES(?,?,?,?,?)",
    "o",
    "t",
    "submitting",
    "provider-task-1",
    "{}",
  );
  s.close();
  const restored = new MediaService(new Store(root));
  assert.equal(
    restored.store.one("SELECT * FROM steps WHERE id=?", "s").generation,
    8,
  );
  assert.equal(
    restored.store.one("SELECT * FROM external_operations WHERE id=?", "o")
      .state,
    "needs_reconciliation",
  );
  assert.equal(
    restored.store.one("SELECT * FROM external_operations WHERE id=?", "o")
      .provider_id,
    "provider-task-1",
  );
  restored.close();
});
test("review binds exact content version; edits supersede pending review and agent cannot approve or replay approval", () => {
  const { service: s } = fixture();
  const projectId = project(s);
  const first = s.execute(agent, "saveDocument", {
    operationId: "script1",
    projectId,
    kind: "script",
    productVersion: 1,
    title: "测试脚本",
    body: "第一版",
  });
  const review = s.execute(agent, "requestReview", {
    operationId: "review1",
    projectId,
    documentId: first.documentId,
    expectedVersion: 1,
  });
  const approve = {
    operationId: "approve1",
    projectId,
    reviewId: review.reviewId,
    expectedVersion: 1,
    expiresAt: new Date(Date.now() + 3600000).toISOString(),
  };
  assert.throws(() => s.execute(agent, "approveReview", approve), {
    code: "human_required",
  });
  s.execute(human, "approveReview", approve);
  assert.throws(() => s.execute(agent, "approveReview", approve), {
    code: "human_required",
  });
  s.execute(agent, "saveDocument", {
    operationId: "script2",
    projectId,
    documentId: first.documentId,
    expectedVersion: 1,
    kind: "script",
    productVersion: 1,
    title: "测试脚本",
    body: "已修改的正文",
  });
  const snap = s.snapshot(human, projectId);
  assert.equal(snap.approvals[0].data.version, 1);
  assert.equal(snap.documents[0].version, 2);
  assert.equal(
    snap.approvals.some((a) => a.data.version === snap.documents[0].version),
    false,
  );
  const next = s.execute(agent, "requestReview", {
    operationId: "review2",
    projectId,
    documentId: first.documentId,
    expectedVersion: 2,
  });
  s.execute(agent, "saveDocument", {
    operationId: "script3",
    projectId,
    documentId: first.documentId,
    expectedVersion: 2,
    kind: "script",
    productVersion: 1,
    title: "测试脚本",
    body: "第三版",
  });
  assert.throws(
    () =>
      s.execute(human, "approveReview", {
        ...approve,
        operationId: "approve2",
        reviewId: next.reviewId,
        expectedVersion: 3,
      }),
    { code: "invalid_state" },
  );
  s.close();
});
test("Agent product versions require human confirmation and revisions retain immutable history", () => {
  const { service: s } = fixture();
  const projectId = s.execute(agent, "createProject", {
    operationId: "agent-product",
    name: "test",
    productName: "test",
    audience: "test",
    sellingPoints: "test",
  }).projectId;
  assert.equal(s.snapshot(human, projectId).product.data.confirmed, false);
  assert.throws(
    () =>
      s.execute(agent, "saveDocument", {
        operationId: "s",
        projectId,
        kind: "script",
        productVersion: 1,
        title: "test",
        body: "test",
      }),
    { code: "review_required" },
  );
  s.execute(human, "updateProduct", {
    operationId: "confirm-product",
    projectId,
    expectedVersion: 1,
    productName: "confirmed",
    audience: "test",
    sellingPoints: "test",
  });
  assert.equal(s.snapshot(human, projectId).product.data.confirmed, true);
  assert.equal(
    s.store.one(
      "SELECT COUNT(*) AS n FROM products WHERE project_id=?",
      projectId,
    ).n,
    2,
  );
  s.close();
});
test("schema migration backs up the old database and refuses a future schema", () => {
  const { root, service: s } = fixture();
  const projectId = project(s);
  s.close();
  const file = join(root, "media-ops.sqlite");
  const previous = new DatabaseSync(file);
  previous.exec(
    "DROP TABLE review_requests; DROP TABLE document_versions; DROP TABLE documents; PRAGMA user_version=1;",
  );
  previous.close();
  const upgraded = new Store(root);
  assert.equal(upgraded.one("PRAGMA user_version").user_version, 2);
  assert.ok(upgraded.one("SELECT id FROM projects WHERE id=?", projectId));
  upgraded.close();
  const name = readdirSync(root).find((n) => n.startsWith("before-v2-"));
  assert.ok(name);
  const backup = new DatabaseSync(join(root, name), { readOnly: true });
  assert.equal(backup.prepare("PRAGMA user_version").get().user_version, 1);
  backup.close();
  const future = new DatabaseSync(file);
  future.exec("PRAGMA user_version=999;");
  future.close();
  assert.throws(() => new Store(root), { code: "schema_too_new" });
});
test("candidate pages have stable cursors and summary includes the entire project", () => {
  const { service: s } = fixture();
  const projectId = project(s);
  const rows = Array.from({ length: 102 }, (_, i) => ({
    ...row,
    stableId: String(i),
    works: [],
  }));
  s.execute(human, "importCandidates", {
    projectId,
    operationId: "page1",
    source: "synthetic pagination test",
    rows: rows.slice(0, 100),
  });
  s.execute(human, "importCandidates", {
    projectId,
    operationId: "page2",
    source: "synthetic pagination test",
    rows: rows.slice(100),
  });
  const first = s.execute(human, "snapshot", { projectId });
  const second = s.execute(human, "snapshot", {
    projectId,
    cursor: first.nextCursor,
  });
  assert.equal(first.candidates.length, 100);
  assert.equal(second.candidates.length, 2);
  assert.equal(first.summary.total, 102);
  assert.equal(second.summary.pending, 102);
  assert.equal(
    new Set([...first.candidates, ...second.candidates].map((c) => c.id)).size,
    102,
  );
  assert.equal(second.nextCursor, null);
  s.close();
});
