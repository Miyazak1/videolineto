-- Additive fresh-fixture extension; no existing database migration is performed.
CREATE TABLE media_core.policy_schema_meta(version integer PRIMARY KEY CHECK(version=1));
INSERT INTO media_core.policy_schema_meta VALUES(1);
CREATE TABLE media_core.project_policy_guards (
  space_id text NOT NULL, project_id text NOT NULL,
  revision integer NOT NULL CHECK(revision>0),
  lock_token boolean NOT NULL DEFAULT false CHECK(lock_token=false),
  PRIMARY KEY(space_id,project_id),
  FOREIGN KEY(space_id,project_id) REFERENCES media_core.projects(space_id,id)
);
CREATE TABLE media_core.project_grants (
  space_id text NOT NULL, project_id text NOT NULL, subject text NOT NULL,
  actions text[] NOT NULL CHECK(actions <@ ARRAY['object.read','object.write','operation.read','policy.manage','config.read','config.adopt','config.resolve','task.create','task.read','budget.reserve','task.execute']::text[]),
  PRIMARY KEY(space_id,project_id,subject),
  FOREIGN KEY(space_id,project_id) REFERENCES media_core.project_policy_guards(space_id,project_id)
);
CREATE TABLE media_core.policy_changes (
  space_id text NOT NULL, project_id text NOT NULL, command_id text NOT NULL,
  operation_id uuid NOT NULL UNIQUE, actor jsonb NOT NULL, input_digest text NOT NULL,
  subject text NOT NULL, actions text[] NOT NULL, revision integer NOT NULL CHECK(revision>1),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(space_id,project_id,command_id),
  UNIQUE(space_id,project_id,revision),
  FOREIGN KEY(space_id,project_id) REFERENCES media_core.project_policy_guards(space_id,project_id)
);
CREATE TRIGGER immutable_policy_changes BEFORE UPDATE OR DELETE ON media_core.policy_changes
  FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
