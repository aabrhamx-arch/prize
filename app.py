from __future__ import annotations

import hashlib
import hmac
import base64
import binascii
import json
import os
import re
import secrets
import time
import asyncio
from contextlib import nullcontext
import math
import logging
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import parse_qsl, urlsplit
from decimal import Decimal
from html import escape as html_escape
from typing import Any

from fastapi import FastAPI, Header, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from dotenv import load_dotenv
from storage import RoomStore
from telegram_bot import configure_bot, handle_update as handle_telegram_update, webhook_secret
import pool_engine
import flick_engine
import zone_engine
import chess_engine

APP_DIR = Path(__file__).resolve().parent
WEB_DIR = APP_DIR / "web"
load_dotenv(APP_DIR / ".env")
BOT_TOKEN = (os.getenv("TELEGRAM_BOT_TOKEN") or os.getenv("BOT_TOKEN") or "").strip()
OWNER_ID = os.getenv("OWNER_TELEGRAM_ID", "").strip()
BOT_USERNAME = os.getenv("BOT_USERNAME", "").strip().lstrip("@")
WEBAPP_URL = next((value.strip().rstrip("/") for value in (
    os.getenv("WEBAPP_URL", ""), os.getenv("PUBLIC_APP_URL", ""), os.getenv("RENDER_EXTERNAL_URL", "")
) if value.strip().lower().startswith("https://")), "")
BOT_WEBHOOK_READY = False
APP_ENV = os.getenv("APP_ENV", "production").lower()
DATABASE_URL = os.getenv("DATABASE_URL", "").strip()

# Game-specific room settings shown before a match starts.
GAME_CONFIG = {
    "kangaroo": {"name": "Kangaroo Kick", "theme": "kick", "min": 2, "max": 2, "modes": ["Penalty Duel"], "stakes": ["FREE", "50", "100", "200", "500"], "options": ["First to 5 kicks", "First to 10 kicks"]},
    "royal": {"name": "Royal Spin", "theme": "royal", "min": 2, "max": 8, "modes": ["Quick Spin", "Tournament"], "stakes": ["FREE", "50", "100", "200", "500"], "options": ["5 rounds", "10 rounds"]},
    "skyline": {"name": "Skyline Crash", "theme": "skyline", "min": 2, "max": 8, "modes": ["Crash Room"], "stakes": ["FREE", "50", "100", "200", "500"], "options": ["Shared round", "Private round"]},
    "zone": {"name": "Zone Strike", "theme": "zone", "min": 2, "max": 2, "modes": ["1 vs 1"], "stakes": ["FREE", "50", "100", "200", "500"], "options": ["First to 5 goals", "First to 10 goals"]},
    "keno": {"name": "Yene Keno", "theme": "keno", "min": 2, "max": 8, "modes": ["Shared Draw"], "stakes": ["FREE", "10", "25", "50", "100"], "options": ["10 numbers", "20 numbers"]},
    "fruit": {"name": "Fruit Fever 27", "theme": "fruit", "min": 2, "max": 8, "modes": ["Fruit Challenge"], "stakes": ["FREE", "10", "25", "50", "100"], "options": ["1 round", "3 rounds"]},
    "flick": {"name": "Flick Pitch", "theme": "flick", "min": 2, "max": 2, "modes": ["Penalty Duel"], "stakes": ["FREE", "50", "100", "200", "500"], "options": ["First to 5 kicks", "First to 10 kicks"]},
    "bingo": {"name": "Lucky Brass Bingo", "theme": "bingo", "min": 2, "max": 20, "modes": ["Bingo Room"], "stakes": ["FREE", "10", "25", "50", "100"], "options": ["1 card", "2 cards"]},
    "xo": {"name": "Lucky Brass XO", "theme": "xo", "min": 2, "max": 2, "modes": ["Classic XO"], "stakes": ["FREE", "10", "20", "25", "50", "100"], "options": ["3 × 3 board", "Best of 3"]},
    "checkers": {"name": "Checkers", "theme": "checkers", "min": 2, "max": 2, "modes": ["Classic Checkers"], "stakes": ["FREE", "50", "100", "200", "500"], "options": ["5 min", "10 min", "No timer"]},
    "chess": {"name": "Chess", "theme": "chess", "min": 2, "max": 2, "modes": ["Classic"], "stakes": ["FREE", "50", "100", "200", "500"], "options": ["45 seconds per turn"]},
    "pool": {"name": "8 Ball Pool", "theme": "pool", "min": 2, "max": 2, "modes": ["8 Ball"], "stakes": ["FREE", "50", "100", "200", "500"], "options": ["Standard", "Quick match"]},
    "carrom": {"name": "Carrom Pool", "theme": "carrom", "min": 2, "max": 4, "modes": ["Disc Pool", "Freestyle"], "stakes": ["FREE", "50", "100", "200", "500"], "options": ["2 players", "4 players"]},
    "ludo": {"name": "Ludo", "theme": "ludo", "min": 2, "max": 4, "modes": ["Classic", "Team"], "stakes": ["FREE", "50", "100", "200", "300", "400", "500", "700", "1000", "2000", "3000", "4000", "5000", "7000", "10000"], "options": ["2 players", "3 players", "4 players"], "seats": ["red", "green", "yellow", "blue"]},
}
GAME_COLORS = {"kangaroo":"#f5b83d","royal":"#e9a83c","skyline":"#55e8ff","zone":"#39b8ff","keno":"#62e5aa","fruit":"#ff72a9","flick":"#53d8ff","bingo":"#e9b647","xo":"#f4cb54","checkers":"#d2a45e","chess":"#7db8ff","pool":"#40d2a2","carrom":"#ee9a48","ludo":"#54e5b6"}
ONLINE_READY = set(GAME_CONFIG)
# A game is eligible for wallet stakes only after every move and result is
# checked by the server. The other games keep free rooms until that work lands.
MONEY_READY = {"xo", "pool", "flick", "zone", "chess"}
ROOM_FEE_RATE = Decimal("0.10")
ROOM_WAIT_TTL_SECONDS = 2 * 60
XO_WAIT_TTL_SECONDS = 120
XO_TURN_TIMEOUT_SECONDS = 20
GAME_FILES = {
    "kangaroo": "Spot_Kick_House_Edge.html", "royal": "Royal Spin.html",
    "skyline": "Skyline Crash – play-money crash game.html", "zone": "Zone Strike (2).html",
    "keno": "keno.html", "fruit": "Fruit Fever 27.html", "flick": "Flick Pitch (6).html",
    "bingo": "Lucky Brass Bingo Live (1).html", "xo": "Lucky Brass XO Live.html",
    "checkers": "checkers (1).html", "chess": "Chess (4).html", "pool": "8-ball-pool (3).html",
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
    escrowed: bool = False
    sockets: set[WebSocket] = field(default_factory=set)
    connections: dict[str, set[WebSocket]] = field(default_factory=dict)
    disconnected_at: dict[str, float] = field(default_factory=dict)
    input_lock: asyncio.Lock = field(default_factory=asyncio.Lock)

rooms: dict[str, Room] = {}
xo_matchmaking_lock = asyncio.Lock()
room_store = RoomStore(DATABASE_URL) if DATABASE_URL else None
room_cleanup_task: asyncio.Task | None = None
skyline_crash_task: asyncio.Task | None = None
skyline_crash_memory_mode = False
skyline_crash_memory_lock = asyncio.Lock()
skyline_crash_memory_round: dict[str, Any] | None = None
skyline_crash_memory_history: list[dict[str, Any]] = []
pool_resolution_tasks: set[str] = set()
FLICK_RECONNECT_SECONDS = 30


async def forfeit_flick(room: Room, loser_id: str, disconnected_only: bool = False) -> bool:
    async with room.input_lock:
        if room.status != "started" or not any(p.player_id == loser_id for p in room.players):
            return False
        if disconnected_only:
            since = room.disconnected_at.get(loser_id)
            if room.connections.get(loser_id) or since is None or time.time() - since < FLICK_RECONNECT_SECONDS:
                return False
        winner = next(p for p in room.players if p.player_id != loser_id)
        state = dict(room.state or {}, status="done", winner_id=winner.player_id, turn_deadline=None)
        if room.game_id == "zone":
            state.update(sequence=state.get("sequence", 0) + 1, animation=None)
        elif room.game_id == "chess":
            state.update(sequence=state.get("sequence", 0) + 1, legal_moves=[],
                         result="Opponent disconnected" if disconnected_only else "Opponent resigned")
        if room.escrowed:
            state["settlement"] = await require_store().settle_wagered_room(
                room.code, winner.player_id, state, ROOM_FEE_RATE)
        room.state, room.status = state, "finished"
        if not room.escrowed:
            await persist_room(room)
    await broadcast(room, {"type": "game_state", "state": state})
    await broadcast(room, {"type": "room", "room": room_view(room)})
    return True


async def save_chess_state(room: Room, state: dict) -> None:
    """Commit the result before broadcasting it to either player."""
    before, status = room.state, room.status
    try:
        if state["status"] == "done":
            if room.escrowed:
                state["settlement"] = await require_store().settle_wagered_room(
                    room.code, state["winner_id"], state, ROOM_FEE_RATE)
            room.status = "finished"
        room.state = state
        if not (room.escrowed and room.status == "finished"):
            await persist_room(room)
    except Exception:
        room.state, room.status = before, status
        raise


async def expire_chess_turn(room: Room, now: float) -> None:
    async with room.input_lock:
        before = room.state
        if room.status != "started" or not isinstance(before, dict):
            return
        state = chess_engine.expire(before, now)
        if state is before:
            return
        await save_chess_state(room, state)
    await broadcast(room, {"type": "game_state", "state": state})
    if room.status == "finished":
        await broadcast(room, {"type": "room", "room": room_view(room)})


async def expire_flick_turn(room: Room, now: float) -> None:
    async with room.input_lock:
        state = room.state
        if room.status != "started" or not isinstance(state, dict) or state.get("status") != "playing":
            return
        if now < state["turn_deadline"]:
            return
        side = state["turn"]
        counts = list(state.get("timeouts", [0, 0]))
        counts[side] += 1
        next_side = 1 - side
        done = counts[side] >= flick_engine.MAX_TIMEOUTS
        result = dict(state, timeouts=counts, turn=next_side,
                      turn_player_id=state["players"][next_side]["id"],
                      turn_deadline=None if done else time.time() + flick_engine.TURN_SECONDS,
                      sequence=state["sequence"] + 1, status="done" if done else "playing",
                      winner_id=state["players"][next_side]["id"] if done else None,
                      animation=dict(index=-1, angle=0, power=0, frames=0, goal=-1))
        if done and room.escrowed:
            result["settlement"] = await require_store().settle_wagered_room(
                room.code, result["winner_id"], result, ROOM_FEE_RATE)
        room.state = result
        if done:
            room.status = "finished"
        if not (done and room.escrowed):
            try:
                await persist_room(room)
            except Exception:
                room.state, room.status = state, "started"
                raise
    await broadcast(room, {"type": "game_state", "state": result})
    if done:
        await broadcast(room, {"type": "room", "room": room_view(room)})


async def expire_zone_turn(room: Room, now: float) -> None:
    async with room.input_lock:
        state = room.state
        if room.status != 'started' or not isinstance(state, dict) or state.get('status') != 'playing':
            return
        if now < state.get('ready_at', 0):
            return
        result = zone_engine.rotate(state, now)
        if (now >= state['match_deadline'] and state['score'][0] != state['score'][1]
                and not (now >= state['turn_deadline']
                         and state['timeouts'][state['turn']] + 1 >= zone_engine.MAX_TIMEOUTS)):
            result = zone_engine.finish_if_needed(result, now)
            result['sequence'] = state['sequence'] + 1
            result['animation'] = None
        elif now >= state['turn_deadline']:
            side = state['turn']
            counts = list(state['timeouts']); counts[side] += 1
            other = 1-side
            done = counts[side] >= zone_engine.MAX_TIMEOUTS
            result = dict(result, timeouts=counts, turn=other, turn_player_id=state['players'][other]['id'],
                          sequence=state['sequence']+1, status='done' if done else 'playing',
                          winner_id=state['players'][other]['id'] if done else None,
                          finish_reason='timeouts' if done else None,
                          turn_deadline=None if done else now+zone_engine.TURN_SECONDS,
                          animation=None)
        elif result['zone_rotation'] == state['zone_rotation']:
            return
        else:
            result['animation'] = None
        done = result['status'] == 'done'
        if done and room.escrowed:
            result['settlement'] = await require_store().settle_wagered_room(
                room.code, result['winner_id'], result, ROOM_FEE_RATE)
        room.state = result
        if done: room.status = 'finished'
        if not (done and room.escrowed):
            try:
                await persist_room(room)
            except Exception:
                room.state, room.status = state, 'started'
                raise
    await broadcast(room, {'type': 'game_state', 'state': result})
    if done: await broadcast(room, {'type': 'room', 'room': room_view(room)})


def room_record(room: Room) -> dict:
    return {
        "code": room.code,
        "game_id": room.game_id,
        "host_id": room.host_id,
        "mode": room.mode,
        "stake": room.stake,
        "option": room.option,
        "private": room.private,
        "max_players": room.max_players,
        "created_at": room.created_at,
        "status": room.status,
        "players": [
            {"player_id": p.player_id, "name": p.name, "seat": p.seat, "token": p.token}
            for p in room.players
        ],
        "state": room.state,
        "escrowed": room.escrowed,
    }


async def persist_room(room: Room) -> None:
    if room_store:
        await room_store.save_room(room_record(room))


@app.on_event("startup")
async def initialize_room_database():
    global room_cleanup_task, skyline_crash_task, BOT_USERNAME, BOT_WEBHOOK_READY
    if room_store:
        await room_store.connect()
        for saved in await room_store.load_rooms():
            room = Room(
                code=saved["code"],
                game_id=saved["game_id"],
                host_id=saved["host_id"],
                mode=saved["mode"],
                stake=saved["stake"],
                option=saved["option"],
                private=saved["private"],
                max_players=saved["max_players"],
                created_at=saved["created_at"],
                status=saved["status"],
                players=[Player(**player) for player in saved["players"]],
                state=saved["state"],
                escrowed=saved.get("escrowed", False),
            )
            rooms[room.code] = room
    skyline_crash_task = asyncio.create_task(run_skyline_crash_rounds())
    room_cleanup_task = asyncio.create_task(expire_waiting_rooms())
    if BOT_TOKEN and WEBAPP_URL:
        try:
            configured_username = await configure_bot(BOT_TOKEN, WEBAPP_URL)
            if configured_username:
                BOT_USERNAME = configured_username
            BOT_WEBHOOK_READY = True
        except Exception as exc:
            logging.getLogger("telegram_bot").warning(
                "Could not configure Telegram bot integration (%s).", type(exc).__name__
            )


@app.on_event("shutdown")
async def close_room_database():
    global room_cleanup_task, skyline_crash_task
    for task in (room_cleanup_task, skyline_crash_task):
        if task:
            task.cancel()
    for task in (room_cleanup_task, skyline_crash_task):
        if task:
            try:
                await task
            except asyncio.CancelledError:
                pass
    if room_store:
        await room_store.close()


async def run_skyline_crash_rounds():
    """Advance the one shared Crash timeline even when no members are connected."""
    while True:
        await shared_skyline_crash_state()
        await asyncio.sleep(1)


async def _memory_skyline_crash_state(edge: Decimal) -> dict[str, Any]:
    """Keep a shared process-wide round running if database state is unavailable."""
    global skyline_crash_memory_round, skyline_crash_memory_history
    async with skyline_crash_memory_lock:
        now_ms = int(time.time() * 1000)

        def new_point() -> float:
            edge_value = float(min(Decimal("0.20"), max(Decimal("0"), edge)))
            random_value = secrets.randbits(52) / 2**52
            return min(1000.0, max(1.0, math.floor(100 * (1 - edge_value) / (1 - random_value)) / 100))

        if skyline_crash_memory_round is None:
            skyline_crash_memory_round = {"round": 1, "started_at_ms": now_ms, "crash": new_point()}
        current = skyline_crash_memory_round
        while True:
            bet_ends = current["started_at_ms"] + 6000
            crash_at = bet_ends + math.log(current["crash"]) / 0.06 * 1000
            round_ends = crash_at + 3500
            if now_ms < round_ends:
                break
            skyline_crash_memory_history.insert(0, {"round": current["round"], "crash": current["crash"]})
            skyline_crash_memory_history = skyline_crash_memory_history[:12]
            current = {"round": current["round"] + 1, "started_at_ms": int(round_ends), "crash": new_point()}
            skyline_crash_memory_round = current
        phase = "bet" if now_ms < bet_ends else "fly" if now_ms < crash_at else "crash"
        recent = list(skyline_crash_memory_history)
        if phase == "crash" and (not recent or recent[0]["round"] != current["round"]):
            recent.insert(0, {"round": current["round"], "crash": current["crash"]})
        return {
            "round": current["round"], "phase": phase,
            "started_at_ms": int(current["started_at_ms"]),
            "bet_ends_at_ms": int(bet_ends), "crash_at_ms": int(crash_at),
            "round_ends_at_ms": int(round_ends),
            "crash_multiplier": current["crash"] if phase == "crash" else None,
            "server_now_ms": now_ms, "edge": float(edge), "history": recent,
        }


async def shared_skyline_crash_state() -> dict[str, Any]:
    """Use the database timeline when healthy, with one shared live fallback."""
    global skyline_crash_memory_mode
    edge = Decimal("0.03")
    if room_store:
        try:
            edge = await room_store.skyline_crash_edge()
            if not skyline_crash_memory_mode:
                return await room_store.skyline_crash_live_state(edge)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            if not skyline_crash_memory_mode:
                logging.getLogger("skyline_crash").exception(
                    "Database round sync failed; switching to the shared live fallback (%s).", type(exc).__name__
                )
            skyline_crash_memory_mode = True
    return await _memory_skyline_crash_state(edge)


async def expire_waiting_rooms():
    while True:
        await asyncio.sleep(1)
        now = time.time()
        for room in list(rooms.values()):
            if room.status == "started" and room.game_id == "xo":
                await expire_xo_turn(room, now)
            elif room.status == "started" and room.game_id == "pool":
                state = room.state
                if isinstance(state, dict) and state.get("phase") == "resolving":
                    if now >= float(state.get("resolve_retry_at") or 0):
                        asyncio.create_task(run_pool_shot(room))
                else:
                    await expire_pool_turn(room, now)
            elif room.status == "started" and room.game_id in {"flick", "chess"}:
                for player in room.players:
                    if not room.connections.get(player.player_id):
                        since = room.disconnected_at.setdefault(player.player_id, now)
                        opponent_connected = any(room.connections.get(p.player_id) for p in room.players if p.player_id != player.player_id)
                        if opponent_connected and now - since >= FLICK_RECONNECT_SECONDS:
                            try:
                                await forfeit_flick(room, player.player_id, disconnected_only=True)
                            except Exception:
                                pass  # Retry settlement on the next cleanup tick.
                            break
                if room.status != "started":
                    continue
                try:
                    if room.game_id == "chess":
                        await expire_chess_turn(room, now)
                    else:
                        await expire_flick_turn(room, now)
                except Exception:
                    pass  # Retry on the next tick if persistence is unavailable.
            elif room.status == "started" and room.game_id == "zone":
                for player in room.players:
                    if not room.connections.get(player.player_id):
                        since = room.disconnected_at.setdefault(player.player_id, now)
                        if now-since >= FLICK_RECONNECT_SECONDS and any(
                            room.connections.get(p.player_id) for p in room.players if p.player_id != player.player_id
                        ):
                            try:
                                await forfeit_flick(room, player.player_id, disconnected_only=True)
                            except Exception:
                                pass
                            break
                try:
                    await expire_zone_turn(room, now)
                except Exception:
                    pass
            if room.status == "waiting" and now - room.created_at >= room_wait_seconds(room):
                # A player accepted before the deadline must finish matching
                # before the waiting room can be cancelled.
                async with (xo_matchmaking_lock if room.game_id == "xo" else nullcontext()):
                    async with room.input_lock:
                        if room.status != "waiting" or time.time() - room.created_at < room_wait_seconds(room):
                            continue
                        try:
                            if room.escrowed:
                                await require_store().cancel_wagered_room(room.code)
                            else:
                                room.status = "cancelled"
                                await persist_room(room)
                        except Exception:
                            room.status = "waiting"
                            continue
                        room.status = "cancelled"
                await broadcast(room, {"type": "room_closed", "code": room.code,
                                       "message": "Room expired; any locked stake was refunded."})
                for socket in list(room.sockets):
                    try:
                        await socket.close(code=1000, reason="Room expired")
                    except Exception:
                        pass
                room.sockets.clear()


async def finish_xo_room(room: Room, state: dict) -> None:
    if room.escrowed:
        state["settlement"] = await require_store().settle_wagered_room(
            room.code, state.get("winner_id"), state, ROOM_FEE_RATE
        )
    room.state = state
    room.status = "finished"
    if not room.escrowed:
        await persist_room(room)


async def expire_xo_turn(room: Room, now: float) -> None:
    state = room.state
    if not isinstance(state, dict) or state.get("status") != "playing" or now < float(state.get("turn_deadline", now + 1)):
        return
    async with room.input_lock:
        state = room.state
        if room.status != "started" or not isinstance(state, dict) or state.get("status") != "playing" or time.time() < float(state.get("turn_deadline", time.time() + 1)):
            return
        loser_id = state.get("turn_player_id")
        winner = next((p for p in room.players if p.player_id != loser_id), None)
        if not winner:
            return
        final_state = dict(state)
        final_state.update({"status": "done", "winner_id": winner.player_id,
                            "timeout": True, "turn_deadline": None})
        try:
            await finish_xo_room(room, final_state)
        except Exception as exc:
            retry_state = dict(state)
            retry_state["turn_deadline"] = time.time() + 5
            room.state = retry_state
            try:
                await persist_room(room)
            except Exception:
                pass
            await broadcast(room, {"type": "error", "message": f"Could not settle this match yet; retrying. {str(exc)[:120]}"})
            return
    await broadcast(room, {"type": "room", "room": room_view(room)})
    await broadcast(room, {"type": "game_state", "state": room.state})


async def finish_pool_room(room: Room, state: dict) -> None:
    if room.escrowed:
        state["settlement"] = await require_store().settle_wagered_room(
            room.code, state.get("winner_id"), state, ROOM_FEE_RATE
        )
    room.state = state
    room.status = "finished"
    if not room.escrowed:
        await persist_room(room)


async def resolve_pool_shot(room: Room) -> None:
    """Resume a durable pool shot intent and settle it only from server simulation."""
    async with room.input_lock:
        durable_state = room.state
        if (room.status != "started" or not isinstance(durable_state, dict)
                or durable_state.get("phase") != "resolving"
                or time.time() < float(durable_state.get("resolve_retry_at") or 0)):
            return
        params = durable_state.get("pending_shot")
        if (not isinstance(params, list) or len(params) != 4
                or any(type(value) not in (int, float) or not math.isfinite(value) for value in params)):
            await broadcast(room, {"type": "error", "message": "A saved shot could not be resumed. Contact support before leaving the room."})
            return

        before = dict(durable_state)
        before.pop("pending_shot", None)
        before.pop("resolve_retry_at", None)
        before["phase"] = "aim"
        # The shot was accepted before its deadline. Give the deterministic
        # simulation a fresh internal deadline when resuming after a restart.
        before["turn_deadline"] = time.time() + pool_engine.TURN_SECONDS
        moving_state = dict(before)
        moving_state["phase"] = "moving"
        moving_state["turn_deadline"] = None
        moving_state["message"] = f"Player {before['turn_index'] + 1} shot."
        room.state = moving_state
        await broadcast(room, {"type": "game_state", "state": moving_state})
        try:
            final_state, frames = await asyncio.to_thread(
                pool_engine.simulate_shot, before, params[0], params[1], params[2], params[3], 2
            )
            for frame in frames[1:-1]:
                frame["turn_deadline"] = None
                await asyncio.sleep(1 / 30)
                await broadcast(room, {"type": "game_state", "state": frame})
            if final_state.get("status") == "done":
                await finish_pool_room(room, final_state)
            else:
                room.state = final_state
                await persist_room(room)
        except Exception as exc:
            retry_state = dict(durable_state)
            retry_state["resolve_retry_at"] = time.time() + 5
            room.state = retry_state
            try:
                await persist_room(room)
            except Exception:
                pass
            await broadcast(room, {"type": "error", "message": f"Shot is safely queued and will retry. {str(exc)[:120]}"})
            return

    if room.status == "finished":
        await broadcast(room, {"type": "room", "room": room_view(room)})
    await broadcast(room, {"type": "game_state", "state": room.state})


async def run_pool_shot(room: Room) -> None:
    """Ensure timer polling and reconnect recovery cannot resolve one shot twice."""
    if room.code in pool_resolution_tasks:
        return
    pool_resolution_tasks.add(room.code)
    try:
        await resolve_pool_shot(room)
    finally:
        pool_resolution_tasks.discard(room.code)


async def expire_pool_turn(room: Room, now: float) -> None:
    state = room.state
    if not isinstance(state, dict) or state.get("status") != "playing" or state.get("phase") != "aim" or now < float(state.get("turn_deadline") or now + 1):
        return
    async with room.input_lock:
        state = room.state
        if room.status != "started" or not isinstance(state, dict) or state.get("status") != "playing" or state.get("phase") != "aim" or time.time() < float(state.get("turn_deadline") or time.time() + 1):
            return
        final_state = pool_engine.timeout_turn(state)
        try:
            if final_state.get("status") == "done":
                await finish_pool_room(room, final_state)
            else:
                room.state = final_state
                await persist_room(room)
        except Exception as exc:
            retry_state = dict(state)
            retry_state["turn_deadline"] = time.time() + 5
            room.state = retry_state
            try:
                await persist_room(room)
            except Exception:
                pass
            await broadcast(room, {"type": "error", "message": f"Could not process the timed turn yet; retrying. {str(exc)[:120]}"})
            return
    if room.status == "finished":
        await broadcast(room, {"type": "room", "room": room_view(room)})
    await broadcast(room, {"type": "game_state", "state": room.state})


class RoomCreate(BaseModel):
    game_id: str
    mode: str
    stake: str
    option: str
    private: bool = False
    max_players: int = Field(ge=2, le=20)


class XOMatchmaking(BaseModel):
    stake: str


def normalize_xo_stake(stake: str) -> str:
    if stake == "FREE":
        return stake
    if not re.fullmatch(r"[0-9]{1,8}(?:\.[0-9]{1,2})?", stake) or Decimal(stake) < 5:
        raise HTTPException(status_code=400, detail="Enter at least Br 5, with up to two decimal places.")
    return format(Decimal(stake).normalize(), "f")

class MemberInput(BaseModel):
    telegram_id: str = Field(min_length=3, max_length=32)
    name: str = Field(min_length=1, max_length=80)
    username: str = Field(default="", max_length=80)


class BalanceAdjustment(BaseModel):
    amount: Decimal = Field(gt=0, le=Decimal("10000000"))
    direction: str
    reason: str = Field(min_length=2, max_length=240)


class PartnerInput(BaseModel):
    username: str = Field(min_length=1, max_length=80)
    phone: str = Field(min_length=6, max_length=24)
    role: str


class GameControlInput(BaseModel):
    enabled: bool
    maintenance_message: str = Field(default="In maintenance", max_length=240)


class CrashEdgeInput(BaseModel):
    edge: Decimal = Field(ge=Decimal("0"), le=Decimal("0.20"))


class TelebirrInput(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    number: str = Field(min_length=6, max_length=24)


class DepositAccountAvailability(BaseModel):
    enabled: bool


class AdInput(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    body: str = Field(default="", max_length=500)
    image_url: str = Field(default="", max_length=4_200_000)
    target_url: str = Field(default="", max_length=1000)
    show_in_bot_welcome: bool = False


class WalletRequest(BaseModel):
    amount: Decimal = Field(gt=0, le=Decimal("10000000"))
    reference: str = Field(default="", max_length=160)
    phone: str = Field(default="", max_length=24)
    destination_id: str = Field(default="", max_length=100)


class PaymentDecision(BaseModel):
    approve: bool


class AdToggle(BaseModel):
    active: bool


class AdBotWelcomeToggle(BaseModel):
    enabled: bool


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
    return {"id": str(user["id"]), "name": user.get("username") or user.get("first_name") or "Player",
            "username": user.get("username") or ""}


def actor(request: Request) -> dict:
    init_data = request.headers.get("x-telegram-initdata", "")
    if init_data:
        return verify_telegram_init_data(init_data)
    if APP_ENV == "production":
        raise HTTPException(status_code=401, detail="Telegram authentication is required.")
    player_id = request.headers.get("x-player-id") or "guest-" + secrets.token_hex(5)
    name = request.headers.get("x-player-name") or "Guest"
    return {"id": player_id[:80], "name": name[:40], "username": ""}


def is_owner(request: Request) -> dict:
    if not OWNER_ID:
        raise HTTPException(status_code=503, detail="Set OWNER_TELEGRAM_ID in the server environment.")
    user = actor(request)
    if user["id"] != OWNER_ID:
        raise HTTPException(status_code=403, detail="Only the bot owner can open this page.")
    return user


def require_store() -> RoomStore:
    if not room_store:
        raise HTTPException(status_code=503, detail="Wallet and owner controls require the Neon DATABASE_URL setting.")
    return room_store


async def game_controls() -> dict[str, dict]:
    return await room_store.game_controls() if room_store else {}


async def ensure_game_enabled(game_id: str) -> None:
    if game_id not in GAME_CONFIG:
        raise HTTPException(status_code=404, detail="Unknown game.")
    control = (await game_controls()).get(game_id, {})
    if control.get("enabled", True) is False:
        raise HTTPException(status_code=423, detail=control.get("maintenance_message") or "In maintenance")


async def require_payment_role(request: Request, kind: str) -> dict:
    user = actor(request)
    if OWNER_ID and user["id"] == OWNER_ID:
        return user
    role = await require_store().partner_role(user["id"])
    required = "payment_approver" if kind == "deposit" else "withdraw_approver"
    if role != required:
        raise HTTPException(status_code=403, detail="This partner account does not have permission for this request type.")
    return user


async def require_player(user: dict) -> None:
    if OWNER_ID and user["id"] == OWNER_ID:
        raise HTTPException(status_code=403, detail="Owner accounts cannot play games.")
    if room_store and await room_store.partner_role(user["id"]):
        raise HTTPException(status_code=403, detail="Partner accounts use the partner approvals page.")


def room_wait_seconds(room: Room) -> int:
    return XO_WAIT_TTL_SECONDS if room.game_id == "xo" else ROOM_WAIT_TTL_SECONDS


def room_view(room: Room, include_players: bool = True) -> dict:
    now = time.time()
    result = {"code": room.code, "game_id": room.game_id, "game_name": GAME_CONFIG[room.game_id]["name"],
              "mode": room.mode, "stake": room.stake, "option": room.option, "private": room.private,
              "max_players": room.max_players, "status": room.status, "player_count": len(room.players),
              "created_at": room.created_at, "expires_in": max(0.0, room_wait_seconds(room) - (now - room.created_at)) if room.status == "waiting" else 0.0,
              "host_id": room.host_id,
              "escrowed": room.escrowed, "money_ready": room.game_id in MONEY_READY}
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
async def health():
    database = "not_configured"
    if room_store:
        database = "connected" if await room_store.healthcheck() else "unavailable"
    return {
        "status": "ok" if database in {"connected", "not_configured"} else "degraded",
        "database": database,
        "online_auth": bool(BOT_TOKEN),
        "owner_configured": bool(OWNER_ID),
    }

@app.get("/api/games")
async def list_games():
    controls = await game_controls()
    return [{"id": key, **value, "color": GAME_COLORS[key], "online_ready": key in ONLINE_READY,
             "room_wait_seconds": XO_WAIT_TTL_SECONDS if key == "xo" else ROOM_WAIT_TTL_SECONDS,
             "money_ready": key in MONEY_READY,
             "money_note": ("Wallet stakes use server-validated results with a 10% service fee." if key in MONEY_READY
                            else "Free online rooms are available. Wallet stakes unlock after server-side game validation."),
             "enabled": controls.get(key, {}).get("enabled", True),
             "maintenance_message": controls.get(key, {}).get("maintenance_message", "In maintenance")}
            for key, value in GAME_CONFIG.items()]


@app.get("/api/crash/config")
async def crash_public_config():
    edge = await room_store.skyline_crash_edge() if room_store else Decimal("0.03")
    return {"edge": float(edge)}


@app.get("/api/crash/state")
async def crash_public_state():
    return await shared_skyline_crash_state()


@app.get("/api/me")
async def member_profile(request: Request):
    user = actor(request)
    if OWNER_ID and user["id"] == OWNER_ID:
        return {"role": "owner", "name": user["name"], "balance": None, "locked": 0}
    store = require_store()
    member = await store.ensure_member(user["id"], user["name"], user.get("username", ""))
    partner_role = await store.partner_role(user["id"])
    return {"role": partner_role or "member", **member}


@app.get("/api/public/payment-settings")
async def public_payment_settings():
    destination = await require_store().deposit_destination()
    return {k: destination[k] for k in ("telebirr_name", "telebirr_number", "destination_id")}


@app.get("/api/public/ads")
async def public_ads():
    return await require_store().list_ads(active_only=True)


@app.get("/api/public/bot-config")
def public_bot_config():
    return {"username": BOT_USERNAME, "webhook_ready": BOT_WEBHOOK_READY}


@app.post("/api/telegram/webhook")
async def telegram_webhook(
    request: Request,
    telegram_secret: str = Header(default="", alias="X-Telegram-Bot-Api-Secret-Token"),
):
    if not BOT_TOKEN or not WEBAPP_URL:
        raise HTTPException(status_code=503, detail="Telegram bot integration is not configured.")
    if not hmac.compare_digest(telegram_secret, webhook_secret(BOT_TOKEN)):
        raise HTTPException(status_code=403, detail="Invalid Telegram webhook signature.")
    try:
        update = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid Telegram update.")
    if not isinstance(update, dict):
        raise HTTPException(status_code=400, detail="Invalid Telegram update.")
    try:
        await handle_telegram_update(update, BOT_TOKEN, WEBAPP_URL, OWNER_ID, room_store)
    except Exception as exc:
        logging.getLogger("telegram_bot").warning(
            "Telegram bot update failed (%s).", type(exc).__name__
        )
        raise HTTPException(status_code=500, detail="Telegram update could not be processed.")
    return {"ok": True}


@app.post("/api/wallet/deposits")
async def request_deposit(data: WalletRequest, request: Request):
    user = actor(request)
    await require_player(user)
    if OWNER_ID and user["id"] == OWNER_ID:
        raise HTTPException(status_code=403, detail="Owner accounts do not use the player wallet.")
    if not data.reference.strip():
        raise HTTPException(status_code=400, detail="Enter the TeleBirr transaction reference.")
    if data.amount < Decimal("50"):
        raise HTTPException(status_code=400, detail="The minimum deposit is Br 50.")
    store = require_store()
    accounts = await store.payment_accounts()
    destination = next((a for a in accounts if a["destination_id"] == data.destination_id), None)
    if not destination:
        raise HTTPException(status_code=409, detail="The displayed TeleBirr account is unavailable. Reopen Deposit for a new account.")
    await store.ensure_member(user["id"], user["name"], user.get("username", ""))
    try:
        return await store.create_payment(user["id"], "deposit", data.amount.quantize(Decimal("0.01")), reference=data.reference.strip(), destination=destination)
    except ValueError as exc:
        raise HTTPException(status_code=409 if "already" in str(exc) else 400, detail=str(exc))


@app.post("/api/wallet/withdrawals")
async def request_withdrawal(data: WalletRequest, request: Request):
    user = actor(request)
    await require_player(user)
    if OWNER_ID and user["id"] == OWNER_ID:
        raise HTTPException(status_code=403, detail="Owner accounts do not use the player wallet.")
    if not data.phone.strip():
        raise HTTPException(status_code=400, detail="Enter the TeleBirr number to receive the withdrawal.")
    if data.amount < Decimal("100"):
        raise HTTPException(status_code=400, detail="The minimum withdrawal is Br 100.")
    store = require_store()
    destination = await store.deposit_destination("withdraw_approver")
    if not destination["partner_id"]:
        raise HTTPException(status_code=409, detail="No withdrawal partner has configured a TeleBirr account.")
    await store.ensure_member(user["id"], user["name"], user.get("username", ""))
    try:
        return await store.create_payment(user["id"], "withdraw", data.amount.quantize(Decimal("0.01")), phone=data.phone.strip(), destination=destination)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/wallet/history")
async def member_history(request: Request):
    user = actor(request)
    if OWNER_ID and user["id"] == OWNER_ID:
        raise HTTPException(status_code=403, detail="Owner accounts do not use the player wallet.")
    store = require_store()
    await store.ensure_member(user["id"], user["name"], user.get("username", ""))
    requests = await store.payment_requests(user_id=user["id"], limit=100)
    ledger = await store.ledger_history(limit=100, telegram_id=user["id"])
    return {"requests": requests, "ledger": ledger}

@app.get("/api/rooms")
async def list_rooms(game_id: str):
    await ensure_game_enabled(game_id)
    return [room_view(r) for r in rooms.values() if r.game_id == game_id and r.status == "waiting" and not r.private
            and (r.stake == "FREE" or r.escrowed)]


@app.post("/api/xo/matchmake")
async def matchmake_xo(data: XOMatchmaking, request: Request):
    await ensure_game_enabled("xo")
    user = actor(request)
    await require_player(user)
    if OWNER_ID and user["id"] == OWNER_ID:
        raise HTTPException(status_code=403, detail="The owner manages games and cannot play.")
    config = GAME_CONFIG["xo"]
    stake = normalize_xo_stake(data.stake)
    async with xo_matchmaking_lock:
        # Resume an existing match before looking for another opponent.
        for room in sorted(rooms.values(), key=lambda r: r.created_at, reverse=True):
            if room.game_id != "xo" or room.status not in {"waiting", "started"}:
                continue
            if room.status == "waiting" and time.time() - room.created_at >= room_wait_seconds(room):
                continue
            player = next((p for p in room.players if p.player_id == user["id"]), None)
            if player:
                return {**room_view(room), "player_token": player.token, "player_id": player.player_id}
        for room in sorted(rooms.values(), key=lambda r: r.created_at):
            if (room.game_id == "xo" and room.status == "waiting" and not room.private
                    and normalize_xo_stake(room.stake) == stake and len(room.players) == 1
                    and time.time() - room.created_at < room_wait_seconds(room)):
                joined = await join_room(room.code, request)
                await start_room_game(room, matched=True)
                return {**joined, **room_view(room)}
        return await create_room(RoomCreate(game_id="xo", mode=config["modes"][0], stake=stake,
                                            option=config["options"][0], max_players=2), request)

@app.get("/api/rooms/{code}")
async def get_room(code: str):
    room = rooms.get(code.upper())
    if not room:
        raise HTTPException(status_code=404, detail="Room not found.")
    if room.status == "waiting":
        await ensure_game_enabled(room.game_id)
    return room_view(room)

@app.post("/api/rooms")
async def create_room(data: RoomCreate, request: Request):
    await ensure_game_enabled(data.game_id)
    user = actor(request)
    await require_player(user)
    if OWNER_ID and user["id"] == OWNER_ID:
        raise HTTPException(status_code=403, detail="The owner manages games and cannot join a game.")
    config = GAME_CONFIG[data.game_id]
    if data.game_id == "xo":
        data.stake = normalize_xo_stake(data.stake)
    custom_stake = (data.game_id == "xo" and data.stake != "FREE") or (data.game_id in {"flick", "zone", "chess"} and bool(re.fullmatch(r"[0-9]{1,15}(?:\.[0-9]{1,2})?", data.stake)) and Decimal(data.stake) > 0)
    if data.mode not in config["modes"] or (data.stake not in config["stakes"] and not custom_stake) or data.option not in config["options"]:
        raise HTTPException(status_code=400, detail="Choose one of the available game settings.")
    if custom_stake and data.game_id != "xo":
        data.stake = format(Decimal(data.stake).quantize(Decimal("0.01")), "f")
    if not config["min"] <= data.max_players <= config["max"]:
        raise HTTPException(status_code=400, detail="Invalid player count for this game.")
    if data.stake != "FREE" and data.game_id not in MONEY_READY:
        raise HTTPException(status_code=409, detail="Paid rooms are not enabled for this game yet. Choose FREE play.")
    code = new_code()
    while code in rooms:
        code = new_code()
    seats = config.get("seats", [f"Player {i}" for i in range(1, data.max_players + 1)])
    token = new_player_token()
    stake = Decimal(data.stake) if data.stake != "FREE" else Decimal("0")
    room = Room(code, data.game_id, user["id"], data.mode, data.stake, data.option,
                data.private, data.max_players, escrowed=bool(stake))
    room.players.append(Player(user["id"], user["name"], seats[0], token))
    try:
        if stake:
            store = require_store()
            await store.ensure_member(user["id"], user["name"], user.get("username", ""))
            await store.create_wagered_room(room_record(room), stake)
        else:
            if room_store:
                await room_store.ensure_member(user["id"], user["name"], user.get("username", ""))
            await persist_room(room)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    rooms[code] = room
    return {**room_view(room), "player_token": token, "player_id": user["id"]}

@app.post("/api/rooms/{code}/join")
async def join_room(code: str, request: Request):
    room = rooms.get(code.upper())
    if not room:
        raise HTTPException(status_code=404, detail="Room not found.")
    user = actor(request)
    await require_player(user)
    if OWNER_ID and user["id"] == OWNER_ID:
        raise HTTPException(status_code=403, detail="The owner manages games from the owner page and cannot join a game.")
    await ensure_game_enabled(room.game_id)
    async with room.input_lock:
        if room.status == "waiting" and time.time() - room.created_at >= room_wait_seconds(room):
            raise HTTPException(status_code=410, detail="This room has expired. Waiting rooms close after two minutes.")
        if room.status in {"cancelled", "finished"}:
            raise HTTPException(status_code=409, detail="This room is closed.")
        for player in room.players:
            if player.player_id == user["id"]:
                return {**room_view(room), "player_token": player.token, "player_id": player.player_id}
        if room.status != "waiting":
            raise HTTPException(status_code=409, detail="This game has already started.")
        if len(room.players) >= room.max_players:
            raise HTTPException(status_code=409, detail="This room is full.")
        if room.stake != "FREE" and not room.escrowed:
            raise HTTPException(status_code=409, detail="This legacy room has no locked wallet stakes. Create a new room.")
        seats = GAME_CONFIG[room.game_id].get("seats", [f"Player {i}" for i in range(1, room.max_players + 1)])
        token = new_player_token()
        player = Player(user["id"], user["name"], seats[len(room.players)], token)
        appended = False
        try:
            if room.escrowed:
                store = require_store()
                await store.ensure_member(user["id"], user["name"], user.get("username", ""))
                await store.join_wagered_room(room.code, user["id"],
                                              {"player_id": player.player_id, "name": player.name,
                                               "seat": player.seat, "token": player.token},
                                              Decimal(room.stake))
            room.players.append(player)
            appended = True
            if not room.escrowed:
                await persist_room(room)
        except ValueError as exc:
            if appended:
                room.players.remove(player)
            raise HTTPException(status_code=409, detail=str(exc))
        except Exception:
            if appended and player in room.players:
                room.players.remove(player)
            raise
    if room.game_id == "chess" and len(room.players) == room.max_players:
        try:
            await start_room_game(room, matched=True)
        except HTTPException:
            if room.status != "started":
                raise
    return {**room_view(room), "player_token": token, "player_id": user["id"]}

@app.post("/api/rooms/{code}/start")
async def start_room(code: str, request: Request):
    room = rooms.get(code.upper())
    if not room:
        raise HTTPException(status_code=404, detail="Room not found.")
    await ensure_game_enabled(room.game_id)
    user = actor(request)
    await require_player(user)
    if OWNER_ID and user["id"] == OWNER_ID:
        raise HTTPException(status_code=403, detail="The owner manages games and cannot play.")
    if user["id"] != room.host_id:
        raise HTTPException(status_code=403, detail="Only the room creator can start it.")
    return await start_room_game(room)


async def start_room_game(room: Room, *, matched: bool = False):
    async with room.input_lock:
        if room.status != "waiting":
            raise HTTPException(status_code=409, detail="This room has already started or closed.")
        if not matched and time.time() - room.created_at >= room_wait_seconds(room):
            raise HTTPException(status_code=410, detail="This room has expired. Waiting rooms close after two minutes.")
        if len(room.players) < GAME_CONFIG[room.game_id]["min"]:
            raise HTTPException(status_code=409, detail="Waiting for more players.")
        if room.stake != "FREE" and (not room.escrowed or room.game_id not in MONEY_READY):
            raise HTTPException(status_code=409, detail="This room is not set up for wallet stakes. Create a new FREE room.")
        if room.escrowed and len(room.players) != room.max_players:
            raise HTTPException(status_code=409, detail="Every paid seat must be filled before the room can start.")
        room.status = "started"
        if room.game_id == "xo":
            room.state = {"kind": "xo", "board": "---------", "turn": "X", "turn_player_id": room.players[0].player_id,
                          "status": "playing", "winner_id": None, "stake": room.stake,
                          "turn_deadline": time.time() + XO_TURN_TIMEOUT_SECONDS, "timeout": False,
                          "players": [{"id": p.player_id, "name": p.name, "mark": "X" if i == 0 else "O"} for i, p in enumerate(room.players[:2])]}
        elif room.game_id == "pool":
            room.state = pool_engine.new_state(
                [{"id": p.player_id, "name": p.name} for p in room.players[:2]], room.stake
            )
        elif room.game_id == "chess":
            room.state = chess_engine.new_state(
                [{"id": p.player_id, "name": p.name} for p in room.players[:2]], room.stake)
            for player in room.players:
                if not room.connections.get(player.player_id):
                    room.disconnected_at[player.player_id] = time.time()
        elif room.game_id == "flick":
            room.state = flick_engine.new_state(
                [{"id": p.player_id, "name": p.name} for p in room.players[:2]], room.option
            )
            for player in room.players:
                if not room.connections.get(player.player_id):
                    room.disconnected_at[player.player_id] = time.time()
        elif room.game_id == "zone":
            room.state = zone_engine.new_state(
                [{"id": p.player_id, "name": p.name} for p in room.players[:2]], room.option
            )
            for player in room.players:
                if not room.connections.get(player.player_id):
                    room.disconnected_at[player.player_id] = time.time()
        try:
            await persist_room(room)
        except Exception:
            room.status = "waiting"
            room.state = None
            raise
    await broadcast(room, {"type": "room_started", "room": room_view(room)})
    if room.game_id in {"xo", "pool", "flick", "zone", "chess"}:
        await broadcast(room, {"type": "game_state", "state": room.state})
    return room_view(room)


@app.post("/api/rooms/{code}/cancel")
async def cancel_room(code: str, request: Request):
    room = rooms.get(code.upper())
    if not room:
        raise HTTPException(status_code=404, detail="Room not found.")
    user = actor(request)
    if user["id"] != room.host_id:
        raise HTTPException(status_code=403, detail="Only the room creator can cancel it.")
    async with room.input_lock:
        if room.status != "waiting":
            raise HTTPException(status_code=409, detail="Only a waiting room can be cancelled.")
        try:
            if room.escrowed:
                await require_store().cancel_wagered_room(room.code)
            else:
                room.status = "cancelled"
                await persist_room(room)
        except ValueError as exc:
            raise HTTPException(status_code=409, detail=str(exc))
        room.status = "cancelled"
    await broadcast(room, {"type": "room_closed", "code": room.code, "message": "Room cancelled; any locked stake was refunded."})
    for socket in list(room.sockets):
        try:
            await socket.close(code=1000, reason="Room cancelled")
        except Exception:
            pass
    room.sockets.clear()
    return {"cancelled": room.code, "refunded": room.escrowed}


@app.post("/api/rooms/{code}/leave")
async def leave_room(code: str, request: Request):
    room = rooms.get(code.upper())
    if not room:
        raise HTTPException(status_code=404, detail="Room not found.")
    user = actor(request)
    if room.game_id in {"flick", "zone", "chess"} and room.status == "started":
        if not await forfeit_flick(room, user["id"]):
            raise HTTPException(status_code=403, detail="You are not an active player.")
        return {"finished": room.code}
    async with room.input_lock:
        if room.status != "waiting":
            raise HTTPException(status_code=409, detail="Started matches cannot be left from the waiting room.")
        player = next((p for p in room.players if p.player_id == user["id"]), None)
        if not player:
            raise HTTPException(status_code=403, detail="You are not seated in this room.")
        try:
            if user["id"] == room.host_id:
                if room.escrowed:
                    await require_store().cancel_wagered_room(room.code)
                else:
                    room.status = "cancelled"
                    await persist_room(room)
                room.status = "cancelled"
            else:
                if room.escrowed:
                    await require_store().leave_wagered_room(room.code, user["id"])
                player_index = room.players.index(player)
                room.players.remove(player)
                if not room.escrowed:
                    try:
                        await persist_room(room)
                    except Exception:
                        room.players.insert(player_index, player)
                        raise
        except ValueError as exc:
            raise HTTPException(status_code=409, detail=str(exc))
    if room.status == "cancelled":
        await broadcast(room, {"type": "room_closed", "code": room.code,
                               "message": "Room cancelled; any locked stake was refunded."})
    else:
        await broadcast(room, {"type": "room", "room": room_view(room)})
    return {"cancelled": room.code, "refunded": room.escrowed, "left": user["id"]}

async def broadcast(room: Room, message: dict):
    if room.game_id in {"zone", "chess"} and message.get("type") == "game_state" and isinstance(message.get("state"), dict):
        message = dict(message, state=dict(message["state"], server_now=time.time()))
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
    if room.status == "waiting":
        try:
            await ensure_game_enabled(room.game_id)
        except HTTPException:
            await websocket.close(code=1013, reason="In maintenance")
            return
    if OWNER_ID and player.player_id == OWNER_ID:
        await websocket.close(code=4403, reason="Owner accounts cannot play")
        return
    if room_store and await room_store.partner_role(player.player_id):
        await websocket.close(code=4403, reason="Partners cannot play")
        return
    await websocket.accept()
    room.sockets.add(websocket)
    room.connections.setdefault(player.player_id, set()).add(websocket)
    room.disconnected_at.pop(player.player_id, None)
    await websocket.send_json({"type": "room", "room": room_view(room)})
    if room.state is not None:
        state = dict(room.state, server_now=time.time()) if room.game_id in {"zone", "chess"} else room.state
        await websocket.send_json({"type": "game_state", "state": state})
    await broadcast(room, {"type": "room", "room": room_view(room)})
    try:
        while True:
            message = await websocket.receive_json()
            if not isinstance(message, dict) or len(json.dumps(message)) > 12000:
                continue
            kind = message.get("type")
            if kind == "game_state":
                if player.player_id != room.host_id or room.game_id in MONEY_READY:
                    continue
                room.state = message.get("state") if isinstance(message.get("state"), dict) else None
                await persist_room(room)
                await broadcast(room, {"type": "game_state", "state": room.state})
            elif kind == "game_action":
                if room.status != "started":
                    continue
                action = message.get("action")
                if room.game_id == "chess" and isinstance(action, dict) and action.get("kind") in {"chess_move", "chess_undo"}:
                    async with room.input_lock:
                        if room.status != "started" or not isinstance(room.state, dict):
                            continue
                        try:
                            if action["kind"] == "chess_move":
                                state = chess_engine.move(room.state, player.player_id, action.get("uci"))
                            else:
                                state = chess_engine.undo(room.state, player.player_id, action.get("decision"))
                            await save_chess_state(room, state)
                        except Exception as exc:
                            await websocket.send_json({"type": "error", "message": str(exc)[:180]})
                            continue
                    await broadcast(room, {"type": "game_state", "state": state})
                    if room.status == "finished":
                        await broadcast(room, {"type": "room", "room": room_view(room)})
                elif room.game_id == "zone" and isinstance(action, dict) and action.get("kind") == "zone_shot":
                    async with room.input_lock:
                        before = room.state
                        if not isinstance(before, dict) or room.status != "started":
                            continue
                        try:
                            state = zone_engine.shot(before, player.player_id, action.get("index"),
                                                     action.get("angle"), action.get("power"))
                            if state["status"] == "done":
                                if room.escrowed:
                                    state["settlement"] = await require_store().settle_wagered_room(
                                        room.code, state["winner_id"], state, ROOM_FEE_RATE)
                                room.status = "finished"
                            room.state = state
                            if not room.escrowed or room.status != "finished":
                                await persist_room(room)
                        except Exception as exc:
                            room.state, room.status = before, "started"
                            await websocket.send_json({"type": "error", "message": str(exc)[:180]})
                            continue
                    await broadcast(room, {"type": "game_state", "state": state})
                    if room.status == "finished":
                        await broadcast(room, {"type": "room", "room": room_view(room)})
                elif room.game_id == "flick" and isinstance(action, dict) and action.get("kind") == "flick_shot":
                    async with room.input_lock:
                        before = room.state
                        if not isinstance(before, dict):
                            continue
                        try:
                            state = flick_engine.shot(before, player.player_id, action.get("index"),
                                                      action.get("angle"), action.get("power"))
                            if state["status"] == "done":
                                if room.escrowed:
                                    state["settlement"] = await require_store().settle_wagered_room(
                                        room.code, state["winner_id"], state, ROOM_FEE_RATE)
                                room.status = "finished"
                            room.state = state
                            if not room.escrowed or room.status != "finished":
                                await persist_room(room)
                        except Exception as exc:
                            room.state = before
                            room.status = "started"
                            await websocket.send_json({"type": "error", "message": str(exc)[:180]})
                            continue
                    await broadcast(room, {"type": "game_state", "state": state})
                    if room.status == "finished":
                        await broadcast(room, {"type": "room", "room": room_view(room)})
                elif room.game_id == "pool" and isinstance(action, dict) and action.get("kind") == "pool_place":
                    async with room.input_lock:
                        state = room.state
                        if not isinstance(state, dict) or state.get("status") != "playing" or state.get("turn_player_id") != player.player_id or not state.get("placing"):
                            continue
                        x, y = action.get("x"), action.get("y")
                        if type(x) not in (int, float) or type(y) not in (int, float) or not math.isfinite(x) or not math.isfinite(y):
                            continue
                        try:
                            state = pool_engine.place_cue(state, x, y)
                            room.state = state
                            await persist_room(room)
                        except ValueError as exc:
                            await websocket.send_json({"type": "error", "message": str(exc)})
                            continue
                        await broadcast(room, {"type": "game_state", "state": state})
                elif room.game_id == "pool" and isinstance(action, dict) and action.get("kind") == "pool_shot":
                    async with room.input_lock:
                        before = room.state
                        if not isinstance(before, dict) or before.get("status") != "playing" or before.get("phase") != "aim" or before.get("placing") or before.get("turn_player_id") != player.player_id:
                            continue
                        params = [action.get("angle"), action.get("power"), action.get("spin", 0), action.get("side_spin", 0)]
                        if any(type(value) not in (int, float) or not math.isfinite(value) for value in params):
                            continue
                        try:
                            resolving_state = dict(before)
                            resolving_state.update({"phase": "resolving", "turn_deadline": None,
                                                    "pending_shot": params, "resolve_retry_at": 0})
                            room.state = resolving_state
                            await persist_room(room)
                        except Exception as exc:
                            retry_state = dict(room.state) if isinstance(room.state, dict) else dict(before)
                            retry_state["phase"] = "resolving"
                            retry_state["pending_shot"] = params
                            retry_state["turn_deadline"] = None
                            retry_state["resolve_retry_at"] = time.time() + 5
                            room.state = retry_state
                            try:
                                await persist_room(room)
                            except Exception:
                                pass
                            await websocket.send_json({"type": "error", "message": f"Shot safely queued for retry. {str(exc)[:120]}"})
                            continue
                    await run_pool_shot(room)
                elif room.game_id == "xo" and isinstance(action, dict) and action.get("kind") == "xo_move":
                    index = action.get("index")
                    async with room.input_lock:
                        state = room.state
                        previous_state = state
                        if type(index) is not int or not 0 <= index < 9 or not isinstance(state, dict) or state.get("status") != "playing" or state.get("turn_player_id") != player.player_id or state["board"][index] != "-":
                            continue
                        state = dict(state)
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
                        state["timeout"] = False
                        state["turn_deadline"] = None if state["status"] == "done" else time.time() + XO_TURN_TIMEOUT_SECONDS
                        if state["status"] == "done":
                            try:
                                await finish_xo_room(room, state)
                            except Exception as exc:
                                room.status = "started"
                                room.state = previous_state
                                await websocket.send_json({"type": "error", "message": f"Wallet settlement failed; move was not completed: {str(exc)[:180]}"})
                                continue
                        else:
                            room.state = state
                            await persist_room(room)
                        if room.status == "finished":
                            await broadcast(room, {"type": "room", "room": room_view(room)})
                        await broadcast(room, {"type": "game_state", "state": state})
                elif room.game_id not in MONEY_READY:
                    await broadcast(room, {"type": "game_action", "player": {"id": player.player_id, "name": player.name, "seat": player.seat}, "action": action})
            elif kind == "game_input":
                if room.status != "started" or room.game_id in MONEY_READY:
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
        pass
    finally:
        room.sockets.discard(websocket)
        connections = room.connections.get(player.player_id, set())
        connections.discard(websocket)
        if not connections:
            room.disconnected_at[player.player_id] = time.time()
        await broadcast(room, {"type": "room", "room": room_view(room)})


@app.get("/api/owner/summary")
async def owner_summary(request: Request):
    is_owner(request)
    store = require_store()
    summary = await store.owner_summary()
    summary["skyline_crash_edge"] = float(await store.skyline_crash_edge())
    summary["rooms"] = len([room for room in rooms.values() if room.status in {"waiting", "started"}])
    return summary


@app.get("/api/owner/members")
async def owner_members(request: Request, search: str = "", offset: int = 0, limit: int = 100):
    is_owner(request)
    return await require_store().list_members(search=search, limit=max(1, min(limit, 250)), offset=max(0, offset))


@app.get("/api/owner/members/{telegram_id}/transactions")
async def owner_member_transactions(telegram_id: str, request: Request, offset: int = 0, limit: int = 100):
    owner = is_owner(request)
    limit = max(1, min(limit, 100))
    items = await require_store().ledger_history(limit=limit + 1, telegram_id=telegram_id, offset=max(0, offset))
    more = len(items) > limit
    items = items[:limit]
    for item in items:
        if item["actor_id"] == owner["id"]:
            item["actor_name"] = "Owner"
    return {"items": items, "offset": max(0, offset), "limit": limit, "more": more}


@app.post("/api/owner/members")
async def owner_add_member(data: MemberInput, request: Request):
    owner = is_owner(request)
    if OWNER_ID and data.telegram_id == OWNER_ID:
        raise HTTPException(status_code=400, detail="The owner is not a player member.")
    return await require_store().add_member(data.telegram_id, data.name, data.username)


@app.post("/api/owner/members/{telegram_id}/adjust")
async def owner_adjust_member(telegram_id: str, data: BalanceAdjustment, request: Request):
    owner = is_owner(request)
    if data.direction not in {"credit", "debit"}:
        raise HTTPException(status_code=400, detail="Direction must be credit or debit.")
    amount = data.amount.quantize(Decimal("0.01"))
    if data.direction == "debit":
        amount = -amount
    try:
        return await require_store().adjust_balance(telegram_id, amount, data.reason, owner["id"])
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/owner/payments")
async def owner_payments(request: Request, kind: str | None = None, pending: bool = False):
    owner = is_owner(request)
    if kind not in {None, "deposit", "withdraw"}:
        raise HTTPException(status_code=400, detail="Unknown request type.")
    items = await require_store().payment_requests(kind=kind, pending_only=pending, limit=300)
    for item in items:
        if item["reviewed_by"] == owner["id"]:
            item["reviewer_name"] = "Owner"
    return items


@app.post("/api/owner/payments/{request_id}/decision")
async def owner_decide_payment(request_id: int, data: PaymentDecision, request: Request):
    owner = is_owner(request)
    try:
        return await require_store().decide_payment(request_id, data.approve, owner["id"])
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc))


@app.get("/api/owner/ledger")
async def owner_ledger(request: Request, offset: int = 0, limit: int = 400, period: str = "all"):
    is_owner(request)
    if period not in {"all", "day", "week", "month", "year"}:
        raise HTTPException(status_code=400, detail="Choose a valid transaction period.")
    limit = max(1, min(limit, 100))
    items = await require_store().owner_money_history(period=period, limit=limit, offset=max(0, offset))
    return {"items": items, "offset": max(0, offset), "limit": limit, "more": len(items) == limit}


@app.get("/api/owner/partner-cash")
async def owner_partner_cash(request: Request, period: str = "all"):
    is_owner(request)
    if period not in {"day", "week", "month", "year", "all"}:
        raise HTTPException(status_code=400, detail="Choose a valid partner cash report period.")
    return await require_store().owner_partner_cash_report(period)


@app.post("/api/owner/partners/{telegram_id}/collect")
async def owner_collect_partner_cash(telegram_id: str, request: Request):
    owner = is_owner(request)
    try:
        return await require_store().collect_partner_cash(telegram_id, owner["id"])
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc))


@app.get("/api/owner/payment-settings")
async def owner_get_payment_settings(request: Request):
    is_owner(request)
    store = require_store()
    return {**await store.payment_settings(), "accounts": await store.payment_accounts(None)}


@app.put("/api/owner/payment-settings")
async def owner_update_payment_settings(data: TelebirrInput, request: Request):
    is_owner(request)
    name = data.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Enter the TeleBirr account holder name.")
    number = "".join(c for c in data.number if c.isdigit() or c == "+")
    if len(number) < 6 or number.count("+") > 1 or ("+" in number and not number.startswith("+")):
        raise HTTPException(status_code=400, detail="Enter a valid TeleBirr number.")
    try:
        return await require_store().set_payment_settings(name, number)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc))


@app.delete("/api/owner/payment-accounts/{account_id}")
async def owner_delete_payment_account(account_id: int, request: Request):
    is_owner(request)
    try:
        await require_store().delete_payment_account(account_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    return {"ok": True}


@app.put("/api/owner/deposit-accounts/{source}/{account_id}/availability")
async def owner_set_deposit_account_availability(source: str, account_id: str,
                                                 data: DepositAccountAvailability, request: Request):
    is_owner(request)
    store = require_store()
    try:
        if source == "owner":
            await store.set_owner_payment_account_enabled(int(account_id), data.enabled)
        elif source == "partner":
            await store.set_partner_payment_account_enabled(account_id, data.enabled)
        else:
            raise HTTPException(status_code=404, detail="Saved TeleBirr account not found.")
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    return {"source": source, "account_id": account_id, "enabled": data.enabled}


@app.get("/api/owner/games")
async def owner_games(request: Request):
    is_owner(request)
    controls = await game_controls()
    return [{"id": key, "name": value["name"], "enabled": controls.get(key, {}).get("enabled", True),
             "maintenance_message": controls.get(key, {}).get("maintenance_message", "In maintenance")}
            for key, value in GAME_CONFIG.items()]


@app.put("/api/owner/crash-settings")
async def owner_set_crash_settings(data: CrashEdgeInput, request: Request):
    is_owner(request)
    edge = await require_store().set_skyline_crash_edge(data.edge)
    return {"edge": float(edge)}


@app.put("/api/owner/games/{game_id}")
async def owner_set_game(game_id: str, data: GameControlInput, request: Request):
    is_owner(request)
    if game_id not in GAME_CONFIG:
        raise HTTPException(status_code=404, detail="Unknown game.")
    message = data.maintenance_message.strip() or "In maintenance"
    await require_store().set_game_control(game_id, data.enabled, message)
    cleanup_pending = []
    if not data.enabled:
        for room in list(rooms.values()):
            if room.game_id != game_id or room.status != "waiting":
                continue
            async with room.input_lock:
                if room.status != "waiting":
                    continue
                cleanup_failed = False
                try:
                    if room.escrowed:
                        await require_store().cancel_wagered_room(room.code)
                    else:
                        room.status = "cancelled"
                        await persist_room(room)
                except Exception:
                    cleanup_pending.append(room.code)
                    cleanup_failed = True
                    if not room.escrowed:
                        room.status = "waiting"
                    logging.exception("Could not close waiting room %s after saving game availability", room.code)
                else:
                    room.status = "cancelled"
            close_message = (f"{message}. Room access is blocked until the game is enabled again."
                             if cleanup_failed else f"{message}. Any locked waiting-room stake was refunded.")
            await broadcast(room, {"type": "room_closed", "code": room.code, "message": close_message})
            for socket in list(room.sockets):
                try:
                    await socket.close(code=1013, reason=message[:120])
                except Exception:
                    pass
            room.sockets.clear()
    return {"id": game_id, "enabled": data.enabled, "maintenance_message": message,
            "room_cleanup_pending": cleanup_pending}


@app.get("/api/owner/ads")
async def owner_ads(request: Request):
    is_owner(request)
    return await require_store().list_ads()


@app.post("/api/owner/ads")
async def owner_create_ad(data: AdInput, request: Request):
    owner = is_owner(request)
    image_url = validate_ad_image(data.image_url)
    return await require_store().create_ad(data.title.strip(), data.body.strip(), image_url, data.target_url.strip(), owner["id"], data.show_in_bot_welcome)


def validate_ad_image(raw_image: str) -> str:
    image_url = raw_image.strip()
    if image_url.startswith("data:"):
        try:
            header, payload = image_url.split(",", 1)
            if header not in {"data:image/png;base64", "data:image/jpeg;base64", "data:image/webp;base64", "data:image/gif;base64"}:
                raise ValueError
            if len(base64.b64decode(payload, validate=True)) > 3 * 1024 * 1024:
                raise HTTPException(status_code=413, detail="Ad images must be 3 MB or smaller.")
        except (ValueError, binascii.Error):
            raise HTTPException(status_code=400, detail="Choose a valid PNG, JPEG, WebP, or GIF image.")
    elif image_url:
        if urlsplit(image_url).scheme not in {"http", "https"}:
            raise HTTPException(status_code=400, detail="Ad image must be an uploaded image or an HTTP(S) link.")
    return image_url


@app.patch("/api/owner/ads/{ad_id}")
async def owner_update_ad(ad_id: int, data: AdInput, request: Request):
    is_owner(request)
    image_url = validate_ad_image(data.image_url)
    try:
        return await require_store().update_ad(ad_id, data.title.strip(), data.body.strip(), image_url, data.target_url.strip(), data.show_in_bot_welcome)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@app.put("/api/owner/ads/{ad_id}/bot-welcome")
async def owner_set_bot_welcome_ad(ad_id: int, data: AdBotWelcomeToggle, request: Request):
    is_owner(request)
    try:
        await require_store().set_ad_bot_welcome(ad_id, data.enabled)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    return {"id": ad_id, "show_in_bot_welcome": data.enabled}


@app.put("/api/owner/ads/{ad_id}")
async def owner_toggle_ad(ad_id: int, data: AdToggle, request: Request):
    is_owner(request)
    try:
        await require_store().set_ad_active(ad_id, data.active)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    return {"id": ad_id, "active": data.active}


@app.delete("/api/owner/ads/{ad_id}")
async def owner_delete_ad(ad_id: int, request: Request):
    is_owner(request)
    await require_store().delete_ad(ad_id)
    return {"deleted": ad_id}


@app.get("/api/owner/partners")
async def owner_partners(request: Request):
    is_owner(request)
    return await require_store().list_partners()


@app.post("/api/owner/partners")
async def owner_add_partner(data: PartnerInput, request: Request):
    owner = is_owner(request)
    if data.role not in {"payment_approver", "withdraw_approver"}:
        raise HTTPException(status_code=400, detail="Choose one permission: payment approver or withdrawal approver.")
    username = data.username.strip().lstrip("@")
    if not username:
        raise HTTPException(status_code=400, detail="Enter the partner's Telegram username.")
    phone = "".join(char for char in data.phone if char.isdigit() or char == "+")
    if len("".join(char for char in phone if char.isdigit())) < 6:
        raise HTTPException(status_code=400, detail="Enter a valid partner phone number.")
    store = require_store()
    try:
        member = await store.resolve_member_contact(username, phone)
        if OWNER_ID and member["telegram_id"] == OWNER_ID:
            raise HTTPException(status_code=400, detail="The owner account cannot be assigned as a partner.")
        return await store.set_partner(member["telegram_id"], member["name"], data.role, owner["id"], username, phone)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.delete("/api/owner/partners/{telegram_id}")
async def owner_delete_partner(telegram_id: str, request: Request):
    is_owner(request)
    await require_store().delete_partner(telegram_id)
    return {"deleted": telegram_id}


@app.get("/api/partner/me")
async def partner_profile(request: Request):
    user = actor(request)
    role = await require_store().partner_role(user["id"])
    if role not in {"payment_approver", "withdraw_approver"}:
        raise HTTPException(status_code=403, detail="This Telegram account is not an active partner.")
    return {"name": user["name"], "role": role, **await require_store().partner_payment_account(user["id"])}


@app.put("/api/partner/payment-settings")
async def partner_update_payment_settings(data: TelebirrInput, request: Request):
    user = actor(request)
    store = require_store()
    if await store.partner_role(user["id"]) not in {"payment_approver", "withdraw_approver"}:
        raise HTTPException(status_code=403, detail="Partner access required.")
    number = "".join(c for c in data.number if c.isdigit() or c == "+")
    if len(number) < 6 or number.count("+") > 1 or ("+" in number and not number.startswith("+")):
        raise HTTPException(status_code=400, detail="Enter a valid TeleBirr number.")
    return await store.set_partner_payment_account(user["id"], data.name.strip(), number)


@app.get("/api/partner/requests")
async def partner_requests(request: Request):
    user = actor(request)
    role = await require_store().partner_role(user["id"])
    kind = "deposit" if role == "payment_approver" else "withdraw" if role == "withdraw_approver" else None
    if not kind:
        raise HTTPException(status_code=403, detail="This Telegram account is not an active partner.")
    return await require_store().payment_requests(kind=kind, pending_only=True, limit=300, partner_id=user["id"])


@app.post("/api/partner/requests/{request_id}/decision")
async def partner_decide_request(request_id: int, data: PaymentDecision, request: Request):
    kind = await require_store().payment_kind(request_id)
    if not kind:
        raise HTTPException(status_code=404, detail="Request not found.")
    user = await require_payment_role(request, kind)
    if not (OWNER_ID and user["id"] == OWNER_ID) and await require_store().payment_partner(request_id) != user["id"]:
        raise HTTPException(status_code=403, detail="This request belongs to another payment account.")
    try:
        return await require_store().decide_payment(request_id, data.approve, user["id"])
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc))

@app.get("/api/owner/rooms")
def owner_rooms(request: Request):
    is_owner(request)
    return [room_view(r) for r in sorted(rooms.values(), key=lambda x: x.created_at, reverse=True)]

@app.post("/api/owner/rooms/{code}/close")
async def owner_close_room(code: str, request: Request):
    is_owner(request)
    room = rooms.get(code.upper())
    if not room:
        raise HTTPException(status_code=404, detail="Room not found.")
    if room.status != "waiting":
        raise HTTPException(status_code=409, detail="Only a waiting room can be closed. Started matches keep their wallet stakes until the server records a result.")
    try:
        if room.escrowed:
            await require_store().cancel_wagered_room(room.code)
        else:
            room.status = "cancelled"
            await persist_room(room)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    room.status = "cancelled"
    await broadcast(room, {"type": "room_closed", "code": room.code})
    return {"closed": room.code}

@app.get("/")
def home():
    return FileResponse(WEB_DIR / "index-loading-redesign.html")

@app.get("/lobby/{game_id}")
async def lobby(game_id: str):
    if game_id not in GAME_CONFIG:
        raise HTTPException(status_code=404, detail="Unknown game.")
    await ensure_game_enabled(game_id)
    if game_id not in MONEY_READY:
        return HTMLResponse(game_page_html(game_id))
    if game_id == "zone":
        page = (WEB_DIR / "zone-lobby.html").read_text(encoding="utf-8")
    elif game_id == "chess":
        page = (WEB_DIR / "chess-lobby.html").read_text(encoding="utf-8")
    elif game_id == "flick":
        page = (WEB_DIR / "flick-lobby.html").read_text(encoding="utf-8")
    elif game_id == "xo":
        page = (WEB_DIR / "xo-lobby.html").read_text(encoding="utf-8")
    else:
        page = (WEB_DIR / "wallet-lobby.html").read_text(encoding="utf-8")
    return HTMLResponse(page.replace("</head>", '<script src="/static/partner-guard.js"></script></head>', 1))

@app.get("/owner")
def owner_page():
    return FileResponse(WEB_DIR / "owner.html")


@app.get("/owner/{section}")
def owner_section_page(section: str):
    if section not in {"overview", "members", "payments", "partners", "ads", "games", "telebirr", "history"}:
        raise HTTPException(status_code=404, detail="Owner page not found.")
    return FileResponse(WEB_DIR / "owner.html")


@app.get("/partner")
def partner_page():
    return FileResponse(WEB_DIR / "partner.html")

def game_page_html(game_id: str) -> str:
    page = (WEB_DIR / GAME_FILES[game_id]).read_text(encoding="utf-8")
    wallet_ui = '<script src="/static/wallet-display.js" data-game="' + game_id + '" data-ready="' + ("true" if game_id in MONEY_READY else "false") + '"></script>'
    watcher = '''<script>(function(){const gameId=__GAME__;async function check(){try{const r=await fetch('/api/games',{cache:'no-store'});const all=await r.json();const game=all.find(x=>x.id===gameId);let cover=document.getElementById('ab-prize-maintenance');if(game&&!game.enabled){if(!cover){cover=document.createElement('div');cover.id='ab-prize-maintenance';cover.style.cssText='position:fixed;inset:0;z-index:2147483647;display:grid;place-content:center;text-align:center;padding:24px;background:rgba(5,10,18,.96);color:#f5f7fb;font:600 16px system-ui';const title=document.createElement('strong');title.textContent='In maintenance';title.style.cssText='display:block;color:#ffd477;font-size:28px;margin-bottom:8px';const note=document.createElement('span');note.id='ab-prize-maintenance-message';cover.append(title,note);(document.body||document.documentElement).appendChild(cover)}const note=document.getElementById('ab-prize-maintenance-message');if(note)note.textContent=game.maintenance_message||'This game is temporarily unavailable.'}else if(cover)cover.remove()}catch{}}check();setInterval(check,2500)})();</script>'''.replace("__GAME__", json.dumps(game_id))
    owner_guard = '''<script src="/static/partner-guard.js"></script><script>(function(){const tg=window.Telegram?.WebApp;if(tg){tg.ready();tg.expand();try{if(typeof tg.disableVerticalSwipes==='function')tg.disableVerticalSwipes()}catch{}}if(!tg?.initData)return;fetch('/api/me',{headers:{'X-Telegram-InitData':tg.initData},cache:'no-store'}).then(r=>r.ok?r.json():null).then(user=>{if(user?.role==='owner')location.replace('/owner')}).catch(()=>{})})();</script>'''
    if "telegram.org/js/telegram-web-app.js" not in page.lower():
        page = page.replace("<head>", '<head><script src="https://telegram.org/js/telegram-web-app.js"></script>', 1)
    if "</head>" in page.lower():
        import re
        page = re.sub(r"</head>", lambda _: owner_guard + watcher + wallet_ui + "</head>", page, count=1, flags=re.IGNORECASE)
    else:
        page = owner_guard + watcher + page
    return page

@app.get("/game/{game_id}")
async def direct_game(game_id: str):
    if game_id not in GAME_FILES:
        raise HTTPException(status_code=404, detail="Unknown game.")
    await ensure_game_enabled(game_id)
    return RedirectResponse(f"/lobby/{game_id}", status_code=302)

@app.get("/play/{game_id}")
async def play_game(game_id: str, room: str, token: str):
    if game_id not in GAME_FILES:
        raise HTTPException(status_code=404, detail="Unknown game.")
    current = rooms.get(room.upper())
    if not current or current.game_id != game_id or current.status not in {"started", "finished"} or not any(p.token == token for p in current.players):
        return RedirectResponse(f"/game/{game_id}")
    if OWNER_ID and any(p.token == token and p.player_id == OWNER_ID for p in current.players):
        return RedirectResponse("/owner")
    await ensure_game_enabled(game_id)
    from urllib.parse import urlencode
    player = next(p for p in current.players if p.token == token)
    if room_store and await room_store.partner_role(player.player_id):
        return RedirectResponse("/partner")
    query = urlencode({"room": current.code, "token": token, "pid": player.player_id})
    return RedirectResponse(f"/game-session/{game_id}?{query}", status_code=302)

@app.get("/game-session/{game_id}")
async def game_session(game_id: str, room: str, token: str):
    current = rooms.get(room.upper())
    if not current or current.game_id != game_id or current.status not in {"started", "finished"} or not any(p.token == token for p in current.players):
        return RedirectResponse(f"/lobby/{game_id}")
    await ensure_game_enabled(game_id)
    return HTMLResponse(game_page_html(game_id))

@app.get("/{filename:path}")
def static_file(filename: str):
    game_id = next((key for key, game_file in GAME_FILES.items() if filename == game_file), None)
    if game_id:
        return RedirectResponse(f"/game/{game_id}")
    target = (WEB_DIR / filename).resolve()
    if WEB_DIR.resolve() not in target.parents or not target.is_file():
        raise HTTPException(status_code=404, detail="Page not found.")
    return FileResponse(target)
