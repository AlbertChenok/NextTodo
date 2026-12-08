-- A session may be renamed by its user (docs/ui/settings.md); every web and desktop app is on its
-- user's list of devices, with the privacy lock on or not, by the name given the session it registers
-- through, which is this computer's own (docs/design.md#远程锁定和解锁).
ALTER TABLE tokens ADD COLUMN renamed TEXT;
ALTER TABLE devices ADD COLUMN pin INTEGER NOT NULL DEFAULT 1 CHECK (pin IN (0, 1));
ALTER TABLE devices ADD COLUMN alias TEXT;
ALTER TABLE devices ADD COLUMN session_id TEXT REFERENCES tokens (id) ON DELETE SET NULL;
