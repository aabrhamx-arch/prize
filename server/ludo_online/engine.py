"""Pure Ludo board rules shared by live turns and server timeout play."""

from __future__ import annotations

import secrets

COLORS = ("red", "green", "yellow", "blue")
START = {"red": 0, "green": 13, "yellow": 26, "blue": 39}
SAFE = frozenset((0, 8, 13, 21, 26, 34, 39, 47))


def colors_for(seat_count: int) -> list[str]:
    if seat_count == 2:
        return ["red", "yellow"]
    if seat_count == 4:
        return list(COLORS)
    raise ValueError("Ludo supports two or four players.")


def empty_pawns(seat_count: int) -> dict[str, list[int]]:
    return {color: [-1, -1, -1, -1] for color in colors_for(seat_count)}


def legal_tokens(state: dict, color: str, die: int) -> list[int]:
    result = []
    for token, position in enumerate(state["pawns"][color]):
        if position < 0:
            if die == 6:
                result.append(token)
        elif position + die <= 56:
            result.append(token)
    return result


def absolute_track(color: str, position: int) -> int | None:
    if 0 <= position <= 50:
        return (START[color] + position) % 52
    return None


def victims_at(state: dict, color: str, position: int) -> list[tuple[str, int]]:
    track_index = absolute_track(color, position)
    if track_index is None or track_index in SAFE:
        return []
    result = []
    for opponent in state["players"]:
        other_color = opponent["color"]
        if other_color == color or opponent.get("out"):
            continue
        for token, other_position in enumerate(state["pawns"].get(other_color, [])):
            if absolute_track(other_color, other_position) == track_index:
                result.append((other_color, token))
    return result


def roll_die() -> int:
    return secrets.randbelow(6) + 1


def auto_pick(state: dict, color: str, die: int, choices: list[int]) -> int:
    """Use the supplied game's priority order for timeout moves."""
    best = choices[0]
    best_score = -10**9
    for token in choices:
        old = state["pawns"][color][token]
        new = 0 if old < 0 else old + die
        score = new
        if new == 56:
            score += 1000
        if victims_at(state, color, new):
            score += 500
        if old < 0:
            score += 300
        if old > 50 and new <= 55:
            score += 20
        if 0 <= old <= 50 and absolute_track(color, old) in SAFE:
            score -= 15
        if new <= 50 and absolute_track(color, new) in SAFE:
            score += 25
        score += secrets.randbelow(100) / 100
        if score > best_score:
            best, best_score = token, score
    return best


def apply_move(state: dict, token: int) -> dict:
    """Apply a previously validated move and return capture/finish metadata."""
    seat = int(state["currentPlayerIndex"])
    player = state["players"][seat]
    color = player["color"]
    die = int(state["dieValue"])
    choices = legal_tokens(state, color, die)
    if token not in choices:
        raise ValueError("Choose a highlighted Ludo token.")
    old = state["pawns"][color][token]
    new = 0 if old < 0 else old + die
    victims = victims_at(state, color, new)
    state["pawns"][color][token] = new
    for victim_color, victim_token in victims:
        state["pawns"][victim_color][victim_token] = -1
    home_count = state["pawns"][color].count(56)
    return {
        "seat": seat,
        "color": color,
        "token": token,
        "from": old,
        "to": new,
        "captured": [{"color": c, "token": t} for c, t in victims],
        "homeCount": home_count,
        "extraRoll": die == 6 or bool(victims) or new == 56,
    }
