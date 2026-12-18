-- Remove all advertisement records that existed before the owner ad manager update.
-- The marker makes the cleanup run once even though migrations are replayed on startup.
WITH first_cleanup AS (
    INSERT INTO app_settings (setting_key, setting_value)
    VALUES ('system_cleanup_legacy_ads_20261218', 'done')
    ON CONFLICT (setting_key) DO NOTHING
    RETURNING setting_key
)
DELETE FROM adverts
WHERE EXISTS (SELECT 1 FROM first_cleanup);
