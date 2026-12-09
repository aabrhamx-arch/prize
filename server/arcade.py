"""Server-side outcomes for the separate, demo-credit AB Prize arcade."""

from __future__ import annotations

import math
import secrets
from typing import Any


ARCADE_GAMES = [
    {"id": "crash", "name": "Crash", "category": "Timing", "description": "Choose a cash-out target before the multiplier crashes.", "icon": "crash"},
    {"id": "bingo75", "name": "Bingo 75", "category": "Number draw", "description": "Match your 75-ball card and find a line.", "icon": "bingo"},
    {"id": "bingo90", "name": "Bingo 90", "category": "Number draw", "description": "A quick 90-ball round with a three-row ticket.", "icon": "bingo"},
    {"id": "dice", "name": "Lucky Dice", "category": "Quick pick", "description": "Pick a face and see what the dice roll.", "icon": "dice"},
    {"id": "roulette", "name": "Roulette", "category": "Quick pick", "description": "Choose a color or a number on the wheel.", "icon": "roulette"},
    {"id": "slots", "name": "Lucky Slots", "category": "Quick pick", "description": "Spin three reels and look for a match.", "icon": "slots"},
    {"id": "plinko", "name": "Plinko", "category": "Drop", "description": "Drop a token through the pegs into a prize slot.", "icon": "plinko"},
    {"id": "mines", "name": "Mines", "category": "Pick a path", "description": "Choose safe tiles and avoid the hidden mines.", "icon": "mines"},
]
ARCADE_GAME_IDS = {game["id"] for game in ARCADE_GAMES}


def _integer(value: Any, name: str, minimum: int, maximum: int) -> int:
    if isinstance(value, bool):
        raise ValueError(f"Choose a valid {name}.")
    try:
        number = int(value)
    except (TypeError, ValueError, OverflowError):
        raise ValueError(f"Choose a valid {name}.") from None
    if str(value).strip() not in (str(number), f"{number}.0") or not minimum <= number <= maximum:
        raise ValueError(f"Choose a valid {name}.")
    return number


def _bingo75() -> tuple[dict[str, Any], int]:
    columns = [secrets.SystemRandom().sample(range(i * 15 + 1, i * 15 + 16), 5) for i in range(5)]
    board: list[list[int | None]] = [[columns[col][row] for col in range(5)] for row in range(5)]
    board[2][2] = None
    called = secrets.SystemRandom().sample(range(1, 76), 25)
    called_set = set(called)
    hits = sum(number in called_set for row in board for number in row if number is not None)
    rows = sum(all(number is None or number in called_set for number in row) for row in board)
    columns_won = sum(all(board[row][col] is None or board[row][col] in called_set for row in range(5)) for col in range(5))
    lines = rows + columns_won
    multiplier_bps = 50000 if lines else 15000 if hits >= 12 else 5000 if hits >= 10 else 0
    return {"called": called, "board": board, "matches": hits, "lines": lines, "won": bool(multiplier_bps)}, multiplier_bps


def _bingo90() -> tuple[dict[str, Any], int]:
    rng = secrets.SystemRandom()
    board: list[list[int | None]] = [[None for _ in range(9)] for _ in range(3)]
    for row in range(3):
        chosen_columns = rng.sample(range(9), 5)
        for col in chosen_columns:
            board[row][col] = -1
    for col in range(9):
        positions = [row for row in range(3) if board[row][col] == -1]
        if positions:
            low = col * 10 + 1
            high = 90 if col == 8 else col * 10 + 10
            numbers = rng.sample(range(low, high + 1), len(positions))
            for row, number in zip(positions, numbers):
                board[row][col] = number
    called = rng.sample(range(1, 91), 30)
    called_set = set(called)
    hits = sum(number in called_set for row in board for number in row if number is not None)
    lines = sum(all(number is None or number in called_set for number in row) for row in board)
    multiplier_bps = 40000 if lines else 15000 if hits >= 9 else 5000 if hits >= 7 else 0
    return {"called": called, "board": board, "matches": hits, "lines": lines, "won": bool(multiplier_bps)}, multiplier_bps


def play_arcade_game(game_type: str, options: dict[str, Any] | None = None) -> tuple[dict[str, Any], int]:
    """Return an outcome and payout multiplier in basis points (10,000 = 1x)."""
    if game_type not in ARCADE_GAME_IDS:
        raise ValueError("Choose one of the available arcade games.")
    options = options if isinstance(options, dict) else {}

    if game_type == "crash":
        target_x100 = _integer(options.get("target_x100", 200), "cash-out target", 110, 1000)
        draw = secrets.randbelow(10_000) + 1
        crash_x100 = min(10_000, 950_000 // draw)
        won = crash_x100 >= target_x100
        return {"target_x100": target_x100, "crash_x100": crash_x100, "won": won}, target_x100 * 100 if won else 0

    if game_type == "bingo75":
        return _bingo75()

    if game_type == "bingo90":
        return _bingo90()

    if game_type == "dice":
        target = _integer(options.get("target", 4), "dice face", 1, 6)
        roll = secrets.randbelow(6) + 1
        won = roll == target
        return {"target": target, "roll": roll, "won": won}, 57000 if won else 0

    if game_type == "roulette":
        guess = str(options.get("guess", "red")).lower()
        if guess not in {"red", "black", "green"} and not (guess.isdigit() and 0 <= int(guess) <= 36):
            raise ValueError("Choose red, black, green, or a number from 0 to 36.")
        number = secrets.randbelow(37)
        red_numbers = {1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36}
        color = "green" if number == 0 else "red" if number in red_numbers else "black"
        won = guess == color or guess == str(number)
        multiplier_bps = 360000 if guess.isdigit() or guess == "green" else 20000
        return {"guess": guess, "number": number, "color": color, "won": won}, multiplier_bps if won else 0

    if game_type == "slots":
        symbols = ["cherry", "lemon", "bell", "star", "seven"]
        reels = [secrets.choice(symbols) for _ in range(3)]
        counts = {symbol: reels.count(symbol) for symbol in set(reels)}
        match_count = max(counts.values())
        won = match_count >= 2
        multiplier_bps = 120000 if reels == ["seven"] * 3 else 50000 if match_count == 3 else 10000 if won else 0
        return {"reels": reels, "match_count": match_count, "won": won}, multiplier_bps

    if game_type == "plinko":
        rows = _integer(options.get("rows", 8), "Plinko row count", 8, 12)
        path = ["R" if secrets.randbelow(2) else "L" for _ in range(rows)]
        slot = path.count("R")
        probability = math.comb(rows, slot) / (2 ** rows)
        multiplier_bps = min(250000, int(9000 / probability))
        return {"rows": rows, "path": path, "slot": slot, "won": multiplier_bps >= 10000}, multiplier_bps

    if game_type == "mines":
        mine_count = _integer(options.get("mine_count", 3), "mine count", 3, 8)
        safe_picks = options.get("safe_picks", [])
        if not isinstance(safe_picks, list) or not 1 <= len(safe_picks) <= 8:
            raise ValueError("Choose between 1 and 8 tiles.")
        picks = [_integer(value, "tile", 0, 24) for value in safe_picks]
        if len(set(picks)) != len(picks) or len(picks) > 25 - mine_count:
            raise ValueError("Choose different tiles and leave room for the mines.")
        mines = secrets.SystemRandom().sample(range(25), mine_count)
        won = not set(picks).intersection(mines)
        probability = math.comb(25 - mine_count, len(picks)) / math.comb(25, len(picks))
        multiplier_bps = min(1_000_000, int(9500 / probability)) if won else 0
        return {"mine_count": mine_count, "safe_picks": picks, "mines": mines, "won": won}, multiplier_bps

    raise ValueError("This arcade game is not available yet.")
