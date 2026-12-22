-- Simulation only. external_intents.dispatch_allowed remains false.
CREATE TABLE media_core.synthetic_dispatch_meta(version integer PRIMARY KEY CHECK(version=1));
INSERT INTO media_core.synthetic_dispatch_meta VALUES(1);
CREATE TABLE media_core.synthetic_dispatch_controls (
  space_id text NOT NULL, project_id text NOT NULL, stopped boolean NOT NULL, lock_token boolean NOT NULL DEFAULT false CHECK(lock_token=false),
  PRIMARY KEY(space_id,project_id), FOREIGN KEY(space_id,project_id) REFERENCES media_core.projects(space_id,id)
);
CREATE TABLE media_core.synthetic_dispatches (
  space_id text NOT NULL, project_id text NOT NULL, operation_id uuid NOT NULL, step_id uuid NOT NULL, generation integer NOT NULL,
  command_id uuid NOT NULL, worker_id text NOT NULL, input_digest text NOT NULL,
  provider_ref text NOT NULL, account_ref text NOT NULL,
  state text NOT NULL DEFAULT 'uncertain' CHECK(state IN ('uncertain','accepted','succeeded','rejected','failed','conflict')),
  provider_task_id text, simulation_only boolean NOT NULL DEFAULT true CHECK(simulation_only=true),
  PRIMARY KEY(space_id,project_id,operation_id), UNIQUE(space_id,operation_id), UNIQUE(space_id,project_id,command_id),
  FOREIGN KEY(space_id,project_id,step_id,generation) REFERENCES media_core.worker_attempts(space_id,project_id,step_id,generation),
  FOREIGN KEY(space_id,project_id,operation_id) REFERENCES media_core.external_intents(space_id,project_id,operation_id)
);
CREATE TABLE media_core.synthetic_receipts (
  space_id text NOT NULL, receipt_id uuid NOT NULL, provider_ref text NOT NULL, account_ref text NOT NULL, event_id text NOT NULL,
  provider_task_id text NOT NULL, correlation_id uuid, content_digest text NOT NULL, payload jsonb NOT NULL,
  PRIMARY KEY(space_id,receipt_id), UNIQUE(space_id,provider_ref,account_ref,event_id)
);
CREATE TABLE media_core.synthetic_receipt_variants (
  space_id text NOT NULL, receipt_id uuid NOT NULL, content_digest text NOT NULL, payload jsonb NOT NULL,
  PRIMARY KEY(space_id,receipt_id,content_digest), FOREIGN KEY(space_id,receipt_id) REFERENCES media_core.synthetic_receipts(space_id,receipt_id)
);
CREATE TABLE media_core.synthetic_receipt_links (
  space_id text NOT NULL, receipt_id uuid NOT NULL, project_id text NOT NULL, operation_id uuid NOT NULL,
  PRIMARY KEY(space_id,receipt_id),
  FOREIGN KEY(space_id,receipt_id) REFERENCES media_core.synthetic_receipts(space_id,receipt_id),
  FOREIGN KEY(space_id,project_id,operation_id) REFERENCES media_core.synthetic_dispatches(space_id,project_id,operation_id)
);
CREATE TABLE media_core.synthetic_provider_tasks (
  space_id text NOT NULL, provider_ref text NOT NULL, account_ref text NOT NULL, provider_task_id text NOT NULL,
  project_id text NOT NULL, operation_id uuid NOT NULL,
  PRIMARY KEY(space_id,provider_ref,account_ref,provider_task_id),
  FOREIGN KEY(space_id,project_id,operation_id) REFERENCES media_core.synthetic_dispatches(space_id,project_id,operation_id)
);
CREATE TRIGGER immutable_synthetic_receipts BEFORE UPDATE OR DELETE ON media_core.synthetic_receipts FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
CREATE TRIGGER immutable_synthetic_variants BEFORE UPDATE OR DELETE ON media_core.synthetic_receipt_variants FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
CREATE TRIGGER immutable_synthetic_links BEFORE UPDATE OR DELETE ON media_core.synthetic_receipt_links FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
CREATE TRIGGER immutable_synthetic_tasks BEFORE UPDATE OR DELETE ON media_core.synthetic_provider_tasks FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
CREATE FUNCTION media_core.protect_synthetic_dispatch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'immutable synthetic boundary' USING ERRCODE='55000'; END IF;
  IF (to_jsonb(NEW)-'state'-'provider_task_id') IS DISTINCT FROM (to_jsonb(OLD)-'state'-'provider_task_id')
     OR (OLD.provider_task_id IS NOT NULL AND NEW.provider_task_id IS DISTINCT FROM OLD.provider_task_id)
     OR (OLD.state IN ('succeeded','rejected','failed','conflict') AND NEW.state NOT IN (OLD.state,'conflict')) THEN
    RAISE EXCEPTION 'immutable boundary or terminal regression' USING ERRCODE='55000';
  END IF; RETURN NEW;
END; $$;
CREATE TRIGGER protected_synthetic_dispatch BEFORE UPDATE OR DELETE ON media_core.synthetic_dispatches FOR EACH ROW EXECUTE FUNCTION media_core.protect_synthetic_dispatch();
