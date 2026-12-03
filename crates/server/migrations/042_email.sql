-- Email reminders (docs/design/email.md): the address a user verified, whether they are on, and the
-- reminders sent, each once.
ALTER TABLE users ADD COLUMN email TEXT;
ALTER TABLE users ADD COLUMN email_reminders INTEGER NOT NULL DEFAULT 0 CHECK (email_reminders IN (0, 1) AND (email_reminders = 0 OR email IS NOT NULL));
CREATE TABLE email_sent (
    user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    task_id TEXT NOT NULL,
    at INTEGER NOT NULL,
    sent_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, task_id, at)
) STRICT, WITHOUT ROWID;
