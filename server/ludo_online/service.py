"""Persistence, wallet settlement, and real-time orchestration for online Ludo."""

from __future__ import annotations

import json
import secrets
import time
from contextlib import contextmanager

from . import engine

try:
    from ..realtime import hub
except ImportError:  # Support `python server/app.py` local startup.
    from realtime import hub


class LudoOnlineError(ValueError):
    """A room, move, or wallet action cannot be applied."""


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


def _initial_state(seat_count, finish_target, turn_seconds, search_seconds=None):
    now = time.time()
    return {
        "phase": "waiting", "players": [], "seatCount": int(seat_count),
        "finishTarget": int(finish_target), "pawns": engine.empty_pawns(seat_count),
        "currentPlayerIndex": 0, "dieValue": None, "legalTokens": [],
        "turnSeconds": int(turn_seconds), "turn": 0, "missedTurns": [0] * seat_count,
        "turnDeadline": None, "searchDeadline": now + search_seconds if search_seconds else None,
        "lastEvent": {"seq": 0, "type": "waiting"}, "history": [], "rankings": [],
        "winnerUserId": None, "winnerIndex": None, "result": None, "message": "Waiting for players.",
    }


def _decode(row):
    return json.loads(row["state_json"] or "{}")


def _decorate(row, state=None):
    if not row:
        return None
    state = _decode(row) if state is None else state
    state.update({
        "matchId": str(row["id"]), "status": row["status"], "isPublic": bool(row["is_public"]),
        "seatCount": int(row["seat_count"]), "finishTarget": int(row["finish_target"]),
        "entryBirr": int(row["entry_birr"]), "feePercent": int(row["fee_percent"]),
        "createdAt": row["created_at"],
        "turnDeadline": float(row["turn_deadline"]) if row["turn_deadline"] is not None else None,
        "serverNow": time.time(),
    })
    return state


def _save(connection, match_id, status, state, deadline=None):
    state["turnDeadline"] = deadline
    connection.execute(
        "UPDATE ludo_online_matches SET status = ?, state_json = ?, turn_deadline = ?, updated_at = CAST(CURRENT_TIMESTAMP AS TEXT), completed_at = CASE WHEN ? IN ('completed','cancelled') THEN CAST(CURRENT_TIMESTAMP AS TEXT) ELSE completed_at END WHERE id = ?",
        (status, json.dumps(state, separators=(",", ":")), deadline, status, match_id),
    )


def _event(connection, match_id, user_id, event_type, payload):
    connection.execute(
        "INSERT INTO ludo_online_events (match_id, user_id, event_type, payload_json) VALUES (?, ?, ?, ?)",
        (match_id, user_id, event_type, json.dumps(payload, separators=(",", ":"))),
    )


def _mark(state, event_type, **payload):
    seq = int(state.get("lastEvent", {}).get("seq", 0)) + 1
    state["lastEvent"] = {"seq": seq, "type": event_type, **payload}
    return seq


def _broadcast(match, event_type="state"):
    if match:
        hub.broadcast(f"ludo-online:{match['matchId']}", {"type": event_type, "match": match})


def _participants(connection, match_id):
    return connection.execute(
        "SELECT p.user_id, p.seat_index, p.ranking, u.first_name AS name, u.username, u.photo_url FROM ludo_online_players p JOIN users u ON u.id = p.user_id WHERE p.match_id = ? ORDER BY p.seat_index",
        (match_id,),
    ).fetchall()


def _prepare_players(state, participants):
    colors = engine.colors_for(int(state["seatCount"]))
    missed = list(state.get("missedTurns") or [0] * len(colors))
    state["players"] = [
        {"userId": int(person["user_id"]), "seat": int(person["seat_index"]),
         "color": colors[int(person["seat_index"])], "name": person["name"],
         "username": person["username"] or "", "photoUrl": person["photo_url"] or "", "out": False}
        for person in participants
    ]
    if len(missed) < len(colors):
        missed.extend([0] * (len(colors) - len(missed)))
    state["missedTurns"] = missed[:len(colors)]
    state["pawns"] = {color: list(state.get("pawns", {}).get(color, [-1] * 4)) for color in colors}


def _find_current(connection, user_id):
    return connection.execute(
        "SELECT m.* FROM ludo_online_matches m JOIN ludo_online_players p ON p.match_id = m.id WHERE m.status IN ('waiting','active') AND p.user_id = ? ORDER BY m.created_at DESC LIMIT 1 FOR UPDATE",
        (user_id,),
    ).fetchone()


def _start_match(connection, row, participants, turn_seconds):
    match_id = str(row["id"])
    for player in participants:
        wallet = connection.execute("SELECT balance FROM wallets WHERE user_id = ? FOR UPDATE", (player["user_id"],)).fetchone()
        if wallet is None or int(wallet["balance"]) < int(row["entry_birr"]):
            raise LudoOnlineError(f"{player['name']} needs at least Br {int(row['entry_birr'])} to start this match.")
    state = _initial_state(row["seat_count"], row["finish_target"], turn_seconds)
    _prepare_players(state, participants)
    state.update(phase="roll", turn=1, message=f"{state['players'][0]['name']} starts.")
    for player in participants:
        amount = int(row["entry_birr"])
        if amount:
            connection.execute("UPDATE wallets SET balance = balance - ? WHERE user_id = ?", (amount, player["user_id"]))
            connection.execute("INSERT INTO ludo_online_wallet_holds (match_id, user_id, amount, status) VALUES (?, ?, ?, 'locked')", (match_id, player["user_id"], amount))
            connection.execute("INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, ?, 'ludo_online_entry', ?)", (player["user_id"], -amount, f"Online Ludo entry · {match_id}"))
    deadline = time.time() + turn_seconds
    _mark(state, "match_started", turn=1)
    _save(connection, match_id, "active", state, deadline)
    _event(connection, match_id, None, "match_started", {"entryBirr": int(row["entry_birr"]), "seatCount": int(row["seat_count"])})
    return state


def _join_locked(connection, row, user, turn_seconds):
    match_id = str(row["id"])
    row = connection.execute("SELECT * FROM ludo_online_matches WHERE id = ? FOR UPDATE", (match_id,)).fetchone()
    if not row or row["status"] != "waiting":
        raise LudoOnlineError("This room is no longer waiting for players.")
    if connection.execute("SELECT 1 FROM ludo_online_players WHERE match_id = ? AND user_id = ?", (match_id, user["id"])).fetchone():
        raise LudoOnlineError("You already joined this room.")
    current = _find_current(connection, user["id"])
    if current and str(current["id"]) != match_id:
        raise LudoOnlineError("Leave your current Ludo room before joining another one.")
    if int(row["entry_birr"]) and int(row["entry_birr"]) < 0:
        raise LudoOnlineError("Choose a valid entry amount.")
    if int(row["entry_birr"]):
        wallet = connection.execute("SELECT balance FROM wallets WHERE user_id = ? FOR UPDATE", (user["id"],)).fetchone()
        if wallet is None or int(wallet["balance"]) < int(row["entry_birr"]):
            raise LudoOnlineError(f"You need at least Br {int(row['entry_birr'])} available to join this table.")
    count = int(connection.execute("SELECT COUNT(*) AS n FROM ludo_online_players WHERE match_id = ?", (match_id,)).fetchone()["n"])
    if count >= int(row["seat_count"]):
        raise LudoOnlineError("This Ludo room is full.")
    connection.execute("INSERT INTO ludo_online_players (match_id, user_id, seat_index) VALUES (?, ?, ?)", (match_id, user["id"], count))
    participants = _participants(connection, match_id)
    old_state = _decode(row)
    state = _initial_state(row["seat_count"], row["finish_target"], turn_seconds, 120 if row["is_public"] else None)
    state["searchDeadline"] = old_state.get("searchDeadline")
    _prepare_players(state, participants)
    if len(participants) == int(row["seat_count"]):
        state = _start_match(connection, row, participants, turn_seconds)
    else:
        _mark(state, "player_joined", playerId=int(user["id"]))
        _save(connection, match_id, "waiting", state, None)
    _event(connection, match_id, user["id"], "player_joined", {"userId": int(user["id"]), "name": user["first_name"]})
    return _decorate(connection.execute("SELECT * FROM ludo_online_matches WHERE id = ?", (match_id,)).fetchone(), state)


def _validate_options(entry_birr, seat_count, finish_target, paid_matches):
    if not 0 <= int(entry_birr) <= 1_000_000:
        raise LudoOnlineError("Entry must be between Br 0 and Br 1,000,000.")
    if int(entry_birr) and not paid_matches:
        raise LudoOnlineError("Paid Ludo matches are currently disabled.")
    if int(seat_count) not in (2, 4):
        raise LudoOnlineError("Choose two or four players.")
    if int(finish_target) not in (1, 2, 4):
        raise LudoOnlineError("Choose a finish target of 1, 2, or 4 tokens.")


def _create(connection, user, entry_birr, seat_count, finish_target, turn_seconds, fee_percent, public):
    with _transaction(connection):
        own = _find_current(connection, user["id"])
        if own:
            if int(own["entry_birr"]) != int(entry_birr) or int(own["seat_count"]) != int(seat_count) or int(own["finish_target"]) != int(finish_target):
                raise LudoOnlineError("Leave your current Ludo room before changing match settings.")
            result = _decorate(own)
        else:
            match_id = secrets.token_urlsafe(9)
            state = _initial_state(seat_count, finish_target, turn_seconds, 120 if public else None)
            connection.execute(
                "INSERT INTO ludo_online_matches (id, status, is_public, seat_count, finish_target, entry_birr, fee_percent, state_json) VALUES (?, 'waiting', ?, ?, ?, ?, ?, ?)",
                (match_id, int(public), seat_count, finish_target, entry_birr, fee_percent, json.dumps(state, separators=(",", ":"))),
            )
            row = connection.execute("SELECT * FROM ludo_online_matches WHERE id = ?", (match_id,)).fetchone()
            result = _join_locked(connection, row, user, turn_seconds)
    _broadcast(result)
    return result


def matchmaking(connection, user, entry_birr, seat_count, finish_target, turn_seconds, fee_percent, paid_matches):
    _validate_options(entry_birr, seat_count, finish_target, paid_matches)
    with _transaction(connection):
        own = _find_current(connection, user["id"])
        if own:
            if own["status"] != "waiting" or (int(own["entry_birr"]), int(own["seat_count"]), int(own["finish_target"])) != (int(entry_birr), int(seat_count), int(finish_target)):
                raise LudoOnlineError("Leave your current Ludo room before starting another search.")
            result = _decorate(own)
        else:
            candidate = connection.execute(
                "SELECT m.* FROM ludo_online_matches m WHERE m.status = 'waiting' AND m.is_public = 1 AND m.entry_birr = ? AND m.seat_count = ? AND m.finish_target = ? AND (SELECT COUNT(*) FROM ludo_online_players p WHERE p.match_id = m.id) < m.seat_count ORDER BY m.created_at LIMIT 1 FOR UPDATE",
                (entry_birr, seat_count, finish_target),
            ).fetchone()
            if candidate:
                result = _join_locked(connection, candidate, user, turn_seconds)
            else:
                match_id = secrets.token_urlsafe(9)
                state = _initial_state(seat_count, finish_target, turn_seconds, 120)
                connection.execute(
                    "INSERT INTO ludo_online_matches (id, status, is_public, seat_count, finish_target, entry_birr, fee_percent, state_json) VALUES (?, 'waiting', 1, ?, ?, ?, ?, ?)",
                    (match_id, seat_count, finish_target, entry_birr, fee_percent, json.dumps(state, separators=(",", ":"))),
                )
                result = _join_locked(connection, connection.execute("SELECT * FROM ludo_online_matches WHERE id = ?", (match_id,)).fetchone(), user, turn_seconds)
    _broadcast(result)
    return result


def create_room(connection, user, entry_birr, seat_count, finish_target, turn_seconds, fee_percent, paid_matches):
    _validate_options(entry_birr, seat_count, finish_target, paid_matches)
    return _create(connection, user, entry_birr, seat_count, finish_target, turn_seconds, fee_percent, False)


def join_room(connection, user, match_id, turn_seconds):
    with _transaction(connection):
        row = connection.execute("SELECT * FROM ludo_online_matches WHERE id = ? FOR UPDATE", (match_id,)).fetchone()
        if not row:
            raise LudoOnlineError("Ludo room not found.")
        result = _join_locked(connection, row, user, turn_seconds)
    _broadcast(result)
    return result


def open_rooms(connection, user_id, limit=30):
    rows = connection.execute(
        """SELECT m.id, m.seat_count, m.finish_target, m.entry_birr, m.fee_percent, m.created_at,
        (SELECT COUNT(*) FROM ludo_online_players p WHERE p.match_id = m.id) AS players,
        EXISTS(SELECT 1 FROM ludo_online_players p WHERE p.match_id = m.id AND p.user_id = ?) AS joined
        FROM ludo_online_matches m WHERE m.status = 'waiting' AND m.is_public = 1 ORDER BY m.created_at DESC LIMIT ?""",
        (user_id, limit),
    ).fetchall()
    return [dict(row) for row in rows]


def current_match(connection, user_id):
    row = connection.execute(
        "SELECT m.* FROM ludo_online_matches m JOIN ludo_online_players p ON p.match_id = m.id WHERE m.status IN ('waiting','active') AND p.user_id = ? ORDER BY m.created_at DESC LIMIT 1",
        (user_id,),
    ).fetchone()
    return _decorate(row) if row else None


def get_match(connection, match_id, user_id):
    row = connection.execute("SELECT * FROM ludo_online_matches WHERE id = ?", (match_id,)).fetchone()
    if not row:
        raise LudoOnlineError("Ludo match not found.")
    if not connection.execute("SELECT 1 FROM ludo_online_players WHERE match_id = ? AND user_id = ?", (match_id, user_id)).fetchone():
        raise LudoOnlineError("You are not a player in this Ludo match.")
    return _decorate(row)


def _active_seats(state):
    return [index for index, player in enumerate(state["players"]) if not player.get("out")]


def _next_seat(state, seat):
    alive = _active_seats(state)
    if not alive:
        return None
    for step in range(1, len(state["players"]) + 1):
        candidate = (seat + step) % len(state["players"])
        if candidate in alive:
            return candidate
    return None


def _turn_to(state, seat, turn_seconds, event_type="turn_started"):
    state["currentPlayerIndex"] = seat
    state["phase"] = "roll"
    state["dieValue"] = None
    state["legalTokens"] = []
    state["turn"] = int(state.get("turn", 0)) + 1
    state["message"] = f"{state['players'][seat]['name']}'s turn."
    state["_deadline"] = time.time() + turn_seconds
    _mark(state, event_type, seat=seat, turn=state["turn"])


def _rank_players(state, winner_index):
    players = state["players"]
    other_seats = [i for i in range(len(players)) if i != winner_index]
    out_order = list(state.get("outOrder") or [])
    others = sorted(other_seats, key=lambda seat: (0 if seat in out_order else 1, -out_order.index(seat) if seat in out_order else seat))
    return [{"seat": winner_index, "userId": players[winner_index]["userId"], "name": players[winner_index]["name"], "rank": 1}] + [
        {"seat": seat, "userId": players[seat]["userId"], "name": players[seat]["name"], "rank": index + 2}
        for index, seat in enumerate(others)
    ]


def _refund(connection, match_id):
    holds = connection.execute("SELECT user_id, amount FROM ludo_online_wallet_holds WHERE match_id = ? AND status = 'locked' FOR UPDATE", (match_id,)).fetchall()
    for hold in holds:
        amount = int(hold["amount"])
        connection.execute("UPDATE wallets SET balance = balance + ? WHERE user_id = ?", (amount, hold["user_id"]))
        connection.execute("INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, ?, 'ludo_online_refund', ?)", (hold["user_id"], amount, f"Online Ludo refund · {match_id}"))
    connection.execute("UPDATE ludo_online_wallet_holds SET status = 'released' WHERE match_id = ? AND status = 'locked'", (match_id,))


def _finish(connection, match_id, row, state, winner_index, message):
    if winner_index is None:
        _refund(connection, match_id)
        state["result"] = "draw"
        state["rankings"] = [{"seat": i, "userId": p["userId"], "name": p["name"], "rank": i + 1} for i, p in enumerate(state["players"])]
    else:
        players = _participants(connection, match_id)
        entry, fee_percent = int(row["entry_birr"]), int(row["fee_percent"])
        total = entry * len(players)
        prize = total * (100 - fee_percent) // 100
        fee = total - prize
        winner_id = int(state["players"][winner_index]["userId"])
        if entry:
            connection.execute("UPDATE wallets SET balance = balance + ? WHERE user_id = ?", (prize, winner_id))
            connection.execute("INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, ?, 'ludo_online_prize', ?)", (winner_id, prize, f"Online Ludo prize · {match_id}"))
            if fee:
                connection.execute("INSERT INTO ludo_online_treasury_ledger (match_id, amount, description) VALUES (?, ?, ?)", (match_id, fee, "Online Ludo service fee"))
            connection.execute("UPDATE ludo_online_wallet_holds SET status = 'settled' WHERE match_id = ? AND status = 'locked'", (match_id,))
        state["winnerIndex"] = winner_index
        state["winnerUserId"] = winner_id
        state["prizeBirr"] = prize
        state["feeBirr"] = fee
        state["result"] = "win"
        state["rankings"] = _rank_players(state, winner_index)
    state["phase"] = "completed"
    state["message"] = message
    state.pop("_deadline", None)
    _mark(state, "match_completed", winnerIndex=winner_index, result=state.get("result"))
    for ranking in state["rankings"]:
        connection.execute("UPDATE ludo_online_players SET ranking = ? WHERE match_id = ? AND user_id = ?", (ranking["rank"], match_id, ranking["userId"]))
    _save(connection, match_id, "completed", state, None)
    _event(connection, match_id, None, "match_completed", {"winnerIndex": winner_index, "result": state.get("result")})
    return _decorate(connection.execute("SELECT * FROM ludo_online_matches WHERE id = ?", (match_id,)).fetchone(), state)


def _win_if_ready(connection, match_id, row, state, seat, message=""):
    player = state["players"][seat]
    home = state["pawns"][player["color"]].count(56)
    if home >= int(state["finishTarget"]):
        return _finish(connection, match_id, row, state, seat, message or f"{player['name']} finished {home} token{'s' if home != 1 else ''} and won.")
    alive = _active_seats(state)
    if len(alive) == 1:
        return _finish(connection, match_id, row, state, alive[0], message or f"{state['players'][alive[0]]['name']} wins by default.")
    return None


def roll(connection, match_id, user_id):
    with _transaction(connection):
        row = connection.execute("SELECT * FROM ludo_online_matches WHERE id = ? FOR UPDATE", (match_id,)).fetchone()
        if not row or row["status"] != "active":
            raise LudoOnlineError("This Ludo match is not active.")
        if row["turn_deadline"] is None or float(row["turn_deadline"]) <= time.time():
            raise LudoOnlineError("This turn expired. The server is advancing the game.")
        state = _decode(row)
        seat = int(state["currentPlayerIndex"])
        if int(state["players"][seat]["userId"]) != int(user_id):
            raise LudoOnlineError("It is not your turn.")
        if state["phase"] != "roll":
            raise LudoOnlineError("Choose one of your highlighted tokens.")
        die = engine.roll_die()
        choices = engine.legal_tokens(state, state["players"][seat]["color"], die)
        state["dieValue"] = die
        state["legalTokens"] = choices
        state["history"] = (list(state.get("history") or []) + [{"value": die, "color": state["players"][seat]["color"], "seat": seat}])[-3:]
        if choices:
            state["phase"] = "move"
            state["message"] = f"{state['players'][seat]['name']} rolled a {die}. Choose a token."
            _mark(state, "die_rolled", seat=seat, value=die, legalTokens=choices)
            _save(connection, match_id, "active", state, row["turn_deadline"])
            _event(connection, match_id, user_id, "die_rolled", {"value": die, "legalTokens": choices})
            result = _decorate(connection.execute("SELECT * FROM ludo_online_matches WHERE id = ?", (match_id,)).fetchone(), state)
        else:
            state["message"] = f"{state['players'][seat]['name']} rolled {die}; no token can move."
            next_seat = _next_seat(state, seat)
            _turn_to(state, next_seat, int(state["turnSeconds"]), "no_move")
            state["dieValue"] = die
            state["lastEvent"]["value"] = die
            _save(connection, match_id, "active", state, state.pop("_deadline"))
            _event(connection, match_id, user_id, "no_move", {"value": die})
            result = _decorate(connection.execute("SELECT * FROM ludo_online_matches WHERE id = ?", (match_id,)).fetchone(), state)
    _broadcast(result)
    return result


def move(connection, match_id, user_id, token, turn_seconds):
    try:
        token = int(token)
    except (TypeError, ValueError):
        raise LudoOnlineError("That token choice is invalid.") from None
    result = None
    with _transaction(connection):
        row = connection.execute("SELECT * FROM ludo_online_matches WHERE id = ? FOR UPDATE", (match_id,)).fetchone()
        if not row or row["status"] != "active":
            raise LudoOnlineError("This Ludo match is not active.")
        if row["turn_deadline"] is None or float(row["turn_deadline"]) <= time.time():
            raise LudoOnlineError("This turn expired. The server is advancing the game.")
        state = _decode(row)
        seat = int(state["currentPlayerIndex"])
        if int(state["players"][seat]["userId"]) != int(user_id):
            raise LudoOnlineError("It is not your turn.")
        if state["phase"] != "move":
            raise LudoOnlineError("Roll the die before moving a token.")
        details = engine.apply_move(state, token)
        state["legalTokens"] = []
        state["lastMove"] = details
        state["message"] = f"{state['players'][seat]['name']} moved a token."
        state["lastMoveSeq"] = _mark(state, "token_moved", **details)
        finished = _win_if_ready(connection, match_id, row, state, seat)
        if finished:
            result = finished
        elif details["extraRoll"]:
            state["phase"] = "roll"
            state["turn"] = int(state.get("turn", 0)) + 1
            state["message"] = f"{state['players'][seat]['name']} gets another roll."
            deadline = time.time() + turn_seconds
            _mark(state, "bonus_roll", seat=seat, turn=state["turn"])
            _save(connection, match_id, "active", state, deadline)
            _event(connection, match_id, user_id, "token_moved", details)
            result = _decorate(connection.execute("SELECT * FROM ludo_online_matches WHERE id = ?", (match_id,)).fetchone(), state)
        else:
            _turn_to(state, _next_seat(state, seat), turn_seconds)
            _save(connection, match_id, "active", state, state.pop("_deadline"))
            _event(connection, match_id, user_id, "token_moved", details)
            result = _decorate(connection.execute("SELECT * FROM ludo_online_matches WHERE id = ?", (match_id,)).fetchone(), state)
    _broadcast(result)
    return result


def _auto_turn(connection, row, state, turn_seconds, reason="timeout"):
    match_id = str(row["id"])
    seat = int(state["currentPlayerIndex"])
    player = state["players"][seat]
    missed = list(state.get("missedTurns") or [0] * len(state["players"]))
    missed[seat] = min(3, int(missed[seat]) + 1)
    state["missedTurns"] = missed
    state["outOrder"] = list(state.get("outOrder") or [])
    if missed[seat] >= 3:
        player["out"] = True
        state["outOrder"].append(seat)
        message = f"{player['name']} missed three turns and is out."
        _event(connection, match_id, player["userId"], "player_eliminated", {"missed": 3})
        _mark(state, "player_eliminated", seat=seat, missed=3)
        next_seat = _next_seat(state, seat)
        if next_seat is None or len(_active_seats(state)) == 1:
            winner = _active_seats(state)
            return _finish(connection, match_id, row, state, winner[0] if winner else None, message)
        state["message"] = message
        _turn_to(state, next_seat, turn_seconds, "player_eliminated")
        state["message"] = message
    else:
        die = engine.roll_die()
        color = player["color"]
        choices = engine.legal_tokens(state, color, die)
        state["dieValue"] = die
        state["history"] = (list(state.get("history") or []) + [{"value": die, "color": color, "seat": seat, "automatic": True}])[-3:]
        if choices:
            token = engine.auto_pick(state, color, die, choices)
            details = engine.apply_move(state, token)
            details["automatic"] = True
            state["lastMove"] = details
            state["legalTokens"] = []
            message = f"{player['name']} timed out; the server rolled {die} and moved token {token + 1} ({missed[seat]}/3)."
            if details["homeCount"] >= int(state["finishTarget"]):
                return _finish(connection, match_id, row, state, seat, f"{player['name']} completed the winning Ludo move.")
        else:
            message = f"{player['name']} timed out; the server rolled {die} with no legal move ({missed[seat]}/3)."
            state["legalTokens"] = []
            _mark(state, "auto_no_move", seat=seat, value=die, missed=missed[seat])
        next_seat = _next_seat(state, seat)
        _turn_to(state, next_seat, turn_seconds, "turn_started")
        state["message"] = message
        if choices:
            state["lastMoveSeq"] = _mark(state, "auto_move", **details, value=die, missed=missed[seat])
        else:
            _mark(state, "auto_no_move", seat=seat, value=die, missed=missed[seat])
    _save(connection, match_id, "active", state, state.pop("_deadline"))
    _event(connection, match_id, player["userId"], "turn_timeout", {"missed": missed[seat], "reason": reason})
    return _decorate(connection.execute("SELECT * FROM ludo_online_matches WHERE id = ?", (match_id,)).fetchone(), state)


def expire_due_turns(connection_factory, turn_seconds, match_id=None):
    connection = connection_factory()
    try:
        now = time.time()
        waiting = connection.execute("SELECT id FROM ludo_online_matches WHERE status = 'waiting' AND is_public = 1 AND state_json LIKE ?", ("%searchDeadline%",)).fetchall()
        for item in waiting:
            result = None
            with _transaction(connection):
                row = connection.execute("SELECT * FROM ludo_online_matches WHERE id = ? FOR UPDATE", (item["id"],)).fetchone()
                if row and row["status"] == "waiting":
                    state = _decode(row)
                    if state.get("searchDeadline") and float(state["searchDeadline"]) <= now:
                        state.update(phase="cancelled", message="Quick Ludo search expired. No entry was charged.")
                        _mark(state, "search_expired")
                        _save(connection, row["id"], "cancelled", state, None)
                        connection.execute("DELETE FROM ludo_online_players WHERE match_id = ?", (row["id"],))
                        _event(connection, row["id"], None, "search_expired", {})
                        result = _decorate(connection.execute("SELECT * FROM ludo_online_matches WHERE id = ?", (row["id"],)).fetchone(), state)
            if result:
                _broadcast(result)
        ids = [match_id] if match_id else [r["id"] for r in connection.execute("SELECT id FROM ludo_online_matches WHERE status = 'active' AND turn_deadline <= ?", (now,)).fetchall()]
        for room_id in ids:
            result = None
            with _transaction(connection):
                row = connection.execute("SELECT * FROM ludo_online_matches WHERE id = ? FOR UPDATE", (room_id,)).fetchone()
                if row and row["status"] == "active" and row["turn_deadline"] is not None and float(row["turn_deadline"]) <= time.time():
                    result = _auto_turn(connection, row, _decode(row), turn_seconds)
            if result:
                _broadcast(result)
    finally:
        connection.close()


def leave(connection, match_id, user_id, turn_seconds):
    result = None
    with _transaction(connection):
        row = connection.execute("SELECT * FROM ludo_online_matches WHERE id = ? FOR UPDATE", (match_id,)).fetchone()
        if not row:
            raise LudoOnlineError("Ludo room not found.")
        if not connection.execute("SELECT 1 FROM ludo_online_players WHERE match_id = ? AND user_id = ?", (match_id, user_id)).fetchone():
            raise LudoOnlineError("You are not in this Ludo room.")
        state = _decode(row)
        if row["status"] == "waiting":
            connection.execute("DELETE FROM ludo_online_players WHERE match_id = ? AND user_id = ?", (match_id, user_id))
            remaining = _participants(connection, match_id)
            if not remaining:
                state.update(phase="cancelled", message="Room closed.")
                _save(connection, match_id, "cancelled", state, None)
            else:
                _prepare_players(state, remaining)
                _mark(state, "player_left", userId=int(user_id))
                _save(connection, match_id, "waiting", state, None)
                result = _decorate(connection.execute("SELECT * FROM ludo_online_matches WHERE id = ?", (match_id,)).fetchone(), state)
        elif row["status"] == "active":
            seat = next((i for i, p in enumerate(state["players"]) if int(p["userId"]) == int(user_id)), None)
            if seat is None:
                raise LudoOnlineError("You are not seated in this Ludo match.")
            state.setdefault("outOrder", []).append(seat)
            state["players"][seat]["out"] = True
            state["missedTurns"][seat] = 3
            _event(connection, match_id, user_id, "player_resigned", {"seat": seat})
            _mark(state, "player_resigned", seat=seat)
            alive = _active_seats(state)
            if len(alive) == 1:
                result = _finish(connection, match_id, row, state, alive[0], f"{state['players'][seat]['name']} left the match.")
            elif seat == int(state["currentPlayerIndex"]):
                _turn_to(state, _next_seat(state, seat), turn_seconds, "player_resigned")
                state["message"] = f"{state['players'][seat]['name']} left the match."
                _save(connection, match_id, "active", state, state.pop("_deadline"))
                result = _decorate(connection.execute("SELECT * FROM ludo_online_matches WHERE id = ?", (match_id,)).fetchone(), state)
            else:
                _save(connection, match_id, "active", state, row["turn_deadline"])
                result = _decorate(connection.execute("SELECT * FROM ludo_online_matches WHERE id = ?", (match_id,)).fetchone(), state)
        else:
            raise LudoOnlineError("This Ludo match has already ended.")
    if result:
        _broadcast(result)
    return result


def history(connection, user_id, limit=20):
    rows = connection.execute(
        """SELECT m.id, m.seat_count, m.finish_target, m.entry_birr, m.fee_percent, m.created_at,
        m.completed_at, p.ranking, m.state_json
        FROM ludo_online_matches m JOIN ludo_online_players p ON p.match_id = m.id
        WHERE p.user_id = ? AND m.status = 'completed'
        ORDER BY COALESCE(m.completed_at,m.created_at) DESC LIMIT ?""",
        (user_id, limit),
    ).fetchall()
    result = []
    for row in rows:
        entry = int(row["entry_birr"])
        state = json.loads(row["state_json"] or "{}")
        outcome = "draw" if state.get("result") == "draw" else "win" if row["ranking"] == 1 else "loss"
        prize = entry * int(row["seat_count"]) * (100 - int(row["fee_percent"])) // 100 if outcome == "win" else 0
        result.append({
            "id": str(row["id"]), "seatCount": int(row["seat_count"]), "finishTarget": int(row["finish_target"]),
            "entryBirr": entry, "feePercent": int(row["fee_percent"]), "prizeBirr": prize,
            "netBirr": prize - entry if outcome == "win" else (-entry if outcome == "loss" else 0),
            "outcome": outcome, "createdAt": row["created_at"], "completedAt": row["completed_at"],
        })
    return result
