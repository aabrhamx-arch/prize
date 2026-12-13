"""Persistent two-player Chess and Checkers matchmaking and game rules."""

from __future__ import annotations

import json
import secrets
import time
from contextlib import contextmanager

import chess

try:
    from ..realtime import hub
except ImportError:  # Support `python server/app.py` local startup.
    from realtime import hub


class BoardGameError(ValueError):
    """A room, move, or wallet action cannot be applied."""


GAMES = {"chess", "checkers"}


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


def _initial_checkers_board():
    board = [""] * 64
    for row in range(3):
        for col in range(8):
            if (row + col) % 2 == 1:
                board[row * 8 + col] = "b"
    for row in range(5, 8):
        for col in range(8):
            if (row + col) % 2 == 1:
                board[row * 8 + col] = "r"
    return board


def _initial_state(game_code, turn_seconds, search_seconds=None):
    now = time.time()
    return {
        "phase": "waiting", "gameCode": game_code, "players": [],
        "turnSeconds": int(turn_seconds), "searchDeadline": now + search_seconds if search_seconds else None,
        "currentPlayerIndex": 0, "missedTurns": [0, 0], "turn": 0,
        "fen": chess.Board().fen() if game_code == "chess" else None,
        "moves": [], "board": _initial_checkers_board() if game_code == "checkers" else None,
        "lastMove": None, "winnerIndex": None, "result": None,
    }


def _decorate(row, state=None):
    if not row:
        return None
    state = json.loads(row["state_json"] or "{}") if state is None else state
    state.update({
        "matchId": str(row["id"]), "gameCode": row["game_code"],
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
        "UPDATE board_matches SET status = ?, state_json = ?, turn_deadline = ?, updated_at = CAST(CURRENT_TIMESTAMP AS TEXT), completed_at = CASE WHEN ? IN ('completed','cancelled') THEN CAST(CURRENT_TIMESTAMP AS TEXT) ELSE completed_at END WHERE id = ?",
        (status, json.dumps(state, separators=(",", ":")), deadline, status, match_id),
    )


def _event(connection, match_id, user_id, event_type, payload):
    connection.execute(
        "INSERT INTO board_events (match_id, user_id, event_type, payload_json) VALUES (?, ?, ?, ?)",
        (match_id, user_id, event_type, json.dumps(payload, separators=(",", ":"))),
    )


def _broadcast(match, event_type="state"):
    if match:
        hub.broadcast(f"board:{match['matchId']}", {"type": event_type, "match": match})


def _participants(connection, match_id):
    return connection.execute(
        "SELECT p.user_id, p.seat_index, p.ranking, u.first_name AS name, u.username, u.photo_url FROM board_players p JOIN users u ON u.id = p.user_id WHERE p.match_id = ? ORDER BY p.seat_index",
        (match_id,),
    ).fetchall()


def _find_current(connection, user_id, game_code=None):
    if game_code:
        return connection.execute(
            "SELECT m.* FROM board_matches m JOIN board_players p ON p.match_id = m.id WHERE m.status IN ('waiting','active') AND p.user_id = ? AND m.game_code = ? ORDER BY m.created_at DESC LIMIT 1 FOR UPDATE",
            (user_id, game_code),
        ).fetchone()
    return connection.execute(
        "SELECT m.* FROM board_matches m JOIN board_players p ON p.match_id = m.id WHERE m.status IN ('waiting','active') AND p.user_id = ? ORDER BY m.created_at DESC LIMIT 1 FOR UPDATE",
        (user_id,),
    ).fetchone()


def _start_match(connection, match, players, turn_seconds):
    match_id = str(match["id"])
    for player in players:
        wallet = connection.execute("SELECT balance FROM wallets WHERE user_id = ? FOR UPDATE", (player["user_id"],)).fetchone()
        if wallet is None or int(wallet["balance"]) < int(match["entry_birr"]):
            raise BoardGameError(f"{player['name']} needs at least Br {int(match['entry_birr'])} to start this match.")
    state = _initial_state(match["game_code"], turn_seconds)
    state.update({
        "phase": "active", "players": [
            {"userId": int(p["user_id"]), "seat": int(p["seat_index"]), "name": p["name"], "username": p["username"] or "", "photoUrl": p["photo_url"] or ""}
            for p in players
        ],
    })
    for player in players:
        amount = int(match["entry_birr"])
        if amount:
            connection.execute("UPDATE wallets SET balance = balance - ? WHERE user_id = ?", (amount, player["user_id"]))
            connection.execute("INSERT INTO board_wallet_holds (match_id, user_id, amount, status) VALUES (?, ?, ?, 'locked')", (match_id, player["user_id"], amount))
            connection.execute("INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, ?, ?, ?)", (player["user_id"], -amount, f"{match['game_code']}_entry", f"{match['game_code'].title()} entry · {match_id}"))
    deadline = time.time() + turn_seconds
    _save(connection, match_id, "active", state, deadline)
    _event(connection, match_id, None, "match_started", {"entryBirr": int(match["entry_birr"])})
    return state


def _join_match(connection, match, user, turn_seconds, fee_percent, paid_matches):
    match_id = str(match["id"])
    connection.execute("SELECT id FROM board_matches WHERE id = ? FOR UPDATE", (match_id,)).fetchone()
    match = connection.execute("SELECT * FROM board_matches WHERE id = ?", (match_id,)).fetchone()
    if not match or match["status"] != "waiting":
        raise BoardGameError("This room is no longer waiting for a player.")
    if int(match["entry_birr"]) and not paid_matches:
        raise BoardGameError("Paid matches are disabled. Choose a free room.")
    if connection.execute("SELECT 1 FROM board_players WHERE match_id = ? AND user_id = ?", (match_id, user["id"])).fetchone():
        raise BoardGameError("You already joined this room.")
    if int(match["entry_birr"]):
        wallet = connection.execute("SELECT balance FROM wallets WHERE user_id = ? FOR UPDATE", (user["id"],)).fetchone()
        if wallet is None or int(wallet["balance"]) < int(match["entry_birr"]):
            raise BoardGameError(f"You need at least Br {int(match['entry_birr'])} available to join this table.")
    count = connection.execute("SELECT COUNT(*) AS n FROM board_players WHERE match_id = ?", (match_id,)).fetchone()["n"]
    if count >= 2:
        raise BoardGameError("This room is full.")
    connection.execute("INSERT INTO board_players (match_id, user_id, seat_index) VALUES (?, ?, ?)", (match_id, user["id"], count))
    players = _participants(connection, match_id)
    if len(players) == 1:
        prior = json.loads(match["state_json"] or "{}")
        state = _initial_state(match["game_code"], turn_seconds, 120 if match["is_public"] else None)
        state["players"] = [{"userId": int(p["user_id"]), "seat": int(p["seat_index"]), "name": p["name"], "username": p["username"] or "", "photoUrl": p["photo_url"] or ""} for p in players]
        if prior.get("searchDeadline"):
            state["searchDeadline"] = prior["searchDeadline"]
        _save(connection, match_id, "waiting", state, None)
    else:
        state = _start_match(connection, match, players, turn_seconds)
    _event(connection, match_id, user["id"], "player_joined", {"userId": int(user["id"]), "name": user["first_name"]})
    return _decorate(connection.execute("SELECT * FROM board_matches WHERE id = ?", (match_id,)).fetchone(), state)


def _create_match(connection, user, game_code, entry_birr, turn_seconds, fee_percent, paid_matches, public):
    if game_code not in GAMES:
        raise BoardGameError("Choose Chess or Checkers.")
    if entry_birr < 0 or entry_birr > 1_000_000:
        raise BoardGameError("Entry must be between Br 0 and Br 1,000,000.")
    if entry_birr and not paid_matches:
        raise BoardGameError("Paid matches are currently disabled.")
    with _transaction(connection):
        own = _find_current(connection, user["id"])
        if own:
            if own["game_code"] != game_code:
                raise BoardGameError("Leave your current game before joining another game.")
            result = _decorate(own)
        else:
            match_id = secrets.token_urlsafe(9)
            state = _initial_state(game_code, turn_seconds, 120 if public else None)
            connection.execute("INSERT INTO board_matches (id, game_code, status, is_public, entry_birr, fee_percent, state_json) VALUES (?, ?, 'waiting', ?, ?, ?, ?)", (match_id, game_code, int(public), entry_birr, fee_percent, json.dumps(state, separators=(",", ":"))))
            match = connection.execute("SELECT * FROM board_matches WHERE id = ?", (match_id,)).fetchone()
            result = _join_match(connection, match, user, turn_seconds, fee_percent, paid_matches)
    _broadcast(result)
    return result


def matchmaking(connection, user, game_code, entry_birr, turn_seconds, fee_percent, paid_matches):
    if game_code not in GAMES:
        raise BoardGameError("Choose Chess or Checkers.")
    if entry_birr < 0 or entry_birr > 1_000_000:
        raise BoardGameError("Entry must be between Br 0 and Br 1,000,000.")
    if entry_birr and not paid_matches:
        raise BoardGameError("Paid matches are currently disabled.")
    with _transaction(connection):
        own = _find_current(connection, user["id"])
        if own:
            if own["game_code"] != game_code or int(own["entry_birr"]) != entry_birr:
                raise BoardGameError("Leave your current game before starting another search.")
            result = _decorate(own)
        else:
            candidate = connection.execute(
                "SELECT m.* FROM board_matches m WHERE m.game_code = ? AND m.status = 'waiting' AND m.is_public = 1 AND m.entry_birr = ? AND (SELECT COUNT(*) FROM board_players p WHERE p.match_id = m.id) < 2 ORDER BY m.created_at LIMIT 1 FOR UPDATE",
                (game_code, entry_birr),
            ).fetchone()
            if candidate:
                result = _join_match(connection, candidate, user, turn_seconds, fee_percent, paid_matches)
            else:
                match_id = secrets.token_urlsafe(9)
                state = _initial_state(game_code, turn_seconds, 120)
                connection.execute("INSERT INTO board_matches (id, game_code, status, is_public, entry_birr, fee_percent, state_json) VALUES (?, ?, 'waiting', 1, ?, ?, ?)", (match_id, game_code, entry_birr, fee_percent, json.dumps(state, separators=(",", ":"))))
                result = _join_match(connection, connection.execute("SELECT * FROM board_matches WHERE id = ?", (match_id,)).fetchone(), user, turn_seconds, fee_percent, paid_matches)
    _broadcast(result)
    return result


def create_room(connection, user, game_code, entry_birr, turn_seconds, fee_percent, paid_matches):
    return _create_match(connection, user, game_code, entry_birr, turn_seconds, fee_percent, paid_matches, False)


def join_room(connection, user, match_id, game_code, turn_seconds, fee_percent, paid_matches):
    with _transaction(connection):
        match = connection.execute("SELECT * FROM board_matches WHERE id = ? FOR UPDATE", (match_id,)).fetchone()
        if not match or match["game_code"] != game_code:
            raise BoardGameError("Game room not found.")
        own = _find_current(connection, user["id"])
        if own and str(own["id"]) != str(match_id):
            raise BoardGameError("Leave your current game before joining another room.")
        result = _join_match(connection, match, user, turn_seconds, fee_percent, paid_matches)
    _broadcast(result)
    return result


def open_rooms(connection, user_id, game_code, limit=30):
    rows = connection.execute(
        """SELECT m.id, m.game_code, m.entry_birr, m.fee_percent, m.created_at,
        (SELECT COUNT(*) FROM board_players p WHERE p.match_id = m.id) AS players,
        EXISTS(SELECT 1 FROM board_players p WHERE p.match_id = m.id AND p.user_id = ?) AS joined
        FROM board_matches m WHERE m.game_code = ? AND m.status = 'waiting' AND m.is_public = 1 ORDER BY m.created_at DESC LIMIT ?""",
        (user_id, game_code, limit),
    ).fetchall()
    return [dict(row) for row in rows]


def current_match(connection, user_id, game_code):
    row = connection.execute("SELECT m.* FROM board_matches m JOIN board_players p ON p.match_id = m.id WHERE m.game_code = ? AND m.status IN ('waiting','active') AND p.user_id = ? ORDER BY m.created_at DESC LIMIT 1", (game_code, user_id)).fetchone()
    return _decorate(row) if row else None


def get_match(connection, match_id, user_id):
    row = connection.execute("SELECT * FROM board_matches WHERE id = ?", (match_id,)).fetchone()
    if not row:
        raise BoardGameError("Match not found.")
    if not connection.execute("SELECT 1 FROM board_players WHERE match_id = ? AND user_id = ?", (match_id, user_id)).fetchone():
        raise BoardGameError("You are not a player in this match.")
    return _decorate(row)


def _chess_board(state):
    board = chess.Board()
    for uci in state.get("moves", []):
        if uci == "0000":
            board.push(chess.Move.null())
        else:
            board.push_uci(uci)
    return board


def _index_to_square(index):
    if not isinstance(index, dict):
        raise BoardGameError("That square is invalid.")
    try:
        x, y = int(index.get("x")), int(index.get("y"))
    except (TypeError, ValueError):
        raise BoardGameError("That square is invalid.") from None
    if not (0 <= x < 8 and 0 <= y < 8):
        raise BoardGameError("That square is outside the board.")
    return y * 8 + x


def _allowed_direction(piece, dy):
    return piece.isupper() or (piece == "r" and dy < 0) or (piece == "b" and dy > 0)


def _checkers_can_capture(board, square, color):
    x, y = square % 8, square // 8
    for dy in (-1, 1):
        for dx in (-1, 1):
            mx, my = x + dx, y + dy
            tx, ty = x + 2 * dx, y + 2 * dy
            if not (0 <= mx < 8 and 0 <= my < 8 and 0 <= tx < 8 and 0 <= ty < 8):
                continue
            victim = board[my * 8 + mx]
            if victim and victim.lower() != color and not board[ty * 8 + tx]:
                return True
    return False


def _checkers_has_move(board, seat):
    color = "r" if seat == 0 else "b"
    for index, piece in enumerate(board):
        if not piece or piece.lower() != color:
            continue
        x, y = index % 8, index // 8
        if _checkers_can_capture(board, index, color):
            return True
        for dy in (-1, 1):
            for dx in (-1, 1):
                nx, ny = x + dx, y + dy
                if 0 <= nx < 8 and 0 <= ny < 8:
                    if not board[ny * 8 + nx] and _allowed_direction(piece, dy):
                        return True
    return False


def _apply_checkers_move(state, action, seat):
    if not isinstance(action, dict):
        raise BoardGameError("That Checkers move is invalid.")
    board = list(state.get("board") or [])
    if len(board) != 64:
        raise BoardGameError("The Checkers board state is invalid.")
    start = _index_to_square(action.get("from") or {})
    dest = _index_to_square(action.get("to") or {})
    piece = board[start]
    color = "r" if seat == 0 else "b"
    if not piece or piece.lower() != color:
        raise BoardGameError("Choose one of your own Checkers pieces.")
    sx, sy, dx, dy = start % 8, start // 8, dest % 8, dest // 8
    path = action.get("captures") or []
    if not isinstance(path, list) or len(path) > 12:
        raise BoardGameError("The Checkers capture path is invalid.")
    if path:
        cx, cy = sx, sy
        moving_piece = piece
        for capture in path:
            victim = _index_to_square(capture)
            vx, vy = victim % 8, victim // 8
            nx, ny = cx + (vx - cx) * 2, cy + (vy - cy) * 2
            if abs(vx - cx) != 1 or abs(vy - cy) != 1:
                raise BoardGameError("That capture is not a legal Checkers move.")
            landing = ny * 8 + nx
            if not (0 <= nx < 8 and 0 <= ny < 8) or board[victim] == "" or board[victim].lower() == color or board[landing] != "":
                raise BoardGameError("That capture is not available.")
            board[victim] = ""
            board[cy * 8 + cx] = ""
            if (color == "r" and ny == 0) or (color == "b" and ny == 7):
                moving_piece = moving_piece.upper()
            board[landing] = moving_piece
            cx, cy = nx, ny
        if cx != dx or cy != dy:
            raise BoardGameError("The capture path does not end on that square.")
        if _checkers_can_capture(board, dest, color):
            raise BoardGameError("Continue capturing with the same piece before ending your turn.")
    else:
        step_x, step_y = dx - sx, dy - sy
        if abs(step_x) != 1 or abs(step_y) != 1 or not _allowed_direction(piece, step_y) or board[dest] != "":
            raise BoardGameError("That Checkers move is not legal.")
        board[start] = ""
        board[dest] = piece
    if color == "r" and dy == 0:
        board[dest] = "R"
    elif color == "b" and dy == 7:
        board[dest] = "B"
    state["board"] = board
    state["lastMove"] = {"from": {"x": sx, "y": sy}, "to": {"x": dx, "y": dy}, "captures": path}
    state["currentPlayerIndex"] = 1 - seat
    state["turn"] = int(state.get("turn", 0)) + 1
    state["missedTurns"] = list(state.get("missedTurns") or [0, 0])
    state["moveLog"] = list(state.get("moveLog") or []) + [{"seat": seat, "from": state["lastMove"]["from"], "to": state["lastMove"]["to"], "captures": len(path)}]
    remaining = sum(1 for value in board if value and value.lower() != color)
    if remaining == 0 or not _checkers_has_move(board, 1 - seat):
        return seat
    return None


def _refund(connection, match_id, state):
    holds = connection.execute("SELECT user_id, amount FROM board_wallet_holds WHERE match_id = ? AND status = 'locked' FOR UPDATE", (match_id,)).fetchall()
    for hold in holds:
        amount = int(hold["amount"])
        connection.execute("UPDATE wallets SET balance = balance + ? WHERE user_id = ?", (amount, hold["user_id"]))
        connection.execute("INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, ?, ?, ?)", (hold["user_id"], amount, f"{state['gameCode']}_refund", f"{state['gameCode'].title()} refund · {match_id}"))
    connection.execute("UPDATE board_wallet_holds SET status = 'released' WHERE match_id = ? AND status = 'locked'", (match_id,))


def _settle(connection, match_id, row, state, winner_index):
    players = _participants(connection, match_id)
    entry = int(row["entry_birr"])
    fee_percent = int(row["fee_percent"])
    if winner_index is None:
        _refund(connection, match_id, state)
        state["result"] = "draw"
        for player in players:
            connection.execute("UPDATE board_players SET ranking = 1 WHERE match_id = ? AND user_id = ?", (match_id, player["user_id"]))
        return
    winner = players[winner_index]
    prize = entry * len(players) * (100 - fee_percent) // 100
    fee = entry * len(players) - prize
    if entry:
        connection.execute("UPDATE wallets SET balance = balance + ? WHERE user_id = ?", (prize, winner["user_id"]))
        connection.execute("INSERT INTO ledger (user_id, amount, kind, description) VALUES (?, ?, ?, ?)", (winner["user_id"], prize, f"{state['gameCode']}_prize", f"{state['gameCode'].title()} prize · {match_id}"))
        if fee:
            connection.execute("INSERT INTO board_treasury_ledger (match_id, amount, description) VALUES (?, ?, ?)", (match_id, fee, f"{state['gameCode'].title()} match fee"))
        connection.execute("UPDATE board_wallet_holds SET status = 'settled' WHERE match_id = ? AND status = 'locked'", (match_id,))
    for player in players:
        connection.execute("UPDATE board_players SET ranking = ? WHERE match_id = ? AND user_id = ?", (1 if int(player["user_id"]) == int(winner["user_id"]) else 2, match_id, player["user_id"]))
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
    return _decorate(connection.execute("SELECT * FROM board_matches WHERE id = ?", (match_id,)).fetchone(), state)


def submit_move(connection, match_id, user_id, action, turn_seconds):
    if not isinstance(action, dict):
        raise BoardGameError("That game move is invalid.")
    result = None
    with _transaction(connection):
        row = connection.execute("SELECT * FROM board_matches WHERE id = ? FOR UPDATE", (match_id,)).fetchone()
        if not row or row["status"] != "active":
            raise BoardGameError("This match is not active.")
        if row["turn_deadline"] is None or float(row["turn_deadline"]) <= time.time():
            raise BoardGameError("This turn expired. The server is advancing the match.")
        if not connection.execute("SELECT 1 FROM board_players WHERE match_id = ? AND user_id = ?", (match_id, user_id)).fetchone():
            raise BoardGameError("You are not seated in this match.")
        state = json.loads(row["state_json"] or "{}")
        seat = int(state.get("currentPlayerIndex", 0))
        if int(state["players"][seat]["userId"]) != int(user_id):
            raise BoardGameError("It is not your turn.")
        winner_index = None
        if row["game_code"] == "chess":
            uci = str(action.get("uci") or "").strip().lower()
            if len(uci) not in (4, 5):
                raise BoardGameError("Choose a legal Chess move.")
            board = _chess_board(state)
            try:
                parsed = board.parse_uci(uci)
                san = board.san(parsed)
                board.push(parsed)
            except ValueError:
                raise BoardGameError("That Chess move is not legal.") from None
            state["moves"] = list(state.get("moves") or []) + [uci]
            state["sanMoves"] = list(state.get("sanMoves") or []) + [san]
            state["fen"] = board.fen()
            state["currentPlayerIndex"] = 0 if board.turn == chess.WHITE else 1
            state["lastMove"] = uci
            state["turn"] = int(state.get("turn", 0)) + 1
            state["missedTurns"] = list(state.get("missedTurns") or [0, 0])
            state["message"] = ""
            outcome = board.outcome(claim_draw=True)
            if outcome:
                winner_index = None if outcome.winner is None else (0 if outcome.winner == chess.WHITE else 1)
                result = _finish(connection, match_id, row, state, winner_index, "Draw." if winner_index is None else ("Checkmate." if board.is_checkmate() else "Game over."))
        else:
            winner_index = _apply_checkers_move(state, action or {}, seat)
            if winner_index is not None:
                result = _finish(connection, match_id, row, state, winner_index, f"{state['players'][winner_index]['name']} wins.")
            else:
                state["message"] = ""
        if result is None:
            deadline = time.time() + turn_seconds
            _save(connection, match_id, "active", state, deadline)
            _event(connection, match_id, user_id, "move", {"turn": state["turn"], "lastMove": state.get("lastMove")})
            result = _decorate(connection.execute("SELECT * FROM board_matches WHERE id = ?", (match_id,)).fetchone(), state)
    _broadcast(result, "state")
    return result


def leave_waiting_room(connection, user_id, match_id):
    result = None
    with _transaction(connection):
        row = connection.execute("SELECT * FROM board_matches WHERE id = ? FOR UPDATE", (match_id,)).fetchone()
        if not row or row["status"] != "waiting":
            raise BoardGameError("You can only leave a room before the match starts.")
        if not connection.execute("SELECT 1 FROM board_players WHERE match_id = ? AND user_id = ?", (match_id, user_id)).fetchone():
            raise BoardGameError("You are not in this room.")
        connection.execute("DELETE FROM board_players WHERE match_id = ? AND user_id = ?", (match_id, user_id))
        remaining = _participants(connection, match_id)
        if not remaining:
            state = json.loads(row["state_json"] or "{}")
            state.update(phase="cancelled", message="Room closed.")
            _save(connection, match_id, "cancelled", state, None)
        else:
            state = json.loads(row["state_json"] or "{}")
            state["players"] = [{"userId": int(p["user_id"]), "seat": int(p["seat_index"]), "name": p["name"], "username": p["username"] or "", "photoUrl": p["photo_url"] or ""} for p in remaining]
            _save(connection, match_id, "waiting", state, None)
            result = _decorate(connection.execute("SELECT * FROM board_matches WHERE id = ?", (match_id,)).fetchone(), state)
    if result:
        _broadcast(result)


def resign(connection, match_id, user_id):
    with _transaction(connection):
        row = connection.execute("SELECT * FROM board_matches WHERE id = ? FOR UPDATE", (match_id,)).fetchone()
        if not row or row["status"] != "active":
            raise BoardGameError("This match is not active.")
        players = _participants(connection, match_id)
        seat = next((i for i, player in enumerate(players) if int(player["user_id"]) == int(user_id)), None)
        if seat is None:
            raise BoardGameError("You are not seated in this match.")
        state = json.loads(row["state_json"] or "{}")
        state["message"] = f"{players[seat]['name']} resigned."
        result = _finish(connection, match_id, row, state, 1 - seat, state["message"])
    _broadcast(result)
    return result


def history(connection, user_id, game_code, limit=20):
    rows = connection.execute(
        """SELECT m.id, m.game_code, m.status, m.entry_birr, m.fee_percent, m.created_at, m.completed_at, p.ranking, m.state_json
        FROM board_matches m JOIN board_players p ON p.match_id = m.id
        WHERE p.user_id = ? AND m.game_code = ? AND m.status = 'completed'
        ORDER BY COALESCE(m.completed_at,m.created_at) DESC LIMIT ?""",
        (user_id, game_code, limit),
    ).fetchall()
    result = []
    for row in rows:
        entry = int(row["entry_birr"])
        state = json.loads(row["state_json"] or "{}")
        outcome = "draw" if state.get("result") == "draw" else "win" if row["ranking"] == 1 else "loss"
        prize = entry * 2 * (100 - int(row["fee_percent"])) // 100 if outcome == "win" else 0
        result.append({"id": str(row["id"]), "gameCode": row["game_code"], "entryBirr": entry, "feePercent": int(row["fee_percent"]), "prizeBirr": prize, "netBirr": prize - entry if outcome == "win" else (-entry if outcome == "loss" else 0), "outcome": outcome, "createdAt": row["created_at"], "completedAt": row["completed_at"]})
    return result


def _timeout_match(connection, match_id, turn_seconds):
    row = connection.execute("SELECT * FROM board_matches WHERE id = ? FOR UPDATE", (match_id,)).fetchone()
    if not row or row["status"] != "active" or row["turn_deadline"] is None or float(row["turn_deadline"]) > time.time():
        return None
    state = json.loads(row["state_json"] or "{}")
    late = int(state.get("currentPlayerIndex", 0))
    missed = list(state.get("missedTurns") or [0, 0])
    missed[late] = min(3, int(missed[late]) + 1)
    state["missedTurns"] = missed
    if missed[late] >= 3:
        result = _finish(connection, match_id, row, state, 1 - late, f"{state['players'][late]['name']} missed three turns.")
    else:
        if row["game_code"] == "chess":
            board = _chess_board(state)
            board.push(chess.Move.null())
            state["moves"] = list(state.get("moves") or []) + ["0000"]
            state["sanMoves"] = list(state.get("sanMoves") or []) + ["⏱ pass"]
            state["fen"] = board.fen()
            state["currentPlayerIndex"] = 0 if board.turn == chess.WHITE else 1
        else:
            state["currentPlayerIndex"] = 1 - late
        state["turn"] = int(state.get("turn", 0)) + 1
        state["lastMove"] = None
        state["message"] = f"{state['players'][late]['name']} missed a turn ({missed[late]}/3)."
        deadline = time.time() + turn_seconds
        _save(connection, match_id, "active", state, deadline)
        _event(connection, match_id, state["players"][late]["userId"], "turn_timeout", {"missed": missed[late]})
        result = _decorate(connection.execute("SELECT * FROM board_matches WHERE id = ?", (match_id,)).fetchone(), state)
    return result


def expire_due_turns(connection_factory, turn_seconds, match_id=None):
    connection = connection_factory()
    try:
        now = time.time()
        waiting = connection.execute("SELECT id FROM board_matches WHERE status = 'waiting' AND is_public = 1 AND state_json LIKE ?", ("%searchDeadline%",)).fetchall()
        for item in waiting:
            result = None
            with _transaction(connection):
                row = connection.execute("SELECT * FROM board_matches WHERE id = ? FOR UPDATE", (item["id"],)).fetchone()
                if row and row["status"] == "waiting":
                    state = json.loads(row["state_json"] or "{}")
                    if state.get("searchDeadline") and float(state["searchDeadline"]) <= now:
                        state.update(phase="cancelled", message="Quick match search expired. No entry was charged.")
                        _save(connection, row["id"], "cancelled", state, None)
                        connection.execute("DELETE FROM board_players WHERE match_id = ?", (row["id"],))
                        _event(connection, row["id"], None, "search_expired", {})
                        result = _decorate(connection.execute("SELECT * FROM board_matches WHERE id = ?", (row["id"],)).fetchone(), state)
            if result:
                _broadcast(result)
        ids = [match_id] if match_id else [r["id"] for r in connection.execute("SELECT id FROM board_matches WHERE status = 'active' AND turn_deadline <= ?", (now,)).fetchall()]
        for room_id in ids:
            result = None
            with _transaction(connection):
                result = _timeout_match(connection, room_id, turn_seconds)
            if result:
                _broadcast(result)
    finally:
        connection.close()
