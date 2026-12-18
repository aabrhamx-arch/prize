ALTER TABLE members ADD COLUMN IF NOT EXISTS phone text NOT NULL DEFAULT '';
ALTER TABLE partners ADD COLUMN IF NOT EXISTS username text NOT NULL DEFAULT '';
ALTER TABLE partners ADD COLUMN IF NOT EXISTS phone text NOT NULL DEFAULT '';

UPDATE members AS m
SET phone = latest.phone
FROM (
    SELECT DISTINCT ON (telegram_id) telegram_id, phone
    FROM payment_requests
    WHERE phone IS NOT NULL AND phone <> ''
    ORDER BY telegram_id, created_at DESC
) AS latest
WHERE m.telegram_id = latest.telegram_id AND m.phone = '';

UPDATE partners AS p
SET username = COALESCE(m.username, ''), phone = COALESCE(m.phone, '')
FROM members AS m
WHERE p.telegram_id = m.telegram_id AND (p.username = '' OR p.phone = '');
