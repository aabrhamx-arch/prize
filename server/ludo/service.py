"""Persistent room, wallet and turn services for multiplayer Ludo."""

from __future__ import annotations

import json
import secrets
import time
from contextlib import contextmanager

from . import engine
from .realtime import hub


class LudoError(ValueError):
    """A request cannot be applied to the current match or wallet."""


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


def _decode(row):
    state = json.loads(row["state_json"])
    if row["turn_deadline"] is not None:
        state["turnDeadline"] = float(row["turn_deadline"])
    state["finishTarget"] = int(row["finish_target"])
    state["matchId"] = str(row["id"])
    state["status"] = row["status"]
    state["seatCount"] = int(row["seat_count"])
    state["isPublic"] = bool(row["is_public"])
    state["entryBirr"] = int(row["entry_birr"])
    state["feePercent"] = int(row["fee_percent"])
    state["createdAt"] = row["created_at"]
    state["serverNow"] = time.time()
    return state


def _save(connection, match_id: str, status: str, state: dict):
    deadline = state.get("turnDeadline")
    connection.execute(
        "UPDATE ludo_matches SET status = ?, state_json = ?, turn_deadline = ?, updated_at = CAST(CURRENT_TIMESTAMP AS TEXT), started_at = CASE WHEN ? = 'active' AND started_at IS NULL THEN CAST(CURRENT_TIMESTAMP AS TEXT) ELSE started_at END, completed_at = CASE WHEN ? = 'completed' THEN CAST(CURRENT_TIMESTAMP AS TEXT) ELSE completed_at END WHERE id = ?",
        (status, json.dumps(state, separators=(",", ":")), deadline, status, status, match_id),
    )


def _event(connection, match_id: str, user_id, kind: str, payload: dict):
    connection.execute(
        "INSERT INTO ludo_events (match_id, user_id, event_type, payload_json) VALUES (?, ?, ?, ?)",
        (match_id, user_id, kind, json.dumps(payload, separators=(",", ":"))),
    )


def _persist_rankings(connection, match_id: str, state: dict) -> None:
    for ranking in state.get("rankings", []):
        connection.execute(
            "UPDATE ludo_players SET ranking = ? WHERE match_id = ? AND user_id = ?",
            (ranking["rank"], match_id, ranking["userId"]),
        )


def _join_match(connection, match, user: dict, turn_seconds: int, fee_percent: int, paid_matches: bool):
    match_id = str(match["id"])
    connection.execute("SELECT id FROM ludo_matches WHERE id = ? FOR UPDATE", (match_id,)).fetchone()
    match = connection.execute("SELECT * FROM ludo_matches WHERE id = ?", (match_id,)).fetchone()
    if not match:
        raise LudoError("This room was not found.")
    existing = connection.execute("SELECT user_id, ranking FROM ludo_players WHERE match_id = ? AND user_id = ?", (match_id, user["id"])).fetchone()
    if existing:
        if existing["ranking"] is not None:
            raise LudoError("You already left or finished this match.")
        return _decode(match)
    if match["status"] != "waiting":
        raise LudoError("This room is no longer waiting for players.")
    count = connection.execute("SELECT COUNT(*) AS n FROM ludo_players WHERE match_id = ?", (match_id,)).fetchone()["n"]
    if count >= match["seat_count"]:
        raise LudoError("This room is full.")
    entry_birr = int(match["entry_birr"])
    if entry_birr and not paid_matches:
        raise LudoError("Paid Ludo matches are disabled by the owner.")
    if entry_birr:
        wallet = connection.execute("SELECT balance FROM wallets WHERE user_id = ? FOR UPDATE", (user["id"],)).fetchone()
        if wallet is None or int(wallet["balance"]) < entry_birr:
            raise LudoError(f"You need at least Br {entry_birr} available to join this match.")
    colors = ("red", "yellow") if match["seat_count"] == 2 else engine.COLORS
    color = colors[count]
    connection.execute(
        "INSERT INTO ludo_players (match_id, user_id, seat_index, color) VALUES (?, ?, ?, ?)",
        (match_id, user["id"], count, color),
    )
    count += 1
    if count < match["seat_count"]:
        prior_state = json.loads(match["state_json"] or "{}")
        search_deadline = prior_state.get("searchDeadline")
        if not isinstance(search_deadline, (int, float)) or search_deadline <= 0:
            search_deadline = time.time() + 120
        wait_state = {
            "phase": "waiting", "players": [], "currentPlayerIndex": 0,
            "rankings": [], "turnSeconds": turn_seconds, "finishTarget": int(match["finish_target"]),
            "searchDeadline": float(search_deadline),
        }
        players = connection.execute(
            "SELECT p.user_id, p.color, u.first_name AS name, u.username FROM ludo_players p JOIN users u ON u.id = p.user_id WHERE p.match_id = ? ORDER BY p.seat_index",
            (match_id,),
        ).fetchall()
        wait_state["players"] = [{"userId": int(p["user_id"]), "name": p["name"], "username": p["username"] or "", "color": p["color"]} for p in players]
        _save(connection, match_id, "waiting", wait_state)
        _event(connection, match_id, user["id"], "player_joined", {"userId": int(user["id"]), "name": user["first_name"]})
        return wait_state | {"matchId": match_id, "status": "waiting", "seatCount": int(match["seat_count"]), "isPublic": bool(match["is_public"]), "entryBirr": int(match["entry_birr"]), "feePercent": int(match["fee_percent"]), "createdAt": match["created_at"]}

    participants = connection.execute(
        "SELECT p.user_id, p.color, u.first_name AS name, u.username FROM ludo_players p JOIN users u ON u.id = p.user_id WHERE p.match_id = ? ORDER BY p.seat_index",
        (match_id,),
    ).fetchall()
    for participant in participants:
        wallet = connection.execute("SELECT balance FROM wallets WHERE user_id = ? FOR UPDATE", (participant["user_id"],)).fetchone()
        if wallet is None or int(wallet["balance"]) < int(match["entry_birr"]):
            raise LudoError(f"{participant['name']} needs at least Br {int(match['entry_birr'])} available to start this match.")
    state = engine.create_state([
        {"userId": int(p["user_id"]), "name": p["name"], "username": p["username"]}
        for p in participants
    ], turn_seconds=turn_seconds, finish_target=int(match["finish_target"]))
    state["players"] = [dict(player, color=participant["color"]) for player, participant in zip(state["players"], participants)]
    state["turnDeadline"] = time.time() + turn_seconds
    for participant in participants:
        amount = int(match["entry_birr"])
        if amount:
            connection.execute("UPDATE wallets SET balance = balance - ? WHERE user_id = ?", (amount, participant["user_id"]))
            connection.execute(
                "INSERT INTO ludo_wallet_holds (match_id, user_id, amount, status) VALUES (?, ?, ?, 'locked')",
                (match_id, participant["user_id"], amount),
            )
            connection.execute(
                "INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, ?, 'ludo_entry', ?)",
                (participant["user_id"], -amount, f"Ludo match entry · {match_id}"),
            )
    connection.execute("UPDATE ludo_players SET joined_at = CAST(CURRENT_TIMESTAMP AS TEXT) WHERE match_id = ?", (match_id,))
    _save(connection, match_id, "active", state)
    _event(connection, match_id, None, "match_started", {"seatCount": int(match["seat_count"]), "entryBirr": int(match["entry_birr"])})
    return state | {"matchId": match_id, "status": "active", "seatCount": int(match["seat_count"]), "isPublic": bool(match["is_public"]), "entryBirr": int(match["entry_birr"]), "feePercent": int(match["fee_percent"]), "createdAt": match["created_at"]}


def matchmaking(connection, user: dict, seat_count: int, entry_birr: int, turn_seconds: int, fee_percent: int, paid_matches: bool, finish_target: int = 2) -> dict:
    if seat_count not in (2, 4):
        raise LudoError("Choose either a two-player or four-player match.")
    if finish_target not in (1, 2):
        raise LudoError("Choose a one-pin or two-pin finish.")
    if entry_birr < 0 or entry_birr > 1_000_000:
        raise LudoError("Entry must be between Br 0 and Br 1,000,000.")
    if entry_birr and not paid_matches:
        raise LudoError("Paid matches are currently disabled. Choose a free match.")
    with _transaction(connection):
        own = connection.execute(
            "SELECT m.* FROM ludo_matches m JOIN ludo_players p ON p.match_id = m.id WHERE m.status IN ('waiting','active') AND p.user_id = ? AND p.ranking IS NULL ORDER BY m.created_at DESC LIMIT 1 FOR UPDATE",
            (user["id"],),
        ).fetchone()
        if own:
            return _decode(own)
        candidate = connection.execute(
            "SELECT m.* FROM ludo_matches m WHERE m.status = 'waiting' AND m.is_public = 1 AND m.seat_count = ? AND m.entry_birr = ? AND m.finish_target = ? AND (SELECT COUNT(*) FROM ludo_players p WHERE p.match_id = m.id) < m.seat_count ORDER BY m.created_at LIMIT 1 FOR UPDATE",
            (seat_count, entry_birr, finish_target),
        ).fetchone()
        if candidate:
            result = _join_match(connection, candidate, user, turn_seconds, fee_percent, paid_matches)
        else:
            match_id = secrets.token_urlsafe(9)
            state = {"phase": "waiting", "players": [], "currentPlayerIndex": 0, "rankings": [], "turnSeconds": turn_seconds, "finishTarget": finish_target}
            connection.execute(
                "INSERT INTO ludo_matches (id, status, seat_count, entry_birr, finish_target, fee_percent, state_json) VALUES (?, 'waiting', ?, ?, ?, ?, ?)",
                (match_id, seat_count, entry_birr, finish_target, fee_percent, json.dumps(state, separators=(",", ":"))),
            )
            match = connection.execute("SELECT * FROM ludo_matches WHERE id = ?", (match_id,)).fetchone()
            result = _join_match(connection, match, user, turn_seconds, fee_percent, paid_matches)
    _broadcast_after_commit(result)
    return result


def open_rooms(connection, user_id: int, limit: int = 30) -> list[dict]:
    rows = connection.execute(
        """SELECT m.id, m.seat_count, m.entry_birr, m.finish_target, m.created_at,
        (SELECT COUNT(*) FROM ludo_players p WHERE p.match_id = m.id) AS players,
        EXISTS(SELECT 1 FROM ludo_players p WHERE p.match_id = m.id AND p.user_id = ? AND p.ranking IS NULL) AS joined
        FROM ludo_matches m WHERE m.status = 'waiting' AND m.is_public = 1
        ORDER BY m.created_at DESC LIMIT ?""",
        (user_id, limit),
    ).fetchall()
    return [dict(row) for row in rows]


def current_match(connection, user_id: int) -> dict | None:
    row = connection.execute(
        "SELECT m.* FROM ludo_matches m JOIN ludo_players p ON p.match_id = m.id WHERE m.status IN ('waiting','active') AND p.user_id = ? AND p.ranking IS NULL ORDER BY m.created_at DESC LIMIT 1",
        (user_id,),
    ).fetchone()
    return _decode(row) if row else None


def create_room(connection, user: dict, seat_count: int, entry_birr: int, turn_seconds: int, fee_percent: int, paid_matches: bool, finish_target: int = 2) -> dict:
    if seat_count not in (2, 4):
        raise LudoError("Choose either a two-player or four-player room.")
    if finish_target not in (1, 2):
        raise LudoError("Choose a one-pin or two-pin finish.")
    if entry_birr < 0 or entry_birr > 1_000_000:
        raise LudoError("Entry must be between Br 0 and Br 1,000,000.")
    if entry_birr and not paid_matches:
        raise LudoError("Paid matches are currently disabled. Choose a free room.")
    with _transaction(connection):
        own = connection.execute(
            "SELECT m.* FROM ludo_matches m JOIN ludo_players p ON p.match_id = m.id WHERE m.status IN ('waiting','active') AND p.user_id = ? AND p.ranking IS NULL ORDER BY m.created_at DESC LIMIT 1 FOR UPDATE",
            (user["id"],),
        ).fetchone()
        if own:
            return _decode(own)
        match_id = secrets.token_urlsafe(9)
        state = {"phase": "waiting", "players": [], "currentPlayerIndex": 0, "rankings": [], "turnSeconds": turn_seconds, "finishTarget": finish_target}
        connection.execute(
            "INSERT INTO ludo_matches (id, status, seat_count, is_public, entry_birr, finish_target, fee_percent, state_json) VALUES (?, 'waiting', ?, 0, ?, ?, ?, ?)",
            (match_id, seat_count, entry_birr, finish_target, fee_percent, json.dumps(state, separators=(",", ":"))),
        )
        match = connection.execute("SELECT * FROM ludo_matches WHERE id = ?", (match_id,)).fetchone()
        result = _join_match(connection, match, user, turn_seconds, fee_percent, paid_matches)
    _broadcast_after_commit(result)
    return result


def join_room(connection, user: dict, match_id: str, turn_seconds: int, fee_percent: int, paid_matches: bool) -> dict:
    with _transaction(connection):
        match = connection.execute("SELECT * FROM ludo_matches WHERE id = ? FOR UPDATE", (match_id,)).fetchone()
        if not match:
            raise LudoError("Room not found.")
        own = connection.execute(
            "SELECT m.id FROM ludo_matches m JOIN ludo_players p ON p.match_id = m.id WHERE m.status IN ('waiting','active') AND p.user_id = ? AND p.ranking IS NULL ORDER BY m.created_at DESC LIMIT 1 FOR UPDATE",
            (user["id"],),
        ).fetchone()
        if own and str(own["id"]) != str(match_id):
            raise LudoError("Finish or leave your current Ludo room before joining another one.")
        state = _join_match(connection, match, user, turn_seconds, fee_percent, paid_matches)
    _broadcast_after_commit(state)
    return state


def leave_waiting_room(connection, user_id: int, match_id: str, turn_seconds: int = 45) -> None:
    result = None
    with _transaction(connection):
        match = connection.execute("SELECT * FROM ludo_matches WHERE id = ? FOR UPDATE", (match_id,)).fetchone()
        if not match or match["status"] not in ("waiting", "active"):
            raise LudoError("This match can no longer be left.")
        seat = connection.execute("SELECT ranking FROM ludo_players WHERE match_id = ? AND user_id = ?", (match_id, user_id)).fetchone()
        if not seat:
            raise LudoError("You are not seated in this room.")

        if match["status"] == "active":
            state = json.loads(match["state_json"])
            player = next((item for item in state.get("players", []) if int(item["userId"]) == int(user_id)), None)
            if not player:
                raise LudoError("You are not a player in this match.")
            if player.get("rank") is not None:
                return

            used_ranks = {int(item["rank"]) for item in state.get("players", []) if item.get("rank") is not None}
            forfeit_rank = next(rank for rank in range(int(match["seat_count"]), 0, -1) if rank not in used_ranks)
            player["rank"] = forfeit_rank
            player["consecutiveSixes"] = 0
            state.setdefault("rankings", []).append({"userId": player["userId"], "name": player["name"], "color": player["color"], "rank": forfeit_rank})
            state["rankings"].sort(key=lambda ranking: ranking["rank"])
            state["dice"] = None
            state["validMoves"] = []

            active_players = [item for item in state["players"] if item.get("rank") is None]
            if len(active_players) == 1:
                last = active_players[0]
                used_ranks = {int(item["rank"]) for item in state["players"] if item.get("rank") is not None}
                last["rank"] = next(rank for rank in range(1, int(match["seat_count"]) + 1) if rank not in used_ranks)
                state["rankings"].append({"userId": last["userId"], "name": last["name"], "color": last["color"], "rank": last["rank"]})
                state["rankings"].sort(key=lambda ranking: ranking["rank"])
                if last["rank"] == 1:
                    state["winnerId"] = last["userId"]

            completed = not any(item.get("rank") is None for item in state["players"])
            if completed:
                state["phase"] = "completed"
                state["turnDeadline"] = None
            elif state["players"][state["currentPlayerIndex"]].get("rank") is not None:
                current_index = state["currentPlayerIndex"]
                for offset in range(1, len(state["players"]) + 1):
                    next_index = (current_index + offset) % len(state["players"])
                    if state["players"][next_index].get("rank") is None:
                        state["currentPlayerIndex"] = next_index
                        break
                state["turn"] = int(state.get("turn", 1)) + 1
                state["turnDeadline"] = time.time() + turn_seconds

            state["lastEvent"] = {"type": "player_forfeited", "userId": int(user_id), "rank": forfeit_rank, "message": f"{player['name']} left the match and forfeited their place."}
            status = "completed" if completed else "active"
            _save(connection, match_id, status, state)
            _event(connection, match_id, user_id, "player_forfeited", state["lastEvent"])
            if completed:
                _settle_match(connection, match_id, match, state)
            else:
                for ranking in state["rankings"]:
                    connection.execute("UPDATE ludo_players SET ranking = ? WHERE match_id = ? AND user_id = ?", (ranking["rank"], match_id, ranking["userId"]))
            result = state | {"matchId": str(match_id), "status": status, "seatCount": int(match["seat_count"]), "entryBirr": int(match["entry_birr"]), "feePercent": int(match["fee_percent"])}
        else:
            search_deadline = json.loads(match["state_json"] or "{}").get("searchDeadline")
            connection.execute("DELETE FROM ludo_players WHERE match_id = ? AND user_id = ?", (match_id, user_id))
            players = connection.execute(
                "SELECT p.user_id, u.first_name AS name, u.username FROM ludo_players p JOIN users u ON u.id = p.user_id WHERE p.match_id = ? ORDER BY p.seat_index",
                (match_id,),
            ).fetchall()
            _event(connection, match_id, user_id, "player_left", {"userId": int(user_id)})
            if not players:
                state = {"phase": "cancelled", "players": [], "rankings": [], "turnSeconds": turn_seconds}
                _save(connection, match_id, "cancelled", state)
                return
            colors = ("red", "yellow") if int(match["seat_count"]) == 2 else engine.COLORS
            remaining = connection.execute("SELECT user_id, seat_index FROM ludo_players WHERE match_id = ? ORDER BY seat_index", (match_id,)).fetchall()
            for player in remaining:
                connection.execute("UPDATE ludo_players SET seat_index = ? WHERE match_id = ? AND user_id = ?", (-int(player["seat_index"]) - 1, match_id, player["user_id"]))
            for index, player in enumerate(remaining):
                connection.execute("UPDATE ludo_players SET color = ? WHERE match_id = ? AND user_id = ?", (f"tmp_{index}", match_id, player["user_id"]))
            for index, player in enumerate(remaining):
                connection.execute("UPDATE ludo_players SET seat_index = ?, color = ? WHERE match_id = ? AND user_id = ?", (index, colors[index], match_id, player["user_id"]))
            state = {
                "phase": "waiting", "currentPlayerIndex": 0, "rankings": [], "turnSeconds": turn_seconds,
                "searchDeadline": float(search_deadline) if isinstance(search_deadline, (int, float)) and search_deadline > 0 else time.time() + 120,
                "players": [{"userId": int(player["user_id"]), "name": player["name"], "username": player["username"] or "", "color": colors[index]} for index, player in enumerate(players)],
            }
            _save(connection, match_id, "waiting", state)
            result = state | {"matchId": str(match_id), "status": "waiting", "seatCount": int(match["seat_count"]), "entryBirr": int(match["entry_birr"]), "feePercent": int(match["fee_percent"])}
    if result:
        _broadcast_after_commit(result)


def get_match(connection, match_id: str, user_id: int) -> dict:
    row = connection.execute("SELECT * FROM ludo_matches WHERE id = ?", (match_id,)).fetchone()
    if not row:
        raise LudoError("Match not found.")
    member = connection.execute("SELECT 1 FROM ludo_players WHERE match_id = ? AND user_id = ?", (match_id, user_id)).fetchone()
    if not member:
        raise LudoError("You are not a player in this match.")
    return _decode(row)


def match_history(connection, user_id: int, limit: int = 20) -> list[dict]:
    rows = connection.execute(
        """SELECT m.id, m.status, m.seat_count, m.entry_birr, m.fee_percent, m.created_at, m.completed_at,
        p.color, p.ranking, m.state_json FROM ludo_matches m JOIN ludo_players p ON p.match_id = m.id
        WHERE p.user_id = ? AND m.status IN ('completed','cancelled') ORDER BY m.completed_at DESC, m.created_at DESC LIMIT ?""",
        (user_id, limit),
    ).fetchall()
    result = []
    for row in rows:
        state = json.loads(row["state_json"])
        player = next((p for p in state.get("players", []) if p["userId"] == int(user_id)), {})
        rank = row["ranking"]
        entry = int(row["entry_birr"])
        prize = entry * int(row["seat_count"]) * (100 - int(row["fee_percent"])) // 100 if row["status"] == "completed" and rank == 1 else 0
        outcome = "cancelled" if row["status"] == "cancelled" else "win" if rank == 1 else "loss" if rank is not None else "unknown"
        net = prize - entry if outcome == "win" else -entry if outcome == "loss" else 0
        result.append({"id": row["id"], "status": row["status"], "seatCount": row["seat_count"], "entryBirr": entry, "feePercent": row["fee_percent"], "prizeBirr": prize, "netBirr": net, "outcome": outcome, "createdAt": row["created_at"], "completedAt": row["completed_at"], "color": row["color"], "rank": rank, "name": player.get("name", "Ludo match")})
    return result


def recent_wins(connection, user_id: int | None = None, limit: int = 12) -> list[dict]:
    rows = connection.execute(
        """SELECT m.id, m.entry_birr, m.seat_count, m.fee_percent, m.completed_at,
        u.first_name AS name, p.color, p.user_id AS winner_user_id
        FROM ludo_matches m
        JOIN ludo_players p ON p.match_id = m.id AND p.ranking = 1
        JOIN users u ON u.id = p.user_id
        WHERE m.status = 'completed' AND m.is_public = 1 AND m.entry_birr > 0
        ORDER BY m.completed_at DESC, m.created_at DESC LIMIT ?""",
        (limit,),
    ).fetchall()
    result = []
    for row in rows:
        first_name = str(row["name"] or "Player").strip()
        result.append({
            "id": str(row["id"]),
            "roundId": str(row["id"])[-8:],
            "name": f"{first_name[:1]}•••",
            "prizeBirr": int(row["entry_birr"]) * int(row["seat_count"]) * (100 - int(row["fee_percent"])) // 100,
            "completedAt": row["completed_at"],
            "color": row["color"],
            "isSelf": user_id is not None and int(row["winner_user_id"]) == int(user_id),
        })
    return result


def apply_action(connection, match_id: str, user_id: int, action: dict, turn_seconds: int) -> dict:
    action_type = action.get("type")
    with _transaction(connection):
        row = connection.execute("SELECT * FROM ludo_matches WHERE id = ? FOR UPDATE", (match_id,)).fetchone()
        if not row or row["status"] != "active":
            raise LudoError("This match is not active.")
        if row["turn_deadline"] is not None and float(row["turn_deadline"]) <= time.time():
            raise LudoError("This turn expired; the server is updating the game.")
        state = json.loads(row["state_json"])
        previous_player_index = int(state["currentPlayerIndex"])
        if action_type == "roll":
            state = engine.roll(state, user_id, secrets.randbelow(6) + 1)
        elif action_type == "move":
            try:
                token_index = int(action.get("token"))
            except (TypeError, ValueError):
                raise LudoError("Choose a token to move.") from None
            state = engine.move_token(state, user_id, token_index)
        else:
            raise LudoError("Unknown game action.")
        _persist_rankings(connection, match_id, state)
        if state["phase"] == "active":
            if int(state["currentPlayerIndex"]) != previous_player_index:
                state["turnDeadline"] = time.time() + turn_seconds
            else:
                state["turnDeadline"] = float(row["turn_deadline"] or (time.time() + turn_seconds))
        _save(connection, match_id, state["phase"], state)
        _event(connection, match_id, user_id, state["lastEvent"]["type"], state["lastEvent"])
        if state["phase"] == "completed":
            _settle_match(connection, match_id, row, state)
        result = state | {"matchId": match_id, "status": state["phase"], "seatCount": int(row["seat_count"]), "entryBirr": int(row["entry_birr"]), "feePercent": int(row["fee_percent"])}
    _broadcast_after_commit(result)
    return result


def _settle_match(connection, match_id: str, match, state: dict):
    holds = connection.execute("SELECT user_id, amount, status FROM ludo_wallet_holds WHERE match_id = ? FOR UPDATE", (match_id,)).fetchall()
    if holds and any(hold["status"] == "locked" for hold in holds):
        pot = sum(int(hold["amount"]) for hold in holds if hold["status"] == "locked")
        fee = pot * int(match["fee_percent"]) // 100
        prize = pot - fee
        winner_id = state.get("winnerId")
        if winner_id is not None and prize:
            connection.execute("UPDATE wallets SET balance = balance + ? WHERE user_id = ?", (prize, winner_id))
            connection.execute("INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, ?, 'ludo_prize', ?)", (winner_id, prize, f"Ludo match prize · {match_id}"))
        if fee:
            connection.execute("INSERT INTO ludo_treasury_ledger (match_id, amount, description) VALUES (?, ?, ?)", (match_id, fee, "Ludo match fee"))
        connection.execute("UPDATE ludo_wallet_holds SET status = 'settled' WHERE match_id = ? AND status = 'locked'", (match_id,))
    for rank in state.get("rankings", []):
        connection.execute("UPDATE ludo_players SET ranking = ? WHERE match_id = ? AND user_id = ?", (rank["rank"], match_id, rank["userId"]))


def expire_due_turns(connection_factory, turn_seconds: int, match_id: str | None = None) -> None:
    """Auto-play one expired turn, then forfeit after three missed turns."""
    connection = connection_factory()
    try:
        if match_id:
            rows = connection.execute(
                "SELECT id FROM ludo_matches WHERE id = ? AND status = 'active' AND turn_deadline <= ?",
                (match_id, time.time()),
            ).fetchall()
        else:
            rows = connection.execute("SELECT id FROM ludo_matches WHERE status = 'active' AND turn_deadline <= ?", (time.time(),)).fetchall()
        for due in rows:
            match_id = str(due["id"])
            with _transaction(connection):
                row = connection.execute("SELECT * FROM ludo_matches WHERE id = ? FOR UPDATE", (match_id,)).fetchone()
                if not row or row["status"] != "active" or row["turn_deadline"] is None or float(row["turn_deadline"]) > time.time():
                    continue
                state = json.loads(row["state_json"])
                actor = state["players"][state["currentPlayerIndex"]]
                actor_id = int(actor["userId"])
                actor_name = actor["name"]
                missed_turns = int(actor.get("missedTurns", 0)) + 1

                if missed_turns >= 3:
                    state = engine.timeout_forfeit(state, actor_id, missed_turns)
                    event = state["lastEvent"]
                    status = state["phase"]
                    state["turnDeadline"] = time.time() + turn_seconds if status == "active" else None
                    _persist_rankings(connection, match_id, state)
                    _save(connection, match_id, status, state)
                    _event(connection, match_id, actor_id, event["type"], event)
                    if status == "completed":
                        _settle_match(connection, match_id, row, state)
                    result = state | {"matchId": match_id, "status": status, "seatCount": int(row["seat_count"]), "entryBirr": int(row["entry_birr"]), "feePercent": int(row["fee_percent"])}
                else:
                    roll_value = None
                    moved_token = None
                    auto_rolled = state.get("dice") is None

                    if auto_rolled:
                        roll_value = secrets.randbelow(6) + 1
                        state = engine.roll(state, actor_id, roll_value)
                    else:
                        roll_value = int(state["dice"])

                    if state.get("phase") == "active" and state.get("dice") is not None and state.get("validMoves"):
                        moved_token = secrets.choice(state["validMoves"])
                        state = engine.move_token(state, actor_id, int(moved_token), allow_bonus=False)

                    actor_after = next((player for player in state["players"] if int(player["userId"]) == actor_id), None)
                    if actor_after is not None:
                        actor_after["missedTurns"] = missed_turns

                    event = state["lastEvent"]
                    event["autoPlayed"] = True
                    event["autoRolled"] = auto_rolled
                    event["autoRoll"] = roll_value
                    if moved_token is not None:
                        action = f"auto-rolled {roll_value} and moved one token" if auto_rolled else f"auto-moved one token after rolling {roll_value}"
                        event["message"] = f"{actor_name}'s turn expired. The server {action}; the turn passed to the next player. ({missed_turns}/3 missed turns)"
                    elif event.get("type") == "no_move":
                        event["message"] = f"{actor_name}'s turn expired. Auto-rolled {roll_value}; no legal move was available. ({missed_turns}/3 missed turns)"
                    elif event.get("type") == "three_sixes":
                        event["message"] = f"{actor_name}'s turn expired. The automatic roll passed the turn. ({missed_turns}/3 missed turns)"
                    else:
                        event["message"] = f"{actor_name}'s turn expired; the server auto-played once and passed the turn. ({missed_turns}/3 missed turns)"

                    status = state["phase"]
                    if status == "completed" and moved_token is not None:
                        event["message"] = f"{actor_name}'s turn expired; the server auto-played the winning move."
                    state["turnDeadline"] = time.time() + turn_seconds if status == "active" else None
                    _persist_rankings(connection, match_id, state)
                    _save(connection, match_id, status, state)
                    _event(connection, match_id, actor_id, "turn_timeout", event)
                    if status == "completed":
                        _settle_match(connection, match_id, row, state)
                    result = state | {"matchId": match_id, "status": status, "seatCount": int(row["seat_count"]), "entryBirr": int(row["entry_birr"]), "feePercent": int(row["fee_percent"])}
            _broadcast_after_commit(result)
    finally:
        connection.close()


def _broadcast_after_commit(state: dict):
    match_id = state.get("matchId")
    if match_id:
        state["serverNow"] = time.time()
        hub.broadcast(str(match_id), {"type": "state", "match": state})
