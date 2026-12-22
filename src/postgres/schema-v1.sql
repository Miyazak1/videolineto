-- Fresh isolated schema only. No migration of existing SQLite or user databases.
CREATE SCHEMA media_core;
CREATE TABLE media_core.schema_meta(version integer PRIMARY KEY CHECK(version=1));
INSERT INTO media_core.schema_meta VALUES (1);
CREATE TABLE media_core.projects (
  space_id text NOT NULL, id text NOT NULL,
  lock_token boolean NOT NULL DEFAULT false CHECK(lock_token=false), PRIMARY KEY(space_id,id)
);
CREATE TABLE media_core.objects (
  space_id text NOT NULL, project_id text NOT NULL, id text NOT NULL,
  current_revision integer NOT NULL CHECK(current_revision>0),
  PRIMARY KEY(space_id,project_id,id),
  FOREIGN KEY(space_id,project_id) REFERENCES media_core.projects(space_id,id)
);
CREATE TABLE media_core.command_claims (
  space_id text NOT NULL, project_id text NOT NULL, command_id text NOT NULL,
  family text NOT NULL CHECK(family IN ('saveObjectVersion','adoptConfiguration','resolveAdoption','createBusinessTask','reserveExternalIntent')),
  PRIMARY KEY(space_id,project_id,command_id), UNIQUE(space_id,project_id,command_id,family),
  FOREIGN KEY(space_id,project_id) REFERENCES media_core.projects(space_id,id)
);
CREATE TABLE media_core.object_versions (
  space_id text NOT NULL, project_id text NOT NULL, object_id text NOT NULL,
  revision integer NOT NULL CHECK(revision>0), payload jsonb NOT NULL,
  PRIMARY KEY(space_id,project_id,object_id,revision),
  FOREIGN KEY(space_id,project_id,object_id) REFERENCES media_core.objects(space_id,project_id,id)
);
ALTER TABLE media_core.objects ADD CONSTRAINT objects_current_version
  FOREIGN KEY(space_id,project_id,id,current_revision)
  REFERENCES media_core.object_versions(space_id,project_id,object_id,revision)
  DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE media_core.command_operations (
  space_id text NOT NULL, project_id text NOT NULL, command_id text NOT NULL,
  operation_id uuid NOT NULL UNIQUE, command_name text NOT NULL CHECK(command_name='saveObjectVersion'),
  actor jsonb NOT NULL, input_digest text NOT NULL CHECK(length(input_digest)=64),
  object_id text NOT NULL, result_revision integer NOT NULL,
  committed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(space_id,project_id,command_id),
  UNIQUE(space_id,project_id,operation_id),
  FOREIGN KEY(space_id,project_id,object_id,result_revision)
    REFERENCES media_core.object_versions(space_id,project_id,object_id,revision),
  FOREIGN KEY(space_id,project_id,command_id,command_name) REFERENCES media_core.command_claims(space_id,project_id,command_id,family)
);
CREATE TABLE media_core.audit_events (
  space_id text NOT NULL, project_id text NOT NULL, operation_id uuid NOT NULL,
  action text NOT NULL CHECK(action='object.version.saved'),
  PRIMARY KEY(space_id,project_id,operation_id),
  FOREIGN KEY(space_id,project_id,operation_id)
    REFERENCES media_core.command_operations(space_id,project_id,operation_id)
);
CREATE FUNCTION media_core.reject_history_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'immutable history' USING ERRCODE='55000'; END;
$$;
CREATE TRIGGER immutable_versions BEFORE UPDATE OR DELETE ON media_core.object_versions
  FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
CREATE TRIGGER immutable_commands BEFORE UPDATE OR DELETE ON media_core.command_operations
  FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
CREATE TRIGGER immutable_audit BEFORE UPDATE OR DELETE ON media_core.audit_events
  FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
CREATE TRIGGER immutable_command_claims BEFORE UPDATE OR DELETE ON media_core.command_claims
  FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
