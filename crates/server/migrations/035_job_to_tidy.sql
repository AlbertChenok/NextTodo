-- An organizing job whose text, left, asks to change tasks there are: for tidying the folder.
ALTER TABLE ai_jobs ADD COLUMN to_tidy INTEGER NOT NULL DEFAULT 0 CHECK (to_tidy IN (0, 1) AND (to_tidy = 0 OR (kind = 'organize' AND state = 'failed')));
