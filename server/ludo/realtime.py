"""In-process WebSocket fan-out for the single-worker AB Prize deployment."""

from __future__ import annotations

import json
import threading


class Client:
    def __init__(self, socket):
        self.socket = socket
        self.send_lock = threading.Lock()

    def send(self, payload: dict) -> bool:
        try:
            with self.send_lock:
                self.socket.send(json.dumps(payload, separators=(",", ":")))
            return True
        except Exception:
            return False


class ConnectionHub:
    """Tracks live clients; durable game state remains in PostgreSQL/SQLite."""

    def __init__(self):
        self._lock = threading.RLock()
        self._rooms: dict[str, set[Client]] = {}

    def join(self, room: str, client: Client) -> None:
        with self._lock:
            self._rooms.setdefault(room, set()).add(client)

    def leave(self, room: str, client: Client) -> None:
        with self._lock:
            members = self._rooms.get(room)
            if members is not None:
                members.discard(client)
                if not members:
                    self._rooms.pop(room, None)

    def broadcast(self, room: str, payload: dict) -> None:
        with self._lock:
            members = tuple(self._rooms.get(room, ()))
        stale = [client for client in members if not client.send(payload)]
        for client in stale:
            self.leave(room, client)


hub = ConnectionHub()
