-- 只改这一次 (docs/design/repeat.md#重复): the day a repeating task was due before it was moved this time only,
-- from which the next time comes on.
ALTER TABLE tasks ADD COLUMN repeat_moved_from TEXT CHECK (repeat_moved_from IS NULL OR repeat_from IS 'due');
