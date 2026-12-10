"""Pure, server-authoritative rules for classic two or four player Ludo."""

from __future__ import annotations

from copy import deepcopy


COLORS = ("red", "green", "yellow", "blue")
START_OFFSETS = {"red": 0, "green": 13, "yellow": 26, "blue": 39}
SAFE_SQUARES = frozenset((0, 8, 13, 21, 26, 34, 39, 47))
TOKENS_PER_PLAYER = 4
FINISH_PROGRESS = 58
MAX_CONSECUTIVE_SIXES = 3


class RuleError(ValueError):
    """An invalid player action or invalid state transition."""


def create_state(players: list[dict], turn_seconds: int = 45) -> dict:
    if len(players) not in (2, 4):
        raise RuleError("A Ludo match needs exactly two or four players.")
    expected = ("red", "yellow") if len(players) == 2 else COLORS
    seats = []
    for index, player in enumerate(players):
        seats.append({
            "userId": int(player["userId"]),
            "name": str(player.get("name") or "Player")[:50],
            "username": str(player.get("username") or "")[:33],
            "color": expected[index],
            "tokens": [-1] * TOKENS_PER_PLAYER,
            "rank": None,
            "consecutiveSixes": 0,
            "missedTurns": 0,
        })
    return {
        "phase": "active",
        "players": seats,
        "currentPlayerIndex": 0,
        "dice": None,
        "validMoves": [],
        "turn": 1,
        "turnDeadline": None,
        "winnerId": None,
        "rankings": [],
        "lastEvent": {"type": "match_started", "message": "The match is on. Roll a six to bring a token out."},
        "turnSeconds": int(turn_seconds),
    }


def player_for(state: dict, user_id: int) -> dict:
    for index, player in enumerate(state["players"]):
        if player["userId"] == int(user_id):
            if state["phase"] != "active" or index != state["currentPlayerIndex"]:
                raise RuleError("It is not your turn.")
            return player
    raise RuleError("You are not a player in this match.")


def roll(state: dict, user_id: int, value: int) -> dict:
    """Apply a server-generated die roll and return a fresh state."""
    next_state = deepcopy(state)
    player = player_for(next_state, user_id)
    if next_state["dice"] is not None:
        raise RuleError("Move a token before rolling again.")
    if value not in range(1, 7):
        raise RuleError("The die value is invalid.")
    if value == 6:
        player["consecutiveSixes"] += 1
    else:
        player["consecutiveSixes"] = 0

    if value == 6 and player["consecutiveSixes"] >= MAX_CONSECUTIVE_SIXES:
        player["consecutiveSixes"] = 0
        next_state["dice"] = None
        next_state["validMoves"] = []
        _next_turn(next_state)
        next_state["lastEvent"] = {"type": "three_sixes", "userId": player["userId"], "message": f"{player['name']} rolled three sixes and lost the turn."}
        return next_state

    next_state["dice"] = value
    next_state["validMoves"] = legal_tokens(player, value)
    next_state["lastEvent"] = {"type": "rolled", "userId": player["userId"], "color": player["color"], "value": value, "message": f"{player['name']} rolled a {value}."}
    if not next_state["validMoves"]:
        next_state["dice"] = None
        _next_turn(next_state)
        next_state["lastEvent"] = {"type": "no_move", "userId": player["userId"], "value": value, "message": f"{player['name']} has no legal move. The turn passes."}
    return next_state


def legal_tokens(player: dict, die: int) -> list[int]:
    moves = []
    for token_index, progress in enumerate(player["tokens"]):
        if progress == FINISH_PROGRESS:
            continue
        if progress == -1 and die == 6:
            moves.append(token_index)
        elif progress >= 0 and progress + die <= FINISH_PROGRESS:
            moves.append(token_index)
    return moves


def _next_rank(state: dict) -> int:
    assigned = {int(player["rank"]) for player in state["players"] if player.get("rank") is not None}
    return next(rank for rank in range(1, len(state["players"]) + 1) if rank not in assigned)


def _last_rank(state: dict) -> int:
    assigned = {int(player["rank"]) for player in state["players"] if player.get("rank") is not None}
    return next(rank for rank in range(len(state["players"]), 0, -1) if rank not in assigned)


def move_token(state: dict, user_id: int, token_index: int, allow_bonus: bool = True) -> dict:
    next_state = deepcopy(state)
    player = player_for(next_state, user_id)
    die = next_state["dice"]
    if die is None:
        raise RuleError("Roll the die before moving a token.")
    if token_index not in next_state["validMoves"]:
        raise RuleError("That token cannot move with this roll.")
    player["missedTurns"] = 0

    old_progress = player["tokens"][token_index]
    new_progress = 0 if old_progress == -1 else old_progress + die
    player["tokens"][token_index] = new_progress
    captured = []
    if 0 <= new_progress < 52:
        square = (START_OFFSETS[player["color"]] + new_progress) % 52
        if square not in SAFE_SQUARES:
            occupants = [
                (other, i) for other in next_state["players"] if other["userId"] != player["userId"]
                for i, position in enumerate(other["tokens"])
                if 0 <= position < 52 and (START_OFFSETS[other["color"]] + position) % 52 == square
            ]
            # A single opponent token is captured. A paired stack blocks capture.
            if len(occupants) == 1:
                other, other_index = occupants[0]
                other["tokens"][other_index] = -1
                other["consecutiveSixes"] = 0
                captured.append({"userId": other["userId"], "token": other_index})

    reached_home = new_progress == FINISH_PROGRESS
    if reached_home and all(position == FINISH_PROGRESS for position in player["tokens"]):
        player["rank"] = _next_rank(next_state)
        next_state["rankings"].append({"userId": player["userId"], "name": player["name"], "color": player["color"], "rank": player["rank"]})
        if player["rank"] == 1:
            next_state["winnerId"] = player["userId"]

    active = [p for p in next_state["players"] if p["rank"] is None]
    if len(active) == 1:
        last = active[0]
        last["rank"] = _next_rank(next_state)
        next_state["rankings"].append({"userId": last["userId"], "name": last["name"], "color": last["color"], "rank": last["rank"]})
        if last["rank"] == 1:
            next_state["winnerId"] = last["userId"]

    next_state["rankings"].sort(key=lambda ranking: ranking["rank"])

    is_complete = all(p["rank"] is not None for p in next_state["players"])
    if is_complete:
        next_state["phase"] = "completed"
        next_state["turnDeadline"] = None
        next_state["dice"] = None
        next_state["validMoves"] = []
        next_state["lastEvent"] = {"type": "match_complete", "userId": player["userId"], "captured": captured, "message": f"{player['name']} wins the match!"}
        return next_state

    bonus = allow_bonus and (die == 6 or bool(captured) or reached_home)
    next_state["dice"] = None
    next_state["validMoves"] = []
    if bonus and player["rank"] is None:
        next_state["turn"] += 1
        next_state["turnDeadline"] = None
    else:
        player["consecutiveSixes"] = 0
        _next_turn(next_state)

    event_type = "captured" if captured else "home" if reached_home else "moved"
    next_state["lastEvent"] = {
        "type": event_type, "userId": player["userId"], "color": player["color"],
        "token": token_index, "from": old_progress, "to": new_progress, "captured": captured,
        "bonusRoll": bonus, "message": f"{player['name']} moved a token" + (" home." if reached_home else " and captured an opponent." if captured else "."),
    }
    return next_state


def timeout_forfeit(state: dict, user_id: int, missed_turns: int = 3) -> dict:
    """Forfeit a player after repeated missed turns and rank the remaining field."""
    next_state = deepcopy(state)
    player = player_for(next_state, user_id)
    player["missedTurns"] = int(missed_turns)
    player["consecutiveSixes"] = 0
    player["rank"] = _last_rank(next_state)
    next_state.setdefault("rankings", []).append({
        "userId": player["userId"], "name": player["name"],
        "color": player["color"], "rank": player["rank"],
    })
    next_state["rankings"].sort(key=lambda ranking: ranking["rank"])
    next_state["dice"] = None
    next_state["validMoves"] = []

    active = [item for item in next_state["players"] if item.get("rank") is None]
    if len(active) == 1:
        winner = active[0]
        winner["rank"] = _next_rank(next_state)
        next_state["rankings"].append({
            "userId": winner["userId"], "name": winner["name"],
            "color": winner["color"], "rank": winner["rank"],
        })
        next_state["rankings"].sort(key=lambda ranking: ranking["rank"])
        if winner["rank"] == 1:
            next_state["winnerId"] = winner["userId"]

    completed = all(item.get("rank") is not None for item in next_state["players"])
    if completed:
        next_state["phase"] = "completed"
        next_state["turnDeadline"] = None
    else:
        _next_turn(next_state)

    winner_name = next((item["name"] for item in next_state["players"] if item["userId"] == next_state.get("winnerId")), None)
    if completed and winner_name:
        message = f"{player['name']} missed three turns and forfeited. {winner_name} wins by forfeit."
    else:
        current = next_state["players"][next_state["currentPlayerIndex"]]
        message = f"{player['name']} missed three turns and forfeited. {current['name']} is up next."
    next_state["lastEvent"] = {
        "type": "timeout_forfeit", "userId": player["userId"],
        "missedTurns": int(missed_turns), "winnerId": next_state.get("winnerId"),
        "message": message,
    }
    return next_state


def timeout_turn(state: dict) -> dict:
    next_state = deepcopy(state)
    if next_state["phase"] != "active":
        return next_state
    player = next_state["players"][next_state["currentPlayerIndex"]]
    player["consecutiveSixes"] = 0
    next_state["dice"] = None
    next_state["validMoves"] = []
    _next_turn(next_state)
    next_state["lastEvent"] = {"type": "turn_timeout", "userId": player["userId"], "message": f"{player['name']} ran out of time. The turn passes."}
    return next_state


def _next_turn(state: dict) -> None:
    players = state["players"]
    current = state["currentPlayerIndex"]
    for offset in range(1, len(players) + 1):
        index = (current + offset) % len(players)
        if players[index]["rank"] is None:
            state["currentPlayerIndex"] = index
            break
    state["turn"] += 1
    state["turnDeadline"] = None

