"""Shared, server-clocked Skyline Crash rounds and Birr wallet settlement."""

from __future__ import annotations

import hashlib
import hmac
import math
import secrets
import time

BET_MS = 6_000
PAUSE_MS = 3_500
K = 0.06
MAX_MULTIPLIER_X100 = 100_000  # 1,000x


def multiplier_at(now: float, flight_started_at: float) -> int:
    elapsed = max(0.0, now - flight_started_at)
    return min(MAX_MULTIPLIER_X100, int(math.exp(K * elapsed) * 100))


def crash_point(server_seed: str, round_id: int, edge_bps: int) -> int:
    digest = hmac.new(server_seed.encode(), f"AB-PRIZE-SKYLINE:{round_id}".encode(), hashlib.sha256).digest()
    sample = int.from_bytes(digest[:7], "big") >> 4  # uniform 52-bit value
    r = sample / float(1 << 52)
    edge = max(0, min(5_000, int(edge_bps))) / 10_000
    point = int(100 * (1 - edge) / (1 - r))
    return max(100, min(MAX_MULTIPLIER_X100, point))


def _make_round(connection, started_at: float) -> dict:
    settings = connection.execute("SELECT edge_bps FROM crash_settings WHERE id = 1").fetchone()
    edge_bps = int(settings["edge_bps"] if settings else 300)
    seed = secrets.token_hex(32)
    seed_commit = hashlib.sha256(seed.encode()).hexdigest()
    cursor = connection.execute(
        """INSERT INTO crash_rounds
        (status, started_at, flight_started_at, crash_at, crash_x100, edge_bps, server_seed, seed_commit)
        VALUES ('betting', ?, ?, ?, ?, ?, ?, ?) RETURNING id""",
        (started_at, started_at + BET_MS / 1000, started_at + BET_MS / 1000,
         100, edge_bps, seed, seed_commit),
    )
    round_id = int(cursor.fetchone()["id"])
    point = crash_point(seed, round_id, edge_bps)
    crash_at = started_at + BET_MS / 1000 + math.log(point / 100) / K
    connection.execute("UPDATE crash_rounds SET crash_at = ?, crash_x100 = ? WHERE id = ?", (crash_at, point, round_id))
    return connection.execute("SELECT * FROM crash_rounds WHERE id = ?", (round_id,)).fetchone()


def _record_house_result(connection, round_id: int, user_id: int, amount: int, description: str) -> None:
    connection.execute(
        "INSERT INTO crash_treasury_ledger (round_id, user_id, amount, description) VALUES (?, ?, ?, ?)",
        (round_id, user_id, amount, description),
    )
    connection.execute("UPDATE treasury SET balance = balance + ? WHERE id = 1", (amount,))


def _settle_auto_bets(connection, round_row, now: float) -> None:
    if now < float(round_row["flight_started_at"]):
        return
    multiplier = min(int(round_row["crash_x100"]), multiplier_at(min(now, float(round_row["crash_at"])), float(round_row["flight_started_at"])))
    bets = connection.execute(
        "SELECT * FROM crash_bets WHERE round_id = ? AND status = 'active' AND auto_cashout_x100 IS NOT NULL AND auto_cashout_x100 <= ? FOR UPDATE",
        (round_row["id"], multiplier),
    ).fetchall()
    for bet in bets:
        target = int(bet["auto_cashout_x100"])
        if target >= int(round_row["crash_x100"]):
            continue
        payout = int(bet["stake"]) * target // 100
        updated = connection.execute(
            "UPDATE crash_bets SET status = 'cashed', cashout_x100 = ?, payout = ?, settled_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'active'",
            (target, payout, bet["id"]),
        )
        if updated.rowcount != 1:
            continue
        connection.execute("UPDATE wallets SET balance = balance + ? WHERE user_id = ?", (payout, bet["user_id"]))
        connection.execute(
            "INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, ?, 'crash_payout', ?)",
            (bet["user_id"], payout, f"Skyline Crash auto cash-out · ×{target / 100:.2f} · round {round_row['id']}"),
        )
        _record_house_result(connection, int(round_row["id"]), int(bet["user_id"]), int(bet["stake"]) - payout,
                             f"Skyline Crash net · round {round_row['id']}")


def advance(connection, now: float | None = None):
    """Advance the single shared game clock and settle auto cash-outs/timeouts."""
    now = time.time() if now is None else float(now)
    row = connection.execute("SELECT * FROM crash_rounds ORDER BY id DESC LIMIT 1 FOR UPDATE").fetchone()
    if row is None:
        return _make_round(connection, now)
    if row["status"] != "crashed":
        _settle_auto_bets(connection, row, now)
        if now >= float(row["crash_at"]):
            losses = connection.execute(
                "SELECT * FROM crash_bets WHERE round_id = ? AND status = 'active' FOR UPDATE", (row["id"],)
            ).fetchall()
            for bet in losses:
                updated = connection.execute(
                    "UPDATE crash_bets SET status = 'lost', settled_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'active'",
                    (bet["id"],),
                )
                if updated.rowcount:
                    connection.execute(
                        "INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, 0, 'crash_loss', ?)",
                        (bet["user_id"], f"Skyline Crash lost Br {bet['stake']} · round {row['id']}"),
                    )
                    _record_house_result(connection, int(row["id"]), int(bet["user_id"]), int(bet["stake"]),
                                         f"Skyline Crash loss · round {row['id']}")
            connection.execute(
                "UPDATE crash_rounds SET status = 'crashed', crashed_at = ? WHERE id = ?",
                (float(row["crash_at"]), row["id"]),
            )
            row = connection.execute("SELECT * FROM crash_rounds WHERE id = ?", (row["id"],)).fetchone()
        elif now >= float(row["flight_started_at"]):
            connection.execute("UPDATE crash_rounds SET status = 'flying' WHERE id = ? AND status = 'betting'", (row["id"],))
            row = connection.execute("SELECT * FROM crash_rounds WHERE id = ?", (row["id"],)).fetchone()
        else:
            return row
    if row["status"] == "crashed" and now >= float(row["crash_at"]) + PAUSE_MS / 1000:
        return _make_round(connection, now)
    return row


def public_round(connection, round_row, user_id: int, now: float | None = None) -> dict:
    now = time.time() if now is None else float(now)
    user_bet = connection.execute(
        "SELECT id, stake, auto_cashout_x100, cashout_x100, payout, status FROM crash_bets WHERE round_id = ? AND user_id = ?",
        (round_row["id"], user_id),
    ).fetchone()
    bet = None if user_bet is None else {
        "id": int(user_bet["id"]), "stake": int(user_bet["stake"]),
        "autoCashoutX100": user_bet["auto_cashout_x100"], "cashoutX100": user_bet["cashout_x100"],
        "payout": int(user_bet["payout"]), "status": user_bet["status"],
    }
    recent = connection.execute(
        "SELECT id, crash_x100, seed_commit, server_seed, edge_bps, crashed_at FROM crash_rounds WHERE status = 'crashed' ORDER BY id DESC LIMIT 15"
    ).fetchall()
    public_bets = connection.execute(
        """SELECT b.id, b.user_id, b.stake, b.cashout_x100, b.payout, b.status,
        COALESCE(NULLIF(u.username, ''), NULLIF(u.first_name, ''), 'Player') AS player_name,
        COALESCE(u.photo_url, '') AS photo_url
        FROM crash_bets b JOIN users u ON u.id = b.user_id
        WHERE b.round_id = ? ORDER BY b.id DESC LIMIT 100""",
        (round_row["id"],),
    ).fetchall()
    return {
        "serverNow": now, "round": {
            "id": int(round_row["id"]), "status": round_row["status"], "startedAt": float(round_row["started_at"]),
            "flightStartedAt": float(round_row["flight_started_at"]), "crashAt": float(round_row["crash_at"]),
            "crashX100": int(round_row["crash_x100"]) if round_row["status"] == "crashed" else None,
            "seedCommit": round_row["seed_commit"], "seedReveal": round_row["server_seed"] if round_row["status"] == "crashed" else None,
            "edgeBps": int(round_row["edge_bps"]),
        }, "myBet": bet,
        "bets": [{"id": int(item["id"]), "isMine": int(item["user_id"]) == int(user_id), "player": item["player_name"], "photoUrl": item["photo_url"],
                  "stake": int(item["stake"]), "cashoutX100": item["cashout_x100"], "payout": int(item["payout"]),
                  "status": item["status"]} for item in public_bets],
        "betCount": connection.execute("SELECT COUNT(*) AS n FROM crash_bets WHERE round_id = ?", (round_row["id"],)).fetchone()["n"],
        "recent": [{"id": int(item["id"]), "crashX100": int(item["crash_x100"]), "seedCommit": item["seed_commit"],
                    "seedReveal": item["server_seed"], "edgeBps": int(item["edge_bps"]), "crashedAt": float(item["crashed_at"] or 0)} for item in recent],
    }
