ALTER TABLE adverts
    ADD COLUMN IF NOT EXISTS show_in_bot_welcome boolean NOT NULL DEFAULT false;

CREATE UNIQUE INDEX IF NOT EXISTS adverts_single_bot_welcome
    ON adverts (show_in_bot_welcome)
    WHERE show_in_bot_welcome = true;
