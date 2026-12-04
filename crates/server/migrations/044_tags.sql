-- Tags on tasks (docs/design/tags.md): their names as a JSON list, in the order given.
ALTER TABLE tasks ADD COLUMN tags TEXT CHECK (tags IS NULL OR json_valid(tags));
