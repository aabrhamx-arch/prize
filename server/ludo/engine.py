"""Server-authoritative web port of the supplied Player/Board/Game Ludo model.

The uploaded source is a console game with a 56-square track. This port keeps
its pawn, board, and game separation while using the project's standard
52-square track and JSON state contract for Telegram multiplayer matches.
The source package identifies itself as MIT licensed and is available at
https://github.com/RynoCODE/Ludo.
"""

from __future__ import annotations

from collections import namedtuple
from copy import deepcopy


COLORS = ("red", "green", "yellow", "blue")
START_OFFSETS = {"red": 0, "green": 13, "yellow": 26, "blue": 39}
SAFE_SQUARES = frozenset((0, 8, 13, 21, 26, 34, 39, 47))
TOKENS_PER_PLAYER = 4
FINISH_PROGRESS = 58
TRACK_SIZE = 52
MAX_CONSECUTIVE_SIXES = 3


class RuleError(ValueError):
    """An invalid player action or invalid state transition."""


Pawn = namedtuple("Pawn", "index color user_id")


class Player:
    """One seated player and the four pawns they control."""

    def __init__(self, seat: dict):
        self.seat = seat
        self.user_id = int(seat["userId"])
        self.color = str(seat["color"])
        self.pawns = [Pawn(index, self.color, self.user_id) for index in range(TOKENS_PER_PLAYER)]

    @property
    def name(self) -> str:
        return str(self.seat.get("name") or "Player")


class Board:
    """Maps source-style pawns to the project's 52-square progress model."""

    def __init__(self, state: dict):
        self.state = state
        self.seats = {int(player["userId"]): player for player in state["players"]}

    def position(self, pawn: Pawn) -> int:
        return int(self.seats[pawn.user_id]["tokens"][pawn.index])

    def can_pawn_move(self, pawn: Pawn, die: int) -> bool:
        progress = self.position(pawn)
        if progress == -1:
            return die == 6
        if progress == FINISH_PROGRESS:
            return False
        return 0 <= progress < FINISH_PROGRESS and progress + die <= FINISH_PROGRESS

    def allowed_pawns(self, player: Player, die: int) -> list[Pawn]:
        return [pawn for pawn in player.pawns if self.can_pawn_move(pawn, die)]

    def move_pawn(self, pawn: Pawn, die: int) -> dict:
        """Move one legal pawn, sending a lone opponent on an unsafe square home."""
        seat = self.seats[pawn.user_id]
        old_progress = int(seat["tokens"][pawn.index])
        new_progress = 0 if old_progress == -1 else old_progress + die
        seat["tokens"][pawn.index] = new_progress
        captured = []

        if 0 <= new_progress < TRACK_SIZE:
            square = (START_OFFSETS[pawn.color] + new_progress) % TRACK_SIZE
            if square not in SAFE_SQUARES:
                occupants = []
                for other in self.state["players"]:
                    if int(other["userId"]) == pawn.user_id:
                        continue
                    offset = START_OFFSETS[other["color"]]
                    for token_index, progress in enumerate(other["tokens"]):
                        if 0 <= progress < TRACK_SIZE and (offset + progress) % TRACK_SIZE == square:
                            occupants.append((other, token_index))
                # A paired opponent stack blocks capture, matching the web rules.
                if len(occupants) == 1:
                    other, token_index = occupants[0]
                    other["tokens"][token_index] = -1
                    other["consecutiveSixes"] = 0
                    captured.append({"userId": int(other["userId"]), "token": token_index})

        return {"from": old_progress, "to": new_progress, "captured": captured}


class Game:
    """A single serializable game transition, rebuilt for each server action."""

    def __init__(self, state: dict):
        self.state = deepcopy(state)
        self.players = [Player(seat) for seat in self.state.get("players", [])]
        self.board = Board(self.state)

    @staticmethod
    def create_state(players: list[dict], turn_seconds: int = 45, finish_target: int = 2) -> dict:
        if len(players) not in (2, 4):
            raise RuleError("A Ludo match needs exactly two or four players.")
        if finish_target not in (1, 2, 4):
            raise RuleError("The finish target must be one, two, or four pins.")
        colors = ("red", "yellow") if len(players) == 2 else COLORS
        seats = []
        for index, player in enumerate(players):
            seats.append({
                "userId": int(player["userId"]),
                "name": str(player.get("name") or "Player")[:50],
                "username": str(player.get("username") or "")[:33],
                "color": colors[index],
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
            "finishTarget": int(finish_target),
        }

    def player_for(self, user_id: int) -> dict:
        for index, player in enumerate(self.state["players"]):
            if int(player["userId"]) == int(user_id):
                if self.state["phase"] != "active" or index != int(self.state["currentPlayerIndex"]):
                    raise RuleError("It is not your turn.")
                return player
        raise RuleError("You are not a player in this match.")

    def _next_rank(self) -> int:
        assigned = {int(player["rank"]) for player in self.state["players"] if player.get("rank") is not None}
        return next(rank for rank in range(1, len(self.state["players"]) + 1) if rank not in assigned)

    def _last_rank(self) -> int:
        assigned = {int(player["rank"]) for player in self.state["players"] if player.get("rank") is not None}
        return next(rank for rank in range(len(self.state["players"]), 0, -1) if rank not in assigned)

    def _next_turn(self) -> None:
        players = self.state["players"]
        current = int(self.state["currentPlayerIndex"])
        for offset in range(1, len(players) + 1):
            index = (current + offset) % len(players)
            if players[index].get("rank") is None:
                self.state["currentPlayerIndex"] = index
                break
        self.state["turn"] = int(self.state.get("turn", 1)) + 1
        self.state["turnDeadline"] = None

    def roll(self, user_id: int, value: int) -> dict:
        player = self.player_for(user_id)
        if self.state["dice"] is not None:
            raise RuleError("Move a token before rolling again.")
        if value not in range(1, 7):
            raise RuleError("The die value is invalid.")

        if value == 6:
            player["consecutiveSixes"] = int(player.get("consecutiveSixes", 0)) + 1
        else:
            player["consecutiveSixes"] = 0

        if value == 6 and player["consecutiveSixes"] >= MAX_CONSECUTIVE_SIXES:
            player["consecutiveSixes"] = 0
            self.state["dice"] = None
            self.state["validMoves"] = []
            self._next_turn()
            self.state["lastEvent"] = {
                "type": "three_sixes", "userId": int(player["userId"]),
                "message": f"{player['name']} rolled three sixes and lost the turn.",
            }
            return self.state

        self.state["dice"] = value
        self.state["validMoves"] = [pawn.index for pawn in self.board.allowed_pawns(Player(player), value)]
        self.state["lastEvent"] = {
            "type": "rolled", "userId": int(player["userId"]), "color": player["color"],
            "value": value, "message": f"{player['name']} rolled a {value}.",
        }
        if not self.state["validMoves"]:
            self.state["dice"] = None
            self._next_turn()
            self.state["lastEvent"] = {
                "type": "no_move", "userId": int(player["userId"]), "value": value,
                "message": f"{player['name']} has no legal move. The turn passes.",
            }
        return self.state

    def move_token(self, user_id: int, token_index: int, allow_bonus: bool = True) -> dict:
        player = self.player_for(user_id)
        die = self.state["dice"]
        if die is None:
            raise RuleError("Roll the die before moving a token.")
        if token_index not in self.state["validMoves"]:
            raise RuleError("That token cannot move with this roll.")

        pawn = Pawn(int(token_index), str(player["color"]), int(player["userId"]))
        movement = self.board.move_pawn(pawn, int(die))
        captured = movement["captured"]
        new_progress = movement["to"]
        reached_home = new_progress == FINISH_PROGRESS

        finish_target = int(self.state.get("finishTarget", 4))
        if finish_target in (1, 2) and player["tokens"].count(FINISH_PROGRESS) >= finish_target:
            player["rank"] = 1
            self.state["winnerId"] = int(player["userId"])
            self.state["rankings"].append({
                "userId": int(player["userId"]), "name": player["name"],
                "color": player["color"], "rank": 1,
            })
            for seat in self.state["players"]:
                if seat.get("rank") is not None:
                    continue
                seat["rank"] = self._next_rank()
                self.state["rankings"].append({
                    "userId": int(seat["userId"]), "name": seat["name"],
                    "color": seat["color"], "rank": int(seat["rank"]),
                })
            self.state["rankings"].sort(key=lambda ranking: ranking["rank"])
            self.state["phase"] = "completed"
            self.state["turnDeadline"] = None
            self.state["dice"] = None
            self.state["validMoves"] = []
            self.state["lastEvent"] = {
                "type": "match_complete", "userId": int(player["userId"]),
                "captured": captured,
                "message": f"{player['name']} wins after getting {finish_target} pin{'s' if finish_target != 1 else ''} home!",
            }
            return self.state

        if finish_target == 4 and reached_home and all(progress == FINISH_PROGRESS for progress in player["tokens"]):
            player["rank"] = self._next_rank()
            self.state["rankings"].append({
                "userId": int(player["userId"]), "name": player["name"],
                "color": player["color"], "rank": player["rank"],
            })
            if player["rank"] == 1:
                self.state["winnerId"] = int(player["userId"])

        active = [seat for seat in self.state["players"] if seat.get("rank") is None]
        if len(active) == 1:
            last = active[0]
            last["rank"] = self._next_rank()
            self.state["rankings"].append({
                "userId": int(last["userId"]), "name": last["name"],
                "color": last["color"], "rank": last["rank"],
            })
            if last["rank"] == 1:
                self.state["winnerId"] = int(last["userId"])
        self.state["rankings"].sort(key=lambda ranking: ranking["rank"])

        if all(seat.get("rank") is not None for seat in self.state["players"]):
            self.state["phase"] = "completed"
            self.state["turnDeadline"] = None
            self.state["dice"] = None
            self.state["validMoves"] = []
            winner = next((seat for seat in self.state["players"] if int(seat["userId"]) == self.state.get("winnerId")), None)
            winner_name = winner["name"] if winner else player["name"]
            self.state["lastEvent"] = {
                "type": "match_complete", "userId": int(player["userId"]),
                "captured": captured, "message": f"{winner_name} wins the match!",
            }
            return self.state

        bonus = bool(allow_bonus and (int(die) == 6 or captured or reached_home))
        self.state["dice"] = None
        self.state["validMoves"] = []
        if bonus and player.get("rank") is None:
            self.state["turn"] = int(self.state.get("turn", 1)) + 1
            self.state["turnDeadline"] = None
        else:
            player["consecutiveSixes"] = 0
            self._next_turn()

        event_type = "captured" if captured else "home" if reached_home else "moved"
        self.state["lastEvent"] = {
            "type": event_type, "userId": int(player["userId"]), "color": player["color"],
            "token": int(token_index), "from": movement["from"], "to": new_progress,
            "captured": captured, "bonusRoll": bonus,
            "message": f"{player['name']} moved a token" + (
                " home." if reached_home else " and captured an opponent." if captured else "."
            ),
        }
        return self.state

    def timeout_forfeit(self, user_id: int, missed_turns: int = 3) -> dict:
        player = self.player_for(user_id)
        player["missedTurns"] = int(missed_turns)
        player["forfeited"] = True
        player["tokens"] = [-1] * TOKENS_PER_PLAYER
        player["consecutiveSixes"] = 0
        player["rank"] = self._last_rank()
        self.state.setdefault("rankings", []).append({
            "userId": int(player["userId"]), "name": player["name"],
            "color": player["color"], "rank": player["rank"],
        })
        self.state["rankings"].sort(key=lambda ranking: ranking["rank"])
        self.state["dice"] = None
        self.state["validMoves"] = []

        active = [seat for seat in self.state["players"] if seat.get("rank") is None]
        if len(active) == 1:
            winner = active[0]
            winner["rank"] = self._next_rank()
            self.state["rankings"].append({
                "userId": int(winner["userId"]), "name": winner["name"],
                "color": winner["color"], "rank": winner["rank"],
            })
            self.state["rankings"].sort(key=lambda ranking: ranking["rank"])
            if winner["rank"] == 1:
                self.state["winnerId"] = int(winner["userId"])

        completed = all(seat.get("rank") is not None for seat in self.state["players"])
        if completed:
            self.state["phase"] = "completed"
            self.state["turnDeadline"] = None
        else:
            self._next_turn()

        winner_name = next((seat["name"] for seat in self.state["players"] if int(seat["userId"]) == self.state.get("winnerId")), None)
        if completed and winner_name:
            message = f"{player['name']} missed three turns and forfeited. {winner_name} wins by forfeit."
        else:
            current = self.state["players"][self.state["currentPlayerIndex"]]
            message = f"{player['name']} missed three turns and forfeited. {current['name']} is up next."
        self.state["lastEvent"] = {
            "type": "timeout_forfeit", "userId": int(player["userId"]),
            "missedTurns": int(missed_turns), "winnerId": self.state.get("winnerId"),
            "message": message,
        }
        return self.state

    def timeout_turn(self) -> dict:
        if self.state.get("phase") != "active":
            return self.state
        player = self.state["players"][self.state["currentPlayerIndex"]]
        player["consecutiveSixes"] = 0
        self.state["dice"] = None
        self.state["validMoves"] = []
        self._next_turn()
        self.state["lastEvent"] = {
            "type": "turn_timeout", "userId": int(player["userId"]),
            "message": f"{player['name']} ran out of time. The turn passes.",
        }
        return self.state


def create_state(players: list[dict], turn_seconds: int = 45, finish_target: int = 2) -> dict:
    return Game.create_state(players, turn_seconds, finish_target)


def roll(state: dict, user_id: int, value: int) -> dict:
    return Game(state).roll(user_id, value)


def move_token(state: dict, user_id: int, token_index: int, allow_bonus: bool = True) -> dict:
    return Game(state).move_token(user_id, token_index, allow_bonus)


def timeout_forfeit(state: dict, user_id: int, missed_turns: int = 3) -> dict:
    return Game(state).timeout_forfeit(user_id, missed_turns)


def timeout_turn(state: dict) -> dict:
    return Game(state).timeout_turn()
