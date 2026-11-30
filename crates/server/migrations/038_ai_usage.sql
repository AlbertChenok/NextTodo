-- What each call to a model took (docs/ai.md#用量), kept 90 days. Syncing through a drive, this
-- device's own.
CREATE TABLE ai_usage (
    id INTEGER PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    at INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('organize', 'tidy', 'test')),
    model TEXT NOT NULL,
    error TEXT,
    input_tokens INTEGER,
    cached_tokens INTEGER,
    output_tokens INTEGER,
    reasoning_tokens INTEGER,
    first_ms INTEGER,
    total_ms INTEGER NOT NULL
) STRICT;
CREATE INDEX ai_usage_user ON ai_usage (user_id, at);
