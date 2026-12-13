CREATE TABLE IF NOT EXISTS ludo_online_matches (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'waiting',
  is_public INTEGER NOT NULL DEFAULT 1,
  seat_count INTEGER NOT NULL CHECK(seat_count IN (2, 4)),
  finish_target INTEGER NOT NULL CHECK(finish_target IN (1, 2, 4)),
  entry_birr INTEGER NOT NULL DEFAULT 0 CHECK(entry_birr >= 0),
  fee_percent INTEGER NOT NULL DEFAULT 10 CHECK(fee_percent BETWEEN 0 AND 50),
  state_json TEXT NOT NULL,
  turn_deadline DOUBLE PRECISION,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS ludo_online_lobby_idx ON ludo_online_matches (status, is_public, entry_birr, seat_count, finish_target, created_at);
CREATE TABLE IF NOT EXISTS ludo_online_players (
  match_id TEXT NOT NULL REFERENCES ludo_online_matches(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  seat_index INTEGER NOT NULL,
  ranking INTEGER,
  joined_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (match_id, user_id),
  UNIQUE (match_id, seat_index)
);
CREATE INDEX IF NOT EXISTS ludo_online_players_user_idx ON ludo_online_players (user_id, joined_at DESC);
CREATE TABLE IF NOT EXISTS ludo_online_wallet_holds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id TEXT NOT NULL REFERENCES ludo_online_matches(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  amount INTEGER NOT NULL CHECK(amount > 0),
  status TEXT NOT NULL CHECK(status IN ('locked', 'settled', 'released')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (match_id, user_id)
);
CREATE TABLE IF NOT EXISTS ludo_online_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id TEXT NOT NULL REFERENCES ludo_online_matches(id),
  user_id INTEGER REFERENCES users(id),
  event_type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS ludo_online_events_match_idx ON ludo_online_events (match_id, id);
CREATE TABLE IF NOT EXISTS ludo_online_treasury_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id TEXT NOT NULL REFERENCES ludo_online_matches(id),
  amount INTEGER NOT NULL CHECK(amount > 0),
  description TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
