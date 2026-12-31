BEGIN;
CREATE TABLE whatsapp_staff (
  temple_id uuid NOT NULL REFERENCES temples ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  chat_id text NOT NULL UNIQUE CHECK (chat_id ~ '^[0-9]{5,20}@(c\.us|lid)$'),
  linked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(temple_id,account_id)
);
CREATE TABLE staff_link_codes (
  code_hash char(64) PRIMARY KEY,
  temple_id uuid NOT NULL,
  account_id uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  FOREIGN KEY (temple_id,account_id) REFERENCES memberships ON DELETE CASCADE
);
CREATE INDEX staff_link_expiry ON staff_link_codes(expires_at);
GRANT SELECT,INSERT,DELETE ON staff_link_codes TO temple_api;
GRANT SELECT,INSERT,UPDATE,DELETE ON whatsapp_staff TO temple_api;
COMMIT;
