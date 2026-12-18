-- Paid room escrow is explicit so legacy rooms with a displayed stake cannot
-- be mistaken for rooms whose player balances were actually locked.
ALTER TABLE game_rooms ADD COLUMN IF NOT EXISTS escrowed boolean NOT NULL DEFAULT false;

ALTER TABLE game_rooms DROP CONSTRAINT IF EXISTS game_rooms_status_check;
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.game_rooms'::regclass
          AND conname = 'game_rooms_status_valid_check'
    ) THEN
        ALTER TABLE game_rooms ADD CONSTRAINT game_rooms_status_valid_check
            CHECK (status IN ('waiting', 'started', 'finished', 'cancelled'));
    END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS game_settlements (
    room_code text PRIMARY KEY,
    game_id text NOT NULL,
    winner_id text,
    pot numeric(18,2) NOT NULL CHECK (pot >= 0),
    fee numeric(18,2) NOT NULL CHECK (fee >= 0),
    payout numeric(18,2) NOT NULL CHECK (payout >= 0),
    result text NOT NULL CHECK (result IN ('win', 'draw', 'cancelled')),
    settled_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS game_settlements_settled_at_idx
    ON game_settlements (settled_at DESC);
