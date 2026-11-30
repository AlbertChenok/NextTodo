-- A user may keep several model configs and use one of them at a time (docs/ai.md#模型配置). The one
-- kept before takes the user's id, as one in a drive commit from before does as it is read in.
CREATE TABLE ai_configs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name TEXT,
    provider TEXT NOT NULL,
    base_url TEXT NOT NULL,
    model TEXT NOT NULL,
    thinking TEXT NOT NULL CHECK (thinking IN ('off', 'low', 'high')),
    vision INTEGER NOT NULL CHECK (vision IN (0, 1)),
    format TEXT NOT NULL CHECK (format IN ('chat', 'responses')),
    api_key BLOB NOT NULL,
    sealed INTEGER NOT NULL CHECK (sealed IN (0, 1)),
    active INTEGER NOT NULL CHECK (active IN (0, 1)),
    updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX ai_configs_user ON ai_configs (user_id);
CREATE UNIQUE INDEX ai_configs_active ON ai_configs (user_id) WHERE active;
INSERT INTO ai_configs (id, user_id, provider, base_url, model, thinking, vision, format, api_key, sealed, active, updated_at)
SELECT user_id, user_id, provider, base_url, model, thinking, vision, format, api_key, sealed, 1, updated_at FROM ai_settings;
DROP TABLE ai_settings;
