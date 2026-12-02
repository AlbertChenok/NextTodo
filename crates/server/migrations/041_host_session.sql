-- The session of the app a local mode's server runs in is called 主机, which the devices that connect
-- to it see (docs/local/lan.md#已连接的设备); the app finds its earlier one by that name as it starts.
UPDATE tokens SET name = '主机'
WHERE kind = 'session' AND name = '本机' AND user_id IN (SELECT id FROM users WHERE password_hash = '');
