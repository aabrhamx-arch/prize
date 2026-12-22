CREATE TABLE IF NOT EXISTS telegram_bot_preferences (
    telegram_id text PRIMARY KEY,
    language text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'am')),
    updated_at timestamptz NOT NULL DEFAULT now()
);
