"""Server-side chess rules and match transitions."""
import time
import chess

TURN_SECONDS = 45
MAX_TIMEOUTS = 3


def square_index(square):
    return (7 - chess.square_rank(square)) * 8 + chess.square_file(square)


def replay(moves):
    board = chess.Board()
    for move in moves:
        board.push_uci(move)
        if move == "0000":
            # A missed turn is not a legal repetition in a chess game.
            board.clear_stack()
    return board


def position(state, moves, now):
    board = replay(moves)
    turn = 0 if board.turn == chess.WHITE else 1
    players = state["players"]
    outcome = board.outcome(claim_draw=True)
    last = board.peek() if board.move_stack else None
    symbols = [board.piece_at(chess.square(f, r)) for r in range(7, -1, -1) for f in range(8)]
    san = []
    history_board = chess.Board()
    for uci in moves:
        move = chess.Move.from_uci(uci)
        san.append(history_board.san(move) if move else "Pass")
        history_board.push(move)
    winner = None
    if outcome and outcome.winner is not None:
        winner = players[0 if outcome.winner == chess.WHITE else 1]["id"]
    return dict(state, moves=moves, board=[p.symbol() if p else "" for p in symbols],
                san=san, turn=turn, turn_player_id=players[turn]["id"],
                legal_moves=[] if outcome else [m.uci() for m in board.legal_moves],
                check=square_index(board.king(board.turn)) if board.is_check() and board.king(board.turn) is not None else -1,
                last_move=[square_index(last.from_square), square_index(last.to_square)] if last else [],
                status="done" if outcome else "playing", winner_id=winner,
                result=outcome.termination.name.replace("_", " ").title() if outcome else "",
                turn_deadline=None if outcome else now + TURN_SECONDS)


def new_state(players, stake):
    state = {"kind": "chess", "players": [dict(p, color="white" if i == 0 else "black")
                                          for i, p in enumerate(players)],
             "stake": stake, "timeouts": [0, 0], "sequence": 0, "undo_requested_by": None}
    return position(state, [], time.time())


def move(state, player_id, uci, now=None):
    now = time.time() if now is None else now
    if state["status"] != "playing" or state["turn_player_id"] != player_id:
        raise ValueError("It is not your turn.")
    if now >= state["turn_deadline"]:
        raise ValueError("Your turn has expired.")
    if not isinstance(uci, str) or uci not in state["legal_moves"]:
        raise ValueError("That move is not legal.")
    return position(dict(state, sequence=state["sequence"] + 1, undo_requested_by=None),
                    state["moves"] + [uci], now)


def expire(state, now):
    if state["status"] != "playing" or now < state["turn_deadline"]:
        return state
    counts = list(state["timeouts"])
    side = state["turn"]
    counts[side] += 1
    updated = dict(state, timeouts=counts, sequence=state["sequence"] + 1, undo_requested_by=None)
    if counts[side] >= MAX_TIMEOUTS:
        return dict(updated, status="done", winner_id=state["players"][1-side]["id"],
                    turn_deadline=None, result="Three missed turns", legal_moves=[])
    board = replay(state["moves"])
    # A checked king cannot legally pass. Make a legal move in that case.
    automatic = next(iter(board.legal_moves)).uci() if board.is_check() else "0000"
    return position(updated, state["moves"] + [automatic], now)


def undo(state, player_id, decision, now=None):
    now = time.time() if now is None else now
    if state["status"] != "playing" or player_id not in {p["id"] for p in state["players"]}:
        raise ValueError("This match is not active.")
    requester = state.get("undo_requested_by")
    if decision == "request":
        if not state["moves"] or state["moves"][-1] == "0000" or requester:
            raise ValueError("No move is available to undo.")
        # Only the player who made the last move may request its reversal.
        last_side = 1 - state["turn"]
        if state["players"][last_side]["id"] != player_id:
            raise ValueError("Only the last player to move can request undo.")
        return dict(state, undo_requested_by=player_id, sequence=state["sequence"] + 1)
    if not requester or requester == player_id or decision not in {"accept", "decline"}:
        raise ValueError("There is no undo request for you.")
    updated = dict(state, undo_requested_by=None, sequence=state["sequence"] + 1)
    return position(updated, state["moves"][:-1], now) if decision == "accept" else updated
