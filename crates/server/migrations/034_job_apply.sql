ALTER TABLE ai_jobs ADD COLUMN apply INTEGER NOT NULL DEFAULT 0 CHECK (apply IN (0, 1) AND (apply = 0 OR kind = 'tidy'));
