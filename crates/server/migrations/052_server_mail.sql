-- The mailbox reminders go out from, and whether AI may reach the network the server runs in, set by its
-- administrator in the app (docs/design/email.md#发信邮箱, docs/ai.md); taken once from the environment that
-- set them before (`env_imported`).
ALTER TABLE server_settings ADD COLUMN smtp TEXT;
ALTER TABLE server_settings ADD COLUMN private_network INTEGER NOT NULL DEFAULT 0 CHECK (private_network IN (0, 1));
ALTER TABLE server_settings ADD COLUMN env_imported INTEGER NOT NULL DEFAULT 0 CHECK (env_imported IN (0, 1));
