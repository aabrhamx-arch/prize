CREATE TABLE IF NOT EXISTS owner_payment_accounts (
    id bigserial PRIMARY KEY,
    telebirr_name text NOT NULL,
    telebirr_number text NOT NULL UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO owner_payment_accounts (telebirr_name, telebirr_number)
SELECT name.setting_value, number.setting_value
FROM app_settings AS name
CROSS JOIN app_settings AS number
WHERE name.setting_key = 'telebirr_name'
  AND number.setting_key = 'telebirr_number'
  AND name.setting_value <> ''
  AND number.setting_value <> ''
ON CONFLICT (telebirr_number) DO NOTHING;
