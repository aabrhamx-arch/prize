CREATE TABLE IF NOT EXISTS members (
    telegram_id text PRIMARY KEY,
    member_no text NOT NULL UNIQUE,
    display_name text NOT NULL,
    username text,
    balance numeric(18,2) NOT NULL DEFAULT 0 CHECK (balance >= 0),
    locked numeric(18,2) NOT NULL DEFAULT 0 CHECK (locked >= 0),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS wallet_ledger (
    id bigserial PRIMARY KEY,
    telegram_id text NOT NULL REFERENCES members(telegram_id),
    entry_type text NOT NULL,
    amount numeric(18,2) NOT NULL,
    fee_amount numeric(18,2) NOT NULL DEFAULT 0,
    note text NOT NULL DEFAULT '',
    reference_id bigint,
    actor_id text,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS wallet_ledger_member_created_idx ON wallet_ledger (telegram_id, created_at DESC);
CREATE INDEX IF NOT EXISTS wallet_ledger_created_idx ON wallet_ledger (created_at DESC);

CREATE TABLE IF NOT EXISTS payment_requests (
    id bigserial PRIMARY KEY,
    telegram_id text NOT NULL REFERENCES members(telegram_id),
    kind text NOT NULL CHECK (kind IN ('deposit','withdraw')),
    amount numeric(18,2) NOT NULL CHECK (amount > 0),
    reference text UNIQUE,
    phone text,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
    reviewed_by text,
    reviewed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payment_requests_pending_idx ON payment_requests (kind, created_at DESC) WHERE status='pending';

CREATE TABLE IF NOT EXISTS partners (
    telegram_id text PRIMARY KEY,
    display_name text NOT NULL,
    role text NOT NULL CHECK (role IN ('payment_approver','withdraw_approver')),
    created_by text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS game_controls (
    game_id text PRIMARY KEY,
    enabled boolean NOT NULL DEFAULT true,
    maintenance_message text NOT NULL DEFAULT 'In maintenance',
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS adverts (
    id bigserial PRIMARY KEY,
    title text NOT NULL,
    body text NOT NULL DEFAULT '',
    image_url text NOT NULL DEFAULT '',
    target_url text NOT NULL DEFAULT '',
    active boolean NOT NULL DEFAULT true,
    created_by text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS app_settings (
    setting_key text PRIMARY KEY,
    setting_value text NOT NULL DEFAULT '',
    updated_at timestamptz NOT NULL DEFAULT now()
);
