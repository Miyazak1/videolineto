-- Synthetic result records only. No approval, fee settlement or current-content mutation.
CREATE TABLE media_core.fact_application_meta(version integer PRIMARY KEY CHECK(version=1));
INSERT INTO media_core.fact_application_meta VALUES(1);
ALTER TABLE media_core.synthetic_receipt_links ADD UNIQUE(space_id,project_id,operation_id,receipt_id);
CREATE TABLE media_core.synthetic_applications(
 space_id text NOT NULL,project_id text NOT NULL,operation_id uuid NOT NULL,receipt_id uuid NOT NULL,
 task_id uuid NOT NULL,source_object_id text NOT NULL,source_revision integer NOT NULL,value text NOT NULL,
 PRIMARY KEY(space_id,project_id,operation_id),
 FOREIGN KEY(space_id,project_id,operation_id,receipt_id) REFERENCES media_core.synthetic_receipt_links(space_id,project_id,operation_id,receipt_id),
 FOREIGN KEY(space_id,project_id,task_id) REFERENCES media_core.business_tasks,
 FOREIGN KEY(space_id,project_id,source_object_id,source_revision) REFERENCES media_core.object_versions
);
CREATE TABLE media_core.fact_application_attempts(
 space_id text NOT NULL,project_id text NOT NULL,command_id uuid NOT NULL,operation_id uuid NOT NULL,receipt_id uuid NOT NULL,
 worker_id text NOT NULL,input_digest text NOT NULL,decision text NOT NULL CHECK(decision IN ('applied','pending_permission','pending_source','pending_fact')),
 PRIMARY KEY(space_id,project_id,command_id),
 FOREIGN KEY(space_id,project_id,operation_id,receipt_id) REFERENCES media_core.synthetic_receipt_links(space_id,project_id,operation_id,receipt_id)
);
CREATE TRIGGER immutable_synthetic_application BEFORE UPDATE OR DELETE ON media_core.synthetic_applications FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
CREATE TRIGGER immutable_fact_application_attempt BEFORE UPDATE OR DELETE ON media_core.fact_application_attempts FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
