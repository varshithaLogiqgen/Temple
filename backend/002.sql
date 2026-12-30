BEGIN;
CREATE TYPE "StaffRole" AS ENUM ('TEMPLE_ADMIN','STAFF','POOJARI','ACCOUNTANT');
CREATE TABLE accounts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 email varchar(254) NOT NULL UNIQUE CHECK (email=lower(trim(email))),
 password_hash text NOT NULL,
 super_admin boolean NOT NULL DEFAULT false,
 enabled boolean NOT NULL DEFAULT true
);
CREATE TABLE memberships (
 temple_id uuid REFERENCES temples ON DELETE CASCADE,
 account_id uuid REFERENCES accounts ON DELETE CASCADE,
 role "StaffRole" NOT NULL,
 PRIMARY KEY (temple_id, account_id)
);
CREATE INDEX account_memberships ON memberships(account_id);
CREATE TABLE sessions (
 digest varchar(64) PRIMARY KEY,
 account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
 expires_at timestamptz NOT NULL CHECK (expires_at <= now()+interval '8 hours')
);
CREATE INDEX account_sessions ON sessions(account_id);
CREATE INDEX expired_sessions ON sessions(expires_at);
GRANT SELECT ON accounts,memberships,sessions TO temple_api;
GRANT INSERT,DELETE ON sessions TO temple_api;
COMMIT;
