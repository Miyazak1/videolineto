-- Account-wide quarantine metadata. Separate from project grants and approval.
CREATE TABLE media_core.receipt_inbox_meta(version integer PRIMARY KEY CHECK(version=1));
INSERT INTO media_core.receipt_inbox_meta VALUES(1);
CREATE TABLE media_core.receipt_inbox_guards(
 space_id text NOT NULL,provider_ref text NOT NULL,account_ref text NOT NULL,
 lock_token boolean NOT NULL DEFAULT false CHECK(lock_token=false),
 PRIMARY KEY(space_id,provider_ref,account_ref)
);
CREATE TABLE media_core.receipt_inbox_grants(
 space_id text NOT NULL,provider_ref text NOT NULL,account_ref text NOT NULL,subject text NOT NULL,
 actions text[] NOT NULL CHECK(actions <@ ARRAY['receipt.read','receipt.review']::text[]),
 PRIMARY KEY(space_id,provider_ref,account_ref,subject),
 FOREIGN KEY(space_id,provider_ref,account_ref) REFERENCES media_core.receipt_inbox_guards
);
ALTER TABLE media_core.synthetic_receipts ADD UNIQUE(space_id,receipt_id,provider_ref,account_ref);
CREATE TABLE media_core.receipt_inbox_reviews(
 space_id text NOT NULL,provider_ref text NOT NULL,account_ref text NOT NULL,command_id uuid NOT NULL,
 receipt_id uuid NOT NULL,actor jsonb NOT NULL,input_digest text NOT NULL,
 decision text NOT NULL CHECK(decision IN ('hold','escalate')),reason text NOT NULL CHECK(length(reason) BETWEEN 1 AND 1000),
 PRIMARY KEY(space_id,provider_ref,account_ref,command_id),
 FOREIGN KEY(space_id,receipt_id,provider_ref,account_ref) REFERENCES media_core.synthetic_receipts(space_id,receipt_id,provider_ref,account_ref)
);
CREATE TRIGGER immutable_receipt_reviews BEFORE UPDATE OR DELETE ON media_core.receipt_inbox_reviews
 FOR EACH ROW EXECUTE FUNCTION media_core.reject_history_change();
CREATE INDEX receipt_inbox_scope_page ON media_core.synthetic_receipts(space_id,provider_ref,account_ref,receipt_id);
