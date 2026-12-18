"""Server-authoritative 8-ball rules and deterministic 2D ball simulation."""

from __future__ import annotations

import copy
import math
import time
from typing import Any

W, H = 1200.0, 660.0
RAIL, R, PR = 62.0, 13.0, 23.0
LEFT, TOP, RIGHT, BOTTOM = RAIL, RAIL, W - RAIL, H - RAIL
HEAD = LEFT + (RIGHT - LEFT) * 0.25
POCKETS = ((LEFT + 4, TOP + 4), (W / 2, TOP - 4), (RIGHT - 4, TOP + 4),
           (LEFT + 4, BOTTOM - 4), (W / 2, BOTTOM + 4), (RIGHT - 4, BOTTOM - 4))
TURN_SECONDS = 180
MAX_FRAMES = 3600


def _ball(number: int, x: float, y: float) -> dict[str, Any]:
    return {"n": number, "x": x, "y": y, "vx": 0.0, "vy": 0.0,
            "in": False, "w": 0.0, "wy": 0.0, "cs": 0.0,
            "cs0": 0.0, "act": False, "sink": None}


def rack() -> list[dict[str, Any]]:
    balls = [_ball(0, HEAD, H / 2)]
    order = (1, 9, 2, 10, 8, 3, 11, 4, 12, 5, 13, 6, 14, 7, 15)
    start_x = LEFT + (RIGHT - LEFT) * 0.74
    k = 0
    for col in range(5):
        for row in range(col + 1):
            balls.append(_ball(order[k], start_x + col * R * 1.75,
                               H / 2 + (row - col / 2) * R * 2.02))
            k += 1
    return balls


def new_state(players: list[dict[str, str]], stake: str) -> dict[str, Any]:
    now = time.time()
    return {
        "kind": "pool", "status": "playing", "players": copy.deepcopy(players),
        "stake": stake, "balls": rack(), "turn_index": 0,
        "turn_player_id": players[0]["id"], "groups": [None, None],
        "miss": [0, 0], "broke": False, "placing": False,
        "phase": "aim", "winner_id": None, "timeout": False,
        "turn_deadline": now + TURN_SECONDS, "message": "Player 1 breaks. Drag on the table to aim, set shot power, then release.",
    }


def snapshot(state: dict[str, Any], phase: str | None = None) -> dict[str, Any]:
    result = copy.deepcopy(state)
    if phase is not None:
        result["phase"] = phase
    return result


def _owns(group: str | None, number: int) -> bool:
    return (group == "s" and 0 < number < 8) or (group == "t" and number > 8)


def _remaining(state: dict[str, Any], player: int) -> int:
    group = state["groups"][player]
    return sum(1 for b in state["balls"] if b["n"] and b["n"] != 8 and not b["in"] and _owns(group, b["n"]))


def place_cue(state: dict[str, Any], x: float, y: float) -> dict[str, Any]:
    """Place the cue ball for the current player after a scratch."""
    if state.get("status") != "playing" or not state.get("placing") or state.get("phase") != "aim":
        raise ValueError("The cue ball cannot be placed right now.")
    x = max(LEFT + R, min(RIGHT - R, float(x)))
    y = max(TOP + R, min(BOTTOM - R, float(y)))
    if any(b["n"] and not b["in"] and math.hypot(b["x"] - x, b["y"] - y) < 2 * R + 1 for b in state["balls"]):
        raise ValueError("Choose an open spot for the cue ball.")
    cue = state["balls"][0]
    cue.update({"x": x, "y": y, "vx": 0.0, "vy": 0.0, "in": False,
                "w": 0.0, "wy": 0.0, "cs": 0.0, "cs0": 0.0,
                "act": False, "sink": None})
    state["placing"] = False
    state["message"] = f"Player {state['turn_index'] + 1} placed the cue ball. Take your shot."
    return state


def _apply_spin(ball: dict[str, Any], nx: float, ny: float) -> None:
    if ball["n"]:
        return
    if not ball["act"]:
        ball["act"] = True
        ball["cs"] = ball["cs0"]
    if ball["w"]:
        k = 0.22 * ball["w"] * R
        ball["vx"] += k * -ny
        ball["vy"] += k * nx
        ball["w"] *= 0.6
    if ball["wy"]:
        f = 1 + 0.2 * ball["wy"]
        ball["vx"] *= f
        ball["vy"] *= f
        ball["wy"] *= 0.5


def _physics_step(balls: list[dict[str, Any]], shot: dict[str, Any]) -> None:
    for ball in balls:
        if ball["in"]:
            continue
        ball["x"] += ball["vx"]
        ball["y"] += ball["vy"]
        ball["w"] *= 0.9985
        if ball["wy"]:
            ball["wy"] *= 0.996
        if ball["cs"]:
            theta = ball["cs"] * math.hypot(ball["vx"], ball["vy"])
            cosine, sine = math.cos(theta), math.sin(theta)
            vx = ball["vx"] * cosine - ball["vy"] * sine
            ball["vy"] = ball["vx"] * sine + ball["vy"] * cosine
            ball["vx"] = vx
            ball["cs"] *= 0.999
        for px, py in POCKETS:
            if math.hypot(ball["x"] - px, ball["y"] - py) < PR + 4:
                ball["in"] = True
                ball["sink"] = {"px": px, "py": py, "x0": ball["x"], "y0": ball["y"], "t": 0}
                ball["vx"] = ball["vy"] = 0.0
                if ball["n"]:
                    shot["potted"].append(ball["n"])
                else:
                    shot["scratch"] = True
                break
        if ball["in"]:
            continue
        if ball["x"] < LEFT + R:
            ball["x"] = LEFT + R
            ball["vx"] = -ball["vx"] * 0.85
            _apply_spin(ball, 1, 0)
        if ball["x"] > RIGHT - R:
            ball["x"] = RIGHT - R
            ball["vx"] = -ball["vx"] * 0.85
            _apply_spin(ball, -1, 0)
        if ball["y"] < TOP + R:
            ball["y"] = TOP + R
            ball["vy"] = -ball["vy"] * 0.85
            _apply_spin(ball, 0, 1)
        if ball["y"] > BOTTOM - R:
            ball["y"] = BOTTOM - R
            ball["vy"] = -ball["vy"] * 0.85
            _apply_spin(ball, 0, -1)

    for i, a in enumerate(balls):
        for j in range(i + 1, len(balls)):
            b = balls[j]
            if a["in"] or b["in"]:
                continue
            dx, dy = b["x"] - a["x"], b["y"] - a["y"]
            distance = math.hypot(dx, dy)
            if distance >= 2 * R or distance == 0:
                continue
            nx, ny = dx / distance, dy / distance
            overlap = (2 * R - distance) / 2
            a["x"] -= nx * overlap
            a["y"] -= ny * overlap
            b["x"] += nx * overlap
            b["y"] += ny * overlap
            impulse = (a["vx"] - b["vx"]) * nx + (a["vy"] - b["vy"]) * ny
            if impulse > 0:
                a["vx"] -= impulse * nx
                a["vy"] -= impulse * ny
                b["vx"] += impulse * nx
                b["vy"] += impulse * ny
                if i == 0 and shot["first"] is None:
                    shot["first"] = b["n"]
                    spin = a["wy"] or 0.0
                    a["vx"] += shot["ux"] * spin * impulse * 0.7
                    a["vy"] += shot["uy"] * spin * impulse * 0.7
                    a["wy"] = 0.0
                    if not a["act"]:
                        a["act"] = True
                        a["cs"] = a["cs0"]

    moving = False
    for ball in balls:
        if ball["in"]:
            continue
        ball["vx"] *= 0.986
        ball["vy"] *= 0.986
        if math.hypot(ball["vx"], ball["vy"]) < 0.02:
            ball["vx"] = ball["vy"] = 0.0
        else:
            moving = True
    for ball in balls:
        sink = ball.get("sink")
        if sink:
            sink["t"] += 1
            if sink["t"] >= 28:
                ball["sink"] = None
    shot["moving"] = moving or any(ball.get("sink") for ball in balls)


def _settle(state: dict[str, Any], shot: dict[str, Any]) -> None:
    current = state["turn_index"]
    other = 1 - current
    was_break = not state["broke"]
    state["broke"] = True
    group = state["groups"][current]
    left_before = _remaining(state, current) + sum(1 for number in shot["potted"] if _owns(group, number))
    legal = shot["first"] is not None and (not group or
            (left_before == 0 and shot["first"] == 8) or
            (left_before > 0 and _owns(group, shot["first"])))

    if was_break and 8 in shot["potted"]:
        state["balls"] = rack()
        state["groups"] = [None, None]
        state["broke"] = False
        state["placing"] = False
        state["phase"] = "aim"
        state["turn_deadline"] = time.time() + TURN_SECONDS
        state["message"] = f"The 8 went down on the break. Re-rack; Player {current + 1} breaks again."
        return

    if 8 in shot["potted"]:
        won = bool(group and _remaining(state, current) == 0 and not shot["scratch"] and legal)
        state["status"] = "done"
        state["phase"] = "finished"
        state["winner_id"] = state["players"][current if won else other]["id"]
        state["turn_deadline"] = None
        state["message"] = f"Player {(current if won else other) + 1} wins!" if won else f"Player {other + 1} wins; the 8 went down early."
        return

    if state["groups"][current] is None and not was_break:
        first_potted = next((number for number in shot["potted"] if number != 8), None)
        if first_potted is not None and not shot["scratch"]:
            group = "s" if first_potted < 8 else "t"
            state["groups"][current] = group
            state["groups"][other] = "t" if group == "s" else "s"

    if was_break:
        keep = bool(shot["potted"] and not shot["scratch"])
    elif state["groups"][current]:
        keep = any(_owns(state["groups"][current], number) for number in shot["potted"])
    else:
        keep = False
    if not legal:
        keep = False

    if shot["scratch"]:
        cue = state["balls"][0]
        cue.update({"in": False, "w": 0.0, "wy": 0.0, "cs": 0.0, "cs0": 0.0,
                    "x": HEAD, "y": H / 2, "vx": 0.0, "vy": 0.0, "sink": None})
        while any(b["n"] and not b["in"] and math.hypot(b["x"] - cue["x"], b["y"] - cue["y"]) < 2 * R + 1 for b in state["balls"]):
            cue["y"] += 2 * R
        keep = False
        state["placing"] = True
    elif shot["first"] is None:
        keep = False

    if not keep:
        state["turn_index"] = other
        state["turn_player_id"] = state["players"][other]["id"]
    state["phase"] = "aim"
    state["turn_deadline"] = time.time() + TURN_SECONDS
    if shot["scratch"]:
        state["message"] = f"Scratch. Player {state['turn_index'] + 1}: place the cue ball, then shoot."
    elif shot["first"] is None:
        state["message"] = f"No ball hit. Player {state['turn_index'] + 1} to shoot."
    elif not legal:
        state["message"] = f"Foul. Balls stay down. Player {state['turn_index'] + 1} to shoot."
    elif was_break and shot["potted"]:
        state["message"] = f"Ball down on the break. Player {state['turn_index'] + 1} to shoot."
    else:
        state["message"] = f"Player {state['turn_index'] + 1} to shoot."


def simulate_shot(
    original: dict[str, Any], angle: float, power: float, spin: float = 0.0, side_spin: float = 0.0,
    sample_every: int = 2,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Run a shot entirely on the server and return sampled animation states."""
    state = copy.deepcopy(original)
    angle = float(angle)
    power = max(0.0, min(11.0, float(power)))
    spin = max(-1.0, min(1.0, float(spin)))
    side_spin = max(-1.0, min(1.0, float(side_spin)))
    if not math.isfinite(angle) or not math.isfinite(power) or not math.isfinite(spin) or not math.isfinite(side_spin):
        raise ValueError("Invalid shot parameters.")
    if state.get("status") != "playing" or state.get("phase") != "aim" or state.get("placing"):
        raise ValueError("The table is not ready for a shot.")
    if time.time() >= float(state.get("turn_deadline") or 0):
        raise ValueError("Your turn timer has expired.")
    cue = state["balls"][0]
    ux, uy = math.cos(angle), math.sin(angle)
    cue["vx"], cue["vy"] = ux * power, uy * power
    cue["w"] = -side_spin * power * 0.08
    cue["wy"] = spin
    cue["cs"] = 0.0
    cue["cs0"] = side_spin * 0.001
    cue["act"] = False
    shot = {"potted": [], "scratch": False, "first": None,
            "ux": ux, "uy": uy, "pw": power, "moving": True}
    frames: list[dict[str, Any]] = [snapshot(state, "moving")]
    frame = 0
    while shot["moving"] and frame < MAX_FRAMES:
        _physics_step(state["balls"], shot)
        frame += 1
        if frame % max(1, sample_every) == 0:
            frames.append(snapshot(state, "moving"))
    if frame >= MAX_FRAMES:
        for ball in state["balls"]:
            ball["vx"] = ball["vy"] = 0.0
            ball["sink"] = None
    _settle(state, shot)
    state["last_shot"] = {"first": shot["first"], "potted": shot["potted"],
                          "scratch": shot["scratch"], "power": power}
    frames.append(snapshot(state, state["phase"]))
    return state, frames


def timeout_turn(state: dict[str, Any]) -> dict[str, Any]:
    """Pass the turn on time-out; the third missed turn loses the match."""
    state = copy.deepcopy(state)
    if state.get("status") != "playing" or state.get("phase") != "aim":
        return state
    current = state["turn_index"]
    state["miss"][current] += 1
    state["timeout"] = True
    if state["miss"][current] >= 3:
        other = 1 - current
        state["status"] = "done"
        state["phase"] = "finished"
        state["winner_id"] = state["players"][other]["id"]
        state["turn_deadline"] = None
        state["message"] = f"Player {current + 1} timed out three times. Player {other + 1} wins."
    else:
        state["turn_index"] = 1 - current
        state["turn_player_id"] = state["players"][state["turn_index"]]["id"]
        state["turn_deadline"] = time.time() + TURN_SECONDS
        state["message"] = f"Time is up ({state['miss'][current]}/3). Player {state['turn_index'] + 1} to shoot."
    return state
