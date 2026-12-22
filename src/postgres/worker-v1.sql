-- Fixed synthetic-local preflight only. No provider send path.
CREATE TABLE media_core.worker_schema_meta(version integer PRIMARY KEY CHECK(version=1));
INSERT INTO media_core.worker_schema_meta VALUES(1);
ALTER TABLE media_core.external_intents ADD UNIQUE(space_id,project_id,operation_id,task_id);
CREATE TABLE media_core.worker_steps (
  space_id text NOT NULL, project_id text NOT NULL, step_id uuid NOT NULL,
  operation_id uuid NOT NULL, task_id uuid NOT NULL,
  step_key text NOT NULL DEFAULT 'synthetic-preflight' CHECK(step_key='synthetic-preflight'),
  state text NOT NULL DEFAULT 'ready' CHECK(state IN ('ready','leased','reconcile','localCompleted')),
  generation integer NOT NULL DEFAULT 0 CHECK(generation>=0),
  lease_worker_id text, lease_token uuid, lease_until timestamptz,
  PRIMARY KEY(space_id,project_id,step_id), UNIQUE(space_id,project_id,operation_id),
  FOREIGN KEY(space_id,project_id,operation_id,task_id) REFERENCES media_core.external_intents(space_id,project_id,operation_id,task_id),
  CHECK((state='leased' AND generation>0 AND lease_worker_id IS NOT NULL AND lease_token IS NOT NULL AND lease_until IS NOT NULL)
    OR (state<>'leased' AND lease_worker_id IS NULL AND lease_token IS NULL AND lease_until IS NULL))
);
CREATE TABLE media_core.worker_attempts (
  space_id text NOT NULL, project_id text NOT NULL, step_id uuid NOT NULL, generation integer NOT NULL CHECK(generation>0),
  attempt_id uuid NOT NULL UNIQUE, worker_id text NOT NULL, lease_token uuid NOT NULL, initial_until timestamptz NOT NULL,
  PRIMARY KEY(space_id,project_id,step_id,generation),
  FOREIGN KEY(space_id,project_id,step_id) REFERENCES media_core.worker_steps(space_id,project_id,step_id)
);
CREATE TABLE media_core.worker_commands (
  space_id text NOT NULL, project_id text NOT NULL, command_id uuid NOT NULL,
  step_id uuid NOT NULL, worker_id text NOT NULL, input_digest text NOT NULL, result jsonb NOT NULL,
  PRIMARY KEY(space_id,project_id,command_id),
  FOREIGN KEY(space_id,project_id,step_id) REFERENCES media_core.worker_steps(space_id,project_id,step_id)
);
CREATE TABLE media_core.worker_events (
  space_id text NOT NULL, project_id text NOT NULL, step_id uuid NOT NULL,
  event_id uuid NOT NULL, generation integer NOT NULL, event text NOT NULL,
  PRIMARY KEY(space_id,project_id,event_id),
  FOREIGN KEY(space_id,project_id,step_id) REFERENCES media_core.worker_steps(space_id,project_id,step_id)
);
CREATE TABLE media_core.worker_local_results (
  space_id text NOT NULL, project_id text NOT NULL, step_id uuid NOT NULL, generation integer NOT NULL, value text NOT NULL,
  PRIMARY KEY(space_id,project_id,step_id),
  FOREIGN KEY(space_id,project_id,step_id,generation) REFERENCES media_core.worker_attempts(space_id,project_id,step_id,generation)
);
CREATE TABLE media_core.worker_reconciliation_requests (
  space_id text NOT NULL, project_id text NOT NULL, step_id uuid NOT NULL, generation integer NOT NULL CHECK(generation>=0),
  queue_id uuid NOT NULL UNIQUE, worker_id text NOT NULL, reason text NOT NULL CHECK(length(reason)>0 AND length(reason)<=500),
  state text NOT NULL DEFAULT 'pending' CHECK(state='pending'), provider_query_allowed boolean NOT NULL DEFAULT false CHECK(provider_query_allowed=false),
  PRIMARY KEY(space_id,project_id,step_id,generation),
  FOREIGN KEY(space_id,project_id,step_id) REFERENCES media_core.worker_steps(space_id,project_id,step_id)
);
CREATE TRIGGER immutable_reconciliation_request BEFORE UPDATE OR DELETE ON media_core.worker_reconciliation_requests FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
CREATE TRIGGER immutable_worker_attempts BEFORE UPDATE OR DELETE ON media_core.worker_attempts FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
CREATE TRIGGER immutable_worker_commands BEFORE UPDATE OR DELETE ON media_core.worker_commands FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
CREATE TRIGGER immutable_worker_events BEFORE UPDATE OR DELETE ON media_core.worker_events FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
CREATE TRIGGER immutable_worker_results BEFORE UPDATE OR DELETE ON media_core.worker_local_results FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
CREATE FUNCTION media_core.protect_worker_step() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'immutable worker scope' USING ERRCODE='55000'; END IF;
  IF (NEW.space_id,NEW.project_id,NEW.step_id,NEW.operation_id,NEW.task_id,NEW.step_key) IS DISTINCT FROM
    (OLD.space_id,OLD.project_id,OLD.step_id,OLD.operation_id,OLD.task_id,OLD.step_key) OR OLD.state='localCompleted' OR
    NEW.generation<OLD.generation OR NEW.generation>OLD.generation+1 OR
    (NEW.generation>OLD.generation AND NOT(OLD.state='ready' AND NEW.state='leased')) OR
    (OLD.state='ready' AND NEW.state='leased' AND NEW.generation<>OLD.generation+1) OR
    (OLD.state='reconcile' AND NEW.state<>'reconcile') OR
    (OLD.state='leased' AND NEW.state='ready' AND OLD.lease_until>clock_timestamp()) OR
    (OLD.state='leased' AND NEW.state='leased' AND (NEW.lease_worker_id,NEW.lease_token) IS DISTINCT FROM (OLD.lease_worker_id,OLD.lease_token)) THEN
    RAISE EXCEPTION 'invalid worker transition' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER protected_worker_step BEFORE UPDATE OR DELETE ON media_core.worker_steps FOR EACH ROW EXECUTE FUNCTION media_core.protect_worker_step();
