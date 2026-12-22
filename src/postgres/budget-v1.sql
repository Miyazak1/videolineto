-- Fresh synthetic-only foundation. No provider submission is enabled.
CREATE TABLE media_core.budget_schema_meta(version integer PRIMARY KEY CHECK(version=1));
INSERT INTO media_core.budget_schema_meta VALUES(1);
CREATE TABLE media_core.synthetic_capabilities (
  space_id text NOT NULL, id text NOT NULL, version integer NOT NULL CHECK(version>0),
  provider_ref text NOT NULL, account_ref text NOT NULL, action text NOT NULL,
  currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'), price_version text NOT NULL,
  upper_bound_minor bigint NOT NULL CHECK(upper_bound_minor>0),
  source_kind text NOT NULL CHECK(source_kind='synthetic'), dispatch_enabled boolean NOT NULL CHECK(dispatch_enabled=false),
  PRIMARY KEY(space_id,id,version)
);
CREATE TABLE media_core.business_tasks (
  space_id text NOT NULL, project_id text NOT NULL, task_id uuid NOT NULL, business_key text NOT NULL, command_id text NOT NULL,
  actor jsonb NOT NULL, input_digest text NOT NULL,
  source_object_id text NOT NULL, source_revision integer NOT NULL,
  capability_id text NOT NULL, capability_version integer NOT NULL,
  workflow_version text NOT NULL CHECK(workflow_version='single-intent-v1'),
  command_family text NOT NULL DEFAULT 'createBusinessTask' CHECK(command_family='createBusinessTask'),
  PRIMARY KEY(space_id,project_id,task_id), UNIQUE(space_id,project_id,business_key), UNIQUE(space_id,project_id,command_id),
  UNIQUE(space_id,project_id,source_object_id,source_revision,capability_id,capability_version,workflow_version),
  FOREIGN KEY(space_id,project_id,source_object_id,source_revision) REFERENCES media_core.object_versions(space_id,project_id,object_id,revision),
  FOREIGN KEY(space_id,capability_id,capability_version) REFERENCES media_core.synthetic_capabilities(space_id,id,version),
  FOREIGN KEY(space_id,project_id,command_id,command_family) REFERENCES media_core.command_claims(space_id,project_id,command_id,family)
);
CREATE TABLE media_core.budget_windows(space_id text PRIMARY KEY, active_period text NOT NULL CHECK(active_period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'), lock_token boolean NOT NULL DEFAULT false CHECK(lock_token=false));
CREATE TABLE media_core.month_budgets (
  space_id text NOT NULL, period text NOT NULL, currency text NOT NULL,
  ceiling bigint NOT NULL CHECK(ceiling>=0), reserved bigint NOT NULL DEFAULT 0 CHECK(reserved>=0 AND reserved<=ceiling),
  PRIMARY KEY(space_id,period,currency)
);
CREATE TABLE media_core.project_budgets (
  space_id text NOT NULL, project_id text NOT NULL, period text NOT NULL, currency text NOT NULL,
  ceiling bigint NOT NULL CHECK(ceiling>=0), reserved bigint NOT NULL DEFAULT 0 CHECK(reserved>=0 AND reserved<=ceiling),
  PRIMARY KEY(space_id,project_id,period,currency),
  FOREIGN KEY(space_id,project_id) REFERENCES media_core.projects(space_id,id),
  FOREIGN KEY(space_id,period,currency) REFERENCES media_core.month_budgets(space_id,period,currency)
);
CREATE TABLE media_core.task_budgets (
  space_id text NOT NULL, project_id text NOT NULL, task_id uuid NOT NULL, period text NOT NULL, currency text NOT NULL,
  ceiling bigint NOT NULL CHECK(ceiling>=0), reserved bigint NOT NULL DEFAULT 0 CHECK(reserved>=0 AND reserved<=ceiling),
  PRIMARY KEY(space_id,project_id,task_id,period,currency),
  FOREIGN KEY(space_id,project_id,task_id) REFERENCES media_core.business_tasks(space_id,project_id,task_id),
  FOREIGN KEY(space_id,project_id,period,currency) REFERENCES media_core.project_budgets(space_id,project_id,period,currency)
);
CREATE TABLE media_core.external_intents (
  space_id text NOT NULL, project_id text NOT NULL, operation_id uuid NOT NULL, task_id uuid NOT NULL,
  command_id text NOT NULL, actor jsonb NOT NULL, input_digest text NOT NULL,
  period text NOT NULL, currency text NOT NULL, amount_minor bigint NOT NULL CHECK(amount_minor>0),
  step_key text NOT NULL DEFAULT 'primary' CHECK(step_key='primary'),
  phase text NOT NULL DEFAULT 'intentRecorded' CHECK(phase IN ('intentRecorded','unknown')),
  dispatch_allowed boolean NOT NULL DEFAULT false CHECK(dispatch_allowed=false),
  command_family text NOT NULL DEFAULT 'reserveExternalIntent' CHECK(command_family='reserveExternalIntent'),
  lock_token boolean NOT NULL DEFAULT false CHECK(lock_token=false),
  PRIMARY KEY(space_id,project_id,operation_id), UNIQUE(operation_id), UNIQUE(space_id,project_id,command_id), UNIQUE(space_id,project_id,task_id,step_key),
  UNIQUE(space_id,project_id,operation_id,task_id,period,currency,amount_minor),
  FOREIGN KEY(space_id,project_id,task_id,period,currency) REFERENCES media_core.task_budgets(space_id,project_id,task_id,period,currency),
  FOREIGN KEY(space_id,project_id,command_id,command_family) REFERENCES media_core.command_claims(space_id,project_id,command_id,family)
);
CREATE TABLE media_core.budget_reservations (
  space_id text NOT NULL, project_id text NOT NULL, operation_id uuid NOT NULL, task_id uuid NOT NULL,
  period text NOT NULL, currency text NOT NULL, amount_minor bigint NOT NULL,
  PRIMARY KEY(space_id,project_id,operation_id),
  FOREIGN KEY(space_id,project_id,operation_id,task_id,period,currency,amount_minor)
    REFERENCES media_core.external_intents(space_id,project_id,operation_id,task_id,period,currency,amount_minor) DEFERRABLE INITIALLY DEFERRED
);
ALTER TABLE media_core.external_intents ADD CONSTRAINT paired_reservation FOREIGN KEY(space_id,project_id,operation_id)
  REFERENCES media_core.budget_reservations(space_id,project_id,operation_id) DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE media_core.intent_pending (
  space_id text NOT NULL, project_id text NOT NULL, operation_id uuid NOT NULL,
  PRIMARY KEY(space_id,project_id,operation_id), FOREIGN KEY(space_id,project_id,operation_id) REFERENCES media_core.external_intents(space_id,project_id,operation_id)
);
CREATE TABLE media_core.budget_audit (
  space_id text NOT NULL, project_id text NOT NULL, operation_id uuid NOT NULL,
  PRIMARY KEY(space_id,project_id,operation_id), FOREIGN KEY(space_id,project_id,operation_id) REFERENCES media_core.external_intents(space_id,project_id,operation_id)
);
CREATE TRIGGER immutable_capability BEFORE UPDATE OR DELETE ON media_core.synthetic_capabilities FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
CREATE TRIGGER immutable_business_task BEFORE UPDATE OR DELETE ON media_core.business_tasks FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
CREATE TRIGGER immutable_reservation BEFORE UPDATE OR DELETE ON media_core.budget_reservations FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
CREATE TRIGGER immutable_budget_audit BEFORE UPDATE OR DELETE ON media_core.budget_audit FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
CREATE FUNCTION media_core.protect_intent_binding() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'immutable intent' USING ERRCODE='55000'; END IF;
  IF (to_jsonb(NEW)-'phase') IS DISTINCT FROM (to_jsonb(OLD)-'phase') OR NEW.phase<>'unknown' OR OLD.phase<>'intentRecorded'
    THEN RAISE EXCEPTION 'immutable intent binding' USING ERRCODE='55000'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER protected_intent BEFORE UPDATE OR DELETE ON media_core.external_intents FOR EACH ROW EXECUTE FUNCTION media_core.protect_intent_binding();
