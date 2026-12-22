CREATE TABLE IF NOT EXISTS skyline_crash_live (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton = true),
    round_no bigint NOT NULL,
    started_at timestamptz NOT NULL,
    crash_multiplier numeric(8, 2) NOT NULL
);

CREATE TABLE IF NOT EXISTS skyline_crash_history (
    round_no bigint PRIMARY KEY,
    crash_multiplier numeric(8, 2) NOT NULL,
    crashed_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS skyline_crash_history_crashed_at_idx
    ON skyline_crash_history (crashed_at DESC);
