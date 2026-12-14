"""Server-authoritative matchmaking, wallet settlement, and 8-ball rules."""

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


class PoolOnlineError(ValueError):
    """A room, shot, or wallet action cannot be applied."""


WIDTH, HEIGHT = 1200.0, 660.0
RAIL, BALL_RADIUS, POCKET_RADIUS = 62.0, 13.0, 23.0
LEFT, TOP, RIGHT, BOTTOM = RAIL, RAIL, WIDTH - RAIL, HEIGHT - RAIL
HEAD = LEFT + (RIGHT - LEFT) * 0.25
POCKETS = (
    (LEFT + 4, TOP + 4), (WIDTH / 2, TOP - 4), (RIGHT - 4, TOP + 4),
    (LEFT + 4, BOTTOM - 4), (WIDTH / 2, BOTTOM + 4), (RIGHT - 4, BOTTOM - 4),
)
RACK_ORDER = [1, 9, 2, 10, 8, 3, 11, 4, 12, 5, 13, 6, 14, 7, 15]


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


def _rack():
    balls = [{"n": 0, "x": HEAD, "y": HEIGHT / 2, "in": False}]
    start_x = LEFT + (RIGHT - LEFT) * 0.74
    index = 0
    for column in range(5):
        for row in range(column + 1):
            balls.append({
                "n": RACK_ORDER[index],
                "x": start_x + column * BALL_RADIUS * 1.75,
                "y": HEIGHT / 2 + (row - column / 2) * BALL_RADIUS * 2.02,
                "in": False,
            })
            index += 1
    return balls


def _initial_state(turn_seconds, search_seconds=None):
    now = time.time()
    return {
        "phase": "waiting", "gameCode": "pool-online", "players": [],
        "turnSeconds": int(turn_seconds),
        "searchDeadline": now + search_seconds if search_seconds else None,
        "currentPlayerIndex": 0, "missedTurns": [0, 0], "turn": 0,
        "balls": _rack(), "groups": [None, None], "broke": False,
        "placing": False, "pocketedBySeat": [[], []],
        "winnerIndex": None, "result": None, "message": "",
    }


def _decorate(row, state=None):
    if not row:
        return None
    state = json.loads(row["state_json"] or "{}") if state is None else state
    state.update({
        "matchId": str(row["id"]), "gameCode": "pool-online",
        "status": row["status"], "isPublic": bool(row["is_public"]),
        "entryBirr": int(row["entry_birr"]), "feePercent": int(row["fee_percent"]),
        "createdAt": row["created_at"],
        "turnDeadline": float(row["turn_deadline"]) if row["turn_deadline"] is not None else None,
        "serverNow": time.time(), "seatCount": 2,
    })
    return state


def _save(connection, match_id, status, state, deadline=None):
    state["turnDeadline"] = deadline
    connection.execute(
        "UPDATE pool_online_matches SET status = ?, state_json = ?, turn_deadline = ?, updated_at = CAST(CURRENT_TIMESTAMP AS TEXT), completed_at = CASE WHEN ? IN ('completed','cancelled') THEN CAST(CURRENT_TIMESTAMP AS TEXT) ELSE completed_at END WHERE id = ?",
        (status, json.dumps(state, separators=(",", ":")), deadline, status, match_id),
    )


def _event(connection, match_id, user_id, event_type, payload):
    connection.execute(
        "INSERT INTO pool_online_events (match_id, user_id, event_type, payload_json) VALUES (?, ?, ?, ?)",
        (match_id, user_id, event_type, json.dumps(payload, separators=(",", ":"))),
    )


def _broadcast(match, event_type="state"):
    if match:
        hub.broadcast(f"pool-online:{match['matchId']}", {"type": event_type, "match": match})


def _participants(connection, match_id):
    return connection.execute(
        "SELECT p.user_id, p.seat_index, p.ranking, u.first_name AS name, u.username, u.photo_url FROM pool_online_players p JOIN users u ON u.id = p.user_id WHERE p.match_id = ? ORDER BY p.seat_index",
        (match_id,),
    ).fetchall()


def _player_data(players):
    return [
        {"userId": int(player["user_id"]), "seat": int(player["seat_index"]),
         "name": player["name"], "username": player["username"] or "",
         "photoUrl": player["photo_url"] or ""}
        for player in players
    ]


def _find_current(connection, user_id):
    return connection.execute(
        "SELECT m.* FROM pool_online_matches m JOIN pool_online_players p ON p.match_id = m.id WHERE m.status IN ('waiting','active') AND p.user_id = ? ORDER BY m.created_at DESC LIMIT 1 FOR UPDATE",
        (user_id,),
    ).fetchone()


def _start_match(connection, match, players, turn_seconds):
    match_id = str(match["id"])
    entry = int(match["entry_birr"])
    for player in players:
        wallet = connection.execute("SELECT balance FROM wallets WHERE user_id = ? FOR UPDATE", (player["user_id"],)).fetchone()
        if wallet is None or int(wallet["balance"]) < entry:
            raise PoolOnlineError(f"{player['name']} needs at least Br {entry} available to start this table.")
    state = _initial_state(turn_seconds)
    state.update(phase="active", players=_player_data(players))
    if entry:
        for player in players:
            connection.execute("UPDATE wallets SET balance = balance - ? WHERE user_id = ?", (entry, player["user_id"]))
            connection.execute(
                "INSERT INTO pool_online_wallet_holds (match_id, user_id, amount, status) VALUES (?, ?, ?, 'locked')",
                (match_id, player["user_id"], entry),
            )
            connection.execute(
                "INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, ?, 'pool_online_entry', ?)",
                (player["user_id"], -entry, f"Online 8-ball Pool entry · {match_id}"),
            )
    deadline = time.time() + turn_seconds
    _save(connection, match_id, "active", state, deadline)
    _event(connection, match_id, None, "match_started", {"entryBirr": entry})
    return state


def _join_locked(connection, match, user, turn_seconds, fee_percent, paid_matches):
    match_id = str(match["id"])
    connection.execute("SELECT id FROM pool_online_matches WHERE id = ? FOR UPDATE", (match_id,)).fetchone()
    match = connection.execute("SELECT * FROM pool_online_matches WHERE id = ?", (match_id,)).fetchone()
    if not match or match["status"] != "waiting":
        raise PoolOnlineError("This Pool room is no longer waiting for a player.")
    entry = int(match["entry_birr"])
    if entry and not paid_matches:
        raise PoolOnlineError("Paid Pool matches are disabled. Choose a free room.")
    if connection.execute("SELECT 1 FROM pool_online_players WHERE match_id = ? AND user_id = ?", (match_id, user["id"])).fetchone():
        return _decorate(match)
    if entry:
        wallet = connection.execute("SELECT balance FROM wallets WHERE user_id = ? FOR UPDATE", (user["id"],)).fetchone()
        if wallet is None or int(wallet["balance"]) < entry:
            raise PoolOnlineError(f"You need at least Br {entry} available to join this table.")
    count = connection.execute("SELECT COUNT(*) AS n FROM pool_online_players WHERE match_id = ?", (match_id,)).fetchone()["n"]
    if count >= 2:
        raise PoolOnlineError("This Pool table is full.")
    connection.execute("INSERT INTO pool_online_players (match_id, user_id, seat_index) VALUES (?, ?, ?)", (match_id, user["id"], count))
    players = _participants(connection, match_id)
    if len(players) == 2:
        state = _start_match(connection, match, players, turn_seconds)
    else:
        state = json.loads(match["state_json"] or "{}")
        state["players"] = _player_data(players)
        _save(connection, match_id, "waiting", state, None)
    _event(connection, match_id, user["id"], "player_joined", {"userId": int(user["id"]), "name": user["first_name"]})
    return _decorate(connection.execute("SELECT * FROM pool_online_matches WHERE id = ?", (match_id,)).fetchone(), state)


def _create_match(connection, user, entry_birr, turn_seconds, fee_percent, paid_matches, public):
    if entry_birr < 0 or entry_birr > 1_000_000:
        raise PoolOnlineError("Entry must be between Br 0 and Br 1,000,000.")
    if entry_birr and not paid_matches:
        raise PoolOnlineError("Paid Pool matches are currently disabled.")
    result = None
    with _transaction(connection):
        own = _find_current(connection, user["id"])
        if own:
            if int(own["entry_birr"]) != entry_birr:
                raise PoolOnlineError("Leave your current Pool match before starting another entry amount.")
            result = _decorate(own)
        else:
            match_id = secrets.token_urlsafe(9)
            state = _initial_state(turn_seconds, 120 if public else None)
            connection.execute(
                "INSERT INTO pool_online_matches (id, status, is_public, entry_birr, fee_percent, state_json) VALUES (?, 'waiting', ?, ?, ?, ?)",
                (match_id, int(public), entry_birr, fee_percent, json.dumps(state, separators=(",", ":"))),
            )
            row = connection.execute("SELECT * FROM pool_online_matches WHERE id = ?", (match_id,)).fetchone()
            result = _join_locked(connection, row, user, turn_seconds, fee_percent, paid_matches)
    _broadcast(result)
    return result


def matchmaking(connection, user, entry_birr, turn_seconds, fee_percent, paid_matches):
    if entry_birr < 0 or entry_birr > 1_000_000:
        raise PoolOnlineError("Entry must be between Br 0 and Br 1,000,000.")
    if entry_birr and not paid_matches:
        raise PoolOnlineError("Paid Pool matches are currently disabled.")
    result = None
    with _transaction(connection):
        own = _find_current(connection, user["id"])
        if own:
            if int(own["entry_birr"]) != entry_birr:
                raise PoolOnlineError("Leave your current Pool match before starting another entry amount.")
            result = _decorate(own)
        else:
            candidate = connection.execute(
                "SELECT m.* FROM pool_online_matches m WHERE m.status = 'waiting' AND m.is_public = 1 AND m.entry_birr = ? AND (SELECT COUNT(*) FROM pool_online_players p WHERE p.match_id = m.id) < 2 ORDER BY m.created_at LIMIT 1 FOR UPDATE",
                (entry_birr,),
            ).fetchone()
            if candidate:
                result = _join_locked(connection, candidate, user, turn_seconds, fee_percent, paid_matches)
            else:
                match_id = secrets.token_urlsafe(9)
                state = _initial_state(turn_seconds, 120)
                connection.execute(
                    "INSERT INTO pool_online_matches (id, status, is_public, entry_birr, fee_percent, state_json) VALUES (?, 'waiting', 1, ?, ?, ?)",
                    (match_id, entry_birr, fee_percent, json.dumps(state, separators=(",", ":"))),
                )
                row = connection.execute("SELECT * FROM pool_online_matches WHERE id = ?", (match_id,)).fetchone()
                result = _join_locked(connection, row, user, turn_seconds, fee_percent, paid_matches)
    _broadcast(result)
    return result


def create_room(connection, user, entry_birr, turn_seconds, fee_percent, paid_matches):
    return _create_match(connection, user, entry_birr, turn_seconds, fee_percent, paid_matches, False)


def join_room(connection, user, match_id, turn_seconds, fee_percent, paid_matches):
    with _transaction(connection):
        row = connection.execute("SELECT * FROM pool_online_matches WHERE id = ? FOR UPDATE", (match_id,)).fetchone()
        if not row:
            raise PoolOnlineError("Pool room not found.")
        own = _find_current(connection, user["id"])
        if own and str(own["id"]) != str(match_id):
            raise PoolOnlineError("Leave your current match before joining another table.")
        result = _join_locked(connection, row, user, turn_seconds, fee_percent, paid_matches)
    _broadcast(result)
    return result


def open_rooms(connection, user_id, limit=30):
    rows = connection.execute(
        """SELECT m.id, m.entry_birr, m.fee_percent, m.created_at,
        (SELECT COUNT(*) FROM pool_online_players p WHERE p.match_id = m.id) AS players,
        EXISTS(SELECT 1 FROM pool_online_players p WHERE p.match_id = m.id AND p.user_id = ?) AS joined
        FROM pool_online_matches m WHERE m.status = 'waiting' AND m.is_public = 1 ORDER BY m.created_at DESC LIMIT ?""",
        (user_id, limit),
    ).fetchall()
    return [dict(row) for row in rows]


def current_match(connection, user_id):
    row = connection.execute(
        "SELECT m.* FROM pool_online_matches m JOIN pool_online_players p ON p.match_id = m.id WHERE m.status IN ('waiting','active') AND p.user_id = ? ORDER BY m.created_at DESC LIMIT 1",
        (user_id,),
    ).fetchone()
    return _decorate(row) if row else None


def get_match(connection, match_id, user_id):
    row = connection.execute("SELECT * FROM pool_online_matches WHERE id = ?", (match_id,)).fetchone()
    if not row:
        raise PoolOnlineError("Pool match not found.")
    if not connection.execute("SELECT 1 FROM pool_online_players WHERE match_id = ? AND user_id = ?", (match_id, user_id)).fetchone():
        raise PoolOnlineError("You are not a player in this Pool match.")
    return _decorate(row)


def announce_shot_start(connection, match_id, user_id, intent, turn):
    """Relay a validated shot preview so both clients can animate it together."""
    row = connection.execute("SELECT * FROM pool_online_matches WHERE id = ?", (match_id,)).fetchone()
    if not row or row["status"] != "active":
        raise PoolOnlineError("This Pool match is not active.")
    if row["turn_deadline"] is None or float(row["turn_deadline"]) <= time.time():
        raise PoolOnlineError("This shot deadline expired. The server is advancing the turn.")
    state = json.loads(row["state_json"] or "{}")
    try:
        expected_turn = int(turn)
        current_turn = int(state.get("turn", 0))
    except (TypeError, ValueError):
        raise PoolOnlineError("This shot preview is out of date.") from None
    if expected_turn != current_turn:
        raise PoolOnlineError("This shot preview is out of date.")
    seat = next((index for index, player in enumerate(state.get("players", [])) if int(player["userId"]) == int(user_id)), None)
    if seat is None:
        raise PoolOnlineError("You are not a player in this Pool match.")
    if int(state.get("currentPlayerIndex", 0)) != seat:
        raise PoolOnlineError("It is not your turn to shoot.")

    normalized = _normalize_shot_intent(intent)
    cue_position = normalized.get("cue")
    cue_ball = next((ball for ball in state.get("balls", []) if int(ball["n"]) == 0), None)
    if state.get("placing"):
        if not cue_position:
            raise PoolOnlineError("Place the cue ball before shooting after a scratch.")
        cue_x, cue_y = cue_position["x"], cue_position["y"]
        if not (LEFT + BALL_RADIUS <= cue_x <= RIGHT - BALL_RADIUS and TOP + BALL_RADIUS <= cue_y <= BOTTOM - BALL_RADIUS):
            raise PoolOnlineError("Place the cue ball on the playing surface.")
        if any(not ball["in"] and int(ball["n"]) and math.hypot(ball["x"] - cue_x, ball["y"] - cue_y) < 2 * BALL_RADIUS + 1 for ball in state["balls"]):
            raise PoolOnlineError("The cue ball cannot overlap another ball.")
    elif cue_position is not None and cue_ball and math.hypot(cue_position["x"] - cue_ball["x"], cue_position["y"] - cue_ball["y"]) > 0.75:
        raise PoolOnlineError("The cue ball cannot be repositioned on this shot.")
    hub.broadcast(f"pool-online:{match_id}", {
        "type": "shot_start", "matchId": str(match_id), "turn": current_turn,
        "seat": seat, "shot": normalized,
    })


def _own(group, number):
    return (group == "s" and 0 < number < 8) or (group == "t" and number > 8)


def _group_left(balls, group):
    if not group:
        return 0
    return sum(1 for ball in balls if not ball["in"] and _own(group, ball["n"]))


def _normalize_shot_intent(intent):
    try:
        aim = float(intent.get("aim"))
        power = float(intent.get("power"))
        top_spin = float(intent.get("spin", 0))
        side_spin = float(intent.get("sideSpin", 0))
    except (AttributeError, TypeError, ValueError):
        raise PoolOnlineError("Aim, power, or cue spin is invalid.") from None
    if not all(math.isfinite(value) for value in (aim, power, top_spin, side_spin)):
        raise PoolOnlineError("Aim, power, or cue spin is invalid.")
    # Keep aiming continuous through full rotations and safely normalize values
    # instead of rejecting an otherwise valid shot from the client.
    aim = math.atan2(math.sin(aim), math.cos(aim))
    power = min(1.0, max(0.02, power))
    top_spin = min(1.0, max(-1.0, top_spin))
    side_spin = min(1.0, max(-1.0, side_spin))
    normalized = {"aim": aim, "power": power, "spin": top_spin, "sideSpin": side_spin}
    cue_position = intent.get("cue")
    if cue_position is not None:
        if not isinstance(cue_position, dict):
            raise PoolOnlineError("Cue-ball position is invalid.")
        try:
            cue_x, cue_y = float(cue_position.get("x")), float(cue_position.get("y"))
        except (TypeError, ValueError):
            raise PoolOnlineError("Cue-ball position is invalid.") from None
        if not math.isfinite(cue_x) or not math.isfinite(cue_y):
            raise PoolOnlineError("Cue-ball position is invalid.")
        normalized["cue"] = {"x": cue_x, "y": cue_y}
    return normalized


def _kick(ball, nx, ny):
    if ball["n"]:
        return
    if not ball["act"]:
        ball["act"] = True
        ball["cs"] = ball["cs0"] or 0.0
    if ball["w"]:
        amount = 0.22 * ball["w"] * BALL_RADIUS
        ball["vx"] += amount * -ny
        ball["vy"] += amount * nx
        ball["w"] *= 0.6
    if ball["wy"]:
        factor = 1 + 0.2 * ball["wy"]
        ball["vx"] *= factor
        ball["vy"] *= factor
        ball["wy"] *= 0.5


def _simulate(state, intent):
    intent = _normalize_shot_intent(intent)
    aim = intent["aim"]
    power = intent["power"]
    top_spin = intent["spin"]
    side_spin = intent["sideSpin"]

    balls = [
        {"n": int(ball["n"]), "x": float(ball["x"]), "y": float(ball["y"]),
         "vx": 0.0, "vy": 0.0, "in": bool(ball["in"]),
         "w": 0.0, "wy": 0.0, "cs": 0.0, "cs0": 0.0, "act": bool(ball["n"])}
        for ball in state["balls"]
    ]
    cue = balls[0]
    cue_position = intent.get("cue")
    if state.get("placing"):
        if not isinstance(cue_position, dict):
            raise PoolOnlineError("Place the cue ball before shooting after a scratch.")
        try:
            cue_x, cue_y = float(cue_position.get("x")), float(cue_position.get("y"))
        except (TypeError, ValueError):
            raise PoolOnlineError("Cue-ball position is invalid.") from None
        if not math.isfinite(cue_x) or not math.isfinite(cue_y) or not (LEFT + BALL_RADIUS <= cue_x <= RIGHT - BALL_RADIUS and TOP + BALL_RADIUS <= cue_y <= BOTTOM - BALL_RADIUS):
            raise PoolOnlineError("Place the cue ball on the playing surface.")
        if any(not ball["in"] and ball["n"] and math.hypot(ball["x"] - cue_x, ball["y"] - cue_y) < 2 * BALL_RADIUS + 1 for ball in balls):
            raise PoolOnlineError("The cue ball cannot overlap another ball.")
        cue["x"], cue["y"] = cue_x, cue_y
    elif cue_position is not None:
        try:
            cue_x, cue_y = float(cue_position.get("x")), float(cue_position.get("y"))
        except (AttributeError, TypeError, ValueError):
            raise PoolOnlineError("Cue-ball position is invalid.") from None
        if not math.isfinite(cue_x) or not math.isfinite(cue_y) or math.hypot(cue_x - cue["x"], cue_y - cue["y"]) > 0.75:
            raise PoolOnlineError("The cue ball cannot be repositioned on this shot.")

    ux, uy = math.cos(aim), math.sin(aim)
    shot = {"potted": [], "scratch": False, "first": None, "ux": ux, "uy": uy}
    speed = power * 11
    cue["vx"], cue["vy"] = ux * speed, uy * speed
    cue["w"], cue["wy"], cue["cs"], cue["cs0"] = -side_spin * speed * 0.08, top_spin, 0.0, side_spin * 0.001
    cue["act"] = False

    def step():
        for ball in balls:
            if ball["in"]:
                continue
            ball["x"] += ball["vx"]
            ball["y"] += ball["vy"]
            if ball["w"]:
                ball["w"] *= 0.9985
            if ball["wy"]:
                ball["wy"] *= 0.996
            if ball["cs"]:
                angle = ball["cs"] * math.hypot(ball["vx"], ball["vy"])
                cosine, sine = math.cos(angle), math.sin(angle)
                vx = ball["vx"] * cosine - ball["vy"] * sine
                ball["vy"] = ball["vx"] * sine + ball["vy"] * cosine
                ball["vx"] = vx
                ball["cs"] *= 0.999
            for px, py in POCKETS:
                if math.hypot(ball["x"] - px, ball["y"] - py) < POCKET_RADIUS + 4:
                    ball["in"] = True
                    ball["vx"] = ball["vy"] = 0.0
                    if ball["n"]:
                        shot["potted"].append(ball["n"])
                    else:
                        shot["scratch"] = True
                    break
            if ball["in"]:
                continue
            if ball["x"] < LEFT + BALL_RADIUS:
                ball["x"] = LEFT + BALL_RADIUS
                ball["vx"] = -ball["vx"] * 0.85
                _kick(ball, 1, 0)
            if ball["x"] > RIGHT - BALL_RADIUS:
                ball["x"] = RIGHT - BALL_RADIUS
                ball["vx"] = -ball["vx"] * 0.85
                _kick(ball, -1, 0)
            if ball["y"] < TOP + BALL_RADIUS:
                ball["y"] = TOP + BALL_RADIUS
                ball["vy"] = -ball["vy"] * 0.85
                _kick(ball, 0, 1)
            if ball["y"] > BOTTOM - BALL_RADIUS:
                ball["y"] = BOTTOM - BALL_RADIUS
                ball["vy"] = -ball["vy"] * 0.85
                _kick(ball, 0, -1)

        for first_index in range(len(balls)):
            first = balls[first_index]
            if first["in"]:
                continue
            for second_index in range(first_index + 1, len(balls)):
                second = balls[second_index]
                if second["in"]:
                    continue
                dx, dy = second["x"] - first["x"], second["y"] - first["y"]
                distance = math.hypot(dx, dy)
                if distance >= 2 * BALL_RADIUS or distance == 0:
                    continue
                nx, ny = dx / distance, dy / distance
                overlap = (2 * BALL_RADIUS - distance) / 2
                first["x"] -= nx * overlap
                first["y"] -= ny * overlap
                second["x"] += nx * overlap
                second["y"] += ny * overlap
                impulse = (first["vx"] - second["vx"]) * nx + (first["vy"] - second["vy"]) * ny
                if impulse > 0:
                    first["vx"] -= impulse * nx
                    first["vy"] -= impulse * ny
                    second["vx"] += impulse * nx
                    second["vy"] += impulse * ny
                    if first_index == 0 and shot["first"] is None:
                        shot["first"] = second["n"]
                        carry = first["wy"] or 0.0
                        first["vx"] += shot["ux"] * carry * impulse * 0.7
                        first["vy"] += shot["uy"] * carry * impulse * 0.7
                        first["wy"] = 0.0
                        if not first["act"]:
                            first["act"] = True
                            first["cs"] = first["cs0"] or 0.0

    settled = False
    for _frame in range(1600):
        for _ in range(4):
            step()
        any_moving = False
        for ball in balls:
            ball["vx"] *= 0.986
            ball["vy"] *= 0.986
            if math.hypot(ball["vx"], ball["vy"]) < 0.02:
                ball["vx"] = ball["vy"] = 0.0
            else:
                any_moving = True
        if not any_moving:
            settled = True
            break
    if not settled:
        raise PoolOnlineError("The shot did not settle safely. Please retry.")
    state["balls"] = [{"n": ball["n"], "x": ball["x"], "y": ball["y"], "in": ball["in"]} for ball in balls]
    state["placing"] = False
    return shot


def _refund(connection, match_id):
    holds = connection.execute(
        "SELECT user_id, amount FROM pool_online_wallet_holds WHERE match_id = ? AND status = 'locked' FOR UPDATE",
        (match_id,),
    ).fetchall()
    for hold in holds:
        amount = int(hold["amount"])
        connection.execute("UPDATE wallets SET balance = balance + ? WHERE user_id = ?", (amount, hold["user_id"]))
        connection.execute(
            "INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, ?, 'pool_online_refund', ?)",
            (hold["user_id"], amount, f"Online 8-ball Pool refund · {match_id}"),
        )
    connection.execute("UPDATE pool_online_wallet_holds SET status = 'released' WHERE match_id = ? AND status = 'locked'", (match_id,))


def _settle(connection, match_id, row, state, winner_index):
    players = _participants(connection, match_id)
    entry = int(row["entry_birr"])
    fee_percent = int(row["fee_percent"])
    if winner_index is None:
        _refund(connection, match_id)
        state["result"] = "draw"
        for player in players:
            connection.execute("UPDATE pool_online_players SET ranking = 1 WHERE match_id = ? AND user_id = ?", (match_id, player["user_id"]))
        return
    winner = players[winner_index]
    prize = entry * len(players) * (100 - fee_percent) // 100
    fee = entry * len(players) - prize
    if entry:
        connection.execute("UPDATE wallets SET balance = balance + ? WHERE user_id = ?", (prize, winner["user_id"]))
        connection.execute(
            "INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, ?, 'pool_online_prize', ?)",
            (winner["user_id"], prize, f"Online 8-ball Pool prize · {match_id}"),
        )
        if fee:
            connection.execute(
                "INSERT INTO pool_online_treasury_ledger (match_id, amount, description) VALUES (?, ?, ?)",
                (match_id, fee, "Online 8-ball Pool service fee"),
            )
        connection.execute("UPDATE pool_online_wallet_holds SET status = 'settled' WHERE match_id = ? AND status = 'locked'", (match_id,))
    for player in players:
        connection.execute(
            "UPDATE pool_online_players SET ranking = ? WHERE match_id = ? AND user_id = ?",
            (1 if int(player["user_id"]) == int(winner["user_id"]) else 2, match_id, player["user_id"]),
        )
    state["winnerIndex"] = winner_index
    state["winnerUserId"] = int(winner["user_id"])
    state["prizeBirr"] = prize
    state["feeBirr"] = fee
    state["result"] = "win"


def _finish(connection, match_id, row, state, winner_index, message):
    _settle(connection, match_id, row, state, winner_index)
    state["phase"] = "completed"
    state["message"] = message
    _save(connection, match_id, "completed", state, None)
    _event(connection, match_id, None, "match_completed", {"winnerIndex": winner_index, "result": state.get("result")})
    return _decorate(connection.execute("SELECT * FROM pool_online_matches WHERE id = ?", (match_id,)).fetchone(), state)


def submit_shot(connection, match_id, user_id, intent, turn_seconds):
    if not isinstance(intent, dict):
        raise PoolOnlineError("That shot is invalid.")
    with _transaction(connection):
        row = connection.execute("SELECT * FROM pool_online_matches WHERE id = ? FOR UPDATE", (match_id,)).fetchone()
        if not row or row["status"] != "active":
            raise PoolOnlineError("This Pool match is not active.")
        if row["turn_deadline"] is None or float(row["turn_deadline"]) <= time.time():
            raise PoolOnlineError("This shot deadline expired. The server is advancing the turn.")
        if not connection.execute("SELECT 1 FROM pool_online_players WHERE match_id = ? AND user_id = ?", (match_id, user_id)).fetchone():
            raise PoolOnlineError("You are not seated at this Pool table.")
        state = json.loads(row["state_json"] or "{}")
        seat = int(state.get("currentPlayerIndex", 0))
        if int(state["players"][seat]["userId"]) != int(user_id):
            raise PoolOnlineError("It is not your turn to shoot.")
        intent = _normalize_shot_intent(intent)
        shot = _simulate(state, intent)
        other = 1 - seat
        was_break = not bool(state.get("broke"))
        state["broke"] = True
        group = state["groups"][seat]
        left_before = _group_left(state["balls"], group) + sum(1 for number in shot["potted"] if _own(group, number))
        if group:
            legal_contact = shot["first"] is not None and (shot["first"] == 8 if left_before == 0 else _own(group, shot["first"]))
        else:
            legal_contact = shot["first"] is not None and (was_break or shot["first"] != 8)
        legal = legal_contact and not shot["scratch"]
        candidate_group = None
        if not group and not was_break and legal:
            first_potted = next((number for number in shot["potted"] if number != 8), None)
            if first_potted is not None:
                candidate_group = "s" if first_potted < 8 else "t"
        opponent_potted = []
        if not was_break and (group or candidate_group):
            group_for_shot = group or candidate_group
            opponent_potted = [
                number for number in shot["potted"]
                if number != 8 and not _own(group_for_shot, number)
            ]
            if opponent_potted:
                legal = False
        if candidate_group and legal:
            state["groups"][seat] = candidate_group
            state["groups"][other] = "t" if candidate_group == "s" else "s"
            group = candidate_group
        pocketed_by_seat = state.get("pocketedBySeat")
        if not isinstance(pocketed_by_seat, list) or len(pocketed_by_seat) != 2:
            pocketed_by_seat = [[], []]
            state["pocketedBySeat"] = pocketed_by_seat
        for number in shot["potted"]:
            if number not in pocketed_by_seat[seat]:
                pocketed_by_seat[seat].append(number)
        state["lastShot"] = {
            "seat": seat, "potted": shot["potted"], "scratch": shot["scratch"],
            "firstBall": shot["first"], "legal": legal,
            "opponentPotted": opponent_potted, "turn": int(state.get("turn", 0)) + 1,
            "intent": intent,
        }
        state["turn"] = int(state.get("turn", 0)) + 1
        result = None

        if 8 in shot["potted"]:
            wins = (was_break and legal and not shot["scratch"]) or (
                not was_break and bool(group) and _group_left(state["balls"], group) == 0
                and not shot["scratch"] and not opponent_potted and legal
            )
            winner = seat if wins else other
            message = f"{state['players'][winner]['name']} wins! The 8 was pocketed on the break." if was_break and wins else f"{state['players'][winner]['name']} wins!" if wins else f"{state['players'][winner]['name']} wins. The 8 went down early."
            result = _finish(connection, match_id, row, state, winner, message)
            _event(connection, match_id, user_id, "shot", state["lastShot"])
        else:
            keep_turn = bool(shot["potted"]) and not shot["scratch"] if was_break else bool(state["groups"][seat] and any(_own(state["groups"][seat], number) for number in shot["potted"]))
            if not legal:
                keep_turn = False
            if shot["scratch"]:
                cue = state["balls"][0]
                cue.update({"in": False, "x": HEAD, "y": HEIGHT / 2})
                candidates = [HEIGHT / 2 + offset * 2 * BALL_RADIUS for offset in range(1, 20)] + [HEIGHT / 2 - offset * 2 * BALL_RADIUS for offset in range(1, 20)]
                free_spot = next((y for y in candidates if TOP + BALL_RADIUS <= y <= BOTTOM - BALL_RADIUS and not any(not ball["in"] and ball["n"] and math.hypot(ball["x"] - HEAD, ball["y"] - y) < 2 * BALL_RADIUS + 1 for ball in state["balls"])), None)
                if free_spot is None:
                    free_spot = HEIGHT / 2
                cue["y"] = free_spot
                state["placing"] = True
                keep_turn = False
            elif shot["first"] is None:
                keep_turn = False
            if not keep_turn:
                state["currentPlayerIndex"] = other
            next_player = state["currentPlayerIndex"]
            if shot["scratch"]:
                prefix = "Scratch! Potted balls stay down. "
            elif shot["first"] is None:
                prefix = "Foul: no object ball was hit. Balls stay where they stopped. "
            elif opponent_potted:
                prefix = "Foul: an opponent ball was pocketed. Potted balls stay down. "
            elif not legal:
                prefix = "Foul: the cue ball hit the wrong ball first. Balls stay where they stopped. "
            else:
                prefix = "Ball down on the break, table still open. " if was_break and shot["potted"] else ""
            state["message"] = f"{prefix}{state['players'][next_player]['name']} to shoot."

        if result is None:
            deadline = time.time() + turn_seconds
            _save(connection, match_id, "active", state, deadline)
            _event(connection, match_id, user_id, "shot", state["lastShot"])
            result = _decorate(connection.execute("SELECT * FROM pool_online_matches WHERE id = ?", (match_id,)).fetchone(), state)
    _broadcast(result)
    return result


def resign(connection, match_id, user_id):
    with _transaction(connection):
        row = connection.execute("SELECT * FROM pool_online_matches WHERE id = ? FOR UPDATE", (match_id,)).fetchone()
        if not row or row["status"] != "active":
            raise PoolOnlineError("This Pool match is not active.")
        players = _participants(connection, match_id)
        seat = next((index for index, player in enumerate(players) if int(player["user_id"]) == int(user_id)), None)
        if seat is None:
            raise PoolOnlineError("You are not seated in this Pool match.")
        state = json.loads(row["state_json"] or "{}")
        state["message"] = f"{players[seat]['name']} resigned."
        result = _finish(connection, match_id, row, state, 1 - seat, state["message"])
    _broadcast(result)
    return result


def leave_waiting_room(connection, user_id, match_id):
    result = None
    with _transaction(connection):
        row = connection.execute("SELECT * FROM pool_online_matches WHERE id = ? FOR UPDATE", (match_id,)).fetchone()
        if not row or row["status"] != "waiting":
            raise PoolOnlineError("You can only leave a room before the Pool match starts.")
        if not connection.execute("SELECT 1 FROM pool_online_players WHERE match_id = ? AND user_id = ?", (match_id, user_id)).fetchone():
            raise PoolOnlineError("You are not in this Pool room.")
        connection.execute("DELETE FROM pool_online_players WHERE match_id = ? AND user_id = ?", (match_id, user_id))
        players = _participants(connection, match_id)
        state = json.loads(row["state_json"] or "{}")
        if not players:
            state.update(phase="cancelled", message="Pool room closed.")
            _save(connection, match_id, "cancelled", state, None)
        else:
            state["players"] = _player_data(players)
            _save(connection, match_id, "waiting", state, None)
            result = _decorate(connection.execute("SELECT * FROM pool_online_matches WHERE id = ?", (match_id,)).fetchone(), state)
    _broadcast(result)


def history(connection, user_id, limit=20):
    rows = connection.execute(
        """SELECT m.id, m.status, m.entry_birr, m.fee_percent, m.created_at, m.completed_at, p.ranking
        FROM pool_online_matches m JOIN pool_online_players p ON p.match_id = m.id
        WHERE p.user_id = ? AND m.status = 'completed'
        ORDER BY COALESCE(m.completed_at,m.created_at) DESC LIMIT ?""",
        (user_id, limit),
    ).fetchall()
    result = []
    for row in rows:
        entry = int(row["entry_birr"])
        won = row["ranking"] == 1
        prize = entry * 2 * (100 - int(row["fee_percent"])) // 100 if won else 0
        result.append({
            "id": str(row["id"]), "entryBirr": entry, "feePercent": int(row["fee_percent"]),
            "prizeBirr": prize, "netBirr": prize - entry if won else -entry,
            "outcome": "win" if won else "loss", "createdAt": row["created_at"],
            "completedAt": row["completed_at"],
        })
    return result


def _timeout_match(connection, match_id, turn_seconds, timeout_limit):
    row = connection.execute("SELECT * FROM pool_online_matches WHERE id = ? FOR UPDATE", (match_id,)).fetchone()
    if not row or row["status"] != "active" or row["turn_deadline"] is None or float(row["turn_deadline"]) > time.time():
        return None
    state = json.loads(row["state_json"] or "{}")
    late = int(state.get("currentPlayerIndex", 0))
    missed = list(state.get("missedTurns") or [0, 0])
    missed[late] = min(timeout_limit, int(missed[late]) + 1)
    state["missedTurns"] = missed
    state["turn"] = int(state.get("turn", 0)) + 1
    if missed[late] >= timeout_limit:
        winner = 1 - late
        result = _finish(connection, match_id, row, state, winner, f"{state['players'][late]['name']} missed {timeout_limit} turns.")
    else:
        state["currentPlayerIndex"] = 1 - late
        state["message"] = f"{state['players'][late]['name']} timed out ({missed[late]}/{timeout_limit}). {state['players'][1 - late]['name']} to shoot."
        deadline = time.time() + turn_seconds
        _save(connection, match_id, "active", state, deadline)
        _event(connection, match_id, state["players"][late]["userId"], "turn_timeout", {"missed": missed[late]})
        result = _decorate(connection.execute("SELECT * FROM pool_online_matches WHERE id = ?", (match_id,)).fetchone(), state)
    return result


def expire_due_turns(connection_factory, turn_seconds, timeout_limit=3, match_id=None):
    connection = connection_factory()
    try:
        now = time.time()
        waiting = connection.execute(
            "SELECT id FROM pool_online_matches WHERE status = 'waiting' AND is_public = 1 AND state_json LIKE ?",
            ("%searchDeadline%",),
        ).fetchall()
        for item in waiting:
            result = None
            with _transaction(connection):
                row = connection.execute("SELECT * FROM pool_online_matches WHERE id = ? FOR UPDATE", (item["id"],)).fetchone()
                if row and row["status"] == "waiting":
                    state = json.loads(row["state_json"] or "{}")
                    if state.get("searchDeadline") and float(state["searchDeadline"]) <= now:
                        state.update(phase="cancelled", message="Quick Pool search expired. No entry was charged.")
                        _save(connection, row["id"], "cancelled", state, None)
                        connection.execute("DELETE FROM pool_online_players WHERE match_id = ?", (row["id"],))
                        _event(connection, row["id"], None, "search_expired", {})
                        result = _decorate(connection.execute("SELECT * FROM pool_online_matches WHERE id = ?", (row["id"],)).fetchone(), state)
            if result:
                _broadcast(result)
        ids = [match_id] if match_id else [row["id"] for row in connection.execute(
            "SELECT id FROM pool_online_matches WHERE status = 'active' AND turn_deadline <= ?", (now,),
        ).fetchall()]
        for room_id in ids:
            result = None
            with _transaction(connection):
                result = _timeout_match(connection, room_id, turn_seconds, timeout_limit)
            if result:
                _broadcast(result)
    finally:
        connection.close()
