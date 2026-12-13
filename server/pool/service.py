"""Persistent matchmaking, wager settlement and turn validation for 8-ball Pool.

The supplied HTML remains the presentation/physics client. Each accepted shot is
replayed by both seated clients; the server only commits a result when their
normalized table states agree. A mismatch voids and refunds that table.
"""

from __future__ import annotations

import json
import math
import secrets
import time
from contextlib import contextmanager

try:
    from ..realtime import hub
except ImportError:  # Support `python server/app.py` local startup.
    from realtime import hub


class PoolError(ValueError):
    """A Pool action cannot be applied to this room or wallet."""


@contextmanager
def _transaction(connection):
    connection.commit()
    connection.execute("BEGIN")
    try:
        yield
        connection.commit()
    except Exception:
        connection.rollback()
        raise


def _initial_table():
    width, height, rail, radius = 1200, 660, 62, 13
    right, head = width - rail, rail + (width - 2 * rail) * 0.25
    balls = [{"n": 0, "x": head, "y": height / 2, "in": False}]
    order = [1, 9, 2, 10, 8, 3, 11, 4, 12, 5, 13, 6, 14, 7, 15]
    start_x, index = rail + (right - rail) * 0.74, 0
    for column in range(5):
        for row in range(column + 1):
            balls.append({
                "n": order[index],
                "x": start_x + column * radius * 1.75,
                "y": height / 2 + (row - column / 2) * radius * 2.02,
                "in": False,
            })
            index += 1
    return {"balls": balls, "cur": 0, "groups": [None, None], "miss": [0, 0], "broke": False, "over": False, "placing": False, "winner": None}


def _decorate(row, state=None):
    state = json.loads(row["state_json"] or "{}") if state is None else state
    state.update({
        "matchId": str(row["id"]), "status": row["status"], "isPublic": bool(row["is_public"]),
        "entryBirr": int(row["entry_birr"]), "feePercent": int(row["fee_percent"]),
        "createdAt": row["created_at"], "turnDeadline": float(row["turn_deadline"]) if row["turn_deadline"] is not None else None,
        "serverNow": time.time(), "seatCount": 2,
    })
    return state


def _save(connection, match_id, status, state, deadline=None):
    state["turnDeadline"] = deadline
    connection.execute(
        "UPDATE pool_matches SET status = ?, state_json = ?, turn_deadline = ?, updated_at = CAST(CURRENT_TIMESTAMP AS TEXT), completed_at = CASE WHEN ? IN ('completed','cancelled','disputed') THEN CAST(CURRENT_TIMESTAMP AS TEXT) ELSE completed_at END WHERE id = ?",
        (status, json.dumps(state, separators=(",", ":")), deadline, status, match_id),
    )


def _event(connection, match_id, user_id, kind, payload):
    connection.execute(
        "INSERT INTO pool_events (match_id, user_id, event_type, payload_json) VALUES (?, ?, ?, ?)",
        (match_id, user_id, kind, json.dumps(payload, separators=(",", ":"))),
    )


def _broadcast(match, event_type="state"):
    hub.broadcast(f"pool:{match['matchId']}", {"type": event_type, "match": match})


def _participants(connection, match_id):
    return connection.execute(
        "SELECT p.user_id, p.seat_index, p.ranking, u.first_name AS name, u.username, u.photo_url FROM pool_players p JOIN users u ON u.id = p.user_id WHERE p.match_id = ? ORDER BY p.seat_index",
        (match_id,),
    ).fetchall()


def _start_match(connection, match, players, turn_seconds):
    match_id = str(match["id"])
    for player in players:
        wallet = connection.execute("SELECT balance FROM wallets WHERE user_id = ? FOR UPDATE", (player["user_id"],)).fetchone()
        if wallet is None or int(wallet["balance"]) < int(match["entry_birr"]):
            raise PoolError(f"{player['name']} needs at least Br {int(match['entry_birr'])} to start this match.")
    now = time.time()
    state = {
        "phase": "active", "turn": 1, "turnSeconds": turn_seconds,
        "players": [{"userId": int(p["user_id"]), "seat": int(p["seat_index"]), "name": p["name"], "username": p["username"] or "", "photoUrl": p["photo_url"] or ""} for p in players],
        "currentPlayerIndex": 0, "table": _initial_table(), "pendingShot": None,
    }
    for player in players:
        amount = int(match["entry_birr"])
        if amount:
            connection.execute("UPDATE wallets SET balance = balance - ? WHERE user_id = ?", (amount, player["user_id"]))
            connection.execute("INSERT INTO pool_wallet_holds (match_id, user_id, amount, status) VALUES (?, ?, ?, 'locked')", (match_id, player["user_id"], amount))
            connection.execute("INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, ?, 'pool_entry', ?)", (player["user_id"], -amount, f"8-ball Pool entry · {match_id}"))
    deadline = now + turn_seconds
    _save(connection, match_id, "active", state, deadline)
    _event(connection, match_id, None, "match_started", {"players": [p["userId"] for p in state["players"]], "entryBirr": int(match["entry_birr"])})
    return state


def _join_match(connection, match, user, turn_seconds, fee_percent, paid_matches):
    match_id = str(match["id"])
    connection.execute("SELECT id FROM pool_matches WHERE id = ? FOR UPDATE", (match_id,)).fetchone()
    match = connection.execute("SELECT * FROM pool_matches WHERE id = ?", (match_id,)).fetchone()
    if not match or match["status"] != "waiting":
        raise PoolError("This Pool room is no longer waiting for a player.")
    if int(match["entry_birr"]) and not paid_matches:
        raise PoolError("Paid Pool matches are disabled. Choose a free room.")
    existing = connection.execute("SELECT user_id FROM pool_players WHERE match_id = ? AND user_id = ?", (match_id, user["id"])).fetchone()
    if existing:
        raise PoolError("You already joined this room.")
    if int(match["entry_birr"]):
        wallet = connection.execute("SELECT balance FROM wallets WHERE user_id = ? FOR UPDATE", (user["id"],)).fetchone()
        if wallet is None or int(wallet["balance"]) < int(match["entry_birr"]):
            raise PoolError(f"You need at least Br {int(match['entry_birr'])} available to join this table.")
    if connection.execute("SELECT COUNT(*) AS n FROM pool_players WHERE match_id = ?", (match_id,)).fetchone()["n"] >= 2:
        raise PoolError("This Pool room is full.")
    seat = connection.execute("SELECT COUNT(*) AS n FROM pool_players WHERE match_id = ?", (match_id,)).fetchone()["n"]
    connection.execute("INSERT INTO pool_players (match_id, user_id, seat_index) VALUES (?, ?, ?)", (match_id, user["id"], seat))
    players = _participants(connection, match_id)
    if len(players) == 1:
        prior = json.loads(match["state_json"] or "{}")
        state = {"phase": "waiting", "players": [{"userId": int(p["user_id"]), "seat": int(p["seat_index"]), "name": p["name"], "username": p["username"] or "", "photoUrl": p["photo_url"] or ""} for p in players], "turnSeconds": turn_seconds, "searchDeadline": prior.get("searchDeadline") or time.time() + 120}
        _save(connection, match_id, "waiting", state, None)
    else:
        state = _start_match(connection, match, players, turn_seconds)
    _event(connection, match_id, user["id"], "player_joined", {"userId": int(user["id"]), "name": user["first_name"]})
    row = connection.execute("SELECT * FROM pool_matches WHERE id = ?", (match_id,)).fetchone()
    return _decorate(row, state)


def _find_current(connection, user_id):
    return connection.execute(
        "SELECT m.* FROM pool_matches m JOIN pool_players p ON p.match_id = m.id WHERE m.status IN ('waiting','active') AND p.user_id = ? ORDER BY m.created_at DESC LIMIT 1 FOR UPDATE",
        (user_id,),
    ).fetchone()


def matchmaking(connection, user, entry_birr, turn_seconds, fee_percent, paid_matches):
    if entry_birr < 0 or entry_birr > 1_000_000:
        raise PoolError("Entry must be between Br 0 and Br 1,000,000.")
    if entry_birr and not paid_matches:
        raise PoolError("Paid Pool matches are currently disabled.")
    with _transaction(connection):
        own = _find_current(connection, user["id"])
        if own:
            result = _decorate(own)
        else:
            candidate = connection.execute(
                "SELECT m.* FROM pool_matches m WHERE m.status = 'waiting' AND m.is_public = 1 AND m.entry_birr = ? AND (SELECT COUNT(*) FROM pool_players p WHERE p.match_id = m.id) < 2 ORDER BY m.created_at LIMIT 1 FOR UPDATE",
                (entry_birr,),
            ).fetchone()
            if candidate:
                result = _join_match(connection, candidate, user, turn_seconds, fee_percent, paid_matches)
            else:
                match_id = secrets.token_urlsafe(9)
                state = {"phase": "waiting", "players": [], "turnSeconds": turn_seconds, "searchDeadline": time.time() + 120}
                connection.execute("INSERT INTO pool_matches (id, status, is_public, entry_birr, fee_percent, state_json) VALUES (?, 'waiting', 1, ?, ?, ?)", (match_id, entry_birr, fee_percent, json.dumps(state, separators=(",", ":"))))
                match = connection.execute("SELECT * FROM pool_matches WHERE id = ?", (match_id,)).fetchone()
                result = _join_match(connection, match, user, turn_seconds, fee_percent, paid_matches)
    _broadcast(result)
    return result


def create_room(connection, user, entry_birr, turn_seconds, fee_percent, paid_matches):
    if entry_birr < 0 or entry_birr > 1_000_000:
        raise PoolError("Entry must be between Br 0 and Br 1,000,000.")
    if entry_birr and not paid_matches:
        raise PoolError("Paid Pool matches are currently disabled.")
    with _transaction(connection):
        own = _find_current(connection, user["id"])
        if own:
            result = _decorate(own)
        else:
            match_id = secrets.token_urlsafe(9)
            state = {"phase": "waiting", "players": [], "turnSeconds": turn_seconds, "searchDeadline": time.time() + 120}
            connection.execute("INSERT INTO pool_matches (id, status, is_public, entry_birr, fee_percent, state_json) VALUES (?, 'waiting', 0, ?, ?, ?)", (match_id, entry_birr, fee_percent, json.dumps(state, separators=(",", ":"))))
            match = connection.execute("SELECT * FROM pool_matches WHERE id = ?", (match_id,)).fetchone()
            result = _join_match(connection, match, user, turn_seconds, fee_percent, paid_matches)
    _broadcast(result)
    return result


def join_room(connection, user, match_id, turn_seconds, fee_percent, paid_matches):
    with _transaction(connection):
        match = connection.execute("SELECT * FROM pool_matches WHERE id = ? FOR UPDATE", (match_id,)).fetchone()
        if not match:
            raise PoolError("Pool room not found.")
        own = _find_current(connection, user["id"])
        if own and str(own["id"]) != str(match_id):
            raise PoolError("Leave your current Pool room before joining another one.")
        result = _join_match(connection, match, user, turn_seconds, fee_percent, paid_matches)
    _broadcast(result)
    return result


def open_rooms(connection, user_id, limit=30):
    rows = connection.execute(
        """SELECT m.id, m.entry_birr, m.fee_percent, m.created_at,
        (SELECT COUNT(*) FROM pool_players p WHERE p.match_id = m.id) AS players,
        EXISTS(SELECT 1 FROM pool_players p WHERE p.match_id = m.id AND p.user_id = ?) AS joined
        FROM pool_matches m WHERE m.status = 'waiting' AND m.is_public = 1 ORDER BY m.created_at DESC LIMIT ?""",
        (user_id, limit),
    ).fetchall()
    return [dict(row) for row in rows]


def current_match(connection, user_id):
    row = connection.execute("SELECT m.* FROM pool_matches m JOIN pool_players p ON p.match_id = m.id WHERE m.status IN ('waiting','active') AND p.user_id = ? ORDER BY m.created_at DESC LIMIT 1", (user_id,)).fetchone()
    return _decorate(row) if row else None


def get_match(connection, match_id, user_id):
    row = connection.execute("SELECT * FROM pool_matches WHERE id = ?", (match_id,)).fetchone()
    if not row:
        raise PoolError("Pool match not found.")
    if not connection.execute("SELECT 1 FROM pool_players WHERE match_id = ? AND user_id = ?", (match_id, user_id)).fetchone():
        raise PoolError("You are not a player in this Pool match.")
    return _decorate(row)


def request_rematch(connection, match_id, user_id, turn_seconds):
    """Queue both previous players and atomically start their next table."""
    new_match = None
    with _transaction(connection):
        original = connection.execute("SELECT * FROM pool_matches WHERE id = ? FOR UPDATE", (match_id,)).fetchone()
        if not original or original["status"] != "completed":
            raise PoolError("This match is not ready for a rematch.")
        players = _participants(connection, match_id)
        if len(players) != 2 or not any(int(player["user_id"]) == int(user_id) for player in players):
            raise PoolError("Only players from this match can request a rematch.")
        state = json.loads(original["state_json"] or "{}")
        rematch = state.get("rematch") or {"readyUserIds": [], "phase": "waiting", "matchId": None}
        if rematch.get("matchId"):
            row = connection.execute("SELECT * FROM pool_matches WHERE id = ?", (rematch["matchId"],)).fetchone()
            if row:
                new_match = _decorate(row)
            else:
                raise PoolError("The rematch table could not be found.")
        else:
            ready_ids = {int(value) for value in rematch.get("readyUserIds", [])}
            ready_ids.add(int(user_id))
            rematch = {"readyUserIds": sorted(ready_ids), "phase": "waiting", "matchId": None}
            if len(ready_ids) == 2:
                for player in players:
                    current = _find_current(connection, int(player["user_id"]))
                    if current:
                        raise PoolError("Both players must leave any other Pool table before starting a rematch.")
                next_id = secrets.token_urlsafe(9)
                next_state = {"phase": "waiting", "players": [], "turnSeconds": turn_seconds, "rematchOf": str(match_id)}
                connection.execute(
                    "INSERT INTO pool_matches (id, status, is_public, entry_birr, fee_percent, state_json) VALUES (?, 'waiting', 0, ?, ?, ?)",
                    (next_id, int(original["entry_birr"]), int(original["fee_percent"]), json.dumps(next_state, separators=(",", ":"))),
                )
                for player in players:
                    connection.execute(
                        "INSERT INTO pool_players (match_id, user_id, seat_index) VALUES (?, ?, ?)",
                        (next_id, int(player["user_id"]), int(player["seat_index"])),
                    )
                next_row = connection.execute("SELECT * FROM pool_matches WHERE id = ?", (next_id,)).fetchone()
                next_state = _start_match(connection, next_row, players, turn_seconds)
                next_state["rematchOf"] = str(match_id)
                _save(connection, next_id, "active", next_state, time.time() + turn_seconds)
                new_match = _decorate(connection.execute("SELECT * FROM pool_matches WHERE id = ?", (next_id,)).fetchone(), next_state)
                rematch = {"readyUserIds": sorted(ready_ids), "phase": "active", "matchId": next_id}
                _event(connection, match_id, None, "rematch_started", {"matchId": next_id})
            else:
                _event(connection, match_id, int(user_id), "rematch_ready", {"readyUserIds": sorted(ready_ids)})
            state["rematch"] = rematch
            connection.execute(
                "UPDATE pool_matches SET state_json = ?, updated_at = CAST(CURRENT_TIMESTAMP AS TEXT) WHERE id = ?",
                (json.dumps(state, separators=(",", ":")), match_id),
            )
        original_result = _decorate(connection.execute("SELECT * FROM pool_matches WHERE id = ?", (match_id,)).fetchone(), state)
    _broadcast(original_result)
    if new_match:
        hub.broadcast(f"pool:{match_id}", {"type": "rematch-started", "match": new_match})
    return new_match or original_result


def _canonical_table(raw):
    if not isinstance(raw, dict):
        raise PoolError("The table state was not valid.")
    balls = raw.get("balls")
    if not isinstance(balls, list) or len(balls) != 16:
        raise PoolError("The table state is missing its 16 balls.")
    clean = []
    for item in balls:
        if not isinstance(item, dict):
            raise PoolError("The table state was not valid.")
        try:
            number = int(item["n"])
            x, y = float(item["x"]), float(item["y"])
        except (KeyError, TypeError, ValueError, OverflowError):
            raise PoolError("The table state contains invalid ball coordinates.") from None
        if not math.isfinite(x) or not math.isfinite(y) or number < 0 or number > 15:
            raise PoolError("The table state contains invalid ball coordinates.")
        if not item.get("in") and not (75 <= x <= 1125 and 75 <= y <= 585):
            raise PoolError("A ball was reported outside the playing surface.")
        clean.append({"n": number, "x": round(x, 3), "y": round(y, 3), "in": bool(item.get("in"))})
    if sorted(item["n"] for item in clean) != list(range(16)):
        raise PoolError("The table state contains duplicate or missing balls.")
    try:
        current = int(raw.get("cur"))
    except (TypeError, ValueError):
        raise PoolError("The turn state was invalid.") from None
    if current not in (0, 1):
        raise PoolError("The turn state was invalid.")
    groups = raw.get("groups")
    if not isinstance(groups, list) or len(groups) != 2 or any(group not in (None, "s", "t") for group in groups):
        raise PoolError("The table groups were invalid.")
    miss = raw.get("miss", [0, 0])
    if not isinstance(miss, list) or len(miss) != 2:
        miss = [0, 0]
    try:
        miss = [max(0, min(3, int(item))) for item in miss]
    except (TypeError, ValueError):
        miss = [0, 0]
    winner = raw.get("winner")
    if winner is not None:
        try:
            winner = int(winner)
        except (TypeError, ValueError):
            raise PoolError("The reported winner was invalid.") from None
        if winner not in (0, 1):
            raise PoolError("The reported winner was invalid.")
    return {"balls": clean, "cur": current, "groups": groups, "miss": miss, "broke": bool(raw.get("broke")), "over": bool(raw.get("over")), "placing": bool(raw.get("placing")), "winner": winner}


def submit_shot(connection, match_id, user_id, action, turn_seconds):
    try:
        angle, power = float(action.get("angle")), float(action.get("power"))
        spin, side_spin = float(action.get("spin", 0)), float(action.get("sideSpin", 0))
    except (TypeError, ValueError, OverflowError):
        raise PoolError("That shot was not valid.") from None
    if not all(math.isfinite(value) for value in (angle, power, spin, side_spin)) or power < 0.25 or power > 11 or abs(spin) > 1 or abs(side_spin) > 1:
        raise PoolError("Aim, power, or spin is outside the allowed range.")
    with _transaction(connection):
        row = connection.execute("SELECT * FROM pool_matches WHERE id = ? FOR UPDATE", (match_id,)).fetchone()
        if not row or row["status"] != "active":
            raise PoolError("This Pool match is not active.")
        if row["turn_deadline"] is None or float(row["turn_deadline"]) <= time.time():
            raise PoolError("This shot deadline expired; the server is advancing the match.")
        state = json.loads(row["state_json"] or "{}")
        if state.get("pendingShot"):
            raise PoolError("The previous shot is still being confirmed by both players.")
        actor = state.get("players", [])[int(state.get("currentPlayerIndex", 0))]
        if int(actor["userId"]) != int(user_id):
            raise PoolError("It is not your turn.")
        table = state.get("table") or _initial_table()
        try:
            cue_x, cue_y = float(action.get("cueX")), float(action.get("cueY"))
        except (TypeError, ValueError, OverflowError):
            raise PoolError("The cue position was not valid.") from None
        if not math.isfinite(cue_x) or not math.isfinite(cue_y) or not (75 <= cue_x <= 1125 and 75 <= cue_y <= 585):
            raise PoolError("Place the cue ball inside the table.")
        cue = next((ball for ball in table.get("balls", []) if int(ball.get("n", -1)) == 0), None)
        if not cue:
            raise PoolError("The cue ball is missing from the table state.")
        if table.get("placing"):
            if any(not ball.get("in") and int(ball.get("n", 0)) != 0 and math.hypot(cue_x - float(ball["x"]), cue_y - float(ball["y"])) < 27):
                raise PoolError("The cue ball cannot overlap another ball.")
        elif abs(cue_x - float(cue["x"])) > 0.5 or abs(cue_y - float(cue["y"])) > 0.5:
            raise PoolError("The cue ball cannot be repositioned on this shot.")
        seq = int(state.get("shotSequence", 0)) + 1
        state["shotSequence"] = seq
        state["pendingShot"] = {"sequence": seq, "userId": int(user_id), "action": {"angle": angle, "power": power, "spin": spin, "sideSpin": side_spin, "cueX": cue_x, "cueY": cue_y}, "confirmations": {}, "verifyDeadline": time.time() + 90}
        _save(connection, match_id, "active", state, row["turn_deadline"])
        _event(connection, match_id, user_id, "shot", state["pendingShot"])
        result = _decorate(connection.execute("SELECT * FROM pool_matches WHERE id = ?", (match_id,)).fetchone(), state)
    _broadcast(result, "shot")
    return result


def confirm_table(connection, match_id, user_id, sequence, raw_table, turn_seconds):
    table = _canonical_table(raw_table)
    with _transaction(connection):
        row = connection.execute("SELECT * FROM pool_matches WHERE id = ? FOR UPDATE", (match_id,)).fetchone()
        if not row or row["status"] != "active":
            raise PoolError("This Pool match is not active.")
        state = json.loads(row["state_json"] or "{}")
        pending = state.get("pendingShot")
        if not pending or int(pending.get("sequence", -1)) != int(sequence):
            raise PoolError("This shot has already been confirmed or replaced.")
        if not connection.execute("SELECT 1 FROM pool_players WHERE match_id = ? AND user_id = ?", (match_id, user_id)).fetchone():
            raise PoolError("You are not a player in this match.")
        confirmations = pending.setdefault("confirmations", {})
        confirmations[str(int(user_id))] = table
        if len(confirmations) < 2:
            _save(connection, match_id, "active", state, row["turn_deadline"])
            result = _decorate(connection.execute("SELECT * FROM pool_matches WHERE id = ?", (match_id,)).fetchone(), state)
            terminal = False
        else:
            values = list(confirmations.values())
            if values[0] != values[1]:
                state["phase"] = "disputed"
                state["pendingShot"] = None
                state["message"] = "The two table replays did not match. Entry stakes were returned to both players."
                _refund_match(connection, match_id, state)
                _save(connection, match_id, "disputed", state, None)
                _event(connection, match_id, None, "table_disputed", {"sequence": int(sequence)})
                result = _decorate(connection.execute("SELECT * FROM pool_matches WHERE id = ?", (match_id,)).fetchone(), state)
                terminal = True
            else:
                state["table"] = table
                state["pendingShot"] = None
                state["currentPlayerIndex"] = table["cur"]
                state["turn"] = int(state.get("turn", 1)) + 1
                if table["over"]:
                    winner = table.get("winner")
                    if winner not in (0, 1):
                        # Defensive fallback; the game reports the actual 8-ball result.
                        shooter_index = next((index for index, player in enumerate(state["players"]) if int(player["userId"]) == int(pending["userId"])), 0)
                        winner = 1 - shooter_index
                    state["winnerId"] = int(state["players"][winner]["userId"])
                    state["message"] = f"{state['players'][winner]['name']} wins the 8-ball match."
                    state["phase"] = "completed"
                    _save(connection, match_id, "completed", state, None)
                    _settle_match(connection, match_id, row, state)
                    _event(connection, match_id, None, "match_complete", {"winnerId": state["winnerId"]})
                    terminal = True
                else:
                    state["message"] = f"{state['players'][table['cur']]['name']} to shoot."
                    _save(connection, match_id, "active", state, time.time() + turn_seconds)
                    _event(connection, match_id, user_id, "shot_confirmed", {"sequence": int(sequence), "turn": state["turn"]})
                    terminal = False
                result = _decorate(connection.execute("SELECT * FROM pool_matches WHERE id = ?", (match_id,)).fetchone(), state)
    _broadcast(result)
    return result


def _settle_match(connection, match_id, match, state):
    holds = connection.execute("SELECT user_id, amount, status FROM pool_wallet_holds WHERE match_id = ? FOR UPDATE", (match_id,)).fetchall()
    locked = [hold for hold in holds if hold["status"] == "locked"]
    if locked:
        pot = sum(int(hold["amount"]) for hold in locked)
        fee = pot * int(match["fee_percent"]) // 100
        prize = pot - fee
        winner_id = int(state["winnerId"])
        if prize:
            connection.execute("UPDATE wallets SET balance = balance + ? WHERE user_id = ?", (prize, winner_id))
            connection.execute("INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, ?, 'pool_prize', ?)", (winner_id, prize, f"8-ball Pool prize · {match_id}"))
        if fee:
            connection.execute("INSERT INTO pool_treasury_ledger (match_id, amount, description) VALUES (?, ?, ?)", (match_id, fee, "8-ball Pool match fee"))
        connection.execute("UPDATE pool_wallet_holds SET status = 'settled' WHERE match_id = ? AND status = 'locked'", (match_id,))
    winner = int(state["winnerId"])
    connection.execute("UPDATE pool_players SET ranking = CASE WHEN user_id = ? THEN 1 ELSE 2 END WHERE match_id = ?", (winner, match_id))


def _refund_match(connection, match_id, state):
    holds = connection.execute("SELECT user_id, amount FROM pool_wallet_holds WHERE match_id = ? AND status = 'locked' FOR UPDATE", (match_id,)).fetchall()
    for hold in holds:
        connection.execute("UPDATE wallets SET balance = balance + ? WHERE user_id = ?", (int(hold["amount"]), hold["user_id"]))
        connection.execute("INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, ?, 'pool_refund', ?)", (hold["user_id"], int(hold["amount"]), f"8-ball Pool refund · {match_id}"))
    connection.execute("UPDATE pool_wallet_holds SET status = 'released' WHERE match_id = ? AND status = 'locked'", (match_id,))


def _forfeit(connection, row, state, loser_index, reason):
    winner_index = 1 - loser_index
    state["winnerId"] = int(state["players"][winner_index]["userId"])
    state["message"] = f"{state['players'][loser_index]['name']} {reason}. {state['players'][winner_index]['name']} wins."
    state["phase"] = "completed"
    state["pendingShot"] = None
    table = state.get("table") or _initial_table()
    table["over"] = True
    table["winner"] = winner_index
    state["table"] = table
    _save(connection, row["id"], "completed", state, None)
    _settle_match(connection, row["id"], row, state)
    _event(connection, row["id"], int(state["players"][loser_index]["userId"]), "forfeit", {"winnerId": state["winnerId"], "reason": reason})
    return _decorate(connection.execute("SELECT * FROM pool_matches WHERE id = ?", (row["id"],)).fetchone(), state)


def leave_room(connection, user_id, match_id):
    result = None
    with _transaction(connection):
        row = connection.execute("SELECT * FROM pool_matches WHERE id = ? FOR UPDATE", (match_id,)).fetchone()
        if not row or row["status"] not in ("waiting", "active"):
            raise PoolError("This Pool room is already closed.")
        players = _participants(connection, match_id)
        seat = next((index for index, player in enumerate(players) if int(player["user_id"]) == int(user_id)), None)
        if seat is None:
            raise PoolError("You are not seated in this Pool room.")
        state = json.loads(row["state_json"] or "{}")
        if row["status"] == "active":
            result = _forfeit(connection, row, state, seat, "left the match")
        else:
            connection.execute("DELETE FROM pool_players WHERE match_id = ? AND user_id = ?", (match_id, user_id))
            remaining = _participants(connection, match_id)
            if not remaining:
                state = {"phase": "cancelled", "players": [], "turnSeconds": state.get("turnSeconds", 180)}
                _save(connection, match_id, "cancelled", state, None)
            else:
                connection.execute("UPDATE pool_players SET seat_index = 0 WHERE match_id = ? AND user_id = ?", (match_id, remaining[0]["user_id"]))
                state["phase"] = "waiting"
                state["players"] = [{"userId": int(remaining[0]["user_id"]), "seat": 0, "name": remaining[0]["name"], "username": remaining[0]["username"] or "", "photoUrl": remaining[0]["photo_url"] or ""}]
                state["searchDeadline"] = time.time() + 120
                _save(connection, match_id, "waiting", state, None)
            _event(connection, match_id, user_id, "player_left", {"userId": int(user_id)})
            result = _decorate(connection.execute("SELECT * FROM pool_matches WHERE id = ?", (match_id,)).fetchone(), state)
    _broadcast(result)
    return result


def match_history(connection, user_id, limit=20):
    rows = connection.execute(
        """SELECT m.id, m.status, m.entry_birr, m.fee_percent, m.created_at, m.completed_at, p.ranking
        FROM pool_matches m JOIN pool_players p ON p.match_id = m.id WHERE p.user_id = ?
        AND m.status IN ('completed','disputed') ORDER BY COALESCE(m.completed_at,m.created_at) DESC LIMIT ?""",
        (user_id, limit),
    ).fetchall()
    result = []
    for row in rows:
        entry = int(row["entry_birr"])
        winner_prize = entry * 2 * (100 - int(row["fee_percent"])) // 100
        outcome = "refunded" if row["status"] in ("cancelled", "disputed") else "win" if row["ranking"] == 1 else "loss"
        result.append({"id": str(row["id"]), "status": row["status"], "entryBirr": entry, "feePercent": int(row["fee_percent"]), "prizeBirr": winner_prize if outcome == "win" else 0, "netBirr": (winner_prize - entry) if outcome == "win" else (-entry if outcome == "loss" else 0), "outcome": outcome, "createdAt": row["created_at"], "completedAt": row["completed_at"], "rank": row["ranking"]})
    return result


def recent_wins(connection, user_id=None, limit=12):
    rows = connection.execute(
        """SELECT m.id, m.entry_birr, m.fee_percent, m.completed_at, u.first_name AS name, p.user_id
        FROM pool_matches m JOIN pool_players p ON p.match_id = m.id AND p.ranking = 1 JOIN users u ON u.id = p.user_id
        WHERE m.status = 'completed' AND m.is_public = 1 AND m.entry_birr > 0 ORDER BY m.completed_at DESC LIMIT ?""",
        (limit,),
    ).fetchall()
    return [{"id": str(row["id"]), "name": f"{str(row['name'] or 'Player')[:1]}•••", "prizeBirr": int(row["entry_birr"]) * 2 * (100 - int(row["fee_percent"])) // 100, "completedAt": row["completed_at"], "isSelf": user_id is not None and int(row["user_id"]) == int(user_id)} for row in rows]


def expire_due_turns(connection_factory, turn_seconds, match_id=None):
    connection = connection_factory()
    try:
        now = time.time()
        waiting_rows = connection.execute("SELECT id FROM pool_matches WHERE status = 'waiting' AND is_public = 1").fetchall()
        for waiting in waiting_rows:
            room_id = str(waiting["id"])
            result = None
            with _transaction(connection):
                row = connection.execute("SELECT * FROM pool_matches WHERE id = ? FOR UPDATE", (room_id,)).fetchone()
                if not row or row["status"] != "waiting":
                    continue
                state = json.loads(row["state_json"] or "{}")
                if float(state.get("searchDeadline", now + 1)) <= now:
                    state["phase"] = "cancelled"
                    state["message"] = "Quick match search expired. No entry was charged."
                    _save(connection, room_id, "cancelled", state, None)
                    _event(connection, room_id, None, "search_expired", {})
                    result = _decorate(connection.execute("SELECT * FROM pool_matches WHERE id = ?", (room_id,)).fetchone(), state)
            if result:
                _broadcast(result)
        if match_id:
            rows = connection.execute("SELECT id FROM pool_matches WHERE id = ? AND status = 'active'", (match_id,)).fetchall()
        else:
            rows = connection.execute("SELECT id FROM pool_matches WHERE status = 'active' AND (turn_deadline <= ? OR state_json LIKE ?)", (now, "%verifyDeadline%")).fetchall()
        for item in rows:
            room_id = str(item["id"])
            result = None
            with _transaction(connection):
                row = connection.execute("SELECT * FROM pool_matches WHERE id = ? FOR UPDATE", (room_id,)).fetchone()
                if not row or row["status"] != "active":
                    continue
                state = json.loads(row["state_json"] or "{}")
                pending = state.get("pendingShot")
                if pending and float(pending.get("verifyDeadline", 0)) <= now:
                    state["phase"] = "disputed"
                    state["pendingShot"] = None
                    state["message"] = "The shot could not be confirmed by both players. Entry stakes were returned."
                    _refund_match(connection, room_id, state)
                    _save(connection, room_id, "disputed", state, None)
                    _event(connection, room_id, None, "table_disputed", {})
                    result = _decorate(connection.execute("SELECT * FROM pool_matches WHERE id = ?", (room_id,)).fetchone(), state)
                elif row["turn_deadline"] is not None and float(row["turn_deadline"]) <= now and not pending:
                    current = int(state.get("currentPlayerIndex", 0))
                    result = _forfeit(connection, row, state, current, "ran out of time")
            if result:
                _broadcast(result)
    finally:
        connection.close()
