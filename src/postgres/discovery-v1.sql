-- Additive, explicit setup only. Never auto-applied by plugin startup.
CREATE SCHEMA media_discovery;
CREATE TABLE media_discovery.meta(version integer PRIMARY KEY CHECK(version=1));
INSERT INTO media_discovery.meta VALUES(1);
CREATE TABLE media_discovery.batches(
 space_id text NOT NULL,project_id text NOT NULL,batch_id uuid NOT NULL,run_id text NOT NULL,
 source_kind text NOT NULL CHECK(source_kind='synthetic'),input_digest text NOT NULL,
 contract_version text NOT NULL,product_version integer NOT NULL,config_version integer NOT NULL,
 product_object text NOT NULL DEFAULT 'product' CHECK(product_object='product'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),producer text NOT NULL,
 PRIMARY KEY(space_id,project_id,batch_id),UNIQUE(space_id,batch_id),
 FOREIGN KEY(space_id,project_id) REFERENCES media_core.media_projects,
 FOREIGN KEY(space_id,project_id,product_object,product_version) REFERENCES media_core.object_versions,
 FOREIGN KEY(space_id,project_id,config_version) REFERENCES media_core.media_configs);
CREATE INDEX discovery_batch_recent ON media_discovery.batches(space_id,project_id,created_at DESC,batch_id);
CREATE TABLE media_discovery.queries(
 space_id text NOT NULL,project_id text NOT NULL,batch_id uuid NOT NULL,query_id text NOT NULL,
 source_input jsonb NOT NULL,rule jsonb NOT NULL,result_metadata jsonb NOT NULL,
 PRIMARY KEY(space_id,project_id,batch_id,query_id),
 FOREIGN KEY(space_id,project_id,batch_id) REFERENCES media_discovery.batches);
CREATE TABLE media_discovery.candidates(
 space_id text NOT NULL,project_id text NOT NULL,batch_id uuid NOT NULL,query_id text NOT NULL,
 candidate_key text NOT NULL,materialized_result jsonb NOT NULL,
 PRIMARY KEY(space_id,project_id,batch_id,query_id,candidate_key),
 FOREIGN KEY(space_id,project_id,batch_id,query_id) REFERENCES media_discovery.queries);
CREATE TABLE media_discovery.evidence(
 space_id text NOT NULL,project_id text NOT NULL,batch_id uuid NOT NULL,query_id text NOT NULL,
 candidate_key text NOT NULL,evidence_id text NOT NULL,payload jsonb NOT NULL,
 PRIMARY KEY(space_id,project_id,batch_id,query_id,evidence_id),
 FOREIGN KEY(space_id,project_id,batch_id,query_id,candidate_key) REFERENCES media_discovery.candidates);
CREATE TABLE media_discovery.observations(
 space_id text NOT NULL,project_id text NOT NULL,batch_id uuid NOT NULL,query_id text NOT NULL,
 candidate_key text NOT NULL,work_id text NOT NULL,observed_at timestamptz NOT NULL,payload jsonb NOT NULL,
 PRIMARY KEY(space_id,project_id,batch_id,query_id,candidate_key,work_id,observed_at),
 FOREIGN KEY(space_id,project_id,batch_id,query_id,candidate_key) REFERENCES media_discovery.candidates);
