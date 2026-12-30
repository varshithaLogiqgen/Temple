BEGIN;
-- No message bodies in the deduplication log.
CREATE TABLE whatsapp_events (
  event_key text PRIMARY KEY,
  expires_at timestamptz NOT NULL DEFAULT (now()+interval '1 day')
);
CREATE INDEX whatsapp_event_expiry ON whatsapp_events(expires_at);
CREATE TABLE whatsapp_chats (
  chat_key text PRIMARY KEY,
  state jsonb NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX whatsapp_chat_expiry ON whatsapp_chats(expires_at);
GRANT SELECT,INSERT,DELETE ON whatsapp_events TO temple_api;
GRANT SELECT,INSERT,UPDATE,DELETE ON whatsapp_chats TO temple_api;
COMMIT;
