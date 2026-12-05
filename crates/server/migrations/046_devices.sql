-- The user's devices with the privacy lock on, which their others lock and unlock
-- (docs/design.md#远程锁定和解锁). `request` is a lock or unlock asked of it, as JSON.
CREATE TABLE devices (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    desktop INTEGER NOT NULL CHECK (desktop IN (0, 1)),
    locked INTEGER NOT NULL CHECK (locked IN (0, 1)),
    request TEXT CHECK (request IS NULL OR json_valid(request))
) STRICT;
CREATE INDEX devices_owner ON devices (owner_id);
