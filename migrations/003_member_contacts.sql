ALTER TABLE members ADD COLUMN IF NOT EXISTS phone text NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS owner_partners (
    telegram_id text PRIMARY KEY,
    display_name text NOT NULL,
    role text NOT NULL CHECK (role IN ('payment_approver','withdraw_approver')),
    created_by text NOT NULL DEFAULT '',
    username text NOT NULL DEFAULT '',
    phone text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now()
);

UPDATE members AS m
SET phone = latest.phone
FROM (
    SELECT DISTINCT ON (telegram_id) telegram_id, phone
    FROM payment_requests
    WHERE phone IS NOT NULL AND phone <> ''
    ORDER BY telegram_id, created_at DESC
) AS latest
WHERE m.telegram_id = latest.telegram_id AND m.phone = '';

-- Older deployments may have a differently shaped `partners` table. Copy
-- recognized records into the canonical owner_partners table without altering
-- or assuming columns in the legacy table.
DO $migration$
DECLARE
    identity_column text;
    name_column text;
    role_column text;
    creator_column text;
    username_column text;
    phone_column text;
    name_expr text;
    creator_expr text;
    username_expr text;
    phone_expr text;
BEGIN
    IF to_regclass('public.partners') IS NULL THEN
        RETURN;
    END IF;

    SELECT column_name INTO identity_column
    FROM information_schema.columns
    WHERE table_schema='public' AND table_name='partners'
      AND column_name = ANY (ARRAY['telegram_id','telegram_user_id','user_telegram_id','partner_user_id','telegram_uid','user_id'])
    ORDER BY array_position(ARRAY['telegram_id','telegram_user_id','user_telegram_id','partner_user_id','telegram_uid','user_id'], column_name)
    LIMIT 1;

    SELECT column_name INTO name_column
    FROM information_schema.columns
    WHERE table_schema='public' AND table_name='partners'
      AND column_name = ANY (ARRAY['display_name','name','username'])
    ORDER BY array_position(ARRAY['display_name','name','username'], column_name)
    LIMIT 1;

    SELECT column_name INTO role_column
    FROM information_schema.columns
    WHERE table_schema='public' AND table_name='partners'
      AND column_name = ANY (ARRAY['role','permission','partner_type','access_type'])
    ORDER BY array_position(ARRAY['role','permission','partner_type','access_type'], column_name)
    LIMIT 1;

    SELECT column_name INTO creator_column
    FROM information_schema.columns
    WHERE table_schema='public' AND table_name='partners'
      AND column_name = ANY (ARRAY['created_by','added_by'])
    ORDER BY array_position(ARRAY['created_by','added_by'], column_name)
    LIMIT 1;

    SELECT column_name INTO username_column
    FROM information_schema.columns
    WHERE table_schema='public' AND table_name='partners'
      AND column_name = ANY (ARRAY['username','telegram_username'])
    ORDER BY array_position(ARRAY['username','telegram_username'], column_name)
    LIMIT 1;

    SELECT column_name INTO phone_column
    FROM information_schema.columns
    WHERE table_schema='public' AND table_name='partners'
      AND column_name = ANY (ARRAY['phone','phone_number'])
    ORDER BY array_position(ARRAY['phone','phone_number'], column_name)
    LIMIT 1;

    IF identity_column IS NULL OR role_column IS NULL THEN
        RETURN;
    END IF;

    name_expr := CASE WHEN name_column IS NULL THEN quote_literal('Partner')
                      ELSE format('COALESCE(NULLIF(%I::text, ''''), %L)', name_column, 'Partner') END;
    creator_expr := CASE WHEN creator_column IS NULL THEN quote_literal('') ELSE format('COALESCE(%I::text, '''')', creator_column) END;
    username_expr := CASE WHEN username_column IS NULL THEN quote_literal('') ELSE format('COALESCE(%I::text, '''')', username_column) END;
    phone_expr := CASE WHEN phone_column IS NULL THEN quote_literal('') ELSE format('COALESCE(%I::text, '''')', phone_column) END;

    EXECUTE format(
        'INSERT INTO owner_partners (telegram_id, display_name, role, created_by, username, phone)
         SELECT %1$I::text, %2$s,
                CASE WHEN position(''withdraw'' in lower(COALESCE(%3$I::text, ''''))) > 0
                     THEN ''withdraw_approver'' ELSE ''payment_approver'' END,
                %4$s, %5$s, %6$s
         FROM public.partners WHERE %1$I IS NOT NULL
         ON CONFLICT (telegram_id) DO NOTHING',
        identity_column, name_expr, role_column, creator_expr, username_expr, phone_expr
    );
END
$migration$;
