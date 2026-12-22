CREATE TABLE media_discovery.transfer_meta(version integer PRIMARY KEY CHECK(version=1));
INSERT INTO media_discovery.transfer_meta VALUES(1);
CREATE TABLE media_discovery.transfers(
 space_id text NOT NULL,project_id text NOT NULL,transfer_id uuid NOT NULL,
 batch_id uuid NOT NULL,query_id text NOT NULL,candidate_key text NOT NULL,target_candidate_id uuid NOT NULL,
 checked_product_version integer NOT NULL,checked_config_version integer NOT NULL,
 checked_product_object text NOT NULL DEFAULT 'product' CHECK(checked_product_object='product'),
 target_version integer NOT NULL,source_digest text NOT NULL,preview_digest text NOT NULL,
 reviewed_by text NOT NULL,review_note text NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(space_id,project_id,transfer_id),
 UNIQUE(space_id,project_id,batch_id,query_id,candidate_key,checked_product_version,checked_config_version),
 FOREIGN KEY(space_id,project_id,batch_id,query_id,candidate_key) REFERENCES media_discovery.candidates,
 FOREIGN KEY(space_id,project_id,target_candidate_id) REFERENCES media_core.media_candidates,
 FOREIGN KEY(space_id,project_id,checked_product_object,checked_product_version) REFERENCES media_core.object_versions,
 FOREIGN KEY(space_id,project_id,checked_config_version) REFERENCES media_core.media_configs);
CREATE INDEX discovery_transfer_latest ON media_discovery.transfers(space_id,project_id,target_candidate_id,target_version DESC,created_at DESC,transfer_id);
