CREATE TABLE IF NOT EXISTS partner_cash_collections (
    id bigserial PRIMARY KEY,
    partner_id text NOT NULL,
    amount numeric(18,2) NOT NULL CHECK (amount > 0),
    collected_by text NOT NULL,
    collected_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS partner_cash_collections_partner_date_idx
    ON partner_cash_collections (partner_id, collected_at DESC);
