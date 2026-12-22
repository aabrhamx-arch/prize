ALTER TABLE owner_payment_accounts
    ADD COLUMN IF NOT EXISTS enabled boolean NOT NULL DEFAULT true;

ALTER TABLE owner_partners
    ADD COLUMN IF NOT EXISTS account_enabled boolean NOT NULL DEFAULT true;
