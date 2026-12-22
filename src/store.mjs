import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { demand } from "./domain.mjs";
export class Store {
  constructor(root) {
    mkdirSync(root, { recursive: true });
    this.db = new DatabaseSync(join(root, "media-ops.sqlite"));
    try {
      this.db.exec(
        "PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;",
      );
      const version = this.db.prepare("PRAGMA user_version").get().user_version;
      demand(version <= 2, "schema_too_new", "数据库来自更新版本，拒绝写入");
      if (version === 0)
        this.transaction(() =>
          this.db.exec(`
      CREATE TABLE projects(id TEXT PRIMARY KEY, owner TEXT NOT NULL, version INTEGER NOT NULL, data TEXT NOT NULL);
      CREATE TABLE products(project_id TEXT NOT NULL REFERENCES projects(id), version INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(project_id,version));
      CREATE TABLE creators(id TEXT PRIMARY KEY, platform TEXT NOT NULL, stable_id TEXT NOT NULL, data TEXT NOT NULL, UNIQUE(platform,stable_id));
      CREATE TABLE candidates(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), creator_id TEXT NOT NULL REFERENCES creators(id), version INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL, UNIQUE(project_id,creator_id));
      CREATE TABLE evidence(id TEXT PRIMARY KEY, candidate_id TEXT NOT NULL REFERENCES candidates(id), data TEXT NOT NULL);
      CREATE TABLE analyses(id TEXT PRIMARY KEY, candidate_id TEXT NOT NULL REFERENCES candidates(id), product_version INTEGER NOT NULL, data TEXT NOT NULL);
      CREATE TABLE operations(id TEXT PRIMARY KEY, actor TEXT NOT NULL, digest TEXT NOT NULL, result TEXT NOT NULL);
      CREATE TABLE tasks(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), state TEXT NOT NULL, stop TEXT, data TEXT NOT NULL);
      CREATE TABLE steps(id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), state TEXT NOT NULL, generation INTEGER NOT NULL DEFAULT 0, kind TEXT NOT NULL, data TEXT NOT NULL);
      CREATE TABLE attempts(id TEXT PRIMARY KEY, step_id TEXT NOT NULL REFERENCES steps(id), generation INTEGER NOT NULL, data TEXT NOT NULL);
      CREATE TABLE external_operations(id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), state TEXT NOT NULL, provider_id TEXT, data TEXT NOT NULL);
      CREATE TABLE approvals(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), subject_digest TEXT NOT NULL, actor TEXT NOT NULL, expires_at TEXT NOT NULL, data TEXT NOT NULL);
      CREATE TABLE collaborations(id TEXT PRIMARY KEY, candidate_id TEXT NOT NULL UNIQUE REFERENCES candidates(id), version INTEGER NOT NULL, data TEXT NOT NULL);
      CREATE TABLE events(seq INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL REFERENCES projects(id), type TEXT NOT NULL, data TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE INDEX evidence_candidate ON evidence(candidate_id);
      CREATE INDEX events_project ON events(project_id,seq);
      CREATE INDEX steps_ready ON steps(state,task_id);
      PRAGMA user_version=1;
    `),
        );
      if (version < 2) {
        if (version > 0) {
          const backup = join(root, `before-v2-${Date.now()}.sqlite`);
          this.db.prepare("VACUUM INTO ?").run(backup);
        }
        this.transaction(() =>
          this.db.exec(`
        CREATE TABLE documents(id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id),kind TEXT NOT NULL,version INTEGER NOT NULL,data TEXT NOT NULL);
        CREATE TABLE document_versions(document_id TEXT NOT NULL REFERENCES documents(id),version INTEGER NOT NULL,data TEXT NOT NULL,PRIMARY KEY(document_id,version));
        CREATE TABLE review_requests(id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id),document_id TEXT NOT NULL REFERENCES documents(id),version INTEGER NOT NULL,subject_digest TEXT NOT NULL,state TEXT NOT NULL,data TEXT NOT NULL);
        CREATE INDEX documents_project ON documents(project_id);
        CREATE INDEX reviews_project ON review_requests(project_id,state);
        PRAGMA user_version=2;
      `),
        );
      }
    } catch (error) {
      this.db.close();
      throw error;
    }
  }
  transaction(fn) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const r = fn();
      this.db.exec("COMMIT");
      return r;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  one(sql, ...args) {
    return this.db.prepare(sql).get(...args);
  }
  all(sql, ...args) {
    return this.db.prepare(sql).all(...args);
  }
  run(sql, ...args) {
    return this.db.prepare(sql).run(...args);
  }
  close() {
    if (!this.closed) {
      this.closed = true;
      this.db.close();
    }
  }
}
