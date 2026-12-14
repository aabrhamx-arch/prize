CREATE TABLE IF NOT EXISTS game_controls (
  game_key TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0, 1)),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO game_controls (game_key, enabled) VALUES
  ('draws', 1), ('crash', 1), ('slots', 1), ('mines', 1), ('dice', 1),
  ('plinko', 1), ('roulette', 1), ('bingo75', 1), ('bingo90', 1),
  ('ludo-online', 1), ('pool-online', 1), ('chess', 1), ('checkers', 1)
ON CONFLICT (game_key) DO NOTHING;

CREATE TABLE IF NOT EXISTS crash_settings (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  edge_bps INTEGER NOT NULL DEFAULT 300 CHECK(edge_bps BETWEEN 0 AND 5000),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO crash_settings (id, edge_bps) VALUES (1, 300) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS crash_rounds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  status TEXT NOT NULL DEFAULT 'betting' CHECK(status IN ('betting', 'flying', 'crashed')),
  started_at REAL NOT NULL,
  flight_started_at REAL NOT NULL,
  crash_at REAL NOT NULL,
  crashed_at REAL,
  crash_x100 INTEGER NOT NULL DEFAULT 100,
  edge_bps INTEGER NOT NULL,
  server_seed TEXT NOT NULL,
  seed_commit TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS crash_rounds_status_idx ON crash_rounds (status, id DESC);

CREATE TABLE IF NOT EXISTS crash_bets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  round_id INTEGER NOT NULL REFERENCES crash_rounds(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  stake INTEGER NOT NULL CHECK(stake > 0),
  auto_cashout_x100 INTEGER,
  cashout_x100 INTEGER,
  payout INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'cashed', 'lost')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  settled_at TEXT,
  UNIQUE(round_id, user_id)
);
CREATE INDEX IF NOT EXISTS crash_bets_user_idx ON crash_bets (user_id, id DESC);
CREATE INDEX IF NOT EXISTS crash_bets_round_status_idx ON crash_bets (round_id, status);

CREATE TABLE IF NOT EXISTS crash_treasury_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  round_id INTEGER NOT NULL REFERENCES crash_rounds(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  amount INTEGER NOT NULL,
  description TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
