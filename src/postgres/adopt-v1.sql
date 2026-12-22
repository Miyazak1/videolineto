-- Fresh isolated extension. Publishing, migration and production bootstrap are separate.
CREATE TABLE media_core.adopt_schema_meta(version integer PRIMARY KEY CHECK(version=1));
INSERT INTO media_core.adopt_schema_meta VALUES(1);
CREATE TABLE media_core.template_versions (
  space_id text NOT NULL, template_id text NOT NULL, version integer NOT NULL CHECK(version>0), definition jsonb NOT NULL,
  PRIMARY KEY(space_id,template_id,version)
);
CREATE TABLE media_core.config_snapshots (
  space_id text NOT NULL, project_id text NOT NULL, id uuid NOT NULL, revision integer NOT NULL CHECK(revision>0),
  template_id text NOT NULL, template_version integer NOT NULL, field_values jsonb NOT NULL,
  PRIMARY KEY(space_id,project_id,id), UNIQUE(space_id,project_id,id,revision), UNIQUE(space_id,project_id,revision),
  FOREIGN KEY(space_id,project_id) REFERENCES media_core.projects(space_id,id),
  FOREIGN KEY(space_id,template_id,template_version) REFERENCES media_core.template_versions(space_id,template_id,version)
);
CREATE TABLE media_core.project_configs (
  space_id text NOT NULL, project_id text NOT NULL, snapshot_id uuid NOT NULL, revision integer NOT NULL,
  PRIMARY KEY(space_id,project_id),
  FOREIGN KEY(space_id,project_id,snapshot_id,revision) REFERENCES media_core.config_snapshots(space_id,project_id,id,revision)
);
CREATE TABLE media_core.adopt_operations (
  space_id text NOT NULL, project_id text NOT NULL, operation_id uuid NOT NULL UNIQUE, command_id text NOT NULL,
  actor jsonb NOT NULL, input_digest text NOT NULL,
  source_snapshot_id uuid NOT NULL, expected_revision integer NOT NULL,
  target_template_id text NOT NULL, target_template_version integer NOT NULL, mapping jsonb NOT NULL,
  state text NOT NULL CHECK(state IN ('processing','unknown','succeeded','conflict','notAccepted')),
  result_snapshot_id uuid, result_revision integer,
  command_family text NOT NULL DEFAULT 'adoptConfiguration' CHECK(command_family='adoptConfiguration'),
  PRIMARY KEY(space_id,project_id,operation_id), UNIQUE(space_id,project_id,command_id),
  CHECK((state='succeeded' AND result_snapshot_id IS NOT NULL AND result_revision IS NOT NULL AND result_revision=expected_revision+1)
     OR (state<>'succeeded' AND result_snapshot_id IS NULL AND result_revision IS NULL)),
  FOREIGN KEY(space_id,project_id,source_snapshot_id,expected_revision) REFERENCES media_core.config_snapshots(space_id,project_id,id,revision),
  FOREIGN KEY(space_id,target_template_id,target_template_version) REFERENCES media_core.template_versions(space_id,template_id,version),
  FOREIGN KEY(space_id,project_id,result_snapshot_id,result_revision) REFERENCES media_core.config_snapshots(space_id,project_id,id,revision),
  FOREIGN KEY(space_id,project_id,command_id,command_family) REFERENCES media_core.command_claims(space_id,project_id,command_id,family)
);
CREATE UNIQUE INDEX one_pending_adopt ON media_core.adopt_operations(space_id,project_id) WHERE state IN ('processing','unknown');
CREATE TABLE media_core.adopt_events (
  space_id text NOT NULL, project_id text NOT NULL, operation_id uuid NOT NULL, event text NOT NULL,
  PRIMARY KEY(space_id,project_id,operation_id,event),
  FOREIGN KEY(space_id,project_id,operation_id) REFERENCES media_core.adopt_operations(space_id,project_id,operation_id)
);
CREATE TRIGGER immutable_templates BEFORE UPDATE OR DELETE ON media_core.template_versions FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
CREATE TRIGGER immutable_configs BEFORE UPDATE OR DELETE ON media_core.config_snapshots FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
CREATE TRIGGER immutable_adopt_events BEFORE UPDATE OR DELETE ON media_core.adopt_events FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
CREATE FUNCTION media_core.protect_adopt_binding() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'immutable adoption' USING ERRCODE='55000'; END IF;
  IF (to_jsonb(NEW)-'state'-'result_snapshot_id'-'result_revision') IS DISTINCT FROM
     (to_jsonb(OLD)-'state'-'result_snapshot_id'-'result_revision') OR
     OLD.state IN ('succeeded','conflict','notAccepted') OR NEW.state='processing' THEN
    RAISE EXCEPTION 'immutable adoption binding or terminal' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER protected_adopt BEFORE UPDATE OR DELETE ON media_core.adopt_operations FOR EACH ROW EXECUTE FUNCTION media_core.protect_adopt_binding();
