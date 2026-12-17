from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
import time
import asyncio
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import parse_qsl

from fastapi import FastAPI, Header, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from dotenv import load_dotenv

APP_DIR = Path(__file__).resolve().parent
WEB_DIR = APP_DIR / "web"
load_dotenv(APP_DIR / ".env")
BOT_TOKEN = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
OWNER_ID = os.getenv("OWNER_TELEGRAM_ID", "").strip()
APP_ENV = os.getenv("APP_ENV", "development").lower()

# Game-specific room settings shown before a match starts.
GAME_CONFIG = {
    "kangaroo": {"name": "Kangaroo Kick", "theme": "kick", "min": 2, "max": 2, "modes": ["Penalty Duel"], "stakes": ["FREE", "50", "100", "200", "500"], "options": ["First to 5 kicks", "First to 10 kicks"]},
    "royal": {"name": "Royal Spin", "theme": "royal", "min": 2, "max": 8, "modes": ["Quick Spin", "Tournament"], "stakes": ["FREE", "50", "100", "200", "500"], "options": ["5 rounds", "10 rounds"]},
    "skyline": {"name": "Skyline Crash", "theme": "skyline", "min": 2, "max": 8, "modes": ["Crash Room"], "stakes": ["FREE", "50", "100", "200", "500"], "options": ["Shared round", "Private round"]},
    "zone": {"name": "Zone Strike", "theme": "zone", "min": 2, "max": 2, "modes": ["1 vs 1"], "stakes": ["FREE", "50", "100", "200", "500"], "options": ["Best of 3", "Best of 5"]},
    "keno": {"name": "Yene Keno", "theme": "keno", "min": 2, "max": 8, "modes": ["Shared Draw"], "stakes": ["FREE", "10", "25", "50", "100"], "options": ["10 numbers", "20 numbers"]},
    "fruit": {"name": "Fruit Fever 27", "theme": "fruit", "min": 2, "max": 8, "modes": ["Fruit Challenge"], "stakes": ["FREE", "10", "25", "50", "100"], "options": ["1 round", "3 rounds"]},
    "flick": {"name": "Flick Pitch", "theme": "flick", "min": 2, "max": 2, "modes": ["Penalty Duel"], "stakes": ["FREE", "50", "100", "200", "500"], "options": ["First to 5 kicks", "First to 10 kicks"]},
    "bingo": {"name": "Lucky Brass Bingo", "theme": "bingo", "min": 2, "max": 20, "modes": ["Bingo Room"], "stakes": ["FREE", "10", "25", "50", "100"], "options": ["1 card", "2 cards"]},
    "xo": {"name": "Lucky Brass XO", "theme": "xo", "min": 2, "max": 2, "modes": ["Classic XO"], "stakes": ["FREE", "10", "25", "50", "100"], "options": ["3 × 3 board", "Best of 3"]},
    "checkers": {"name": "Checkers", "theme": "checkers", "min": 2, "max": 2, "modes": ["Classic Checkers"], "stakes": ["FREE", "50", "100", "200", "500"], "options": ["5 min", "10 min", "No timer"]},
    "chess": {"name": "Chess", "theme": "chess", "min": 2, "max": 2, "modes": ["Rapid", "Blitz", "No timer"], "stakes": ["FREE", "50", "100", "200", "500"], "options": ["3 min", "5 min", "10 min"]},
    "pool": {"name": "8 Ball Pool", "theme": "pool", "min": 2, "max": 2, "modes": ["8 Ball"], "stakes": ["FREE", "50", "100", "200", "500"], "options": ["Standard", "Quick match"]},
    "carrom": {"name": "Carrom Pool", "theme": "carrom", "min": 2, "max": 4, "modes": ["Disc Pool", "Freestyle"], "stakes": ["FREE", "50", "100", "200", "500"], "options": ["2 players", "4 players"]},
    "ludo": {"name": "Ludo", "theme": "ludo", "min": 2, "max": 4, "modes": ["Classic", "Team"], "stakes": ["FREE", "50", "100", "200", "300", "400", "500", "700", "1000", "2000", "3000", "4000", "5000", "7000", "10000"], "options": ["2 players", "3 players", "4 players"], "seats": ["red", "green", "yellow", "blue"]},
}
GAME_COLORS = {"kangaroo":"#f5b83d","royal":"#e9a83c","skyline":"#55e8ff","zone":"#39b8ff","keno":"#62e5aa","fruit":"#ff72a9","flick":"#53d8ff","bingo":"#e9b647","xo":"#f4cb54","checkers":"#d2a45e","chess":"#7db8ff","pool":"#40d2a2","carrom":"#ee9a48","ludo":"#54e5b6"}
ONLINE_READY = set(GAME_CONFIG)
GAME_FILES = {
    "kangaroo": "Spot_Kick_House_Edge.html", "royal": "Royal Spin.html",
    "skyline": "Skyline Crash – play-money crash game.html", "zone": "Zone Strike (1).html",
    "keno": "keno.html", "fruit": "Fruit Fever 27.html", "flick": "Flick Pitch (6).html",
    "bingo": "Lucky Brass Bingo Live (1).html", "xo": "Lucky Brass XO Live.html",
    "checkers": "checkers (1).html", "chess": "chess (1).html", "pool": "8-ball-pool (3).html",
    "carrom": "carrom-pool.html", "ludo": "ludo-classic (5).html",
}

app = FastAPI(title="Telegram Games")
app.mount("/static", StaticFiles(directory=WEB_DIR), name="static")

@dataclass
class Player:
    player_id: str
    name: str
    seat: str
    token: str

@dataclass
class Room:
    code: str
    game_id: str
    host_id: str
    mode: str
    stake: str
    option: str
    private: bool
    max_players: int
    created_at: float = field(default_factory=time.time)
    status: str = "waiting"
    players: list[Player] = field(default_factory=list)
    state: dict | None = None
    sockets: set[WebSocket] = field(default_factory=set)
    input_lock: asyncio.Lock = field(default_factory=asyncio.Lock)

rooms: dict[str, Room] = {}

class RoomCreate(BaseModel):
    game_id: str
    mode: str
    stake: str
    option: str
    private: bool = False
    max_players: int = Field(ge=2, le=20)


def verify_telegram_init_data(raw: str) -> dict:
    if not BOT_TOKEN or not raw:
        raise HTTPException(status_code=401, detail="Open this page inside the Telegram bot.")
    values = dict(parse_qsl(raw, keep_blank_values=True))
    supplied_hash = values.pop("hash", "")
    if not supplied_hash:
        raise HTTPException(status_code=401, detail="Missing Telegram signature.")
    check_string = "\n".join(f"{key}={value}" for key, value in sorted(values.items()))
    secret = hmac.new(b"WebAppData", BOT_TOKEN.encode(), hashlib.sha256).digest()
    expected = hmac.new(secret, check_string.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, supplied_hash):
        raise HTTPException(status_code=401, detail="Invalid Telegram signature.")
    try:
        auth_date = int(values.get("auth_date", "0"))
        user = json.loads(values.get("user", "{}"))
    except (ValueError, json.JSONDecodeError):
        raise HTTPException(status_code=401, detail="Invalid Telegram identity.")
    if time.time() - auth_date > 86400:
        raise HTTPException(status_code=401, detail="Telegram session expired. Reopen the game.")
    if not user.get("id"):
        raise HTTPException(status_code=401, detail="Telegram user is missing.")
    return {"id": str(user["id"]), "name": user.get("username") or user.get("first_name") or "Player"}


def actor(request: Request) -> dict:
    init_data = request.headers.get("x-telegram-initdata", "")
    if init_data:
        return verify_telegram_init_data(init_data)
    if APP_ENV == "production":
        raise HTTPException(status_code=401, detail="Telegram authentication is required.")
    player_id = request.headers.get("x-player-id") or "guest-" + secrets.token_hex(5)
    name = request.headers.get("x-player-name") or "Guest"
    return {"id": player_id[:80], "name": name[:40]}


def is_owner(request: Request) -> dict:
    if not OWNER_ID:
        raise HTTPException(status_code=503, detail="Set OWNER_TELEGRAM_ID in the server environment.")
    user = actor(request)
    if user["id"] != OWNER_ID:
        raise HTTPException(status_code=403, detail="Only the bot owner can open this page.")
    return user


def room_view(room: Room, include_players: bool = True) -> dict:
    result = {"code": room.code, "game_id": room.game_id, "game_name": GAME_CONFIG[room.game_id]["name"],
              "mode": room.mode, "stake": room.stake, "option": room.option, "private": room.private,
              "max_players": room.max_players, "status": room.status, "player_count": len(room.players),
              "created_at": room.created_at, "host_id": room.host_id}
    result["host_name"] = next((p.name for p in room.players if p.player_id == room.host_id), "Host")
    if include_players:
        result["players"] = [{"id": p.player_id, "name": p.name, "seat": p.seat} for p in room.players]
    return result


def new_code() -> str:
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    while True:
        code = "".join(secrets.choice(alphabet) for _ in range(6))
        if code not in rooms:
            return code


def new_player_token() -> str:
    return secrets.token_urlsafe(24)


@app.get("/api/health")
def health():
    return {"status": "ok", "online_auth": bool(BOT_TOKEN), "owner_configured": bool(OWNER_ID)}

@app.get("/api/games")
def list_games():
    return [{"id": key, **value, "color": GAME_COLORS[key], "online_ready": key in ONLINE_READY} for key, value in GAME_CONFIG.items()]

@app.get("/api/rooms")
def list_rooms(game_id: str):
    if game_id not in GAME_CONFIG:
        raise HTTPException(status_code=404, detail="Unknown game.")
    return [room_view(r) for r in rooms.values() if r.game_id == game_id and r.status == "waiting" and not r.private]

@app.get("/api/rooms/{code}")
def get_room(code: str):
    room = rooms.get(code.upper())
    if not room:
        raise HTTPException(status_code=404, detail="Room not found.")
    return room_view(room)

@app.post("/api/rooms")
async def create_room(data: RoomCreate, request: Request):
    if data.game_id not in GAME_CONFIG:
        raise HTTPException(status_code=404, detail="Unknown game.")
    config = GAME_CONFIG[data.game_id]
    if data.mode not in config["modes"] or data.stake not in config["stakes"] or data.option not in config["options"]:
        raise HTTPException(status_code=400, detail="Choose one of the available game settings.")
    if not config["min"] <= data.max_players <= config["max"]:
        raise HTTPException(status_code=400, detail="Invalid player count for this game.")
    user = actor(request)
    code = new_code()
    player_token = new_player_token()
    seats = config.get("seats", [f"Player {i}" for i in range(1, data.max_players + 1)])
    room = Room(code, data.game_id, user["id"], data.mode, data.stake, data.option, data.private, data.max_players)
    room.players.append(Player(user["id"], user["name"], seats[0], player_token))
    rooms[code] = room
    return {**room_view(room), "player_token": player_token, "player_id": user["id"]}

@app.post("/api/rooms/{code}/join")
async def join_room(code: str, request: Request):
    room = rooms.get(code.upper())
    if not room:
        raise HTTPException(status_code=404, detail="Room not found.")
    user = actor(request)
    for player in room.players:
        if player.player_id == user["id"]:
            return {**room_view(room), "player_token": player.token, "player_id": player.player_id}
    if room.status != "waiting":
        raise HTTPException(status_code=409, detail="This game has already started.")
    if len(room.players) >= room.max_players:
        raise HTTPException(status_code=409, detail="This room is full.")
    seats = GAME_CONFIG[room.game_id].get("seats", [f"Player {i}" for i in range(1, room.max_players + 1)])
    token = new_player_token()
    room.players.append(Player(user["id"], user["name"], seats[len(room.players)], token))
    return {**room_view(room), "player_token": token, "player_id": user["id"]}

@app.post("/api/rooms/{code}/start")
async def start_room(code: str, request: Request):
    room = rooms.get(code.upper())
    if not room:
        raise HTTPException(status_code=404, detail="Room not found.")
    user = actor(request)
    if user["id"] != room.host_id:
        raise HTTPException(status_code=403, detail="Only the room creator can start it.")
    if len(room.players) < GAME_CONFIG[room.game_id]["min"]:
        raise HTTPException(status_code=409, detail="Waiting for more players.")
    room.status = "started"
    if room.game_id == "xo":
        room.state = {"kind": "xo", "board": "---------", "turn": "X", "turn_player_id": room.players[0].player_id,
                      "status": "playing", "winner_id": None, "stake": room.stake,
                      "players": [{"id": p.player_id, "name": p.name, "mark": "X" if i == 0 else "O"} for i, p in enumerate(room.players[:2])]}
    await broadcast(room, {"type": "room_started", "room": room_view(room)})
    if room.game_id == "xo":
        await broadcast(room, {"type": "game_state", "state": room.state})
    return room_view(room)

async def broadcast(room: Room, message: dict):
    dead = []
    for ws in list(room.sockets):
        try:
            await ws.send_json(message)
        except Exception:
            dead.append(ws)
    for ws in dead:
        room.sockets.discard(ws)

@app.websocket("/ws/rooms/{code}")
async def room_socket(websocket: WebSocket, code: str, token: str):
    room = rooms.get(code.upper())
    player = next((p for p in room.players if p.token == token), None) if room else None
    if not room or not player:
        await websocket.close(code=4403)
        return
    await websocket.accept()
    room.sockets.add(websocket)
    await websocket.send_json({"type": "room", "room": room_view(room)})
    if room.state is not None:
        await websocket.send_json({"type": "game_state", "state": room.state})
    await broadcast(room, {"type": "room", "room": room_view(room)})
    try:
        while True:
            message = await websocket.receive_json()
            if not isinstance(message, dict) or len(json.dumps(message)) > 12000:
                continue
            kind = message.get("type")
            if kind == "game_state":
                if player.player_id != room.host_id:
                    continue
                room.state = message.get("state") if isinstance(message.get("state"), dict) else None
                await broadcast(room, {"type": "game_state", "state": room.state})
            elif kind == "game_action":
                if room.status != "started":
                    continue
                action = message.get("action")
                if room.game_id == "xo" and isinstance(action, dict) and action.get("kind") == "xo_move":
                    index = action.get("index")
                    async with room.input_lock:
                        state = room.state
                        if not isinstance(index, int) or not 0 <= index < 9 or not isinstance(state, dict) or state.get("status") != "playing" or state.get("turn_player_id") != player.player_id or state["board"][index] != "-":
                            continue
                        mark = state["turn"]
                        board = list(state["board"])
                        board[index] = mark
                        state["board"] = "".join(board)
                        lines = ((0,1,2),(3,4,5),(6,7,8),(0,3,6),(1,4,7),(2,5,8),(0,4,8),(2,4,6))
                        win = any(all(state["board"][i] == mark for i in line) for line in lines)
                        if win:
                            state["status"] = "done"
                            state["winner_id"] = player.player_id
                        elif "-" not in state["board"]:
                            state["status"] = "done"
                            state["winner_id"] = None
                        else:
                            next_player = next((p for p in state["players"] if p["id"] != player.player_id), None)
                            state["turn"] = "O" if mark == "X" else "X"
                            state["turn_player_id"] = next_player["id"] if next_player else player.player_id
                        await broadcast(room, {"type": "game_state", "state": state})
                else:
                    await broadcast(room, {"type": "game_action", "player": {"id": player.player_id, "name": player.name, "seat": player.seat}, "action": action})
            elif kind == "game_input":
                if room.status != "started":
                    continue
                action = message.get("input")
                if not isinstance(action, dict) or action.get("kind") not in {"click", "pointerdown", "pointermove", "pointerup", "keydown", "input", "change"}:
                    continue
                if len(json.dumps(action)) > 4000:
                    continue
                path = action.get("path")
                if not isinstance(path, list) or len(path) > 20 or any(type(i) is not int or i < 0 or i > 10000 for i in path):
                    continue
                if action.get("canvas") and any(not isinstance(action.get(k), (int, float)) or not 0 <= action[k] <= 1 for k in ("x", "y")):
                    continue
                async with room.input_lock:
                    await broadcast(room, {"type": "game_input", "player_id": player.player_id, "input": action})
    except WebSocketDisconnect:
        room.sockets.discard(websocket)
        await broadcast(room, {"type": "room", "room": room_view(room)})

@app.get("/api/owner/rooms")
def owner_rooms(request: Request):
    is_owner(request)
    return [room_view(r) for r in sorted(rooms.values(), key=lambda x: x.created_at, reverse=True)]

@app.post("/api/owner/rooms/{code}/close")
async def owner_close_room(code: str, request: Request):
    is_owner(request)
    room = rooms.pop(code.upper(), None)
    if not room:
        raise HTTPException(status_code=404, detail="Room not found.")
    await broadcast(room, {"type": "room_closed", "code": room.code})
    return {"closed": room.code}

@app.get("/")
def home():
    return FileResponse(WEB_DIR / "index-loading-redesign.html")

@app.get("/lobby/{game_id}")
def lobby(game_id: str):
    if game_id not in GAME_CONFIG:
        raise HTTPException(status_code=404, detail="Unknown game.")
    return FileResponse(WEB_DIR / "lobby.html")

@app.get("/owner")
def owner_page():
    return FileResponse(WEB_DIR / "owner.html")

@app.get("/play/{game_id}")
def play_game(game_id: str, room: str, token: str):
    if game_id not in GAME_FILES:
        raise HTTPException(status_code=404, detail="Unknown game.")
    current = rooms.get(room.upper())
    if not current or current.game_id != game_id or current.status != "started" or not any(p.token == token for p in current.players):
        return RedirectResponse(f"/lobby/{game_id}")
    return FileResponse(WEB_DIR / GAME_FILES[game_id])

@app.get("/{filename:path}")
def static_file(filename: str):
    target = (WEB_DIR / filename).resolve()
    if WEB_DIR.resolve() not in target.parents or not target.is_file():
        raise HTTPException(status_code=404, detail="Page not found.")
    return FileResponse(target)
