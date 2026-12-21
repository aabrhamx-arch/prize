ALTER TABLE owner_partners ADD COLUMN IF NOT EXISTS telebirr_name text NOT NULL DEFAULT '';
ALTER TABLE owner_partners ADD COLUMN IF NOT EXISTS telebirr_number text NOT NULL DEFAULT '';
ALTER TABLE payment_requests ADD COLUMN IF NOT EXISTS assigned_partner text;
ALTER TABLE payment_requests ADD COLUMN IF NOT EXISTS destination_name text NOT NULL DEFAULT '';
ALTER TABLE payment_requests ADD COLUMN IF NOT EXISTS destination_number text NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS payment_requests_partner_idx ON payment_requests (assigned_partner, status);
