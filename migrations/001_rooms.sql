CREATE TABLE IF NOT EXISTS game_rooms (
    code text PRIMARY KEY,
    game_id text NOT NULL,
    host_id text NOT NULL,
    mode text NOT NULL,
    stake text NOT NULL,
    option text NOT NULL,
    is_private boolean NOT NULL DEFAULT false,
    max_players smallint NOT NULL CHECK (max_players BETWEEN 2 AND 20),
    created_at timestamptz NOT NULL,
    status text NOT NULL CHECK (status IN ('waiting', 'started')),
    players jsonb NOT NULL DEFAULT '[]'::jsonb,
    state jsonb
);

CREATE INDEX IF NOT EXISTS game_rooms_game_waiting_idx
    ON game_rooms (game_id, created_at DESC)
    WHERE status = 'waiting' AND is_private = false;
