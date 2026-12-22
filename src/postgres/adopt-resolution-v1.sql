-- Fresh isolated extension: original adopt binding remains immutable.
CREATE TABLE media_core.adopt_resolution_meta(version integer PRIMARY KEY CHECK(version=1));
INSERT INTO media_core.adopt_resolution_meta VALUES(1);
CREATE TABLE media_core.adopt_execution (
  space_id text NOT NULL, project_id text NOT NULL, operation_id uuid NOT NULL,
  executor_actor jsonb NOT NULL CHECK(executor_actor ?& ARRAY['kind','subject','spaceId','delegationId'] AND
    executor_actor->>'kind'='human' AND executor_actor->>'subject' IS NOT NULL AND executor_actor->>'spaceId'=space_id AND executor_actor->>'delegationId' IS NULL),
  generation integer NOT NULL CHECK(generation>0),
  PRIMARY KEY(space_id,project_id,operation_id),
  FOREIGN KEY(space_id,project_id,operation_id) REFERENCES media_core.adopt_operations(space_id,project_id,operation_id)
);
CREATE TABLE media_core.adopt_resolutions (
  space_id text NOT NULL, project_id text NOT NULL, command_id text NOT NULL, operation_id uuid NOT NULL,
  resolution_id uuid NOT NULL UNIQUE, actor jsonb NOT NULL, input_digest text NOT NULL,
  decision text NOT NULL CHECK(decision IN ('terminate','transfer')), assignee_subject text,
  previous_generation integer NOT NULL, result_generation integer NOT NULL, reason text NOT NULL,
  command_family text NOT NULL DEFAULT 'resolveAdoption' CHECK(command_family='resolveAdoption'),
  PRIMARY KEY(space_id,project_id,command_id),
  CHECK((decision='terminate' AND assignee_subject IS NULL AND result_generation=previous_generation)
    OR (decision='transfer' AND assignee_subject IS NOT NULL AND result_generation=previous_generation+1)),
  FOREIGN KEY(space_id,project_id,operation_id) REFERENCES media_core.adopt_operations(space_id,project_id,operation_id),
  FOREIGN KEY(space_id,project_id,command_id,command_family) REFERENCES media_core.command_claims(space_id,project_id,command_id,family)
);
CREATE TRIGGER immutable_adopt_resolutions BEFORE UPDATE OR DELETE ON media_core.adopt_resolutions FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
CREATE FUNCTION media_core.protect_adopt_executor() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'immutable execution scope' USING ERRCODE='55000'; END IF;
  IF (NEW.space_id,NEW.project_id,NEW.operation_id) IS DISTINCT FROM (OLD.space_id,OLD.project_id,OLD.operation_id)
     OR NEW.generation<>OLD.generation+1 THEN RAISE EXCEPTION 'invalid execution generation' USING ERRCODE='55000'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER protected_adopt_executor BEFORE UPDATE OR DELETE ON media_core.adopt_execution FOR EACH ROW EXECUTE FUNCTION media_core.protect_adopt_executor();
