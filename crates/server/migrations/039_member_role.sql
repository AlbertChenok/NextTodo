-- Members who can only view a shared folder (docs/design/sharing.md); everyone could change it
-- until now. The shares in the changes kept, as shares are now, for undoing and listing them.
ALTER TABLE members ADD COLUMN role TEXT NOT NULL DEFAULT 'edit' CHECK (role IN ('edit', 'view'));

UPDATE mutations SET effects = (
    SELECT json_group_array(CASE WHEN e.value ->> 'kind' = 'share' THEN json_object(
        'kind', 'share',
        'before', CASE WHEN e.value ->> 'before' IS NULL THEN json('null') ELSE json_set(e.value -> 'before', '$.viewers', json('[]')) END,
        'after', CASE WHEN e.value ->> 'after' IS NULL THEN json('null') ELSE json_set(e.value -> 'after', '$.viewers', json('[]')) END)
    ELSE json(e.value) END)
    FROM json_each(mutations.effects) e
) WHERE effects IS NOT NULL;

UPDATE deliveries SET effects = (
    SELECT json_group_array(CASE WHEN e.value ->> 'kind' = 'share' THEN json_object(
        'kind', 'share',
        'before', CASE WHEN e.value ->> 'before' IS NULL THEN json('null') ELSE json_set(e.value -> 'before', '$.viewers', json('[]')) END,
        'after', CASE WHEN e.value ->> 'after' IS NULL THEN json('null') ELSE json_set(e.value -> 'after', '$.viewers', json('[]')) END)
    ELSE json(e.value) END)
    FROM json_each(deliveries.effects) e
) WHERE effects IS NOT NULL;
