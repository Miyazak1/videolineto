CREATE TABLE media_core.identity_meta(version integer PRIMARY KEY CHECK(version=1));
INSERT INTO media_core.identity_meta VALUES(1);
CREATE TABLE media_core.members(
 space_id text NOT NULL,subject text NOT NULL,login text NOT NULL,password_salt text NOT NULL,password_hash text NOT NULL,
 enabled boolean NOT NULL DEFAULT true,epoch integer NOT NULL DEFAULT 1 CHECK(epoch>0),lock_token boolean NOT NULL DEFAULT false CHECK(lock_token=false),
 PRIMARY KEY(space_id,subject),UNIQUE(space_id,login)
);
CREATE TABLE media_core.member_sessions(
 session_id uuid PRIMARY KEY,space_id text NOT NULL,subject text NOT NULL,token_hash text NOT NULL UNIQUE,
 epoch integer NOT NULL,expires_at timestamptz NOT NULL,revoked boolean NOT NULL DEFAULT false,lock_token boolean NOT NULL DEFAULT false CHECK(lock_token=false),audience text,
 FOREIGN KEY(space_id,subject) REFERENCES media_core.members(space_id,subject)
);
CREATE INDEX sessions_member ON media_core.member_sessions(space_id,subject);
CREATE TABLE media_core.login_limits(
 key text PRIMARY KEY,window_start timestamptz NOT NULL DEFAULT clock_timestamp(),attempts integer NOT NULL CHECK(attempts>0)
);
CREATE TABLE media_core.agent_delegations(
 delegation_id uuid PRIMARY KEY,session_id uuid NOT NULL REFERENCES media_core.member_sessions,
 space_id text NOT NULL,subject text NOT NULL,host_instance text NOT NULL,project_ids text[] NOT NULL,actions text[] NOT NULL,
 expires_at timestamptz NOT NULL,revoked boolean NOT NULL DEFAULT false,lock_token boolean NOT NULL DEFAULT false CHECK(lock_token=false),
 FOREIGN KEY(space_id,subject) REFERENCES media_core.members(space_id,subject)
);
