-- 每个法定工作日 by another region's days off (docs/design/repeat.md#其他地区); mainland China's when null.
ALTER TABLE tasks ADD COLUMN repeat_region TEXT CHECK (repeat_region IS NULL OR repeat_legal = 1);
