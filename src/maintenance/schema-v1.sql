-- Explicit, additive maintenance installation. Never run by plugin activation.
CREATE SCHEMA media_maintenance;
CREATE TABLE media_maintenance.meta(version integer PRIMARY KEY CHECK(version=1));
INSERT INTO media_maintenance.meta VALUES(1);
CREATE TABLE media_maintenance.changes(
 change_id uuid PRIMARY KEY, request_digest text NOT NULL,
 database_role text NOT NULL, operator_label text NOT NULL, reason text NOT NULL,
 operation text NOT NULL, target jsonb NOT NULL, before_state jsonb, after_state jsonb NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION media_maintenance.reject_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'maintenance history is immutable' USING ERRCODE='55000'; END;
$$;
CREATE TRIGGER immutable_changes BEFORE UPDATE OR DELETE ON media_maintenance.changes
 FOR EACH ROW EXECUTE FUNCTION media_maintenance.reject_change();
REVOKE ALL ON SCHEMA media_maintenance FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA media_maintenance FROM PUBLIC;
REVOKE ALL ON FUNCTION media_maintenance.reject_change() FROM PUBLIC;
