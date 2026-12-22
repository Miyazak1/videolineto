import { randomUUID as id } from "node:crypto";
import { demand, text, digest, normalizeRows } from "./domain.mjs";
import { DiscoveryRunService } from "./application/discovery-run-service.mjs";
const json = JSON.stringify;
const parse = (row) => (row ? { ...row, data: JSON.parse(row.data) } : row);
export class MediaService {
  // Isolated local discovery batches. Never grants approval or mutates the
  // business repository; UI and local runners use this same application service.
  static openDiscoveryTrials(options) { return DiscoveryRunService.open(options); }
  constructor(store, { authority = null, recover = !authority } = {}) {
    this.store = store;
    this.authority = authority;
    this.closed = false;
    try {
      if (recover) this.recover();
    } catch (error) {
      store.close();
      throw error;
    }
  }
  recover() {
    this.store.transaction(() => {
      // A write may have reached the provider before the process died. Never resubmit.
      this.store.run(
        "UPDATE external_operations SET state='needs_reconciliation' WHERE state='submitting'",
      );
      this.store.run(
        "UPDATE steps SET state='needs_reconciliation',generation=generation+1 WHERE state='running'",
      );
      this.store.run("UPDATE tasks SET state='waiting' WHERE state='running'");
    });
  }
  project(actor, projectId) {
    const p = parse(
      this.store.one("SELECT * FROM projects WHERE id=?", projectId),
    );
    const allowed = this.authority
      ? this.authority.can(actor, "project.read", projectId)
      : p?.owner === actor.id;
    demand(p && allowed, "forbidden", "无权访问该项目");
    return p;
  }
  human(actor) {
    if (this.authority) this.authority.requireHuman(actor);
    demand(
      actor.channel === "ui",
      "human_required",
      "此操作需要人员在工作台确认",
    );
  }
  event(projectId, type, data) {
    this.store.run(
      "INSERT INTO events(project_id,type,data,created_at) VALUES(?,?,?,?)",
      projectId,
      type,
      json(data),
      new Date().toISOString(),
    );
  }
  execute(actor, command, input) {
    demand(!this.closed, "unavailable", "插件已停用");
    demand(actor?.id, "forbidden", "缺少宿主身份");
    if (this.authority) this.authority.resolve(actor);
    demand(
      input && typeof input === "object" && !Array.isArray(input),
      "invalid_input",
      "命令参数必须是对象",
    );
    if (command === "snapshot")
      return this.snapshot(actor, input.projectId, input.cursor);
    if (command === "capabilities") {
      this.authority?.command(actor, command);
      return {
        manualImport: { state: "available", limit: 100 },
        douyin: {
          search: "unverified",
          message: "unverified",
          publish: "unverified",
        },
        xiaohongshu: {
          search: "unverified",
          message: "unverified",
          publish: "unverified",
        },
        bilibili: {
          search: "unverified",
          message: "unverified",
          publish: "unverified",
        },
        video: { state: "external_dependency_unverified" },
      };
    }
    const operationId = text(input.operationId, "操作编号", 200);
    if (["confirmProduct", "decideCandidate", "recordContact", "approveReview"].includes(command))
      this.human(actor);
    const identity = this.authority?.resolve(actor);
    const op = identity ? `scoped:${digest({ spaceId: identity.spaceId,
      projectId: input.projectId ?? null, operationId })}` : operationId;
    const hash = digest({ command, input, ...(identity ? { identity } : {}) });
    const executionResult = this.store.transaction(() => {
      const old = this.store.one("SELECT * FROM operations WHERE id=?", op);
      if (old) {
        demand(
          old.actor === actor.id && old.digest === hash,
          "idempotency_conflict",
          "操作编号已用于另一组输入或主体",
        );
        const result = JSON.parse(old.result);
        const projectId = input.projectId ?? result.projectId;
        this.project(actor, projectId);
        this.authority?.replay(actor, command, projectId);
        return result;
      }
      this.authority?.command(actor, command, input.projectId ?? null);
      let result;
      if (command === "createProject")
        result = this.createProject(actor, input);
      else {
        this.project(actor, input.projectId);
        switch (command) {
          case "importCandidates":
            result = this.importCandidates(actor, input);
            break;
          case "submitAnalysis":
            result = this.submitAnalysis(actor, input);
            break;
          case "decideCandidate":
            result = this.decideCandidate(actor, input);
            break;
          case "recordContact":
            result = this.recordContact(actor, input);
            break;
          case "saveDocument":
            result = this.saveDocument(actor, input);
            break;
          case "requestReview":
            result = this.requestReview(actor, input);
            break;
          case "approveReview":
            result = this.approveReview(actor, input);
            break;
          case "updateProduct":
            result = this.updateProduct(actor, input);
            break;
          case "confirmProduct":
            result = this.confirmProduct(actor, input);
            break;
          default:
            demand(false, "unknown_command", "未开放的业务命令");
        }
      }
      this.store.run(
        "INSERT INTO operations VALUES(?,?,?,?)",
        op,
        actor.id,
        hash,
        json(result),
      );
      return result;
    });
    if (command === "createProject")
      this.authority?.bindCreatedProject(actor, executionResult.projectId);
    return executionResult;
  }
  createProject(actor, input) {
    this.authority?.command(actor, "createProject");
    const projectId = id();
    const product = {
      name: text(input.productName, "产品名称", 200),
      audience: text(input.audience, "目标人群", 2000),
      sellingPoints: text(input.sellingPoints, "卖点与证据", 10000),
      constraints:
        typeof input.constraints === "string" ? input.constraints : "",
      confirmed: !this.authority && actor.channel === "ui",
    };
    const data = {
      name: text(input.name, "项目名称", 200),
      productVersion: 1,
      createdAt: new Date().toISOString(),
    };
    this.store.run(
      "INSERT INTO projects VALUES(?,?,?,?)",
      projectId,
      actor.id,
      1,
      json(data),
    );
    this.store.run(
      "INSERT INTO products VALUES(?,?,?)",
      projectId,
      1,
      json(product),
    );
    this.event(projectId, "project.created", { actor: actor.id, version: 1 });
    return { projectId, version: 1 };
  }
  candidate(projectId, candidateId) {
    const c = this.store.one(
      "SELECT * FROM candidates WHERE id=? AND project_id=?",
      candidateId,
      projectId,
    );
    demand(c, "not_found", "项目内没有该候选");
    return c;
  }
  updateProduct(actor, input) {
    this.authority?.command(actor, "updateProduct", input.projectId);
    const p = this.project(actor, input.projectId);
    demand(
      p.version === input.expectedVersion,
      "version_conflict",
      "项目资料已更新，请核对版本",
    );
    const version = p.data.productVersion + 1;
    const data = {
      name: text(input.productName, "产品名称", 200),
      audience: text(input.audience, "目标人群", 2000),
      sellingPoints: text(input.sellingPoints, "卖点与证据", 10000),
      constraints:
        typeof input.constraints === "string" ? input.constraints : "",
      confirmed: !this.authority && actor.channel === "ui",
    };
    this.store.run(
      "INSERT INTO products VALUES(?,?,?)",
      p.id,
      version,
      json(data),
    );
    this.store.run(
      "UPDATE projects SET version=version+1,data=? WHERE id=?",
      json({ ...p.data, productVersion: version }),
      p.id,
    );
    this.event(p.id, "product.versioned", {
      version,
      confirmed: data.confirmed,
      actor: actor.id,
    });
    return { productVersion: version, version: p.version + 1 };
  }
  confirmProduct(actor, input) {
    this.human(actor);
    this.authority?.command(actor, "confirmProduct", input.projectId);
    const p = this.project(actor, input.projectId);
    demand(p.version === input.expectedVersion, "version_conflict", "项目资料已更新，请核对版本");
    const previous = parse(this.store.one(
      "SELECT * FROM products WHERE project_id=? AND version=?", p.id, p.data.productVersion,
    ));
    demand(previous, "not_found", "资料版本不存在");
    const version = p.data.productVersion + 1;
    const data = { ...previous.data, confirmed: true, confirmedBy: actor.id };
    this.store.run("INSERT INTO products VALUES(?,?,?)", p.id, version, json(data));
    this.store.run("UPDATE projects SET version=version+1,data=? WHERE id=?",
      json({ ...p.data, productVersion: version }), p.id);
    this.event(p.id, "product.confirmed", { actor: actor.id, version });
    return { productVersion: version, version: p.version + 1 };
  }
  importCandidates(actor, input) {
    this.authority?.command(actor, "importCandidates", input.projectId);
    const rows = normalizeRows(input.rows);
    const source = text(input.source, "导入来源说明", 1000);
    const taskId = id();
    this.store.run(
      "INSERT INTO tasks VALUES(?,?,?,?,?)",
      taskId,
      input.projectId,
      "running",
      null,
      json({
        kind: "manual_import",
        source,
        actor: actor.id,
        workflowVersion: 1,
      }),
    );
    const stepId = id();
    this.store.run(
      "INSERT INTO steps VALUES(?,?,?,?,?,?)",
      stepId,
      taskId,
      "running",
      1,
      "normalize_import",
      "{}",
    );
    let added = 0;
    let duplicates = 0;
    let evidenceAdded = 0;
    for (const row of rows) {
      let creator = this.store.one(
        "SELECT * FROM creators WHERE platform=? AND stable_id=?",
        row.platform,
        row.stableId,
      );
      if (!creator) {
        creator = { id: id() };
        this.store.run(
          "INSERT INTO creators VALUES(?,?,?,?)",
          creator.id,
          row.platform,
          row.stableId,
          json({ name: row.name, profileUrl: row.profileUrl }),
        );
      }
      let c = this.store.one(
        "SELECT * FROM candidates WHERE project_id=? AND creator_id=?",
        input.projectId,
        creator.id,
      );
      if (!c) {
        c = { id: id() };
        this.store.run(
          "INSERT INTO candidates VALUES(?,?,?,?,?)",
          c.id,
          input.projectId,
          creator.id,
          1,
          "pending",
        );
        added++;
      } else duplicates++;
      for (const w of row.works) {
        const data = {
          ...w,
          source,
          sourceType: "manual_import",
          importedAt: new Date().toISOString(),
        };
        const evidenceId = digest({
          candidateId: c.id,
          ...data,
          importedAt: undefined,
        });
        evidenceAdded += Number(
          this.store.run(
            "INSERT OR IGNORE INTO evidence VALUES(?,?,?)",
            evidenceId,
            c.id,
            json(data),
          ).changes,
        );
      }
    }
    const result = {
      taskId,
      added,
      duplicates,
      evidenceAdded,
      state: "succeeded",
    };
    this.store.run(
      "INSERT INTO attempts VALUES(?,?,?,?)",
      id(),
      stepId,
      1,
      json({ result, finishedAt: new Date().toISOString() }),
    );
    this.store.run("UPDATE steps SET state='succeeded' WHERE id=?", stepId);
    this.store.run("UPDATE tasks SET state='succeeded' WHERE id=?", taskId);
    this.event(input.projectId, "candidates.imported", result);
    return result;
  }
  submitAnalysis(actor, input) {
    this.authority?.command(actor, "submitAnalysis", input.projectId);
    const c = this.candidate(input.projectId, input.candidateId);
    demand(
      c.version === input.expectedVersion,
      "version_conflict",
      "候选已更新，保留草稿后刷新",
    );
    const p = this.project(actor, input.projectId);
    demand(
      input.productVersion === p.data.productVersion,
      "version_conflict",
      "产品版本已变化",
    );
    const product = parse(
      this.store.one(
        "SELECT * FROM products WHERE project_id=? AND version=?",
        p.id,
        input.productVersion,
      ),
    );
    demand(
      product.data.confirmed === true,
      "review_required",
      "产品资料需由人员确认后才能用于正式分析",
    );
    demand(
      Array.isArray(input.evidenceIds) &&
        input.evidenceIds.length > 0 &&
        input.evidenceIds.length <= 20,
      "invalid_input",
      "分析必须引用 1–20 条证据",
    );
    for (const e of input.evidenceIds)
      demand(
        this.store.one(
          "SELECT id FROM evidence WHERE id=? AND candidate_id=?",
          e,
          c.id,
        ),
        "invalid_evidence",
        "引用了未提供给该候选的证据",
      );
    const data = {
      reason: text(input.reason, "推荐理由", 10000),
      limitations: text(input.limitations, "证据限制与未知信息", 5000),
      evidenceIds: input.evidenceIds,
      author: actor.id,
      channel: actor.channel,
      createdAt: new Date().toISOString(),
    };
    const analysisId = id();
    this.store.run(
      "INSERT INTO analyses VALUES(?,?,?,?)",
      analysisId,
      c.id,
      input.productVersion,
      json(data),
    );
    this.store.run("UPDATE candidates SET version=version+1 WHERE id=?", c.id);
    this.event(input.projectId, "analysis.submitted", {
      analysisId,
      candidateId: c.id,
    });
    return { analysisId, version: c.version + 1 };
  }
  decideCandidate(actor, input) {
    this.authority?.command(actor, "decideCandidate", input.projectId);
    this.human(actor);
    const c = this.candidate(input.projectId, input.candidateId);
    demand(
      c.version === input.expectedVersion,
      "version_conflict",
      "候选版本已变化，请刷新核对",
    );
    demand(
      ["confirmed", "excluded", "pending"].includes(input.status),
      "invalid_input",
      "名单状态无效",
    );
    const reason = text(input.reason, "决定原因", 2000);
    if (input.status === "confirmed")
      demand(
        this.store.one(
          "SELECT id FROM analyses WHERE candidate_id=? AND product_version=?",
          c.id,
          this.project(actor, input.projectId).data.productVersion,
        ),
        "evidence_required",
        "请先提交引用当前产品版本的带证据分析",
      );
    this.store.run(
      "UPDATE candidates SET status=?,version=version+1 WHERE id=?",
      input.status,
      c.id,
    );
    if (input.status === "confirmed")
      this.store.run(
        "INSERT OR IGNORE INTO collaborations VALUES(?,?,?,?)",
        id(),
        c.id,
        1,
        json({ stage: "pending_contact", history: [] }),
      );
    this.event(input.projectId, "candidate.decided", {
      candidateId: c.id,
      status: input.status,
      reason,
      actor: actor.id,
    });
    return { candidateId: c.id, status: input.status, version: c.version + 1 };
  }
  recordContact(actor, input) {
    this.authority?.command(actor, "recordContact", input.projectId);
    this.human(actor);
    const c = this.candidate(input.projectId, input.candidateId);
    const contact = parse(
      this.store.one("SELECT * FROM collaborations WHERE candidate_id=?", c.id),
    );
    demand(contact, "invalid_state", "候选尚未进入合作名单");
    demand(
      contact.version === input.expectedVersion,
      "version_conflict",
      "合作记录已变化，请刷新",
    );
    const sentAt = text(input.sentAt, "实际发送时间", 64);
    demand(
      Number.isFinite(Date.parse(sentAt)) && Date.parse(sentAt) <= Date.now(),
      "invalid_input",
      "发送时间无效或在未来",
    );
    const record = {
      id: id(),
      sentAt,
      channel: text(input.channel, "发送渠道", 200),
      sender: text(input.sender, "己方发送账号", 200),
      body: text(input.body, "实际发送正文", 10000),
      actor: actor.id,
      mode: "manual_attestation",
    };
    const data = {
      ...contact.data,
      stage: "contacted",
      history: [...contact.data.history, record],
    };
    this.store.run(
      "UPDATE collaborations SET version=version+1,data=? WHERE id=?",
      json(data),
      contact.id,
    );
    this.event(input.projectId, "contact.recorded", {
      contactId: record.id,
      mode: record.mode,
    });
    return { contactId: record.id, version: contact.version + 1 };
  }
  document(projectId, documentId) {
    const d = parse(
      this.store.one(
        "SELECT * FROM documents WHERE id=? AND project_id=?",
        documentId,
        projectId,
      ),
    );
    demand(d, "not_found", "项目内没有该文稿");
    return d;
  }
  subject(d) {
    return digest({ id: d.id, kind: d.kind, version: d.version, ...d.data });
  }
  saveDocument(actor, input) {
    this.authority?.command(actor, "saveDocument", input.projectId);
    demand(
      ["invitation", "script"].includes(input.kind),
      "invalid_input",
      "文稿类型无效",
    );
    const p = this.project(actor, input.projectId);
    demand(
      input.productVersion === p.data.productVersion,
      "version_conflict",
      "产品版本已变化",
    );
    const product = parse(
      this.store.one(
        "SELECT * FROM products WHERE project_id=? AND version=?",
        p.id,
        input.productVersion,
      ),
    );
    demand(
      product.data.confirmed === true,
      "review_required",
      "产品资料尚未由人员确认",
    );
    demand(
      input.attachments == null ||
        (Array.isArray(input.attachments) && input.attachments.length === 0),
      "unsupported",
      "当前文稿仅支持纯文本，附件能力尚未开放",
    );
    if (input.kind === "invitation")
      this.candidate(input.projectId, input.candidateId);
    const data = {
      title: text(input.title, "文稿标题", 300),
      body: text(input.body, "文稿正文", 20000),
      productVersion: input.productVersion,
      candidateId: input.kind === "invitation" ? input.candidateId : null,
      sender:
        input.kind === "invitation"
          ? text(input.sender, "己方运营账号", 200)
          : null,
      attachments: [],
      author: actor.id,
      createdAt: new Date().toISOString(),
    };
    let documentId = input.documentId,
      version = 1;
    if (documentId) {
      const old = this.document(input.projectId, documentId);
      demand(
        old.version === input.expectedVersion,
        "version_conflict",
        "文稿版本冲突，请保留草稿",
      );
      demand(old.kind === input.kind, "invalid_input", "不能修改文稿类型");
      version = old.version + 1;
      this.store.run(
        "UPDATE documents SET version=?,data=? WHERE id=?",
        version,
        json(data),
        documentId,
      );
      this.store.run(
        "UPDATE review_requests SET state='superseded' WHERE document_id=? AND state='pending'",
        documentId,
      );
    } else {
      documentId = id();
      this.store.run(
        "INSERT INTO documents VALUES(?,?,?,?,?)",
        documentId,
        input.projectId,
        input.kind,
        version,
        json(data),
      );
    }
    this.store.run(
      "INSERT INTO document_versions VALUES(?,?,?)",
      documentId,
      version,
      json(data),
    );
    this.event(input.projectId, "document.saved", {
      documentId,
      version,
      kind: input.kind,
    });
    return { documentId, version };
  }
  requestReview(actor, input) {
    this.authority?.command(actor, "requestReview", input.projectId);
    const d = this.document(input.projectId, input.documentId);
    demand(
      d.version === input.expectedVersion,
      "version_conflict",
      "文稿已变化",
    );
    const hash = this.subject(d);
    const existing = this.store.one(
      "SELECT id FROM review_requests WHERE subject_digest=? AND state='pending'",
      hash,
    );
    if (existing) return { reviewId: existing.id, state: "pending" };
    const reviewId = id();
    this.store.run(
      "INSERT INTO review_requests VALUES(?,?,?,?,?,?,?)",
      reviewId,
      input.projectId,
      d.id,
      d.version,
      hash,
      "pending",
      json({
        requestedBy: actor.id,
        channel: actor.channel,
        requestedAt: new Date().toISOString(),
      }),
    );
    this.event(input.projectId, "review.requested", {
      reviewId,
      documentId: d.id,
      version: d.version,
    });
    return { reviewId, state: "pending" };
  }
  approveReview(actor, input) {
    this.authority?.command(actor, "approveReview", input.projectId);
    this.human(actor);
    const review = parse(
      this.store.one(
        "SELECT * FROM review_requests WHERE id=? AND project_id=?",
        input.reviewId,
        input.projectId,
      ),
    );
    demand(
      review && review.state === "pending",
      "invalid_state",
      "审核申请不存在或已失效",
    );
    const d = this.document(input.projectId, review.document_id);
    demand(
      d.version === input.expectedVersion &&
        review.version === d.version &&
        review.subject_digest === this.subject(d),
      "version_conflict",
      "正文、对象或账号已变化，需要重新审核",
    );
    demand(
      d.data.productVersion ===
        this.project(actor, input.projectId).data.productVersion,
      "version_conflict",
      "产品版本已变化，请重新保存文稿",
    );
    const expiresAt = text(input.expiresAt, "批准有效期", 64);
    const duration = Date.parse(expiresAt) - Date.now();
    demand(
      Number.isFinite(duration) && duration > 0 && duration <= 7 * 86400000,
      "invalid_input",
      "批准有效期须在未来七天内",
    );
    const approvalId = id();
    this.store.run(
      "INSERT INTO approvals VALUES(?,?,?,?,?,?)",
      approvalId,
      input.projectId,
      review.subject_digest,
      actor.id,
      expiresAt,
      json({
        documentId: d.id,
        version: d.version,
        reviewId: review.id,
        kind: d.kind,
        scope: "text_preparation_only",
      }),
    );
    this.store.run(
      "UPDATE review_requests SET state='approved' WHERE id=?",
      review.id,
    );
    this.event(input.projectId, "review.approved", {
      approvalId,
      reviewId: review.id,
      version: d.version,
      expiresAt,
    });
    return { approvalId, version: d.version, expiresAt };
  }
  snapshot(actor, projectId, cursor) {
    if (this.authority) this.authority.resolve(actor);
    const projects = (this.authority
      ? this.store.all("SELECT * FROM projects")
        .filter(p => this.authority.can(actor, "project.read", p.id))
      : this.store.all("SELECT * FROM projects WHERE owner=?", actor.id)).map(parse);
    if (!projectId) return { projects };
    demand(
      cursor === undefined || (Number.isSafeInteger(cursor) && cursor > 0),
      "invalid_input",
      "分页游标无效",
    );
    const project = this.project(actor, projectId);
    const rows = this.store.all(
      "SELECT c.rowid AS cursor,c.*,r.platform,r.stable_id,r.data FROM candidates c JOIN creators r ON r.id=c.creator_id WHERE c.project_id=? AND c.rowid<? ORDER BY c.rowid DESC LIMIT 101",
      projectId,
      cursor ?? Number.MAX_SAFE_INTEGER,
    );
    const candidates = rows.slice(0, 100).map((c) => ({
      ...parse(c),
      evidenceCount: this.store.one(
        "SELECT COUNT(*) AS n FROM evidence WHERE candidate_id=?",
        c.id,
      ).n,
      evidence: this.store
        .all(
          "SELECT * FROM evidence WHERE candidate_id=? ORDER BY rowid DESC LIMIT 20",
          c.id,
        )
        .map(parse),
      analyses: this.store
        .all(
          "SELECT * FROM analyses WHERE candidate_id=? ORDER BY rowid DESC LIMIT 10",
          c.id,
        )
        .map(parse),
      collaboration: parse(
        this.store.one(
          "SELECT * FROM collaborations WHERE candidate_id=?",
          c.id,
        ),
      ),
    }));
    const summary = this.store.one(
      "SELECT COUNT(*) AS total,COALESCE(SUM(status='pending'),0) AS pending,COALESCE(SUM(status='confirmed'),0) AS confirmed,COALESCE(SUM(status='excluded'),0) AS excluded FROM candidates WHERE project_id=?",
      projectId,
    );
    return {
      projects,
      project,
      summary,
      nextCursor: rows.length > 100 ? candidates.at(-1).cursor : null,
      product: parse(
        this.store.one(
          "SELECT * FROM products WHERE project_id=? AND version=?",
          projectId,
          project.data.productVersion,
        ),
      ),
      candidates,
      documents: this.authority && !this.authority.can(actor, "draft.read", projectId) ? [] : this.store
        .all(
          "SELECT * FROM documents WHERE project_id=? ORDER BY rowid DESC LIMIT 100",
          projectId,
        )
        .map(parse),
      reviews: this.authority && !this.authority.can(actor, "draft.read", projectId) ? [] : this.store
        .all(
          "SELECT * FROM review_requests WHERE project_id=? ORDER BY rowid DESC LIMIT 100",
          projectId,
        )
        .map(parse),
      approvals: this.authority && !this.authority.can(actor, "draft.read", projectId) ? [] : this.store
        .all(
          "SELECT * FROM approvals WHERE project_id=? ORDER BY rowid DESC LIMIT 100",
          projectId,
        )
        .map(parse),
      tasks: this.store
        .all(
          "SELECT * FROM tasks WHERE project_id=? ORDER BY rowid DESC LIMIT 100",
          projectId,
        )
        .map(parse),
      events: this.store
        .all(
          "SELECT * FROM events WHERE project_id=? ORDER BY seq DESC LIMIT 100",
          projectId,
        )
        .map(parse)
        .filter(event => !this.authority || this.authority.can(actor, "draft.read", projectId) ||
          (!event.type.startsWith("document.") && !event.type.startsWith("review."))),
    };
  }
  close() {
    if (!this.closed) {
      this.closed = true;
      this.store.close();
    }
  }
}
