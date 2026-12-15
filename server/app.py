"""AB Prize API and Telegram bot, implemented in Python."""

from __future__ import annotations

import hashlib
import hmac
import io
import json
import mimetypes
import os
import secrets
import sqlite3
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from functools import wraps
from pathlib import Path

from flask import Flask, abort, g, jsonify, request, send_file, send_from_directory
from flask_sock import Sock
from botocore.config import Config as S3Config
import boto3

if __package__:
    from .arcade import ARCADE_GAMES, play_arcade_game
    from . import skyline_crash
    from .realtime import Client as RealtimeClient, hub as realtime_hub
    from .boardgames import service as boardgame_service
    from .ludo_online import service as ludo_online_service
    from .pool_online import service as pool_online_service
else:
    from arcade import ARCADE_GAMES, play_arcade_game
    import skyline_crash
    from realtime import Client as RealtimeClient, hub as realtime_hub
    from boardgames import service as boardgame_service
    from ludo_online import service as ludo_online_service
    from pool_online import service as pool_online_service

try:
    import psycopg
    from psycopg.rows import dict_row
except ImportError:  # PostgreSQL is only required for the hosted environment.
    psycopg = None
    dict_row = None


def load_dotenv(path: Path) -> None:
    """Load simple KEY=VALUE entries without overriding the process environment."""
    if not path.exists():
        return
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if value[:1] in ("'", '"') and value[-1:] == value[:1]:
            value = value[1:-1]
        if key and key not in os.environ:
            os.environ[key] = value


ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")

PORT = int(os.environ.get("PORT", "8787"))
BOT_TOKEN = os.environ.get("BOT_TOKEN", "")
BOT_USERNAME = os.environ.get("BOT_USERNAME", "").removeprefix("@")
OWNER_ID = str(os.environ.get("OWNER_TELEGRAM_ID", "123456789"))
DATABASE_URL = os.environ.get("DATABASE_URL", "").strip()
DEV_MODE = os.environ.get(
    "DEV_MODE",
    "false" if DATABASE_URL or os.environ.get("NODE_ENV") == "production" else "true",
).lower() == "true"
REFERRAL_MIN_ENTRY_BIRR = 100
REFERRAL_REWARD_PERCENT = 5
BOARD_GAMES_PAID_MATCHES = os.environ.get("BOARD_GAMES_PAID_MATCHES", "true").lower() == "true"
BOARD_GAMES_FEE_PERCENT = int(os.environ.get("BOARD_GAMES_FEE_PERCENT", "10"))
BOARD_GAMES_TURN_SECONDS = max(15, min(300, int(os.environ.get("BOARD_GAMES_TURN_SECONDS", "45"))))
ONLINE_LUDO_PAID_MATCHES = os.environ.get("ONLINE_LUDO_PAID_MATCHES", "true").lower() == "true"
ONLINE_LUDO_FEE_PERCENT = int(os.environ.get("ONLINE_LUDO_FEE_PERCENT", "10"))
ONLINE_LUDO_TURN_SECONDS = max(15, min(300, int(os.environ.get("ONLINE_LUDO_TURN_SECONDS", "45"))))
POOL_ONLINE_PAID_MATCHES = os.environ.get("POOL_ONLINE_PAID_MATCHES", "true").lower() == "true"
POOL_ONLINE_FEE_PERCENT = int(os.environ.get("POOL_ONLINE_FEE_PERCENT", "10"))
POOL_ONLINE_TURN_SECONDS = max(15, min(300, int(os.environ.get("POOL_ONLINE_TURN_SECONDS", "45"))))
POOL_ONLINE_TIMEOUT_LIMIT = max(1, min(5, int(os.environ.get("POOL_ONLINE_TIMEOUT_LIMIT", "3"))))
DATA_DIR = Path(os.environ.get("DATA_DIR", str(ROOT / "data")))
if not DATA_DIR.is_absolute():
    DATA_DIR = ROOT / DATA_DIR
DB_PATH = Path(os.environ.get("DATABASE_PATH", str(DATA_DIR / "ab-prize.sqlite")))
if not DB_PATH.is_absolute():
    DB_PATH = ROOT / DB_PATH
UPLOAD_DIR = DATA_DIR / "proofs"
DIST_DIR = ROOT / "dist"
DB_PATH.parent.mkdir(parents=True, exist_ok=True)
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
STORAGE_ENDPOINT = os.environ.get("NEON_STORAGE_ENDPOINT", "").strip()
STORAGE_REGION = os.environ.get("NEON_STORAGE_REGION", "").strip()
STORAGE_BUCKET = os.environ.get("NEON_STORAGE_BUCKET", "uploads").strip() or "uploads"
STORAGE_ACCESS_KEY = os.environ.get("NEON_STORAGE_ACCESS_KEY_ID", "").strip()
STORAGE_SECRET_KEY = os.environ.get("NEON_STORAGE_SECRET_ACCESS_KEY", "").strip()
_object_storage_client = None

app = Flask(__name__, static_folder=None)
app.config["MAX_CONTENT_LENGTH"] = 6 * 1024 * 1024
app.config["SOCK_SERVER_OPTIONS"] = {"ping_interval": 25, "max_message_size": 65536}
sock = Sock(app)

SCHEMA = """
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  telegram_id TEXT NOT NULL UNIQUE,
  first_name TEXT NOT NULL DEFAULT 'Player',
  username TEXT,
  photo_url TEXT NOT NULL DEFAULT '',
  phone TEXT,
  payout_method TEXT NOT NULL DEFAULT '',
  payout_account TEXT NOT NULL DEFAULT '',
  referral_code TEXT NOT NULL UNIQUE,
  referred_by TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS partners (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  permission TEXT NOT NULL CHECK(permission IN ('topups', 'withdrawals')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS arcade_wallets (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  demo_credits INTEGER NOT NULL DEFAULT 1000 CHECK(demo_credits >= 0),
  last_refill_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS arcade_rounds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  game_type TEXT NOT NULL,
  stake INTEGER NOT NULL CHECK(stake > 0),
  payout INTEGER NOT NULL DEFAULT 0,
  multiplier_bps INTEGER NOT NULL DEFAULT 0,
  result_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS arcade_rounds_user_id_idx ON arcade_rounds (user_id, id DESC);
CREATE TABLE IF NOT EXISTS wallets (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  balance INTEGER NOT NULL DEFAULT 0 CHECK(balance >= 0)
);
CREATE TABLE IF NOT EXISTS games (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  entry_birr INTEGER NOT NULL CHECK(entry_birr > 0),
  max_players INTEGER NOT NULL CHECK(max_players > 1),
  fee_percent INTEGER NOT NULL DEFAULT 20 CHECK(fee_percent BETWEEN 0 AND 50),
  status TEXT NOT NULL DEFAULT 'open',
  winner_user_id INTEGER REFERENCES users(id),
  prize_birr INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TEXT
);
CREATE TABLE IF NOT EXISTS game_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id INTEGER NOT NULL REFERENCES games(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(game_id, user_id)
);
CREATE TABLE IF NOT EXISTS ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  amount INTEGER NOT NULL,
  kind TEXT NOT NULL,
  description TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS topups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  amount INTEGER NOT NULL CHECK(amount > 0),
  proof_filename TEXT NOT NULL,
  proof_data BLOB,
  reference TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_at TEXT,
  reviewed_by TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS topups_reference_unique
  ON topups (lower(trim(reference))) WHERE trim(reference) <> '';
CREATE TABLE IF NOT EXISTS withdrawals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  amount INTEGER NOT NULL CHECK(amount > 0),
  method TEXT NOT NULL,
  account TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_at TEXT,
  reviewed_by TEXT
);
CREATE TABLE IF NOT EXISTS treasury (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  balance INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS treasury_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id INTEGER NOT NULL REFERENCES games(id),
  amount INTEGER NOT NULL,
  description TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS referral_rewards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inviter_user_id INTEGER NOT NULL REFERENCES users(id),
  invited_user_id INTEGER NOT NULL UNIQUE REFERENCES users(id),
  game_id INTEGER NOT NULL REFERENCES games(id),
  qualifying_entry_birr INTEGER NOT NULL,
  reward_birr INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO treasury (id, balance) VALUES (1, 0) ON CONFLICT (id) DO NOTHING;
"""


class DatabaseConnection:
    """Small SQLite/PostgreSQL adapter for the SQL shared by the API."""

    def __init__(self, connection, backend: str):
        self.raw = connection
        self.backend = backend

    def execute(self, sql: str, params=()):
        if self.backend == "postgres":
            sql = sql.replace("?", "%s")
        else:
            sql = sql.replace(" FOR UPDATE", "")
        return self.raw.execute(sql, params)

    def executemany(self, sql: str, params):
        if self.backend == "postgres":
            sql = sql.replace("?", "%s")
        else:
            sql = sql.replace(" FOR UPDATE", "")
        return self.raw.executemany(sql, params)

    def executescript(self, script: str):
        if self.backend == "sqlite":
            return self.raw.executescript(script)
        pg_script = (
            script.replace("PRAGMA foreign_keys = ON;", "")
            .replace("INTEGER PRIMARY KEY AUTOINCREMENT", "BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY")
            .replace("user_id INTEGER", "user_id BIGINT")
            .replace("round_id INTEGER", "round_id BIGINT")
            .replace("game_id INTEGER", "game_id BIGINT")
            .replace("winner_user_id INTEGER", "winner_user_id BIGINT")
            .replace("proof_data BLOB", "proof_data BYTEA")
        )
        for statement in pg_script.split(";"):
            if statement.strip():
                self.execute(statement)

    def __getattr__(self, name):
        return getattr(self.raw, name)


def connect_db() -> DatabaseConnection:
    if DATABASE_URL:
        if psycopg is None:
            raise RuntimeError("Install psycopg to connect to the configured PostgreSQL database.")
        connection = psycopg.connect(DATABASE_URL, row_factory=dict_row, connect_timeout=10)
        return DatabaseConnection(connection, "postgres")
    connection = sqlite3.connect(DB_PATH, timeout=30)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    return DatabaseConnection(connection, "sqlite")


def object_storage_client():
    """Return the Neon S3-compatible client when its service credentials exist."""
    global _object_storage_client
    if not all((STORAGE_ENDPOINT, STORAGE_REGION, STORAGE_ACCESS_KEY, STORAGE_SECRET_KEY)):
        return None
    if _object_storage_client is None:
        _object_storage_client = boto3.client(
            "s3",
            endpoint_url=STORAGE_ENDPOINT,
            region_name=STORAGE_REGION,
            aws_access_key_id=STORAGE_ACCESS_KEY,
            aws_secret_access_key=STORAGE_SECRET_KEY,
            config=S3Config(s3={"addressing_style": "path"}),
        )
    return _object_storage_client


def is_duplicate_reference_error(error: Exception) -> bool:
    """Identify the database-level guard for a repeated Telebirr reference."""
    if getattr(error, "sqlstate", None) == "23505":
        diagnostic = getattr(error, "diag", None)
        return getattr(diagnostic, "constraint_name", None) == "topups_reference_unique"
    return isinstance(error, sqlite3.IntegrityError) and "topups_reference_unique" in str(error)


def close_retired_ludo_matches(connection: DatabaseConnection) -> None:
    """Cancel unfinished legacy Ludo rooms and refund locked entries once."""
    if connection.backend == "postgres":
        available = connection.execute(
            "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = current_schema() AND table_name IN ('ludo_matches', 'ludo_wallet_holds')"
        ).fetchone()["n"] == 2
    else:
        available = connection.execute(
            "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('ludo_matches', 'ludo_wallet_holds')"
        ).fetchone()["n"] == 2
    if not available:
        return

    matches = connection.execute(
        "SELECT id FROM ludo_matches WHERE status IN ('waiting', 'active') FOR UPDATE"
    ).fetchall()
    for match in matches:
        holds = connection.execute(
            "SELECT user_id, amount FROM ludo_wallet_holds WHERE match_id = ? AND status = 'locked' FOR UPDATE",
            (match["id"],),
        ).fetchall()
        for hold in holds:
            amount = int(hold["amount"])
            connection.execute("UPDATE wallets SET balance = balance + ? WHERE user_id = ?", (amount, hold["user_id"]))
            connection.execute(
                "INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, ?, 'ludo_refund', ?)",
                (hold["user_id"], amount, f"Ludo match cancelled · {match['id']}"),
            )
            connection.execute(
                "UPDATE ludo_wallet_holds SET status = 'released' WHERE match_id = ? AND user_id = ? AND status = 'locked'",
                (match["id"], hold["user_id"]),
            )
        connection.execute(
            "UPDATE ludo_matches SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP, completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP) WHERE id = ?",
            (match["id"],),
        )


def retire_legacy_pool_matches(connection: DatabaseConnection) -> None:
    """Close legacy Pool rooms and refund any still locked match entries once."""
    matches = connection.execute(
        "SELECT id FROM pool_matches WHERE status IN ('waiting', 'active') FOR UPDATE"
    ).fetchall()
    for match in matches:
        holds = connection.execute(
            "SELECT id, user_id, amount FROM pool_wallet_holds WHERE match_id = ? AND status = 'locked' FOR UPDATE",
            (match["id"],),
        ).fetchall()
        for hold in holds:
            cursor = connection.execute(
                "UPDATE pool_wallet_holds SET status = 'released' WHERE id = ? AND status = 'locked'",
                (hold["id"],),
            )
            if cursor.rowcount:
                amount = int(hold["amount"])
                connection.execute("UPDATE wallets SET balance = balance + ? WHERE user_id = ?", (amount, hold["user_id"]))
                connection.execute(
                    "INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, ?, 'pool_refund', ?)",
                    (hold["user_id"], amount, f"8-ball Pool match retired · {match['id']}"),
                )
        connection.execute(
            "UPDATE pool_matches SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP, completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP) WHERE id = ?",
            (match["id"],),
        )


connection = connect_db()
if connection.backend == "sqlite":
    connection.execute("PRAGMA journal_mode = WAL")
connection.executescript(SCHEMA)
connection.executescript((ROOT / "server" / "pool" / "migrations" / "001_pool.sql").read_text(encoding="utf-8"))
connection.executescript((ROOT / "server" / "pool_online" / "migrations" / "001_pool_online.sql").read_text(encoding="utf-8"))
connection.executescript((ROOT / "server" / "boardgames" / "migrations" / "001_boardgames.sql").read_text(encoding="utf-8"))
connection.executescript((ROOT / "server" / "ludo_online" / "migrations" / "001_ludo_online.sql").read_text(encoding="utf-8"))
connection.executescript((ROOT / "server" / "migrations" / "002_crash_and_game_controls.sql").read_text(encoding="utf-8"))
retire_legacy_pool_matches(connection)
close_retired_ludo_matches(connection)
if connection.backend == "postgres":
    connection.execute("ALTER TABLE topups ADD COLUMN IF NOT EXISTS proof_data BYTEA")
    connection.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS photo_url TEXT NOT NULL DEFAULT ''")
else:
    user_columns = {row["name"] for row in connection.execute("PRAGMA table_info(users)").fetchall()}
    if "photo_url" not in user_columns:
        connection.execute("ALTER TABLE users ADD COLUMN photo_url TEXT NOT NULL DEFAULT ''")
    topup_columns = {row["name"] for row in connection.execute("PRAGMA table_info(topups)").fetchall()}
    if "proof_data" not in topup_columns:
        connection.execute("ALTER TABLE topups ADD COLUMN proof_data BLOB")
if DEV_MODE and connection.execute("SELECT COUNT(*) AS n FROM games").fetchone()["n"] == 0:
    connection.executemany(
        "INSERT INTO games (title, description, entry_birr, max_players, fee_percent) VALUES (?, ?, ?, ?, 20)",
        [
            ("The 10 spot", "A quick circle. Ten entries, one winner.", 200, 10),
            ("Big circle", "A little entry. A bigger pool.", 10, 100),
            ("After-hours pick", "One winner from a close-knit draw.", 100, 10),
        ],
    )
connection.commit()
connection.close()


def get_db() -> DatabaseConnection:
    if "db" not in g:
        g.db = connect_db()
    return g.db


@app.teardown_appcontext
def close_db(_error=None) -> None:
    connection = g.pop("db", None)
    if connection is not None:
        connection.close()


@contextmanager
def transaction():
    connection = get_db()
    connection.commit()
    connection.execute("BEGIN")
    try:
        yield connection
        connection.commit()
    except Exception:
        connection.rollback()
        raise


@app.after_request
def cors(response):
    response.headers["Access-Control-Allow-Origin"] = os.environ.get("APP_ORIGIN", "*")
    response.headers["Access-Control-Allow-Headers"] = "Content-Type, x-telegram-init-data, x-demo-user-id"
    response.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    if request.path.startswith("/api/crash/"):
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    return response


@app.before_request
def handle_options():
    if request.method == "OPTIONS":
        return "", 204
    return None


@app.before_request
def hide_disabled_games():
    path = request.path
    if not path.startswith("/api/") or path.startswith("/api/admin/") or path == "/api/admin":
        return None
    if path.endswith("/leave"):
        return None
    key = None
    if path.startswith("/api/pool-online/"):
        key = "pool-online"
    elif path.startswith("/api/ludo-online/"):
        key = "ludo-online"
    elif path.startswith("/api/boardgames/"):
        code = request.view_args.get("game_code") if request.view_args else None
        code = code or request.args.get("game")
        if code in ("chess", "checkers"):
            key = code
    elif path.startswith("/api/games/"):
        key = "draws"
    elif path.startswith("/api/crash/"):
        key = "crash"
    elif path == "/api/arcade/play":
        body = request.get_json(silent=True) or {}
        candidate = str(body.get("gameType") or "")
        if candidate in GAME_CONTROL_LABELS:
            key = candidate
    if key == "crash" and path in ("/api/crash/state", "/api/crash/cashout"):
        return None
    if key and not game_is_enabled(key):
        return jsonify(error="This game is currently unavailable."), 403
    return None


def int_in_range(value, minimum: int, maximum: int):
    try:
        number = int(value)
        if str(value).strip() not in (str(number), f"{number}.0"):
            return None
        return number if minimum <= number <= maximum else None
    except (TypeError, ValueError, OverflowError):
        return None


def request_body() -> dict:
    return request.get_json(silent=True) or {}


GAME_CONTROL_LABELS = {
    "draws": "Prize draws", "crash": "Skyline Crash", "slots": "Lucky Slots",
    "mines": "Mines", "dice": "Lucky Dice", "plinko": "Plinko",
    "roulette": "Roulette", "bingo75": "Bingo 75", "bingo90": "Bingo 90",
    "ludo-online": "Ludo", "pool-online": "8-ball Pool", "chess": "Chess", "checkers": "Checkers",
}


def game_settings_snapshot(connection=None) -> dict:
    connection = connection or get_db()
    values = {row["game_key"]: bool(row["enabled"]) for row in connection.execute(
        "SELECT game_key, enabled FROM game_controls"
    ).fetchall()}
    return {key: values.get(key, True) for key in GAME_CONTROL_LABELS}


def game_is_enabled(game_key: str, connection=None) -> bool:
    connection = connection or get_db()
    row = connection.execute("SELECT enabled FROM game_controls WHERE game_key = ?", (game_key,)).fetchone()
    return row is None or bool(row["enabled"])


def crash_settings_snapshot(connection=None) -> dict:
    connection = connection or get_db()
    row = connection.execute("SELECT edge_bps FROM crash_settings WHERE id = 1").fetchone()
    return {"edgeBps": int(row["edge_bps"] if row else 300)}


def random_code() -> str:
    return secrets.token_hex(5)


def telegram_photo_url(telegram_user: dict) -> str:
    """Keep only an HTTPS profile image from Telegram's verified WebApp user payload."""
    photo_url = str(telegram_user.get("photo_url") or "").strip()
    parsed = urllib.parse.urlparse(photo_url)
    if parsed.scheme != "https" or not parsed.netloc:
        return ""
    return photo_url[:2000]


def ensure_user(connection: DatabaseConnection, telegram_user: dict, referred_by: str = ""):
    telegram_id = str(telegram_user.get("id", ""))
    photo_url = telegram_photo_url(telegram_user)
    user = connection.execute("SELECT * FROM users WHERE telegram_id = ?", (telegram_id,)).fetchone()
    if user is None:
        code = random_code()
        while connection.execute("SELECT 1 FROM users WHERE referral_code = ?", (code,)).fetchone():
            code = random_code()
        referrer = connection.execute("SELECT referral_code FROM users WHERE referral_code = ?", (referred_by,)).fetchone() if referred_by else None
        referral_code = referrer["referral_code"] if referrer else None
        cursor = connection.execute(
            "INSERT INTO users (telegram_id, first_name, username, photo_url, referral_code, referred_by) VALUES (?, ?, ?, ?, ?, ?) RETURNING id",
            (telegram_id, str(telegram_user.get("first_name") or "Player")[:80], telegram_user.get("username") or None, photo_url, code, referral_code),
        )
        user_id = cursor.fetchone()["id"]
        connection.execute("INSERT INTO wallets (user_id, balance) VALUES (?, 0)", (user_id,))
        if DEV_MODE:
            connection.execute(
                "UPDATE users SET phone = ?, payout_method = 'Telebirr', payout_account = ? WHERE id = ?",
                ("+251911234567", "+251911234567", user_id),
            )
            connection.execute("UPDATE wallets SET balance = 2500 WHERE user_id = ?", (user_id,))
            connection.execute(
                "INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, 2500, 'topup', 'Local demo wallet credit')",
                (user_id,),
            )
        user = connection.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    elif (telegram_user.get("first_name") and user["first_name"] != telegram_user["first_name"]) or user["username"] != (telegram_user.get("username") or None) or (photo_url and user["photo_url"] != photo_url):
        connection.execute(
            "UPDATE users SET first_name = ?, username = ?, photo_url = CASE WHEN ? != '' THEN ? ELSE photo_url END WHERE id = ?",
            (str(telegram_user.get("first_name") or user["first_name"])[:80], telegram_user.get("username") or None, photo_url, photo_url, user["id"]),
        )
        user = connection.execute("SELECT * FROM users WHERE id = ?", (user["id"],)).fetchone()
    return user


def verify_init_data(init_data: str):
    if not BOT_TOKEN or not init_data:
        return None
    params = urllib.parse.parse_qsl(init_data, keep_blank_values=True)
    values = dict(params)
    received_hash = values.pop("hash", None)
    if not received_hash:
        return None
    check_string = "\n".join(f"{key}={value}" for key, value in sorted(values.items()))
    secret_key = hmac.new(b"WebAppData", BOT_TOKEN.encode(), hashlib.sha256).digest()
    calculated = hmac.new(secret_key, check_string.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(received_hash, calculated):
        return None
    try:
        auth_date = int(values.get("auth_date", "0"))
        if not auth_date or time.time() - auth_date > 86400:
            return None
        return json.loads(values.get("user", "null"))
    except (ValueError, json.JSONDecodeError):
        return None


def authenticate():
    telegram_user = verify_init_data(request.headers.get("x-telegram-init-data", ""))
    body = request_body()
    referred_by = request.args.get("ref") or body.get("ref") or request.form.get("ref", "")
    if telegram_user and telegram_user.get("id"):
        user = ensure_user(get_db(), telegram_user, referred_by)
        get_db().commit()
        return user, str(telegram_user["id"]) == OWNER_ID
    demo_id = request.headers.get("x-demo-user-id")
    if DEV_MODE and demo_id:
        demo = {
            "id": str(demo_id),
            "first_name": "AB Prize Owner" if str(demo_id) == OWNER_ID else f"Player {str(demo_id)[-3:]}",
            "username": f"demo_{str(demo_id)[-3:]}",
        }
        user = ensure_user(get_db(), demo, referred_by)
        get_db().commit()
        return user, str(demo_id) == OWNER_ID
    return None, False


def auth_required(handler):
    @wraps(handler)
    def wrapped(*args, **kwargs):
        user, is_admin = authenticate()
        if user is None:
            message = "Open this app from Telegram to continue." if BOT_TOKEN else "Telegram login is not configured yet."
            return jsonify(error=message), 401
        g.current_user = user
        g.is_admin = is_admin
        partner = None if is_admin else get_db().execute(
            "SELECT permission FROM partners WHERE user_id = ?", (user["id"],)
        ).fetchone()
        g.partner_permission = partner["permission"] if partner else None
        return handler(*args, **kwargs)

    return wrapped


def admin_required(handler):
    @wraps(handler)
    def wrapped(*args, **kwargs):
        if not getattr(g, "is_admin", False):
            return jsonify(error="Owner access only."), 403
        return handler(*args, **kwargs)

    return wrapped


def partner_permission_required(permission: str):
    def decorator(handler):
        @wraps(handler)
        def wrapped(*args, **kwargs):
            if not getattr(g, "is_admin", False) and getattr(g, "partner_permission", None) != permission:
                return jsonify(error="This action is not available to your account."), 403
            return handler(*args, **kwargs)
        return wrapped
    return decorator


def player_required(handler):
    @wraps(handler)
    def wrapped(*args, **kwargs):
        if getattr(g, "is_admin", False) or getattr(g, "partner_permission", None):
            return jsonify(error="Staff accounts cannot use player features."), 403
        return handler(*args, **kwargs)
    return wrapped


def user_summary(user_id: int) -> dict | None:
    row = get_db().execute(
        """SELECT u.id, u.telegram_id, u.first_name, u.username, u.photo_url, u.phone, u.payout_method, u.payout_account,
        u.referral_code, u.created_at, w.balance,
        ((SELECT COUNT(*) FROM game_entries ge WHERE ge.user_id = u.id) +
         (SELECT COUNT(*) FROM pool_players pp WHERE pp.user_id = u.id) +
         (SELECT COUNT(*) FROM pool_online_players pop WHERE pop.user_id = u.id) +
         (SELECT COUNT(*) FROM board_players bp WHERE bp.user_id = u.id) +
         (SELECT COUNT(*) FROM ludo_online_players lp WHERE lp.user_id = u.id)) AS games_played,
        ((SELECT COUNT(*) FROM games gm WHERE gm.winner_user_id = u.id) +
         (SELECT COUNT(*) FROM pool_players pp WHERE pp.user_id = u.id AND pp.ranking = 1) +
         (SELECT COUNT(*) FROM pool_online_players pop WHERE pop.user_id = u.id AND pop.ranking = 1) +
         (SELECT COUNT(*) FROM board_players bp WHERE bp.user_id = u.id AND bp.ranking = 1) +
         (SELECT COUNT(*) FROM ludo_online_players lp WHERE lp.user_id = u.id AND lp.ranking = 1)) AS wins
        FROM users u JOIN wallets w ON w.user_id = u.id WHERE u.id = ?""",
        (user_id,),
    ).fetchone()
    return dict(row) if row else None


def game_list(user_id: int) -> list[dict]:
    rows = get_db().execute(
        """SELECT gm.*, winner.first_name AS winner_name,
        (SELECT COUNT(*) FROM game_entries e WHERE e.game_id = gm.id) AS player_count,
        EXISTS(SELECT 1 FROM game_entries e WHERE e.game_id = gm.id AND e.user_id = ?) AS joined
        FROM games gm LEFT JOIN users winner ON winner.id = gm.winner_user_id
        ORDER BY CASE gm.status WHEN 'open' THEN 0 WHEN 'ready' THEN 1 ELSE 2 END, gm.id DESC""",
        (user_id,),
    ).fetchall()
    return [dict(row) for row in rows]


def activity(user_id: int) -> list[dict]:
    rows = get_db().execute(
        """SELECT * FROM (
        SELECT id, amount, kind, description, created_at FROM ledger WHERE user_id = ?
        UNION ALL
        SELECT -id AS id, 0 AS amount, 'topup_pending' AS kind,
        'Telebirr top up waiting for owner review' AS description, created_at
        FROM topups WHERE user_id = ? AND status = 'pending'
        ) ORDER BY created_at DESC, id DESC LIMIT 20""",
        (user_id, user_id),
    ).fetchall()
    return [dict(row) for row in rows]


def ensure_arcade_wallet(user_id: int) -> None:
    get_db().execute(
        "INSERT INTO arcade_wallets (user_id, demo_credits) VALUES (?, 1000) ON CONFLICT (user_id) DO NOTHING",
        (user_id,),
    )
    get_db().commit()


def arcade_refill_wait(last_refill_at) -> int:
    try:
        last_refill = datetime.fromisoformat(str(last_refill_at).replace("Z", "+00:00"))
    except (TypeError, ValueError):
        return 0
    if last_refill.tzinfo is None:
        last_refill = last_refill.replace(tzinfo=timezone.utc)
    refill_at = last_refill + timedelta(hours=24)
    return max(0, int((refill_at - datetime.now(timezone.utc)).total_seconds()))


def arcade_snapshot(user_id: int) -> dict:
    connection = get_db()
    wallet = connection.execute(
        "SELECT demo_credits, last_refill_at FROM arcade_wallets WHERE user_id = ?", (user_id,)
    ).fetchone()
    rounds = connection.execute(
        "SELECT id, game_type, stake, payout, multiplier_bps, result_json, created_at FROM arcade_rounds WHERE user_id = ? ORDER BY id DESC LIMIT 20",
        (user_id,),
    ).fetchall()
    balance = int(wallet["demo_credits"])
    refill_wait = arcade_refill_wait(wallet["last_refill_at"])
    return {
        "balance": balance,
        "currency": "DEMO_CREDITS",
        "refillAvailable": balance < 1000 and refill_wait == 0,
        "refillAvailableIn": refill_wait,
        "games": [game for game in ARCADE_GAMES if game_is_enabled(game["id"])],
        "history": [
            {
                "id": row["id"], "gameType": row["game_type"], "stake": row["stake"],
                "payout": row["payout"], "multiplierBps": row["multiplier_bps"],
                "result": json.loads(row["result_json"]), "createdAt": row["created_at"],
            }
            for row in rounds
        ],
    }


def telegram_call(method: str, payload: dict, timeout: int = 15) -> dict:
    if not BOT_TOKEN:
        return {}
    url = f"https://api.telegram.org/bot{BOT_TOKEN}/{method}"
    request_obj = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(request_obj, timeout=timeout) as response:
        return json.loads(response.read().decode("utf-8"))


def notify_owner(message: str) -> None:
    if not BOT_TOKEN or not OWNER_ID.isdigit():
        return
    try:
        telegram_call("sendMessage", {"chat_id": OWNER_ID, "text": message})
    except Exception as error:  # Notification failure must not fail the money request.
        app.logger.warning("Could not notify the owner: %s", error)


@app.get("/api/config")
def api_config():
    connection = get_db()
    crash_settings = crash_settings_snapshot(connection)
    return jsonify(
        devMode=DEV_MODE,
        demoOwnerId=OWNER_ID if DEV_MODE else "",
        botUsername=BOT_USERNAME,
        receiverPhone=os.environ.get("TELEBIRR_RECEIVER_PHONE", ""),
        receiverName=os.environ.get("TELEBIRR_RECEIVER_NAME", "AB Prize"),
        minWithdrawal=int(os.environ.get("MIN_WITHDRAWAL_BIRR", "20")),
        referralMinEntryBirr=REFERRAL_MIN_ENTRY_BIRR,
        referralRewardPercent=REFERRAL_REWARD_PERCENT,
        boardGamesPaidMatches=BOARD_GAMES_PAID_MATCHES,
        boardGamesFeePercent=max(0, min(50, BOARD_GAMES_FEE_PERCENT)),
        boardGamesTurnSeconds=BOARD_GAMES_TURN_SECONDS,
        ludoOnlinePaidMatches=ONLINE_LUDO_PAID_MATCHES,
        ludoOnlineFeePercent=max(0, min(50, ONLINE_LUDO_FEE_PERCENT)),
        ludoOnlineTurnSeconds=ONLINE_LUDO_TURN_SECONDS,
        poolOnlinePaidMatches=POOL_ONLINE_PAID_MATCHES,
        poolOnlineFeePercent=max(0, min(50, POOL_ONLINE_FEE_PERCENT)),
        poolOnlineTurnSeconds=POOL_ONLINE_TURN_SECONDS,
        poolOnlineTimeoutLimit=POOL_ONLINE_TIMEOUT_LIMIT,
        gameSettings=game_settings_snapshot(connection),
        crashEdgeBps=crash_settings["edgeBps"],
        crashEdge=crash_settings["edgeBps"] / 10_000,
    )


@app.get("/api/bootstrap")
@auth_required
def api_bootstrap():
    user_id = g.current_user["id"]
    is_player = not g.is_admin and not g.partner_permission
    return jsonify(
        profile=user_summary(user_id),
        games=game_list(user_id) if is_player and game_is_enabled("draws") else [],
        activity=activity(user_id) if is_player else [],
        gameSettings=game_settings_snapshot(),
        isAdmin=g.is_admin,
        isPartner=bool(g.partner_permission),
        partnerPermission=g.partner_permission,
    )


@app.get("/api/pool-online/bootstrap")
@auth_required
@player_required
def api_pool_online_bootstrap():
    connection = get_db()
    user_id = g.current_user["id"]
    wallet = connection.execute("SELECT balance FROM wallets WHERE user_id = ?", (user_id,)).fetchone()
    locked = connection.execute("SELECT COALESCE(SUM(amount), 0) AS n FROM pool_online_wallet_holds WHERE user_id = ? AND status = 'locked'", (user_id,)).fetchone()["n"]
    return jsonify(
        serverNow=time.time(), balance=int(wallet["balance"]), lockedStake=int(locked),
        paidMatches=POOL_ONLINE_PAID_MATCHES,
        feePercent=max(0, min(50, POOL_ONLINE_FEE_PERCENT)),
        turnSeconds=POOL_ONLINE_TURN_SECONDS, timeoutLimit=POOL_ONLINE_TIMEOUT_LIMIT,
        openRooms=pool_online_service.open_rooms(connection, user_id),
        currentMatch=pool_online_service.current_match(connection, user_id),
        history=pool_online_service.history(connection, user_id),
    )


@app.post("/api/pool-online/matchmaking")
@auth_required
@player_required
def api_pool_online_matchmaking():
    body = request_body()
    entry_birr = int_in_range(body.get("entryBirr", 0), 0, 1_000_000)
    if entry_birr is None:
        return jsonify(error="Choose a valid Pool entry amount."), 400
    try:
        match = pool_online_service.matchmaking(
            get_db(), g.current_user, entry_birr, POOL_ONLINE_TURN_SECONDS,
            max(0, min(50, POOL_ONLINE_FEE_PERCENT)), POOL_ONLINE_PAID_MATCHES,
        )
        return jsonify(match=match)
    except pool_online_service.PoolOnlineError as error:
        return jsonify(error=str(error)), 400


@app.post("/api/pool-online/rooms")
@auth_required
@player_required
def api_pool_online_create_room():
    body = request_body()
    entry_birr = int_in_range(body.get("entryBirr", 0), 0, 1_000_000)
    if entry_birr is None:
        return jsonify(error="Choose a valid Pool entry amount."), 400
    try:
        match = pool_online_service.create_room(
            get_db(), g.current_user, entry_birr, POOL_ONLINE_TURN_SECONDS,
            max(0, min(50, POOL_ONLINE_FEE_PERCENT)), POOL_ONLINE_PAID_MATCHES,
        )
        return jsonify(match=match)
    except pool_online_service.PoolOnlineError as error:
        return jsonify(error=str(error)), 400


@app.post("/api/pool-online/matches/<match_id>/join")
@auth_required
@player_required
def api_pool_online_join_room(match_id: str):
    try:
        match = pool_online_service.join_room(
            get_db(), g.current_user, match_id, POOL_ONLINE_TURN_SECONDS,
            max(0, min(50, POOL_ONLINE_FEE_PERCENT)), POOL_ONLINE_PAID_MATCHES,
        )
        return jsonify(match=match)
    except pool_online_service.PoolOnlineError as error:
        return jsonify(error=str(error)), 400


@app.get("/api/pool-online/matches/<match_id>")
@auth_required
@player_required
def api_pool_online_get_match(match_id: str):
    try:
        return jsonify(match=pool_online_service.get_match(get_db(), match_id, g.current_user["id"]))
    except pool_online_service.PoolOnlineError as error:
        return jsonify(error=str(error)), 404


@app.post("/api/pool-online/matches/<match_id>/leave")
@auth_required
@player_required
def api_pool_online_leave_room(match_id: str):
    try:
        pool_online_service.leave_waiting_room(get_db(), g.current_user["id"], match_id)
        return jsonify(ok=True)
    except pool_online_service.PoolOnlineError as error:
        return jsonify(error=str(error)), 400


@sock.route("/api/pool-online/ws")
def api_pool_online_websocket(ws):
    origin = request.headers.get("Origin", "")
    if not DEV_MODE and origin:
        origin_host = urllib.parse.urlsplit(origin).hostname
        if origin_host and origin_host != request.host.split(":", 1)[0]:
            ws.close(reason="Origin is not allowed.")
            return
    client = RealtimeClient(ws)
    room_id = None
    user_id = None
    try:
        raw = ws.receive(timeout=10)
        auth = json.loads(raw) if raw else {}
        if auth.get("type") != "auth":
            client.send({"type": "error", "error": "Authenticate this Telegram session first."})
            ws.close(reason="Authentication required.")
            return
        telegram_user = verify_init_data(str(auth.get("initData") or ""))
        connection = connect_db()
        try:
            if telegram_user and telegram_user.get("id"):
                user = ensure_user(connection, telegram_user)
                connection.commit()
                user_id = int(user["id"])
                staff = str(telegram_user["id"]) == OWNER_ID or connection.execute("SELECT 1 FROM partners WHERE user_id = ?", (user_id,)).fetchone()
                if staff:
                    client.send({"type": "error", "error": "Online Pool is available to player accounts only."})
                    ws.close(reason="Player account required.")
                    return
            elif DEV_MODE and auth.get("demoUserId"):
                demo_id = str(auth["demoUserId"])
                user = ensure_user(connection, {"id": demo_id, "first_name": f"Player {demo_id[-3:]}", "username": f"demo_{demo_id[-3:]}"})
                connection.commit()
                user_id = int(user["id"])
                if demo_id == OWNER_ID or connection.execute("SELECT 1 FROM partners WHERE user_id = ?", (user_id,)).fetchone():
                    client.send({"type": "error", "error": "Online Pool is available to player accounts only."})
                    ws.close(reason="Player account required.")
                    return
            else:
                client.send({"type": "error", "error": "Open Pool from your verified Telegram account."})
                ws.close(reason="Invalid Telegram login.")
                return
        finally:
            connection.close()
        client.send({"type": "authenticated"})
        while True:
            raw = ws.receive(timeout=10)
            if not raw:
                continue
            try:
                message = json.loads(raw)
            except (TypeError, json.JSONDecodeError):
                client.send({"type": "error", "error": "That Pool message is not valid JSON."})
                continue
            if message.get("type") == "subscribe":
                requested = str(message.get("matchId") or "")[:80]
                connection = connect_db()
                try:
                    match = pool_online_service.get_match(connection, requested, user_id)
                except pool_online_service.PoolOnlineError as error:
                    client.send({"type": "error", "error": str(error)})
                    continue
                finally:
                    connection.close()
                if room_id:
                    realtime_hub.leave(f"pool-online:{room_id}", client)
                room_id = requested
                realtime_hub.join(f"pool-online:{room_id}", client)
                client.send({"type": "state", "match": match})
            elif message.get("type") == "shot_start" and room_id:
                connection = connect_db()
                try:
                    pool_online_service.announce_shot_start(
                        connection, room_id, user_id, message.get("shot") or {}, message.get("turn"),
                    )
                except (pool_online_service.PoolOnlineError, ValueError) as error:
                    client.send({"type": "error", "error": str(error)})
                finally:
                    connection.close()
            elif message.get("type") == "shot" and room_id:
                connection = connect_db()
                try:
                    pool_online_service.submit_shot(connection, room_id, user_id, message.get("shot") or {}, POOL_ONLINE_TURN_SECONDS)
                except (pool_online_service.PoolOnlineError, ValueError) as error:
                    client.send({"type": "error", "error": str(error)})
                finally:
                    connection.close()
            elif message.get("type") == "resign" and room_id:
                connection = connect_db()
                try:
                    pool_online_service.resign(connection, room_id, user_id)
                except (pool_online_service.PoolOnlineError, ValueError) as error:
                    client.send({"type": "error", "error": str(error)})
                finally:
                    connection.close()
            elif message.get("type") == "timeout" and room_id:
                pool_online_service.expire_due_turns(connect_db, POOL_ONLINE_TURN_SECONDS, POOL_ONLINE_TIMEOUT_LIMIT, room_id)
                connection = connect_db()
                try:
                    client.send({"type": "state", "match": pool_online_service.get_match(connection, room_id, user_id)})
                except pool_online_service.PoolOnlineError as error:
                    client.send({"type": "error", "error": str(error)})
                finally:
                    connection.close()
            elif message.get("type") == "unsubscribe":
                if room_id:
                    realtime_hub.leave(f"pool-online:{room_id}", client)
                    room_id = None
            else:
                client.send({"type": "error", "error": "Join a Pool room before sending a shot."})
    except Exception as error:
        app.logger.debug("Pool WebSocket closed: %s", error)
    finally:
        if room_id:
            realtime_hub.leave(f"pool-online:{room_id}", client)


@app.get("/api/boardgames/bootstrap")
@auth_required
@player_required
def api_boardgames_bootstrap():
    game_code = str(request.args.get("game") or "").strip().lower()
    if game_code not in boardgame_service.GAMES:
        return jsonify(error="Choose Chess or Checkers."), 400
    connection = get_db()
    user_id = g.current_user["id"]
    wallet = connection.execute("SELECT balance FROM wallets WHERE user_id = ?", (user_id,)).fetchone()
    locked = connection.execute("SELECT COALESCE(SUM(amount), 0) AS n FROM board_wallet_holds WHERE user_id = ? AND status = 'locked'", (user_id,)).fetchone()["n"]
    return jsonify(
        serverNow=time.time(), balance=int(wallet["balance"]), lockedStake=int(locked),
        paidMatches=BOARD_GAMES_PAID_MATCHES,
        feePercent=max(0, min(50, BOARD_GAMES_FEE_PERCENT)),
        turnSeconds=BOARD_GAMES_TURN_SECONDS,
        openRooms=boardgame_service.open_rooms(connection, user_id, game_code),
        currentMatch=boardgame_service.current_match(connection, user_id, game_code),
        history=boardgame_service.history(connection, user_id, game_code),
    )


@app.post("/api/boardgames/<game_code>/matchmaking")
@auth_required
@player_required
def api_boardgames_matchmaking(game_code: str):
    body = request_body()
    entry_birr = int_in_range(body.get("entryBirr", 0), 0, 1_000_000)
    if entry_birr is None:
        return jsonify(error="Choose a valid entry amount."), 400
    try:
        match = boardgame_service.matchmaking(
            get_db(), g.current_user, game_code, entry_birr, BOARD_GAMES_TURN_SECONDS,
            max(0, min(50, BOARD_GAMES_FEE_PERCENT)), BOARD_GAMES_PAID_MATCHES,
        )
        return jsonify(match=match)
    except boardgame_service.BoardGameError as error:
        return jsonify(error=str(error)), 400


@app.post("/api/boardgames/<game_code>/rooms")
@auth_required
@player_required
def api_boardgames_create_room(game_code: str):
    body = request_body()
    entry_birr = int_in_range(body.get("entryBirr", 0), 0, 1_000_000)
    if entry_birr is None:
        return jsonify(error="Choose a valid entry amount."), 400
    try:
        match = boardgame_service.create_room(
            get_db(), g.current_user, game_code, entry_birr, BOARD_GAMES_TURN_SECONDS,
            max(0, min(50, BOARD_GAMES_FEE_PERCENT)), BOARD_GAMES_PAID_MATCHES,
        )
        return jsonify(match=match)
    except boardgame_service.BoardGameError as error:
        return jsonify(error=str(error)), 400


@app.post("/api/boardgames/<game_code>/matches/<match_id>/join")
@auth_required
@player_required
def api_boardgames_join_room(game_code: str, match_id: str):
    try:
        match = boardgame_service.join_room(
            get_db(), g.current_user, match_id, game_code, BOARD_GAMES_TURN_SECONDS,
            max(0, min(50, BOARD_GAMES_FEE_PERCENT)), BOARD_GAMES_PAID_MATCHES,
        )
        return jsonify(match=match)
    except boardgame_service.BoardGameError as error:
        return jsonify(error=str(error)), 400


@app.get("/api/boardgames/matches/<match_id>")
@auth_required
@player_required
def api_boardgames_get_match(match_id: str):
    try:
        return jsonify(match=boardgame_service.get_match(get_db(), match_id, g.current_user["id"]))
    except boardgame_service.BoardGameError as error:
        return jsonify(error=str(error)), 404


@app.post("/api/boardgames/matches/<match_id>/leave")
@auth_required
@player_required
def api_boardgames_leave_room(match_id: str):
    try:
        boardgame_service.leave_waiting_room(get_db(), g.current_user["id"], match_id)
        return jsonify(ok=True)
    except boardgame_service.BoardGameError as error:
        return jsonify(error=str(error)), 400


@sock.route("/api/boardgames/ws")
def api_boardgames_websocket(ws):
    origin = request.headers.get("Origin", "")
    if not DEV_MODE and origin:
        origin_host = urllib.parse.urlsplit(origin).hostname
        if origin_host and origin_host != request.host.split(":", 1)[0]:
            ws.close(reason="Origin is not allowed.")
            return
    client = RealtimeClient(ws)
    room_id = None
    user_id = None
    try:
        raw = ws.receive(timeout=10)
        auth = json.loads(raw) if raw else {}
        if auth.get("type") != "auth":
            client.send({"type": "error", "error": "Authenticate this Telegram session first."})
            ws.close(reason="Authentication required.")
            return
        telegram_user = verify_init_data(str(auth.get("initData") or ""))
        connection = connect_db()
        try:
            if telegram_user and telegram_user.get("id"):
                user = ensure_user(connection, telegram_user)
                connection.commit()
                user_id = int(user["id"])
                staff = str(telegram_user["id"]) == OWNER_ID or connection.execute("SELECT 1 FROM partners WHERE user_id = ?", (user_id,)).fetchone()
                if staff:
                    client.send({"type": "error", "error": "Online board games are available to player accounts only."})
                    ws.close(reason="Player account required.")
                    return
            elif DEV_MODE and auth.get("demoUserId"):
                demo_id = str(auth["demoUserId"])
                demo = {"id": demo_id, "first_name": f"Player {demo_id[-3:]}", "username": f"demo_{demo_id[-3:]}"}
                user = ensure_user(connection, demo)
                connection.commit()
                user_id = int(user["id"])
                if demo_id == OWNER_ID or connection.execute("SELECT 1 FROM partners WHERE user_id = ?", (user_id,)).fetchone():
                    client.send({"type": "error", "error": "Online board games are available to player accounts only."})
                    ws.close(reason="Player account required.")
                    return
            else:
                client.send({"type": "error", "error": "Open Chess or Checkers from your verified Telegram account."})
                ws.close(reason="Invalid Telegram login.")
                return
        finally:
            connection.close()
        client.send({"type": "authenticated"})
        while True:
            raw = ws.receive(timeout=10)
            if not raw:
                continue
            try:
                message = json.loads(raw)
            except (TypeError, json.JSONDecodeError):
                client.send({"type": "error", "error": "That game message is not valid JSON."})
                continue
            if message.get("type") == "subscribe":
                requested = str(message.get("matchId") or "")[:80]
                connection = connect_db()
                try:
                    match = boardgame_service.get_match(connection, requested, user_id)
                except boardgame_service.BoardGameError as error:
                    client.send({"type": "error", "error": str(error)})
                    continue
                finally:
                    connection.close()
                if room_id:
                    realtime_hub.leave(f"board:{room_id}", client)
                room_id = requested
                realtime_hub.join(f"board:{room_id}", client)
                client.send({"type": "state", "match": match})
            elif message.get("type") == "move" and room_id:
                connection = connect_db()
                try:
                    boardgame_service.submit_move(connection, room_id, user_id, message.get("action") or {}, BOARD_GAMES_TURN_SECONDS)
                except (boardgame_service.BoardGameError, ValueError) as error:
                    client.send({"type": "error", "error": str(error)})
                finally:
                    connection.close()
            elif message.get("type") == "resign" and room_id:
                connection = connect_db()
                try:
                    boardgame_service.resign(connection, room_id, user_id)
                except (boardgame_service.BoardGameError, ValueError) as error:
                    client.send({"type": "error", "error": str(error)})
                finally:
                    connection.close()
            elif message.get("type") == "timeout" and room_id:
                boardgame_service.expire_due_turns(connect_db, BOARD_GAMES_TURN_SECONDS, room_id)
                connection = connect_db()
                try:
                    client.send({"type": "state", "match": boardgame_service.get_match(connection, room_id, user_id)})
                except boardgame_service.BoardGameError as error:
                    client.send({"type": "error", "error": str(error)})
                finally:
                    connection.close()
            elif message.get("type") == "unsubscribe":
                if room_id:
                    realtime_hub.leave(f"board:{room_id}", client)
                    room_id = None
            else:
                client.send({"type": "error", "error": "Join a game room before sending a move."})
    except Exception as error:
        app.logger.debug("Board game WebSocket closed: %s", error)
    finally:
        if room_id:
            realtime_hub.leave(f"board:{room_id}", client)


@app.get("/api/ludo-online/bootstrap")
@auth_required
@player_required
def api_ludo_online_bootstrap():
    connection = get_db()
    user_id = g.current_user["id"]
    wallet = connection.execute("SELECT balance FROM wallets WHERE user_id = ?", (user_id,)).fetchone()
    locked = connection.execute("SELECT COALESCE(SUM(amount), 0) AS n FROM ludo_online_wallet_holds WHERE user_id = ? AND status = 'locked'", (user_id,)).fetchone()["n"]
    return jsonify(
        serverNow=time.time(), balance=int(wallet["balance"]), lockedStake=int(locked),
        paidMatches=ONLINE_LUDO_PAID_MATCHES,
        feePercent=max(0, min(50, ONLINE_LUDO_FEE_PERCENT)),
        turnSeconds=ONLINE_LUDO_TURN_SECONDS,
        openRooms=ludo_online_service.open_rooms(connection, user_id),
        currentMatch=ludo_online_service.current_match(connection, user_id),
        history=ludo_online_service.history(connection, user_id),
    )


@app.post("/api/ludo-online/matchmaking")
@auth_required
@player_required
def api_ludo_online_matchmaking():
    body = request_body()
    entry_birr = int_in_range(body.get("entryBirr", 0), 0, 1_000_000)
    seat_count = int_in_range(body.get("seatCount", 2), 2, 4)
    finish_target = int_in_range(body.get("finishTarget", 2), 1, 4)
    if entry_birr is None or seat_count not in (2, 4) or finish_target not in (1, 2, 4):
        return jsonify(error="Choose a valid entry, two or four players, and a finish target of 1, 2, or 4."), 400
    try:
        match = ludo_online_service.matchmaking(
            get_db(), g.current_user, entry_birr, seat_count, finish_target,
            ONLINE_LUDO_TURN_SECONDS, max(0, min(50, ONLINE_LUDO_FEE_PERCENT)), ONLINE_LUDO_PAID_MATCHES,
        )
        return jsonify(match=match)
    except ludo_online_service.LudoOnlineError as error:
        return jsonify(error=str(error)), 400


@app.post("/api/ludo-online/rooms")
@auth_required
@player_required
def api_ludo_online_create_room():
    body = request_body()
    entry_birr = int_in_range(body.get("entryBirr", 0), 0, 1_000_000)
    seat_count = int_in_range(body.get("seatCount", 2), 2, 4)
    finish_target = int_in_range(body.get("finishTarget", 2), 1, 4)
    if entry_birr is None or seat_count not in (2, 4) or finish_target not in (1, 2, 4):
        return jsonify(error="Choose a valid entry, two or four players, and a finish target of 1, 2, or 4."), 400
    try:
        match = ludo_online_service.create_room(
            get_db(), g.current_user, entry_birr, seat_count, finish_target,
            ONLINE_LUDO_TURN_SECONDS, max(0, min(50, ONLINE_LUDO_FEE_PERCENT)), ONLINE_LUDO_PAID_MATCHES,
        )
        return jsonify(match=match)
    except ludo_online_service.LudoOnlineError as error:
        return jsonify(error=str(error)), 400


@app.post("/api/ludo-online/rooms/<match_id>/join")
@auth_required
@player_required
def api_ludo_online_join_room(match_id: str):
    try:
        match = ludo_online_service.join_room(get_db(), g.current_user, match_id, ONLINE_LUDO_TURN_SECONDS)
        return jsonify(match=match)
    except ludo_online_service.LudoOnlineError as error:
        return jsonify(error=str(error)), 400


@app.get("/api/ludo-online/matches/<match_id>")
@auth_required
@player_required
def api_ludo_online_get_match(match_id: str):
    try:
        return jsonify(match=ludo_online_service.get_match(get_db(), match_id, g.current_user["id"]))
    except ludo_online_service.LudoOnlineError as error:
        return jsonify(error=str(error)), 404


@app.post("/api/ludo-online/matches/<match_id>/leave")
@auth_required
@player_required
def api_ludo_online_leave(match_id: str):
    try:
        ludo_online_service.leave(get_db(), match_id, g.current_user["id"], ONLINE_LUDO_TURN_SECONDS)
        return jsonify(ok=True)
    except ludo_online_service.LudoOnlineError as error:
        return jsonify(error=str(error)), 400


@sock.route("/api/ludo-online/ws")
def api_ludo_online_websocket(ws):
    origin = request.headers.get("Origin", "")
    if not DEV_MODE and origin:
        origin_host = urllib.parse.urlsplit(origin).hostname
        if origin_host and origin_host != request.host.split(":", 1)[0]:
            ws.close(reason="Origin is not allowed.")
            return
    client = RealtimeClient(ws)
    room_id = None
    user_id = None
    try:
        raw = ws.receive(timeout=10)
        auth = json.loads(raw) if raw else {}
        if auth.get("type") != "auth":
            client.send({"type": "error", "error": "Authenticate this Telegram session first."})
            ws.close(reason="Authentication required.")
            return
        telegram_user = verify_init_data(str(auth.get("initData") or ""))
        connection = connect_db()
        try:
            if telegram_user and telegram_user.get("id"):
                user = ensure_user(connection, telegram_user)
                connection.commit()
                user_id = int(user["id"])
                staff = str(telegram_user["id"]) == OWNER_ID or connection.execute("SELECT 1 FROM partners WHERE user_id = ?", (user_id,)).fetchone()
                if staff:
                    client.send({"type": "error", "error": "Online Ludo is available to player accounts only."})
                    ws.close(reason="Player account required.")
                    return
            elif DEV_MODE and auth.get("demoUserId"):
                demo_id = str(auth["demoUserId"])
                user = ensure_user(connection, {"id": demo_id, "first_name": f"Player {demo_id[-3:]}", "username": f"demo_{demo_id[-3:]}"})
                connection.commit()
                user_id = int(user["id"])
                if demo_id == OWNER_ID or connection.execute("SELECT 1 FROM partners WHERE user_id = ?", (user_id,)).fetchone():
                    client.send({"type": "error", "error": "Online Ludo is available to player accounts only."})
                    ws.close(reason="Player account required.")
                    return
            else:
                client.send({"type": "error", "error": "Open Ludo from your verified Telegram account."})
                ws.close(reason="Invalid Telegram login.")
                return
        finally:
            connection.close()
        client.send({"type": "authenticated"})
        while True:
            raw = ws.receive(timeout=10)
            if not raw:
                continue
            try:
                message = json.loads(raw)
            except (TypeError, json.JSONDecodeError):
                client.send({"type": "error", "error": "That Ludo message is invalid."})
                continue
            kind = message.get("type")
            if kind == "subscribe":
                requested = str(message.get("matchId") or "")[:80]
                connection = connect_db()
                try:
                    match = ludo_online_service.get_match(connection, requested, user_id)
                except ludo_online_service.LudoOnlineError as error:
                    client.send({"type": "error", "error": str(error)})
                    continue
                finally:
                    connection.close()
                if room_id:
                    realtime_hub.leave(f"ludo-online:{room_id}", client)
                room_id = requested
                realtime_hub.join(f"ludo-online:{room_id}", client)
                client.send({"type": "state", "match": match})
            elif kind in ("roll", "move", "resign") and room_id:
                connection = connect_db()
                try:
                    if kind == "roll":
                        ludo_online_service.roll(connection, room_id, user_id)
                    elif kind == "move":
                        ludo_online_service.move(connection, room_id, user_id, message.get("token"), ONLINE_LUDO_TURN_SECONDS)
                    else:
                        ludo_online_service.leave(connection, room_id, user_id, ONLINE_LUDO_TURN_SECONDS)
                except (ludo_online_service.LudoOnlineError, ValueError) as error:
                    client.send({"type": "error", "error": str(error)})
                finally:
                    connection.close()
            elif kind == "unsubscribe":
                if room_id:
                    realtime_hub.leave(f"ludo-online:{room_id}", client)
                    room_id = None
            else:
                client.send({"type": "error", "error": "Join a Ludo room before sending a game action."})
    except Exception as error:
        app.logger.debug("Online Ludo WebSocket closed: %s", error)
    finally:
        if room_id:
            realtime_hub.leave(f"ludo-online:{room_id}", client)


def _run_boardgame_turn_timeouts():
    while True:
        time.sleep(1)
        try:
            boardgame_service.expire_due_turns(connect_db, BOARD_GAMES_TURN_SECONDS)
        except Exception:
            app.logger.exception("Could not process expired Chess/Checkers turns")


def _run_ludo_online_turn_timeouts():
    while True:
        time.sleep(1)
        try:
            ludo_online_service.expire_due_turns(connect_db, ONLINE_LUDO_TURN_SECONDS)
        except Exception:
            app.logger.exception("Could not process expired online Ludo turns")


def _run_pool_online_turn_timeouts():
    while True:
        time.sleep(1)
        try:
            pool_online_service.expire_due_turns(connect_db, POOL_ONLINE_TURN_SECONDS, POOL_ONLINE_TIMEOUT_LIMIT)
        except Exception:
            app.logger.exception("Could not process expired online Pool turns")


@app.post("/api/games/<int:game_id>/join")
@auth_required
@player_required
def api_join_game(game_id: int):
    if not 1 <= game_id <= 2_000_000_000:
        return jsonify(error="Invalid game."), 400
    user_id = g.current_user["id"]
    try:
        with transaction() as connection:
            game = connection.execute("SELECT * FROM games WHERE id = ? FOR UPDATE", (game_id,)).fetchone()
            if not game or game["status"] != "open":
                raise ValueError("This draw is already closed.")
            if connection.execute("SELECT 1 FROM game_entries WHERE game_id = ? AND user_id = ?", (game_id, user_id)).fetchone():
                raise ValueError("You already have a spot in this draw.")
            count = connection.execute("SELECT COUNT(*) AS n FROM game_entries WHERE game_id = ?", (game_id,)).fetchone()["n"]
            if count >= game["max_players"]:
                raise ValueError("This draw is full.")
            wallet = connection.execute("SELECT balance FROM wallets WHERE user_id = ? FOR UPDATE", (user_id,)).fetchone()
            if wallet["balance"] < game["entry_birr"]:
                raise ValueError("Your wallet balance is too low. Top up to join.")
            connection.execute("UPDATE wallets SET balance = balance - ? WHERE user_id = ?", (game["entry_birr"], user_id))
            connection.execute(
                "INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, ?, 'entry', ?)",
                (user_id, -game["entry_birr"], f"{game['title']} entry"),
            )
            connection.execute("INSERT INTO game_entries (game_id, user_id) VALUES (?, ?)", (game_id, user_id))

            if game["entry_birr"] >= REFERRAL_MIN_ENTRY_BIRR:
                invitee = connection.execute("SELECT referred_by, first_name FROM users WHERE id = ?", (user_id,)).fetchone()
                inviter = connection.execute("SELECT id FROM users WHERE referral_code = ?", (invitee["referred_by"],)).fetchone() if invitee["referred_by"] else None
                rewarded = connection.execute("SELECT 1 FROM referral_rewards WHERE invited_user_id = ?", (user_id,)).fetchone()
                if inviter and inviter["id"] != user_id and not rewarded:
                    reward = game["entry_birr"] * REFERRAL_REWARD_PERCENT // 100
                    connection.execute(
                        "INSERT INTO referral_rewards (inviter_user_id, invited_user_id, game_id, qualifying_entry_birr, reward_birr) VALUES (?, ?, ?, ?, ?)",
                        (inviter["id"], user_id, game_id, game["entry_birr"], reward),
                    )
                    connection.execute("UPDATE wallets SET balance = balance + ? WHERE user_id = ?", (reward, inviter["id"]))
                    connection.execute(
                        "INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, ?, 'referral_reward', ?)",
                        (inviter["id"], reward, f"Referral reward: {invitee['first_name']} joined {game['title']}"),
                    )
                    connection.execute("UPDATE treasury SET balance = balance - ? WHERE id = 1", (reward,))
                    connection.execute(
                        "INSERT INTO treasury_ledger (game_id, amount, description) VALUES (?, ?, ?)",
                        (game_id, -reward, f"Referral reward to {invitee['first_name']}"),
                    )

            new_count = count + 1
            draw_ready = new_count == game["max_players"]
            if draw_ready:
                connection.execute("UPDATE games SET status = 'ready' WHERE id = ?", (game_id,))
        return jsonify(ok=True, drawReady=draw_ready, profile=user_summary(user_id), games=game_list(user_id), activity=activity(user_id))
    except ValueError as error:
        return jsonify(error=str(error)), 400


@app.post("/api/admin/games/<int:game_id>/draw")
@auth_required
@admin_required
def api_admin_draw_game(game_id: int):
    if not 1 <= game_id <= 2_000_000_000:
        return jsonify(error="Invalid draw."), 400
    try:
        with transaction() as connection:
            game = connection.execute("SELECT * FROM games WHERE id = ? FOR UPDATE", (game_id,)).fetchone()
            if not game or game["status"] != "ready":
                raise ValueError("This draw is not full and waiting for an owner spin.")
            entries = connection.execute(
                "SELECT e.user_id, COALESCE(NULLIF(u.first_name, ''), u.username) AS display_name "
                "FROM game_entries e JOIN users u ON u.id = e.user_id WHERE e.game_id = ? ORDER BY e.id",
                (game_id,),
            ).fetchall()
            if len(entries) != int(game["max_players"]):
                raise ValueError("The draw must be full before the owner can spin.")
            winner_index = secrets.randbelow(len(entries))
            winner_id = int(entries[winner_index]["user_id"])
            prize = int(game["entry_birr"]) * int(game["max_players"]) * (100 - int(game["fee_percent"])) // 100
            service_fee = int(game["entry_birr"]) * int(game["max_players"]) - prize
            connection.execute(
                "UPDATE games SET status = 'completed', winner_user_id = ?, prize_birr = ?, completed_at = CURRENT_TIMESTAMP WHERE id = ?",
                (winner_id, prize, game_id),
            )
            connection.execute("UPDATE wallets SET balance = balance + ? WHERE user_id = ?", (prize, winner_id))
            connection.execute(
                "INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, ?, 'prize', ?)",
                (winner_id, prize, f"Won {game['title']}"),
            )
            if service_fee:
                connection.execute("UPDATE treasury SET balance = balance + ? WHERE id = 1", (service_fee,))
                connection.execute(
                    "INSERT INTO treasury_ledger (game_id, amount, description) VALUES (?, ?, ?)",
                    (game_id, service_fee, f"{game['title']} pool fee"),
                )
            next_round = connection.execute(
                "INSERT INTO games (title, description, entry_birr, max_players, fee_percent) VALUES (?, ?, ?, ?, ?) RETURNING id",
                (game["title"], game["description"], game["entry_birr"], game["max_players"], game["fee_percent"]),
            ).fetchone()
            winner = connection.execute("SELECT first_name FROM users WHERE id = ?", (winner_id,)).fetchone()
        return jsonify(
            ok=True, winnerName=winner["first_name"], prizeBirr=prize, serviceFeeBirr=service_fee,
            nextGameId=int(next_round["id"]), winnerIndex=winner_index,
            participants=[{"userId": int(row["user_id"]), "name": row["display_name"]} for row in entries],
        )
    except ValueError as error:
        return jsonify(error=str(error)), 400


@app.post("/api/topups")
@auth_required
@player_required
def api_topups():
    user = g.current_user
    if not user["phone"]:
        return jsonify(error="Connect your Telegram contact with the bot before requesting a top up."), 400
    amount = int_in_range(request.form.get("amount"), 10, 1_000_000)
    if not amount:
        return jsonify(error="Enter an amount from 10 to 1,000,000 birr."), 400
    reference = str(request.form.get("reference", "")).strip()
    if not reference:
        return jsonify(error="Enter the Telebirr transaction reference."), 400
    if len(reference) > 100:
        return jsonify(error="Transaction references must be 100 characters or fewer."), 400
    duplicate = get_db().execute(
        "SELECT 1 FROM topups WHERE lower(trim(reference)) = lower(trim(?)) LIMIT 1",
        (reference,),
    ).fetchone()
    if duplicate:
        return jsonify(error="This transaction reference has already been submitted."), 409
    proof = request.files.get("proof")
    if not proof:
        return jsonify(error="Add a clear Telebirr payment screenshot (JPG, PNG or WEBP, up to 5 MB)."), 400
    allowed_types = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}
    extension = allowed_types.get(proof.mimetype)
    if not extension:
        return jsonify(error="Add a clear Telebirr payment screenshot (JPG, PNG or WEBP, up to 5 MB)."), 400
    proof.stream.seek(0, os.SEEK_END)
    proof_size = proof.stream.tell()
    proof.stream.seek(0)
    if proof_size > 5 * 1024 * 1024:
        return jsonify(error="Add a clear Telebirr payment screenshot (JPG, PNG or WEBP, up to 5 MB)."), 400
    filename = f"{uuid.uuid4()}{extension}"
    proof_data = proof.read()
    storage = object_storage_client()
    object_key = f"payment-proofs/{filename}" if storage else filename
    if storage:
        try:
            storage.put_object(
                Bucket=STORAGE_BUCKET,
                Key=object_key,
                Body=proof_data,
                ContentType=proof.mimetype,
            )
        except Exception:
            app.logger.exception("Unable to store payment proof in Neon Object Storage")
            return jsonify(error="Payment proof storage is temporarily unavailable. Please try again."), 503
        proof_data = None
    try:
        with transaction() as connection:
            cursor = connection.execute(
                "INSERT INTO topups (user_id, amount, proof_filename, proof_data, reference) VALUES (?, ?, ?, ?, ?) RETURNING id",
                (user["id"], amount, object_key, proof_data, reference),
            )
            topup_id = cursor.fetchone()["id"]
    except Exception as error:
        if storage:
            try:
                storage.delete_object(Bucket=STORAGE_BUCKET, Key=object_key)
            except Exception:
                app.logger.exception("Unable to remove an orphaned payment proof object")
        if is_duplicate_reference_error(error):
            return jsonify(error="This transaction reference has already been submitted."), 409
        raise
    notify_owner(
        f"AB Prize: top up request #{topup_id}\nPlayer: {user['first_name']} ({user['telegram_id']})\n"
        f"Amount: Br {amount}\nOpen Owner Studio to review the payment proof."
    )
    return jsonify(ok=True, id=topup_id)


@app.post("/api/withdrawals")
@auth_required
@player_required
def api_withdrawals():
    user = user_summary(g.current_user["id"])
    minimum = int(os.environ.get("MIN_WITHDRAWAL_BIRR", "20"))
    amount = int_in_range(request_body().get("amount"), minimum, 1_000_000)
    if not amount:
        return jsonify(error=f"Minimum withdrawal is {minimum} birr."), 400
    if not user["phone"]:
        return jsonify(error="Connect your Telegram contact with the bot before withdrawing."), 400
    if not user["payout_method"] or not user["payout_account"]:
        return jsonify(error="Add a payout method in Settings first."), 400
    try:
        with transaction() as connection:
            wallet = connection.execute("SELECT balance FROM wallets WHERE user_id = ? FOR UPDATE", (user["id"],)).fetchone()
            if wallet["balance"] < amount:
                raise ValueError("Your available wallet balance is too low.")
            connection.execute("UPDATE wallets SET balance = balance - ? WHERE user_id = ?", (amount, user["id"]))
            connection.execute(
                "INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, ?, 'withdrawal_pending', 'Withdrawal request submitted')",
                (-amount, user["id"]),
            )
            cursor = connection.execute(
                "INSERT INTO withdrawals (user_id, amount, method, account) VALUES (?, ?, ?, ?) RETURNING id",
                (user["id"], amount, user["payout_method"], user["payout_account"]),
            )
            withdrawal_id = cursor.fetchone()["id"]
        notify_owner(
            f"AB Prize: withdrawal request #{withdrawal_id}\nPlayer: {user['first_name']} ({user['telegram_id']})\n"
            f"Amount: Br {amount}\nSend to: {user['payout_method']} {user['payout_account']}\nReview in Owner Studio within 5 hours."
        )
        return jsonify(ok=True, profile=user_summary(user["id"]), activity=activity(user["id"]))
    except ValueError as error:
        return jsonify(error=str(error)), 400


@app.post("/api/settings/payment-method")
@auth_required
@player_required
def api_payment_method():
    body = request_body()
    method = str(body.get("method") or "Telebirr")
    account = "".join(str(body.get("account") or "").strip().split())
    if method != "Telebirr":
        return jsonify(error="Choose Telebirr."), 400
    import re

    if not re.fullmatch(r"\+?[0-9]{9,15}", account):
        return jsonify(error="Enter a valid Telebirr mobile number."), 400
    get_db().execute("UPDATE users SET payout_method = ?, payout_account = ? WHERE id = ?", (method, account, g.current_user["id"]))
    get_db().commit()
    return jsonify(ok=True, profile=user_summary(g.current_user["id"]))


@app.get("/api/referral")
@auth_required
@player_required
def api_referral():
    user = g.current_user
    code = user["referral_code"]
    url = f"https://t.me/{BOT_USERNAME}?startapp=ref_{code}" if BOT_USERNAME else ""
    connection = get_db()
    referrals = connection.execute("SELECT COUNT(*) AS n FROM users WHERE referred_by = ?", (code,)).fetchone()["n"]
    qualified = connection.execute("SELECT COUNT(*) AS n FROM referral_rewards WHERE inviter_user_id = ?", (user["id"],)).fetchone()["n"]
    rewarded_birr = connection.execute("SELECT COALESCE(SUM(reward_birr), 0) AS n FROM referral_rewards WHERE inviter_user_id = ?", (user["id"],)).fetchone()["n"]
    return jsonify(code=code, url=url, referrals=referrals, qualified=qualified, rewardedBirr=rewarded_birr,
                   minEntryBirr=REFERRAL_MIN_ENTRY_BIRR, rewardPercent=REFERRAL_REWARD_PERCENT)


@app.get("/api/arcade")
@auth_required
@player_required
def api_arcade():
    user_id = g.current_user["id"]
    ensure_arcade_wallet(user_id)
    return jsonify(arcade_snapshot(user_id))


@app.post("/api/arcade/play")
@auth_required
@player_required
def api_arcade_play():
    payload = request_body()
    body = payload if isinstance(payload, dict) else {}
    game_type = str(body.get("gameType") or "")
    if game_type == "crash":
        return jsonify(error="Skyline Crash uses the AB Prize wallet and the live Crash endpoints."), 400
    stake = int_in_range(body.get("stake"), 5, 1000)
    options = body.get("options") if isinstance(body.get("options"), dict) else {}
    if stake is None:
        return jsonify(error="Choose a demo-credit stake from 5 to 1,000."), 400
    user_id = g.current_user["id"]
    ensure_arcade_wallet(user_id)
    try:
        with transaction() as connection:
            wallet = connection.execute(
                "SELECT demo_credits FROM arcade_wallets WHERE user_id = ? FOR UPDATE", (user_id,)
            ).fetchone()
            if not wallet:
                raise ValueError("Your demo wallet is not ready. Refresh the page and try again.")
            balance = int(wallet["demo_credits"])
            if balance < stake:
                raise ValueError("You do not have enough demo credits for that stake.")
            result, multiplier_bps = play_arcade_game(game_type, options)
            payout = (stake * multiplier_bps) // 10000
            new_balance = balance - stake + payout
            connection.execute(
                "UPDATE arcade_wallets SET demo_credits = ? WHERE user_id = ?", (new_balance, user_id)
            )
            cursor = connection.execute(
                """INSERT INTO arcade_rounds
                (user_id, game_type, stake, payout, multiplier_bps, result_json)
                VALUES (?, ?, ?, ?, ?, ?) RETURNING id""",
                (user_id, game_type, stake, payout, multiplier_bps,
                 json.dumps(result, separators=(",", ":"), ensure_ascii=False)),
            )
            round_id = cursor.fetchone()["id"]
    except ValueError as error:
        return jsonify(error=str(error)), 400
    return jsonify(
        ok=True,
        round={"id": round_id, "gameType": game_type, "stake": stake, "payout": payout,
               "multiplierBps": multiplier_bps, "result": result},
        arcade=arcade_snapshot(user_id),
    )


@app.post("/api/arcade/refill")
@auth_required
@player_required
def api_arcade_refill():
    user_id = g.current_user["id"]
    ensure_arcade_wallet(user_id)
    try:
        with transaction() as connection:
            wallet = connection.execute(
                "SELECT demo_credits, last_refill_at FROM arcade_wallets WHERE user_id = ? FOR UPDATE",
                (user_id,),
            ).fetchone()
            if int(wallet["demo_credits"]) >= 1000:
                raise ValueError("Your demo wallet is already full.")
            wait = arcade_refill_wait(wallet["last_refill_at"])
            if wait:
                if wait < 3600:
                    raise ValueError(f"Your next demo-credit refill is available in {max(1, (wait + 59) // 60)} minutes.")
                raise ValueError(f"Your next demo-credit refill is available in {(wait + 3599) // 3600} hours.")
            connection.execute(
                "UPDATE arcade_wallets SET demo_credits = 1000, last_refill_at = ? WHERE user_id = ?",
                (datetime.now(timezone.utc).isoformat(), user_id),
            )
    except ValueError as error:
        return jsonify(error=str(error)), 400
    return jsonify(ok=True, arcade=arcade_snapshot(user_id))


def _crash_state_payload(connection, user_id: int, round_row=None):
    round_row = round_row or connection.execute("SELECT * FROM crash_rounds ORDER BY id DESC LIMIT 1").fetchone()
    if round_row is None:
        round_row = skyline_crash.advance(connection)
    state = skyline_crash.public_round(connection, round_row, user_id)
    wallet = connection.execute("SELECT balance FROM wallets WHERE user_id = ?", (user_id,)).fetchone()
    state["balance"] = int(wallet["balance"] if wallet else 0)
    return state


@app.get("/api/crash/state")
@auth_required
@player_required
def api_crash_state():
    with transaction() as connection:
        round_row = skyline_crash.advance(connection)
        state = _crash_state_payload(connection, g.current_user["id"], round_row)
    return jsonify(state)


@app.post("/api/crash/bet")
@auth_required
@player_required
def api_crash_bet():
    body = request_body()
    stake = int_in_range(body.get("stake"), 5, 5000)
    auto_raw = body.get("autoCashoutX100")
    auto_target = None if auto_raw in (None, "", 0, "0") else int_in_range(auto_raw, 101, skyline_crash.MAX_MULTIPLIER_X100)
    if stake is None or (auto_raw not in (None, "", 0, "0") and auto_target is None):
        return jsonify(error="Choose a stake from Br 5 to Br 5,000 and a valid optional auto cash-out."), 400
    user_id = g.current_user["id"]
    now = time.time()
    try:
        with transaction() as connection:
            round_row = skyline_crash.advance(connection, now)
            if round_row["status"] != "betting" or now >= float(round_row["flight_started_at"]):
                raise ValueError("Betting is closed for this flight. You can join the next round.")
            existing = connection.execute("SELECT id FROM crash_bets WHERE round_id = ? AND user_id = ?", (round_row["id"], user_id)).fetchone()
            if existing:
                raise ValueError("You already have a bet in this round.")
            debited = connection.execute("UPDATE wallets SET balance = balance - ? WHERE user_id = ? AND balance >= ?", (stake, user_id, stake))
            if debited.rowcount != 1:
                raise ValueError("Your AB Prize wallet does not have enough Birr for this bet.")
            cursor = connection.execute(
                "INSERT INTO crash_bets (round_id, user_id, stake, auto_cashout_x100) VALUES (?, ?, ?, ?) RETURNING id",
                (round_row["id"], user_id, stake, auto_target),
            )
            bet_id = cursor.fetchone()["id"]
            connection.execute(
                "INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, ?, 'crash_bet', ?)",
                (user_id, -stake, f"Skyline Crash bet · round {round_row['id']}"),
            )
            state = _crash_state_payload(connection, user_id, round_row)
            state["betId"] = int(bet_id)
    except ValueError as error:
        return jsonify(error=str(error)), 400
    return jsonify(ok=True, **state)


@app.post("/api/crash/cashout")
@auth_required
@player_required
def api_crash_cashout():
    user_id = g.current_user["id"]
    now = time.time()
    try:
        with transaction() as connection:
            round_row = skyline_crash.advance(connection, now)
            if round_row["status"] != "flying" or now >= float(round_row["crash_at"]):
                raise ValueError("The plane has crashed. This bet cannot be cashed out.")
            bet = connection.execute(
                "SELECT * FROM crash_bets WHERE round_id = ? AND user_id = ? AND status = 'active' FOR UPDATE",
                (round_row["id"], user_id),
            ).fetchone()
            if not bet:
                raise ValueError("There is no active bet to cash out.")
            multiplier = min(int(round_row["crash_x100"]), skyline_crash.multiplier_at(now, float(round_row["flight_started_at"])))
            if multiplier >= int(round_row["crash_x100"]):
                raise ValueError("The plane has crashed. This bet cannot be cashed out.")
            payout = int(bet["stake"]) * multiplier // 100
            updated = connection.execute(
                "UPDATE crash_bets SET status = 'cashed', cashout_x100 = ?, payout = ?, settled_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'active'",
                (multiplier, payout, bet["id"]),
            )
            if updated.rowcount != 1:
                raise ValueError("This bet was already settled.")
            connection.execute("UPDATE wallets SET balance = balance + ? WHERE user_id = ?", (payout, user_id))
            connection.execute(
                "INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, ?, 'crash_payout', ?)",
                (user_id, payout, f"Skyline Crash cash-out · ×{multiplier / 100:.2f} · round {round_row['id']}"),
            )
            connection.execute(
                "INSERT INTO crash_treasury_ledger (round_id, user_id, amount, description) VALUES (?, ?, ?, ?)",
                (round_row["id"], user_id, int(bet["stake"]) - payout, f"Skyline Crash net · round {round_row['id']}"),
            )
            connection.execute("UPDATE treasury SET balance = balance + ? WHERE id = 1", (int(bet["stake"]) - payout,))
            state = _crash_state_payload(connection, user_id, round_row)
    except ValueError as error:
        return jsonify(error=str(error)), 400
    return jsonify(ok=True, **state)


def _admin_finance_data(connection, limit=100, offset=0):
    fee_sources = [dict(row) for row in connection.execute(
        """SELECT 'Prize draws' AS source, COALESCE(SUM(amount), 0) AS amount FROM treasury_ledger WHERE amount > 0
        UNION ALL SELECT 'Classic Pool' AS source, COALESCE(SUM(amount), 0) AS amount FROM pool_treasury_ledger
        UNION ALL SELECT 'Online Pool' AS source, COALESCE(SUM(amount), 0) AS amount FROM pool_online_treasury_ledger
        UNION ALL SELECT 'Chess and Checkers' AS source, COALESCE(SUM(amount), 0) AS amount FROM board_treasury_ledger
        UNION ALL SELECT 'Online Ludo' AS source, COALESCE(SUM(amount), 0) AS amount FROM ludo_online_treasury_ledger
        UNION ALL SELECT 'Skyline Crash net' AS source, COALESCE(SUM(amount), 0) AS amount FROM crash_treasury_ledger"""
    ).fetchall()]
    crash_net_result = sum(int(row["amount"] or 0) for row in fee_sources if row["source"] == "Skyline Crash net")
    gross_fees = sum(int(row["amount"] or 0) for row in fee_sources if row["source"] != "Skyline Crash net")
    commissions = int(connection.execute(
        "SELECT COALESCE(SUM(reward_birr), 0) AS n FROM referral_rewards"
    ).fetchone()["n"] or 0)
    summary = {
        "grossServiceFees": gross_fees,
        "referralCommissions": commissions,
        "netServiceFees": gross_fees - commissions,
        "skylineCrashNetResult": crash_net_result,
        "totalNetRevenue": gross_fees - commissions + crash_net_result,
        "approvedTopups": int(connection.execute(
            "SELECT COALESCE(SUM(amount), 0) AS n FROM topups WHERE status = 'approved'"
        ).fetchone()["n"] or 0),
        "paidWithdrawals": int(connection.execute(
            "SELECT COALESCE(SUM(amount), 0) AS n FROM withdrawals WHERE status = 'approved'"
        ).fetchone()["n"] or 0),
        "feeSources": fee_sources,
    }
    events_sql = """SELECT event_key, created_at, player, category, amount, status, details FROM (
        SELECT 'wallet:' || CAST(l.id AS TEXT) AS event_key, l.created_at, u.first_name AS player,
            'Wallet · ' || l.kind AS category, l.amount, 'posted' AS status, l.description AS details
        FROM ledger l JOIN users u ON u.id = l.user_id
        UNION ALL
        SELECT 'topup:' || CAST(t.id AS TEXT), t.created_at, u.first_name, 'Top-up request', t.amount,
            t.status, 'Ref ' || COALESCE(NULLIF(t.reference, ''), 'not provided') || ' · #' || CAST(t.id AS TEXT)
        FROM topups t JOIN users u ON u.id = t.user_id
        UNION ALL
        SELECT 'withdrawal:' || CAST(w.id AS TEXT), w.created_at, u.first_name, 'Withdrawal request', -w.amount,
            w.status, w.method || ' · ' || w.account || ' · #' || CAST(w.id AS TEXT)
        FROM withdrawals w JOIN users u ON u.id = w.user_id
        UNION ALL
        SELECT 'fee:draw:' || CAST(f.id AS TEXT), f.created_at, 'AB Prize', 'Service fee · Prize draw', f.amount,
            'collected', g.title || ' · draw #' || CAST(g.id AS TEXT)
        FROM treasury_ledger f JOIN games g ON g.id = f.game_id WHERE f.amount > 0
        UNION ALL
        SELECT 'fee:pool:' || CAST(f.id AS TEXT), f.created_at, 'AB Prize', 'Service fee · Classic Pool', f.amount,
            'collected', f.description || ' · match ' || f.match_id
        FROM pool_treasury_ledger f WHERE f.amount > 0
        UNION ALL
        SELECT 'fee:pool-online:' || CAST(f.id AS TEXT), f.created_at, 'AB Prize', 'Service fee · Online Pool', f.amount,
            'collected', f.description || ' · match ' || f.match_id
        FROM pool_online_treasury_ledger f WHERE f.amount > 0
        UNION ALL
        SELECT 'fee:board:' || CAST(f.id AS TEXT), f.created_at, 'AB Prize', 'Service fee · ' || m.game_code, f.amount,
            'collected', f.description || ' · match ' || f.match_id
        FROM board_treasury_ledger f JOIN board_matches m ON m.id = f.match_id WHERE f.amount > 0
        UNION ALL
        SELECT 'fee:ludo:' || CAST(f.id AS TEXT), f.created_at, 'AB Prize', 'Service fee · Online Ludo', f.amount,
            'collected', f.description || ' · match ' || f.match_id
        FROM ludo_online_treasury_ledger f WHERE f.amount > 0
        UNION ALL
        SELECT 'fee:crash:' || CAST(f.id AS TEXT), f.created_at, COALESCE(u.first_name, 'AB Prize'), 'Crash game net result', f.amount,
            CASE WHEN f.amount >= 0 THEN 'house gain' ELSE 'payout' END, f.description
        FROM crash_treasury_ledger f JOIN users u ON u.id = f.user_id
        UNION ALL
        SELECT 'commission:' || CAST(r.id AS TEXT), r.created_at, inviter.first_name, 'Referral commission', -r.reward_birr,
            'paid', 'Invited ' || invited.first_name || ' · ' || g.title || ' · qualifying entry Br ' || CAST(r.qualifying_entry_birr AS TEXT)
        FROM referral_rewards r
        JOIN users inviter ON inviter.id = r.inviter_user_id
        JOIN users invited ON invited.id = r.invited_user_id
        JOIN games g ON g.id = r.game_id
    ) AS finance_events"""
    total = int(connection.execute(f"SELECT COUNT(*) AS n FROM ({events_sql}) AS all_finance_events").fetchone()["n"] or 0)
    rows = connection.execute(
        f"{events_sql} ORDER BY created_at DESC, event_key DESC LIMIT ? OFFSET ?",
        (limit, offset),
    ).fetchall()
    events = [dict(row) for row in rows]
    return {
        "summary": summary,
        "events": events,
        "total": total,
        "offset": offset,
        "limit": limit,
        "hasMore": offset + len(events) < total,
    }


@app.get("/api/admin/finance")
@auth_required
@admin_required
def api_admin_finance():
    limit = int_in_range(request.args.get("limit", "100"), 1, 100) or 100
    offset = int_in_range(request.args.get("offset", "0"), 0, 10_000_000)
    return jsonify(_admin_finance_data(get_db(), limit, offset if offset is not None else 0))


@app.get("/api/admin")
@auth_required
@admin_required
def api_admin():
    connection = get_db()
    users = connection.execute(
        """SELECT u.id, u.telegram_id, u.first_name, u.username, u.phone, u.payout_method, u.payout_account, u.created_at,
        w.balance, (SELECT COUNT(*) FROM game_entries e WHERE e.user_id = u.id) AS games_played,
        (SELECT COUNT(*) FROM games gm WHERE gm.winner_user_id = u.id) AS wins
        FROM users u JOIN wallets w ON w.user_id = u.id ORDER BY u.id DESC"""
    ).fetchall()
    topups = connection.execute(
        """SELECT t.id, t.user_id, t.amount, t.proof_filename, t.reference, t.status, t.created_at,
        t.reviewed_at, t.reviewed_by, u.first_name, u.telegram_id, u.phone FROM topups t JOIN users u ON u.id = t.user_id
        ORDER BY CASE t.status WHEN 'pending' THEN 0 ELSE 1 END, t.id DESC"""
    ).fetchall()
    withdrawals = connection.execute(
        """SELECT x.*, u.first_name, u.telegram_id, u.phone FROM withdrawals x JOIN users u ON u.id = x.user_id
        ORDER BY CASE x.status WHEN 'pending' THEN 0 ELSE 1 END, x.id DESC"""
    ).fetchall()
    partners = connection.execute(
        """SELECT p.user_id, p.permission, p.created_at, u.first_name, u.username, u.telegram_id
        FROM partners p JOIN users u ON u.id = p.user_id ORDER BY p.created_at DESC"""
    ).fetchall()
    stats = {
        "users": connection.execute("SELECT COUNT(*) AS n FROM users").fetchone()["n"],
        "activeGames": connection.execute("SELECT COUNT(*) AS n FROM games WHERE status IN ('open', 'ready')").fetchone()["n"],
        "pendingTopups": connection.execute("SELECT COUNT(*) AS n FROM topups WHERE status = 'pending'").fetchone()["n"],
        "pendingWithdrawals": connection.execute("SELECT COUNT(*) AS n FROM withdrawals WHERE status = 'pending'").fetchone()["n"],
        "feeRevenue": connection.execute(
            "SELECT COALESCE((SELECT SUM(amount) FROM treasury_ledger),0) + COALESCE((SELECT SUM(amount) FROM pool_treasury_ledger),0) + COALESCE((SELECT SUM(amount) FROM pool_online_treasury_ledger),0) + COALESCE((SELECT SUM(amount) FROM board_treasury_ledger),0) + COALESCE((SELECT SUM(amount) FROM ludo_online_treasury_ledger),0) AS n"
        ).fetchone()["n"],
    }
    finance = _admin_finance_data(connection)
    return jsonify(users=[dict(row) for row in users], topups=[dict(row) for row in topups],
                   withdrawals=[dict(row) for row in withdrawals], partners=[dict(row) for row in partners],
                   stats=stats, games=game_list(-1), finance=finance,
                   gameSettings=game_settings_snapshot(connection), crashEdgeBps=crash_settings_snapshot(connection)["edgeBps"])


@app.post("/api/admin/game-settings")
@auth_required
@admin_required
def api_admin_game_settings():
    body = request_body()
    enabled = body.get("enabledGames") if isinstance(body.get("enabledGames"), dict) else {}
    edge_value = body.get("crashEdge")
    edge_bps = body.get("crashEdgeBps") if edge_value is None else None
    if edge_value is not None:
        try:
            edge_decimal = Decimal(str(edge_value))
            if not edge_decimal.is_finite() or edge_decimal < 0 or edge_decimal > Decimal("0.5"):
                raise InvalidOperation
            edge_bps = int((edge_decimal * 10_000).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
        except (InvalidOperation, ValueError, TypeError):
            return jsonify(error="Crash EDGE must be from 0.000 to 0.500. Use 0.030 for 3%."), 400
    elif edge_bps is not None:
        edge_bps = int_in_range(edge_bps, 0, 5000)
        if edge_bps is None:
            return jsonify(error="Crash EDGE must be from 0.000 to 0.500."), 400
    try:
        with transaction() as connection:
            for key, value in enabled.items():
                if key not in GAME_CONTROL_LABELS or not isinstance(value, bool):
                    raise ValueError("Choose an enable or disable setting for a listed game.")
                connection.execute(
                    "UPDATE game_controls SET enabled = ?, updated_at = CURRENT_TIMESTAMP WHERE game_key = ?",
                    (int(value), key),
                )
            if edge_bps is not None:
                connection.execute("UPDATE crash_settings SET edge_bps = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1", (edge_bps,))
    except ValueError as error:
        return jsonify(error=str(error)), 400
    connection = get_db()
    saved_edge = crash_settings_snapshot(connection)["edgeBps"]
    return jsonify(ok=True, gameSettings=game_settings_snapshot(connection), crashEdgeBps=saved_edge, crashEdge=saved_edge / 10_000)


@app.get("/api/partner")
@auth_required
def api_partner():
    permission = g.partner_permission
    if not permission:
        return jsonify(error="Partner access only."), 403
    if permission == "topups":
        rows = get_db().execute(
            """SELECT t.id, t.amount, t.reference, t.created_at, u.first_name, u.phone
            FROM topups t JOIN users u ON u.id = t.user_id WHERE t.status = 'pending'
            ORDER BY t.id ASC LIMIT 100"""
        ).fetchall()
        return jsonify(permission=permission, topups=[dict(row) for row in rows], withdrawals=[])
    rows = get_db().execute(
        """SELECT w.id, w.amount, w.method, w.account, w.created_at, u.first_name, u.phone
        FROM withdrawals w JOIN users u ON u.id = w.user_id WHERE w.status = 'pending'
        ORDER BY w.id ASC LIMIT 100"""
    ).fetchall()
    return jsonify(permission=permission, topups=[], withdrawals=[dict(row) for row in rows])


@app.post("/api/admin/partners")
@auth_required
@admin_required
def api_admin_create_partner():
    body = request_body()
    username = str(body.get("username") or "").strip().removeprefix("@").strip()
    permission = body.get("permission")
    import re

    if not re.fullmatch(r"[A-Za-z0-9_]{5,32}", username):
        return jsonify(error="Enter a valid Telegram username."), 400
    if permission not in ("topups", "withdrawals"):
        return jsonify(error="Choose one partner permission."), 400
    matches = get_db().execute(
        "SELECT id, telegram_id, first_name, username FROM users WHERE lower(username) = lower(?)",
        (username,),
    ).fetchall()
    if not matches:
        return jsonify(error="That username has not opened AB Prize yet. Ask them to open the app first."), 404
    if len(matches) > 1:
        return jsonify(error="That username matches more than one account. Contact support."), 409
    partner = matches[0]
    if str(partner["telegram_id"]) == OWNER_ID:
        return jsonify(error="The owner account cannot be assigned as a partner."), 400
    get_db().execute(
        """INSERT INTO partners (user_id, permission) VALUES (?, ?)
        ON CONFLICT (user_id) DO UPDATE SET permission = excluded.permission""",
        (partner["id"], permission),
    )
    get_db().commit()
    return jsonify(ok=True, partner={"user_id": partner["id"], "username": partner["username"], "first_name": partner["first_name"], "permission": permission})


@app.post("/api/admin/partners/<int:user_id>/remove")
@auth_required
@admin_required
def api_admin_remove_partner(user_id: int):
    if not 1 <= user_id <= 2_000_000_000:
        return jsonify(error="Invalid partner account."), 400
    cursor = get_db().execute("DELETE FROM partners WHERE user_id = ?", (user_id,))
    if cursor.rowcount == 0:
        return jsonify(error="Partner not found."), 404
    get_db().commit()
    return jsonify(ok=True)


@app.post("/api/admin/games")
@auth_required
@admin_required
def api_admin_create_game():
    body = request_body()
    title = str(body.get("title") or "").strip()[:60]
    description = str(body.get("description") or "").strip()[:180]
    entry = int_in_range(body.get("entryBirr"), 1, 100_000)
    players = int_in_range(body.get("maxPlayers"), 2, 10_000)
    fee = int_in_range(body.get("feePercent", 20), 0, 50)
    if not title or not entry or not players or fee is None:
        return jsonify(error="Add a title, entry amount, player count, and a fee between 0% and 50%."), 400
    cursor = get_db().execute(
        "INSERT INTO games (title, description, entry_birr, max_players, fee_percent) VALUES (?, ?, ?, ?, ?) RETURNING id",
        (title, description, entry, players, fee),
    )
    game_id = cursor.fetchone()["id"]
    get_db().commit()
    return jsonify(ok=True, id=game_id)


@app.get("/api/admin/topups/<int:topup_id>/proof")
@auth_required
@partner_permission_required("topups")
def api_admin_topup_proof(topup_id: int):
    row = get_db().execute("SELECT proof_filename, proof_data FROM topups WHERE id = ?", (topup_id,)).fetchone()
    if not row:
        abort(404)
    if row["proof_data"] is not None:
        proof_type = mimetypes.guess_type(row["proof_filename"])[0] or "application/octet-stream"
        return send_file(io.BytesIO(bytes(row["proof_data"])), mimetype=proof_type, download_name=row["proof_filename"])
    if row["proof_filename"].startswith("payment-proofs/"):
        storage = object_storage_client()
        if not storage:
            return jsonify(error="Payment proof storage is not configured."), 503
        try:
            stored = storage.get_object(Bucket=STORAGE_BUCKET, Key=row["proof_filename"])
            proof_bytes = stored["Body"].read()
        except Exception:
            app.logger.exception("Unable to read payment proof from Neon Object Storage")
            abort(404)
        proof_type = mimetypes.guess_type(row["proof_filename"])[0] or "application/octet-stream"
        return send_file(io.BytesIO(proof_bytes), mimetype=proof_type, download_name=Path(row["proof_filename"]).name)
    file_path = UPLOAD_DIR / row["proof_filename"]
    if not file_path.is_file():
        abort(404)
    return send_file(file_path)


@app.post("/api/admin/topups/<int:topup_id>/review")
@auth_required
@partner_permission_required("topups")
def api_admin_review_topup(topup_id: int):
    decision = request_body().get("decision")
    if not 1 <= topup_id <= 2_000_000_000 or decision not in ("approve", "reject"):
        return jsonify(error="Invalid review action."), 400
    proof_filename = None
    try:
        with transaction() as connection:
            topup = connection.execute("SELECT * FROM topups WHERE id = ? FOR UPDATE", (topup_id,)).fetchone()
            if not topup or topup["status"] != "pending":
                raise ValueError("This request has already been reviewed.")
            status = "approved" if decision == "approve" else "rejected"
            connection.execute(
                "UPDATE topups SET status = ?, reviewed_at = CURRENT_TIMESTAMP, reviewed_by = ?, proof_data = CASE WHEN ? = 'approved' THEN NULL ELSE proof_data END WHERE id = ?",
                (status, str(g.current_user["telegram_id"]), status, topup_id),
            )
            if decision == "approve":
                proof_filename = topup["proof_filename"]
                connection.execute("UPDATE wallets SET balance = balance + ? WHERE user_id = ?", (topup["amount"], topup["user_id"]))
                connection.execute(
                    "INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, ?, 'topup', 'Telebirr top up approved')",
                    (topup["user_id"], topup["amount"]),
                )
    except ValueError as error:
        return jsonify(error=str(error)), 400
    if decision == "approve" and proof_filename:
        try:
            if proof_filename.startswith("payment-proofs/"):
                storage = object_storage_client()
                if not storage:
                    raise RuntimeError("Neon Object Storage is not configured")
                storage.delete_object(Bucket=STORAGE_BUCKET, Key=proof_filename)
            else:
                local_proof = UPLOAD_DIR / Path(proof_filename).name
                if local_proof.is_file():
                    local_proof.unlink()
        except Exception:
            app.logger.exception("Payment was approved, but its proof image could not be removed")
            return jsonify(
                ok=True,
                proofDeleted=False,
                warning="Payment approved, but proof image cleanup failed. Please contact support.",
            )
    return jsonify(ok=True, proofDeleted=(decision == "approve"))


@app.post("/api/admin/withdrawals/<int:withdrawal_id>/review")
@auth_required
@partner_permission_required("withdrawals")
def api_admin_review_withdrawal(withdrawal_id: int):
    decision = request_body().get("decision")
    if not 1 <= withdrawal_id <= 2_000_000_000 or decision not in ("approve", "reject"):
        return jsonify(error="Invalid review action."), 400
    try:
        with transaction() as connection:
            withdrawal = connection.execute("SELECT * FROM withdrawals WHERE id = ? FOR UPDATE", (withdrawal_id,)).fetchone()
            if not withdrawal or withdrawal["status"] != "pending":
                raise ValueError("This request has already been reviewed.")
            status = "approved" if decision == "approve" else "rejected"
            connection.execute("UPDATE withdrawals SET status = ?, reviewed_at = CURRENT_TIMESTAMP, reviewed_by = ? WHERE id = ?", (status, str(g.current_user["telegram_id"]), withdrawal_id))
            if decision == "reject":
                connection.execute("UPDATE wallets SET balance = balance + ? WHERE user_id = ?", (withdrawal["amount"], withdrawal["user_id"]))
                connection.execute(
                    "INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, ?, 'withdrawal_refund', 'Withdrawal request declined — balance returned')",
                    (withdrawal["user_id"], withdrawal["amount"]),
                )
            else:
                connection.execute(
                    "INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, 0, 'withdrawal_paid', 'Withdrawal marked as sent by staff')",
                    (withdrawal["user_id"],),
                )
        return jsonify(ok=True)
    except ValueError as error:
        return jsonify(error=str(error)), 400


@app.errorhandler(413)
def request_too_large(_error):
    return jsonify(error="Upload is too large. Maximum size is 5 MB."), 413


@app.errorhandler(404)
def not_found(_error):
    if request.path.startswith("/api/"):
        return jsonify(error="API route not found."), 404
    return jsonify(error="Not found."), 404


@app.get("/")
def frontend_index():
    index_path = DIST_DIR / "index.html"
    if not index_path.is_file():
        return "Frontend build is missing. Build the Vite app with npm run build.", 503
    return send_file(index_path)


@app.get("/<path:filename>")
def frontend_files(filename: str):
    if filename.startswith("api/"):
        return jsonify(error="API route not found."), 404
    asset = DIST_DIR / filename
    if asset.is_file():
        return send_from_directory(DIST_DIR, filename)
    index_path = DIST_DIR / "index.html"
    if index_path.is_file():
        return send_file(index_path)
    return "Frontend build is missing. Build the Vite app with npm run build.", 503


def boardgame_webapp_url(web_url: str, game_code: str, room_id: str = "") -> str:
    if game_code not in boardgame_service.GAMES:
        game_code = "chess"
    parsed = urllib.parse.urlsplit(web_url)
    query = dict(urllib.parse.parse_qsl(parsed.query, keep_blank_values=True))
    query["game"] = game_code
    if room_id:
        query["room"] = room_id
    else:
        query.pop("room", None)
    return urllib.parse.urlunsplit((parsed.scheme, parsed.netloc, parsed.path, urllib.parse.urlencode(query), parsed.fragment))


def ludo_online_webapp_url(web_url: str, room_id: str = "") -> str:
    parsed = urllib.parse.urlsplit(web_url)
    query = dict(urllib.parse.parse_qsl(parsed.query, keep_blank_values=True))
    query["game"] = "ludo-online"
    if room_id:
        query["room"] = room_id
    else:
        query.pop("room", None)
    return urllib.parse.urlunsplit((parsed.scheme, parsed.netloc, parsed.path, urllib.parse.urlencode(query), parsed.fragment))


def pool_online_webapp_url(web_url: str, room_id: str = "") -> str:
    parsed = urllib.parse.urlsplit(web_url)
    query = dict(urllib.parse.parse_qsl(parsed.query, keep_blank_values=True))
    query["game"] = "pool-online"
    if room_id:
        query["room"] = room_id
    else:
        query.pop("room", None)
    return urllib.parse.urlunsplit((parsed.scheme, parsed.netloc, parsed.path, urllib.parse.urlencode(query), parsed.fragment))


def bot_keyboard(web_url: str) -> dict:
    return {
        "keyboard": [
            [{"text": "🎲 Play Ludo", "web_app": {"url": ludo_online_webapp_url(web_url)}}],
            [{"text": "🎱 8-ball Pool", "web_app": {"url": pool_online_webapp_url(web_url)}}],
            [{"text": "♟ Play Chess", "web_app": {"url": boardgame_webapp_url(web_url, "chess")}}],
            [{"text": "⛀ Play Checkers", "web_app": {"url": boardgame_webapp_url(web_url, "checkers")}}],
            [{"text": "🎟 Open AB Prize", "web_app": {"url": web_url}}],
            [{"text": "📲 Share / update my contact", "request_contact": True}],
        ],
        "resize_keyboard": True,
    }


def start_bot() -> None:
    web_url = os.environ.get("WEBAPP_URL", "")
    if not BOT_TOKEN or not web_url:
        return

    def poll_updates():
        offset = None
        conflict_notice_shown = False
        while True:
            try:
                payload = {"timeout": 25, "allowed_updates": ["message"]}
                if offset is not None:
                    payload["offset"] = offset
                result = telegram_call("getUpdates", payload, timeout=35)
                conflict_notice_shown = False
                if not result.get("ok"):
                    raise RuntimeError(result.get("description", "Telegram polling failed"))
                for update in result.get("result", []):
                    offset = update["update_id"] + 1
                    handle_bot_update(update, web_url)
            except urllib.error.HTTPError as error:
                if error.code == 409:
                    if not conflict_notice_shown:
                        app.logger.warning("Telegram bot polling is waiting for another bot instance to stop.")
                        conflict_notice_shown = True
                    time.sleep(5)
                    continue
                app.logger.error("Telegram bot polling failed: %s", error)
                time.sleep(3)
            except Exception as error:
                app.logger.error("Telegram bot polling failed: %s", error)
                time.sleep(3)

    threading.Thread(target=poll_updates, name="telegram-bot-poll", daemon=True).start()


def handle_bot_update(update: dict, web_url: str) -> None:
    message = update.get("message") or {}
    chat_id = (message.get("chat") or {}).get("id")
    sender = message.get("from") or {}
    if not chat_id:
        return
    text = message.get("text", "")
    keyboard = bot_keyboard(web_url)
    if text.startswith("/start"):
        payload = text.partition(" ")[2].strip()
        if payload.startswith("ludoonline_"):
            room_id = payload[len("ludoonline_"):]
            target = ludo_online_webapp_url(web_url, room_id if room_id and len(room_id) <= 40 else "")
            telegram_call(
                "sendMessage",
                {"chat_id": chat_id, "text": "Your friend invited you to an online Ludo table. Open the Mini App to join.", "reply_markup": {"inline_keyboard": [[{"text": "🎲 Join Ludo room", "web_app": {"url": target}}]]}},
            )
            return
        if payload.startswith("poolonline_"):
            room_id = payload[len("poolonline_"):]
            target = pool_online_webapp_url(web_url, room_id if room_id and len(room_id) <= 40 else "")
            telegram_call(
                "sendMessage",
                {"chat_id": chat_id, "text": "Your friend invited you to an online 8-ball Pool table. Open the Mini App to join.", "reply_markup": {"inline_keyboard": [[{"text": "🎱 Join Pool table", "web_app": {"url": target}}]]}},
            )
            return
        if payload.startswith("chess_") or payload.startswith("checkers_"):
            game_code, room_id = payload.split("_", 1)
            if game_code not in boardgame_service.GAMES:
                game_code, room_id = "chess", ""
            target = boardgame_webapp_url(web_url, game_code, room_id if room_id and len(room_id) <= 40 else "")
            label = "♟ Join Chess room" if game_code == "chess" else "⛀ Join Checkers room"
            game_title = "Chess" if game_code == "chess" else "Checkers"
            telegram_call(
                "sendMessage",
                {"chat_id": chat_id, "text": f"Your friend invited you to an online {game_title} match. Open the Mini App to join.", "reply_markup": {"inline_keyboard": [[{"text": label, "web_app": {"url": target}}]]}},
            )
            return
        if payload.startswith("ref_"):
            parsed = urllib.parse.urlsplit(web_url)
            query = urllib.parse.parse_qsl(parsed.query, keep_blank_values=True)
            query.append(("ref", payload[4:]))
            target = urllib.parse.urlunsplit((parsed.scheme, parsed.netloc, parsed.path, urllib.parse.urlencode(query), parsed.fragment))
            keyboard = bot_keyboard(target)
        telegram_call(
            "sendMessage",
            {"chat_id": chat_id, "text": "Welcome to AB Prize. Open the mini app to see draws, your wallet and your account.", "reply_markup": keyboard},
        )
        return
    if text.startswith("/contact"):
        telegram_call(
            "sendMessage",
            {"chat_id": chat_id, "text": "Tap below to share your Telegram phone number. To keep your account secure, Telegram only sends the contact attached to your account.", "reply_markup": keyboard},
        )
        return
    if text.startswith("/ludo"):
        telegram_call(
            "sendMessage",
            {"chat_id": chat_id, "text": "Open AB Prize to find or join an online Ludo match.", "reply_markup": {"inline_keyboard": [[{"text": "🎲 Play Ludo", "web_app": {"url": ludo_online_webapp_url(web_url)}}]]}},
        )
        return
    if text.startswith("/pool"):
        telegram_call(
            "sendMessage",
            {"chat_id": chat_id, "text": "Open AB Prize to find or join an online 8-ball Pool match.", "reply_markup": {"inline_keyboard": [[{"text": "🎱 Play 8-ball Pool", "web_app": {"url": pool_online_webapp_url(web_url)}}]]}},
        )
        return
    contact = message.get("contact")
    if contact:
        if str(contact.get("user_id", "")) != str(sender.get("id", "")):
            telegram_call(
                "sendMessage",
                {"chat_id": chat_id, "text": "For account security, please share your own Telegram contact using the button below.", "reply_markup": keyboard},
            )
            return
        connection = connect_db()
        try:
            user = ensure_user(connection, sender)
            connection.execute("UPDATE users SET phone = ? WHERE id = ?", (contact.get("phone_number", ""), user["id"]))
            connection.commit()
        finally:
            connection.close()
        telegram_call(
            "sendMessage",
            {"chat_id": chat_id, "text": "Your Telegram contact is connected. You can now use top ups and withdrawals in AB Prize.", "reply_markup": {"remove_keyboard": True}},
        )


def _run_skyline_crash_rounds() -> None:
    while True:
        try:
            with app.app_context():
                with transaction() as connection:
                    skyline_crash.advance(connection)
        except Exception:
            app.logger.exception("Skyline Crash scheduler could not advance its shared round")
        time.sleep(0.25)


threading.Thread(target=_run_skyline_crash_rounds, name="skyline-crash-rounds", daemon=True).start()
threading.Thread(target=_run_boardgame_turn_timeouts, name="boardgame-turn-timeouts", daemon=True).start()
threading.Thread(target=_run_ludo_online_turn_timeouts, name="ludo-online-turn-timeouts", daemon=True).start()
threading.Thread(target=_run_pool_online_turn_timeouts, name="pool-online-turn-timeouts", daemon=True).start()
start_bot()


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=PORT, debug=False, threaded=True)
