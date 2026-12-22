-- Native trial business data. Fresh schema only; never imports or rewrites legacy SQLite.
CREATE TABLE media_core.media_meta(version integer PRIMARY KEY CHECK(version=1));INSERT INTO media_core.media_meta VALUES(1);
CREATE TABLE media_core.media_space_roles(space_id text NOT NULL,subject text NOT NULL,actions text[] NOT NULL,project_actions text[] NOT NULL,
 PRIMARY KEY(space_id,subject),FOREIGN KEY(space_id,subject) REFERENCES media_core.members);
CREATE TABLE media_core.media_projects(space_id text NOT NULL,project_id text NOT NULL,name text NOT NULL,version integer NOT NULL DEFAULT 1,
 product_object text NOT NULL DEFAULT 'product' CHECK(product_object='product'),product_version integer NOT NULL,config_version integer NOT NULL DEFAULT 1,
 PRIMARY KEY(space_id,project_id),FOREIGN KEY(space_id,project_id) REFERENCES media_core.projects,
 FOREIGN KEY(space_id,project_id,product_object,product_version) REFERENCES media_core.object_versions DEFERRABLE INITIALLY DEFERRED);
CREATE TABLE media_core.media_grants(space_id text NOT NULL,project_id text NOT NULL,subject text NOT NULL,actions text[] NOT NULL,
 PRIMARY KEY(space_id,project_id,subject),FOREIGN KEY(space_id,project_id) REFERENCES media_core.media_projects,FOREIGN KEY(space_id,subject) REFERENCES media_core.members);
CREATE TABLE media_core.media_configs(space_id text NOT NULL,project_id text NOT NULL,version integer NOT NULL,data jsonb NOT NULL,
 PRIMARY KEY(space_id,project_id,version),FOREIGN KEY(space_id,project_id) REFERENCES media_core.media_projects);
CREATE TABLE media_core.media_candidates(space_id text NOT NULL,project_id text NOT NULL,candidate_id uuid NOT NULL,platform text NOT NULL,stable_id text NOT NULL,
 version integer NOT NULL DEFAULT 1,status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','confirmed','excluded')),data jsonb NOT NULL,decision_id uuid,
 PRIMARY KEY(space_id,project_id,candidate_id),UNIQUE(space_id,project_id,platform,stable_id),FOREIGN KEY(space_id,project_id) REFERENCES media_core.media_projects);
CREATE TABLE media_core.media_evidence(space_id text NOT NULL,project_id text NOT NULL,candidate_id uuid NOT NULL,evidence_id uuid NOT NULL,content_digest text NOT NULL,data jsonb NOT NULL,
 PRIMARY KEY(space_id,project_id,evidence_id),UNIQUE(space_id,project_id,candidate_id,content_digest),FOREIGN KEY(space_id,project_id,candidate_id) REFERENCES media_core.media_candidates);
CREATE TABLE media_core.media_analyses(space_id text NOT NULL,project_id text NOT NULL,candidate_id uuid NOT NULL,analysis_id uuid NOT NULL,
 product_version integer NOT NULL,candidate_version integer NOT NULL,data jsonb NOT NULL,
 PRIMARY KEY(space_id,project_id,analysis_id),UNIQUE(space_id,project_id,candidate_id,analysis_id),FOREIGN KEY(space_id,project_id,candidate_id) REFERENCES media_core.media_candidates);
CREATE TABLE media_core.media_decisions(space_id text NOT NULL,project_id text NOT NULL,candidate_id uuid NOT NULL,decision_id uuid NOT NULL,
 product_version integer NOT NULL,candidate_version integer NOT NULL,analysis_id uuid,data jsonb NOT NULL,
 PRIMARY KEY(space_id,project_id,decision_id),UNIQUE(space_id,project_id,candidate_id,decision_id),FOREIGN KEY(space_id,project_id,candidate_id) REFERENCES media_core.media_candidates,
 FOREIGN KEY(space_id,project_id,candidate_id,analysis_id) REFERENCES media_core.media_analyses(space_id,project_id,candidate_id,analysis_id));
ALTER TABLE media_core.media_candidates ADD FOREIGN KEY(space_id,project_id,candidate_id,decision_id) REFERENCES media_core.media_decisions(space_id,project_id,candidate_id,decision_id);
CREATE TABLE media_core.media_accounts(space_id text NOT NULL,project_id text NOT NULL,account_id uuid NOT NULL,version integer NOT NULL,enabled boolean NOT NULL,data jsonb NOT NULL,
 PRIMARY KEY(space_id,project_id,account_id),FOREIGN KEY(space_id,project_id) REFERENCES media_core.media_projects);
CREATE TABLE media_core.media_account_versions(space_id text NOT NULL,project_id text NOT NULL,account_id uuid NOT NULL,version integer NOT NULL,data jsonb NOT NULL,
 PRIMARY KEY(space_id,project_id,account_id,version),FOREIGN KEY(space_id,project_id,account_id) REFERENCES media_core.media_accounts);
CREATE TABLE media_core.media_documents(space_id text NOT NULL,project_id text NOT NULL,document_id uuid NOT NULL,version integer NOT NULL,kind text NOT NULL CHECK(kind IN ('invitation','script')),
 PRIMARY KEY(space_id,project_id,document_id),FOREIGN KEY(space_id,project_id) REFERENCES media_core.media_projects);
CREATE TABLE media_core.media_document_versions(space_id text NOT NULL,project_id text NOT NULL,document_id uuid NOT NULL,version integer NOT NULL,data jsonb NOT NULL,
 PRIMARY KEY(space_id,project_id,document_id,version),FOREIGN KEY(space_id,project_id,document_id) REFERENCES media_core.media_documents);
CREATE TABLE media_core.media_reviews(space_id text NOT NULL,project_id text NOT NULL,review_id uuid NOT NULL,document_id uuid NOT NULL,document_version integer NOT NULL,subject_digest text NOT NULL,
 expires_at timestamptz NOT NULL,data jsonb NOT NULL,PRIMARY KEY(space_id,project_id,review_id),
 FOREIGN KEY(space_id,project_id,document_id,document_version) REFERENCES media_core.media_document_versions);
CREATE TABLE media_core.media_approvals(space_id text NOT NULL,project_id text NOT NULL,review_id uuid NOT NULL,data jsonb NOT NULL,
 PRIMARY KEY(space_id,project_id,review_id),FOREIGN KEY(space_id,project_id,review_id) REFERENCES media_core.media_reviews);
CREATE TABLE media_core.media_collaborations(space_id text NOT NULL,project_id text NOT NULL,candidate_id uuid NOT NULL,version integer NOT NULL DEFAULT 1,stage text NOT NULL DEFAULT 'pending_contact',
 PRIMARY KEY(space_id,project_id,candidate_id),FOREIGN KEY(space_id,project_id,candidate_id) REFERENCES media_core.media_candidates);
CREATE TABLE media_core.media_handoffs(space_id text NOT NULL,project_id text NOT NULL,handoff_id uuid NOT NULL,candidate_id uuid NOT NULL,review_id uuid NOT NULL,
 version integer NOT NULL DEFAULT 1,state text NOT NULL CHECK(state IN ('prepared','in_progress','unknown','executed','abandoned')),data jsonb NOT NULL,
 PRIMARY KEY(space_id,project_id,handoff_id),FOREIGN KEY(space_id,project_id,candidate_id) REFERENCES media_core.media_collaborations,
 FOREIGN KEY(space_id,project_id,review_id) REFERENCES media_core.media_approvals);
CREATE UNIQUE INDEX media_one_active_handoff ON media_core.media_handoffs(space_id,project_id,candidate_id) WHERE state IN ('prepared','in_progress','unknown');
CREATE TABLE media_core.media_contacts(space_id text NOT NULL,project_id text NOT NULL,contact_id uuid NOT NULL,candidate_id uuid NOT NULL,handoff_id uuid,data jsonb NOT NULL,
 PRIMARY KEY(space_id,project_id,contact_id),FOREIGN KEY(space_id,project_id,candidate_id) REFERENCES media_core.media_collaborations,
 FOREIGN KEY(space_id,project_id,handoff_id) REFERENCES media_core.media_handoffs);
CREATE TABLE media_core.media_commands(space_id text NOT NULL,command_id uuid NOT NULL,project_id text NOT NULL,command text NOT NULL,actor jsonb NOT NULL,input_digest text NOT NULL,result jsonb NOT NULL,
 PRIMARY KEY(space_id,command_id),FOREIGN KEY(space_id,project_id) REFERENCES media_core.media_projects);
CREATE TABLE media_core.media_events(seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,space_id text NOT NULL,project_id text NOT NULL,type text NOT NULL,data jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(space_id,project_id) REFERENCES media_core.media_projects);
CREATE INDEX media_evidence_candidate ON media_core.media_evidence(space_id,project_id,candidate_id);
CREATE INDEX media_analyses_candidate ON media_core.media_analyses(space_id,project_id,candidate_id);
CREATE INDEX media_events_project ON media_core.media_events(space_id,project_id,seq);
CREATE TRIGGER media_config_immutable BEFORE UPDATE OR DELETE ON media_core.media_configs FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
CREATE TRIGGER media_evidence_immutable BEFORE UPDATE OR DELETE ON media_core.media_evidence FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
CREATE TRIGGER media_analysis_immutable BEFORE UPDATE OR DELETE ON media_core.media_analyses FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
CREATE TRIGGER media_decision_immutable BEFORE UPDATE OR DELETE ON media_core.media_decisions FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
CREATE TRIGGER media_account_version_immutable BEFORE UPDATE OR DELETE ON media_core.media_account_versions FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
CREATE TRIGGER media_document_version_immutable BEFORE UPDATE OR DELETE ON media_core.media_document_versions FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
CREATE TRIGGER media_review_immutable BEFORE UPDATE OR DELETE ON media_core.media_reviews FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
CREATE TRIGGER media_approval_immutable BEFORE UPDATE OR DELETE ON media_core.media_approvals FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
CREATE TRIGGER media_contact_immutable BEFORE UPDATE OR DELETE ON media_core.media_contacts FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
CREATE TRIGGER media_command_immutable BEFORE UPDATE OR DELETE ON media_core.media_commands FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
CREATE TRIGGER media_event_immutable BEFORE UPDATE OR DELETE ON media_core.media_events FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
