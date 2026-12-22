from __future__ import annotations

import json
import secrets
import random
import logging
import math
from datetime import timedelta
from pathlib import Path
from typing import Any
from decimal import Decimal

from psycopg_pool import AsyncConnectionPool


APP_DIR = Path(__file__).resolve().parent


def _decode_json(value: Any, fallback: Any) -> Any:
    if value is None:
        return fallback
    if isinstance(value, (dict, list)):
        return value
    return json.loads(value)


class RoomStore:
    """PostgreSQL persistence for game rooms, member wallets, and admin data."""

    def __init__(self, database_url: str) -> None:
        self.pool = AsyncConnectionPool(
            conninfo=database_url,
            min_size=1,
            max_size=6,
            open=False,
            check=AsyncConnectionPool.check_connection,
            kwargs={"autocommit": True},
        )

    async def connect(self) -> None:
        await self.pool.open()
        await self.pool.wait(timeout=20)
        for path in sorted((APP_DIR / "migrations").glob("*.sql")):
            migration = path.read_text(encoding="utf-8")
            async with self.pool.connection() as connection:
                await connection.execute(migration)

    async def close(self) -> None:
        await self.pool.close()

    async def healthcheck(self) -> bool:
        try:
            async with self.pool.connection() as connection:
                row = await (await connection.execute("SELECT 1")).fetchone()
            return bool(row and row[0] == 1)
        except Exception:
            return False

    async def load_rooms(self) -> list[dict[str, Any]]:
        query = """
            SELECT code, game_id, host_id, mode, stake, option, is_private,
                   max_players, EXTRACT(EPOCH FROM created_at), status, players, state, escrowed
            FROM game_rooms
            WHERE status IN ('waiting', 'started')
            ORDER BY created_at
        """
        async with self.pool.connection() as connection:
            cursor = await connection.execute(query)
            rows = await cursor.fetchall()

        return [
            {
                "code": row[0],
                "game_id": row[1],
                "host_id": row[2],
                "mode": row[3],
                "stake": row[4],
                "option": row[5],
                "private": row[6],
                "max_players": row[7],
                "created_at": float(row[8]),
                "status": row[9],
                "players": _decode_json(row[10], []),
                "state": _decode_json(row[11], None),
                "escrowed": row[12],
            }
            for row in rows
        ]

    async def save_room(self, room: dict[str, Any]) -> None:
        query = """
            INSERT INTO game_rooms (
                code, game_id, host_id, mode, stake, option, is_private,
                max_players, created_at, status, players, state, escrowed
            ) VALUES (
                %s, %s, %s, %s, %s, %s, %s, %s, to_timestamp(%s), %s,
                %s::jsonb, %s::jsonb, %s
            )
            ON CONFLICT (code) DO UPDATE SET
                game_id = EXCLUDED.game_id,
                host_id = EXCLUDED.host_id,
                mode = EXCLUDED.mode,
                stake = EXCLUDED.stake,
                option = EXCLUDED.option,
                is_private = EXCLUDED.is_private,
                max_players = EXCLUDED.max_players,
                created_at = EXCLUDED.created_at,
                status = EXCLUDED.status,
                players = EXCLUDED.players,
                state = EXCLUDED.state,
                escrowed = EXCLUDED.escrowed
        """
        async with self.pool.connection() as connection:
            await connection.execute(
                query,
                (
                    room["code"],
                    room["game_id"],
                    room["host_id"],
                    room["mode"],
                    room["stake"],
                    room["option"],
                    room["private"],
                    room["max_players"],
                    room["created_at"],
                    room["status"],
                    json.dumps(room["players"]),
                    json.dumps(room["state"]) if room["state"] is not None else None,
                    bool(room.get("escrowed", False)),
                ),
            )

    async def create_wagered_room(self, room: dict[str, Any], stake: Decimal) -> None:
        """Create a room and lock its host's wallet stake in one transaction."""
        async with self.pool.connection() as connection:
            async with connection.transaction():
                debited = await (await connection.execute(
                    """UPDATE members SET balance=balance-%s, locked=locked+%s
                       WHERE telegram_id=%s AND balance >= %s RETURNING telegram_id""",
                    (stake, stake, room["host_id"], stake),
                )).fetchone()
                if not debited:
                    exists = await (await connection.execute(
                        "SELECT 1 FROM members WHERE telegram_id=%s", (room["host_id"],)
                    )).fetchone()
                    raise ValueError("Not have enough money." if exists else "Wallet member was not found.")
                await connection.execute(
                    """INSERT INTO game_rooms (
                           code, game_id, host_id, mode, stake, option, is_private,
                           max_players, created_at, status, players, state, escrowed
                       ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,to_timestamp(%s),%s,%s::jsonb,%s::jsonb,true)""",
                    (room["code"], room["game_id"], room["host_id"], room["mode"], room["stake"],
                     room["option"], room["private"], room["max_players"], room["created_at"],
                     room["status"], json.dumps(room["players"]),
                     json.dumps(room["state"]) if room["state"] is not None else None),
                )
                await connection.execute(
                    """INSERT INTO wallet_ledger (telegram_id, entry_type, amount, fee_amount, note)
                       VALUES (%s,'game_stake_lock',%s,0,%s)""",
                    (room["host_id"], -stake, f"Locked stake for room {room['code']}"),
                )

    async def join_wagered_room(self, code: str, telegram_id: str, player: dict[str, Any], stake: Decimal) -> None:
        """Atomically lock a joiner's stake and add their seat to a waiting room."""
        async with self.pool.connection() as connection:
            async with connection.transaction():
                room = await (await connection.execute(
                    "SELECT status, stake, escrowed, players, max_players FROM game_rooms WHERE code=%s FOR UPDATE",
                    (code,),
                )).fetchone()
                if not room or room[0] != "waiting" or not room[2] or Decimal(str(room[1])) != stake:
                    raise ValueError("This paid room is no longer available.")
                players = _decode_json(room[3], [])
                if any(p.get("player_id") == telegram_id for p in players):
                    return
                if len(players) >= room[4]:
                    raise ValueError("This room is full.")
                debited = await (await connection.execute(
                    """UPDATE members SET balance=balance-%s, locked=locked+%s
                       WHERE telegram_id=%s AND balance >= %s RETURNING telegram_id""",
                    (stake, stake, telegram_id, stake),
                )).fetchone()
                if not debited:
                    exists = await (await connection.execute(
                        "SELECT 1 FROM members WHERE telegram_id=%s", (telegram_id,)
                    )).fetchone()
                    raise ValueError("Not have enough money." if exists else "Wallet member was not found.")
                await connection.execute(
                    "UPDATE game_rooms SET players=players || %s::jsonb WHERE code=%s",
                    (json.dumps([player]), code),
                )
                await connection.execute(
                    """INSERT INTO wallet_ledger (telegram_id, entry_type, amount, fee_amount, note)
                       VALUES (%s,'game_stake_lock',%s,0,%s)""",
                    (telegram_id, -stake, f"Locked stake for room {code}"),
                )

    async def cancel_wagered_room(self, code: str) -> None:
        """Cancel a waiting wager room and refund every locked stake exactly once."""
        async with self.pool.connection() as connection:
            async with connection.transaction():
                row = await (await connection.execute(
                    "SELECT status, stake, escrowed, players FROM game_rooms WHERE code=%s FOR UPDATE", (code,)
                )).fetchone()
                if not row:
                    raise ValueError("Room not found.")
                if row[0] == "cancelled":
                    return
                if row[0] != "waiting":
                    raise ValueError("Only a waiting room can be cancelled and refunded.")
                stake = Decimal(str(row[1])) if row[2] else Decimal("0")
                players = _decode_json(row[3], [])
                for player in players:
                    user_id = player["player_id"]
                    if stake:
                        released = await (await connection.execute(
                            """UPDATE members SET balance=balance+%s, locked=locked-%s
                               WHERE telegram_id=%s AND locked >= %s RETURNING telegram_id""",
                            (stake, stake, user_id, stake),
                        )).fetchone()
                        if not released:
                            raise ValueError("Could not safely release a room stake.")
                        await connection.execute(
                            """INSERT INTO wallet_ledger (telegram_id, entry_type, amount, fee_amount, note)
                               VALUES (%s,'game_stake_refund',%s,0,%s)""",
                            (user_id, stake, f"Room {code} cancelled; stake refunded"),
                        )
                await connection.execute("UPDATE game_rooms SET status='cancelled' WHERE code=%s", (code,))

    async def leave_wagered_room(self, code: str, telegram_id: str) -> None:
        """Release one player's locked stake when they leave a waiting room."""
        async with self.pool.connection() as connection:
            async with connection.transaction():
                row = await (await connection.execute(
                    "SELECT status, stake, escrowed, players FROM game_rooms WHERE code=%s FOR UPDATE", (code,)
                )).fetchone()
                if not row or row[0] != "waiting" or not row[2]:
                    raise ValueError("This paid room can no longer be left and refunded.")
                players = _decode_json(row[3], [])
                if not any(p.get("player_id") == telegram_id for p in players):
                    raise ValueError("You are not seated in this room.")
                stake = Decimal(str(row[1]))
                released = await (await connection.execute(
                    """UPDATE members SET balance=balance+%s, locked=locked-%s
                       WHERE telegram_id=%s AND locked >= %s RETURNING telegram_id""",
                    (stake, stake, telegram_id, stake),
                )).fetchone()
                if not released:
                    raise ValueError("Could not safely release your room stake.")
                await connection.execute(
                    """INSERT INTO wallet_ledger (telegram_id, entry_type, amount, fee_amount, note)
                       VALUES (%s,'game_stake_refund',%s,0,%s)""",
                    (telegram_id, stake, f"Left waiting room {code}; stake refunded"),
                )
                players = [p for p in players if p.get("player_id") != telegram_id]
                await connection.execute(
                    "UPDATE game_rooms SET players=%s::jsonb WHERE code=%s",
                    (json.dumps(players), code),
                )

    async def settle_wagered_room(
        self, code: str, winner_id: str | None, game_state: dict[str, Any], fee_rate: Decimal
    ) -> dict[str, Any]:
        """Settle a started room, crediting the net prize and storing its final state atomically."""
        async with self.pool.connection() as connection:
            async with connection.transaction():
                existing = await (await connection.execute(
                    "SELECT winner_id, pot, fee, payout, result FROM game_settlements WHERE room_code=%s FOR UPDATE",
                    (code,),
                )).fetchone()
                if existing:
                    return {"winner_id": existing[0], "pot": float(existing[1]), "fee": float(existing[2]),
                            "payout": float(existing[3]), "result": existing[4]}
                room = await (await connection.execute(
                    "SELECT game_id, status, stake, escrowed, players FROM game_rooms WHERE code=%s FOR UPDATE", (code,)
                )).fetchone()
                if not room or room[1] != "started" or not room[3]:
                    raise ValueError("This wager room cannot be settled.")
                players = _decode_json(room[4], [])
                if len(players) != 2 or (winner_id is not None and winner_id not in {p["player_id"] for p in players}):
                    raise ValueError("Invalid match result.")
                stake = Decimal(str(room[2]))
                pot = stake * len(players)
                fee = (pot * fee_rate).quantize(Decimal("0.01")) if winner_id else Decimal("0.00")
                payout = pot - fee if winner_id else Decimal("0.00")
                for player in players:
                    user_id = player["player_id"]
                    credit = payout if user_id == winner_id else (stake if winner_id is None else Decimal("0.00"))
                    released = await (await connection.execute(
                        """UPDATE members SET balance=balance+%s, locked=locked-%s
                           WHERE telegram_id=%s AND locked >= %s RETURNING telegram_id""",
                        (credit, stake, user_id, stake),
                    )).fetchone()
                    if not released:
                        raise ValueError("Could not safely settle a player stake.")
                    await connection.execute(
                        """INSERT INTO wallet_ledger (telegram_id, entry_type, amount, fee_amount, note)
                           VALUES (%s,%s,%s,%s,%s)""",
                        (user_id, "game_refund" if winner_id is None else ("game_win" if user_id == winner_id else "game_loss"),
                         credit, fee if user_id == winner_id else Decimal("0.00"),
                         f"Room {code} draw refund" if winner_id is None else f"Room {code} result"),
                    )
                result = "draw" if winner_id is None else "win"
                await connection.execute(
                    """INSERT INTO game_settlements (room_code, game_id, winner_id, pot, fee, payout, result)
                       VALUES (%s,%s,%s,%s,%s,%s,%s)""",
                    (code, room[0], winner_id, pot, fee, payout, result),
                )
                await connection.execute(
                    "UPDATE game_rooms SET status='finished', state=%s::jsonb WHERE code=%s",
                    (json.dumps(game_state), code),
                )
        return {"winner_id": winner_id, "pot": float(pot), "fee": float(fee), "payout": float(payout), "result": result}

    async def delete_room(self, code: str) -> None:
        async with self.pool.connection() as connection:
            await connection.execute("DELETE FROM game_rooms WHERE code = %s", (code,))

    @staticmethod
    def _money(value: Any) -> float:
        return float(value or 0)

    @staticmethod
    def _member(row: Any) -> dict[str, Any]:
        return {
            "telegram_id": row[0], "member_no": row[1], "name": row[2],
            "username": row[3], "balance": float(row[4]), "locked": float(row[5]),
            "created_at": row[6].timestamp() if hasattr(row[6], "timestamp") else row[6],
            "phone": row[7] if len(row) > 7 else "",
        }

    async def ensure_member(self, telegram_id: str, name: str, username: str = "") -> dict[str, Any]:
        async with self.pool.connection() as connection:
            for _ in range(8):
                member_no = f"{secrets.randbelow(90_000_000) + 10_000_000}"
                try:
                    async with connection.transaction():
                        await connection.execute(
                            """INSERT INTO members (telegram_id, member_no, display_name, username)
                               VALUES (%s, %s, %s, %s) ON CONFLICT (telegram_id) DO UPDATE
                               SET display_name = EXCLUDED.display_name,
                                   username = NULLIF(EXCLUDED.username, '')""",
                            (telegram_id, member_no, name[:80], username[:80]),
                        )
                        row = await (await connection.execute(
                            """SELECT telegram_id, member_no, display_name, username, balance, locked, created_at, phone
                               FROM members WHERE telegram_id = %s""", (telegram_id,)
                        )).fetchone()
                    return self._member(row)
                except Exception as exc:
                    if getattr(exc, "sqlstate", None) != "23505":
                        raise
            raise RuntimeError("Could not assign a unique member number.")

    async def add_member(self, telegram_id: str, name: str, username: str = "") -> dict[str, Any]:
        async with self.pool.connection() as connection:
            member_no = f"{secrets.randbelow(90_000_000) + 10_000_000}"
            await connection.execute(
                """INSERT INTO members (telegram_id, member_no, display_name, username)
                   VALUES (%s, %s, %s, %s)
                   ON CONFLICT (telegram_id) DO UPDATE SET display_name = EXCLUDED.display_name,
                     username = NULLIF(EXCLUDED.username, '')""",
                (telegram_id, member_no, name[:80], username[:80]),
            )
            row = await (await connection.execute(
                """SELECT telegram_id, member_no, display_name, username, balance, locked, created_at, phone
                   FROM members WHERE telegram_id = %s""", (telegram_id,)
            )).fetchone()
            return self._member(row)

    async def member(self, telegram_id: str) -> dict[str, Any] | None:
        async with self.pool.connection() as connection:
            row = await (await connection.execute(
                """SELECT telegram_id, member_no, display_name, username, balance, locked, created_at, phone
                   FROM members WHERE telegram_id = %s""", (telegram_id,)
            )).fetchone()
        return self._member(row) if row else None

    async def list_members(self, search: str = "", limit: int = 250, offset: int = 0) -> list[dict[str, Any]]:
        query = """SELECT telegram_id, member_no, display_name, username, balance, locked, created_at, phone
                   FROM members WHERE (%s = '' OR telegram_id ILIKE %s OR member_no ILIKE %s
                     OR display_name ILIKE %s OR COALESCE(username,'') ILIKE %s OR COALESCE(phone,'') ILIKE %s)
                   ORDER BY created_at DESC LIMIT %s OFFSET %s"""
        like = f"%{search[:80]}%"
        async with self.pool.connection() as connection:
            rows = await (await connection.execute(query, (search, like, like, like, like, like, limit, max(0, offset)))).fetchall()
        return [self._member(row) for row in rows]

    async def resolve_member_contact(self, username: str, phone: str) -> dict[str, Any]:
        username = username.strip().lstrip("@").lower()
        phone = phone.strip()
        digits = "".join(char for char in phone if char.isdigit())
        if len(digits) < 6:
            raise ValueError("Enter a valid partner phone number.")
        async with self.pool.connection() as connection:
            async with connection.transaction():
                rows = await (await connection.execute(
                    """SELECT telegram_id, member_no, display_name, username, balance, locked, created_at, phone
                       FROM members WHERE lower(COALESCE(username, ''))=%s LIMIT 2 FOR UPDATE""",
                    (username,),
                )).fetchall()
                if not rows:
                    raise ValueError("No registered member has that Telegram username.")
                if len(rows) != 1:
                    raise ValueError("That username matches multiple members. Use a unique Telegram username.")
                member = self._member(rows[0])
                known_digits = "".join(char for char in (member["phone"] or "") if char.isdigit())
                if known_digits and known_digits != digits:
                    raise ValueError("The phone number does not match this member profile.")
                await connection.execute(
                    "UPDATE members SET phone=%s WHERE telegram_id=%s AND COALESCE(phone,'')=''",
                    (phone[:24], member["telegram_id"]),
                )
                member["phone"] = member["phone"] or phone[:24]
        return member

    async def adjust_balance(self, telegram_id: str, amount: Decimal, reason: str, actor_id: str) -> dict[str, Any]:
        async with self.pool.connection() as connection:
            async with connection.transaction():
                row = await (await connection.execute(
                    "UPDATE members SET balance = balance + %s WHERE telegram_id = %s AND balance + %s >= 0 RETURNING balance",
                    (amount, telegram_id, amount),
                )).fetchone()
                if not row:
                    exists = await (await connection.execute("SELECT 1 FROM members WHERE telegram_id=%s", (telegram_id,))).fetchone()
                    raise ValueError("Balance cannot go below zero." if exists else "Member not found.")
                await connection.execute(
                    "INSERT INTO wallet_ledger (telegram_id, entry_type, amount, fee_amount, note, actor_id) VALUES (%s,'owner_adjustment',%s,0,%s,%s)",
                    (telegram_id, amount, reason[:240], actor_id),
                )
        return await self.member(telegram_id)

    async def set_partner(self, telegram_id: str, name: str, role: str, actor_id: str, username: str = "", phone: str = "") -> dict[str, Any]:
        async with self.pool.connection() as connection:
            await connection.execute(
                """INSERT INTO owner_partners (telegram_id, display_name, role, created_by, username, phone)
                   VALUES (%s, %s, %s, %s, %s, %s) ON CONFLICT (telegram_id) DO UPDATE
                   SET display_name = EXCLUDED.display_name, role = EXCLUDED.role,
                       username = EXCLUDED.username, phone = EXCLUDED.phone""",
                (telegram_id, name[:80], role, actor_id, username[:80], phone[:24]),
            )
        return {"telegram_id": telegram_id, "name": name[:80], "username": username[:80], "phone": phone[:24], "role": role}

    async def list_partners(self) -> list[dict[str, Any]]:
        async with self.pool.connection() as connection:
            rows = await (await connection.execute(
                "SELECT telegram_id, display_name, role, created_at, username, phone FROM owner_partners ORDER BY created_at DESC"
            )).fetchall()
        return [{"telegram_id": r[0], "name": r[1], "role": r[2], "created_at": r[3].timestamp(), "username": r[4], "phone": r[5]} for r in rows]

    async def partner_role(self, telegram_id: str) -> str | None:
        async with self.pool.connection() as connection:
            row = await (await connection.execute("SELECT role FROM owner_partners WHERE telegram_id=%s", (telegram_id,))).fetchone()
        return row[0] if row else None

    async def bot_language(self, telegram_id: str) -> str:
        async with self.pool.connection() as connection:
            row = await (await connection.execute(
                "SELECT language FROM telegram_bot_preferences WHERE telegram_id=%s", (telegram_id,)
            )).fetchone()
        return row[0] if row else "en"

    async def set_bot_language(self, telegram_id: str, language: str) -> None:
        language = "am" if language == "am" else "en"
        async with self.pool.connection() as connection:
            await connection.execute(
                """INSERT INTO telegram_bot_preferences (telegram_id, language) VALUES (%s,%s)
                   ON CONFLICT (telegram_id) DO UPDATE SET language=EXCLUDED.language, updated_at=now()""",
                (telegram_id, language),
            )

    async def delete_partner(self, telegram_id: str) -> None:
        async with self.pool.connection() as connection:
            await connection.execute("DELETE FROM owner_partners WHERE telegram_id=%s", (telegram_id,))

    async def game_controls(self) -> dict[str, dict[str, Any]]:
        async with self.pool.connection() as connection:
            settings = await (await connection.execute(
                "SELECT setting_key, setting_value FROM app_settings WHERE setting_key LIKE 'game_control:%'"
            )).fetchall()
            controls: dict[str, dict[str, Any]] = {}
            for setting_key, setting_value in settings:
                try:
                    control = json.loads(setting_value)
                    game_id = setting_key.removeprefix("game_control:")
                    if game_id and isinstance(control, dict):
                        controls[game_id] = {
                            "enabled": bool(control.get("enabled", True)),
                            "maintenance_message": str(control.get("maintenance_message") or "In maintenance"),
                        }
                except (TypeError, ValueError):
                    continue

            # Read legacy rows so existing availability choices survive the move to app_settings.
            try:
                key_column = await self._game_control_key_column(connection)
                rows = await (await connection.execute(
                    f"SELECT {key_column}, enabled, maintenance_message FROM game_controls"
                )).fetchall()
            except Exception:
                logging.exception("Could not read legacy game controls; using saved app settings")
                rows = []
        for game_id, enabled, message in rows:
            controls.setdefault(game_id, {"enabled": enabled, "maintenance_message": message})
        return controls

    async def _game_control_key_column(self, connection: Any) -> str:
        rows = await (await connection.execute(
            """SELECT column_name FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'game_controls'
                 AND column_name IN ('game_id', 'game_key')
               ORDER BY CASE column_name WHEN 'game_id' THEN 0 ELSE 1 END"""
        )).fetchall()
        for row in rows:
            if row[0] in {"game_id", "game_key"}:
                return row[0]
        raise RuntimeError("game_controls has neither a game_id nor game_key column")

    async def set_game_control(self, game_id: str, enabled: bool, message: str) -> None:
        async with self.pool.connection() as connection:
            value = json.dumps({"enabled": enabled, "maintenance_message": message[:240]})
            await connection.execute(
                """INSERT INTO app_settings (setting_key, setting_value) VALUES (%s,%s)
                   ON CONFLICT (setting_key) DO UPDATE
                   SET setting_value=EXCLUDED.setting_value, updated_at=now()""",
                ("game_control:" + game_id, value),
            )

    async def payment_settings(self) -> dict[str, str]:
        async with self.pool.connection() as connection:
            row = await (await connection.execute(
                "SELECT telebirr_name, telebirr_number FROM owner_payment_accounts ORDER BY id LIMIT 1"
            )).fetchone()
        return {"telebirr_name": row[0], "telebirr_number": row[1]} if row else {"telebirr_name": "", "telebirr_number": ""}

    async def set_payment_settings(self, name: str, number: str) -> dict[str, Any]:
        async with self.pool.connection() as connection:
            row = await (await connection.execute(
                """INSERT INTO owner_payment_accounts (telebirr_name, telebirr_number)
                   VALUES (%s,%s) ON CONFLICT (telebirr_number) DO NOTHING
                   RETURNING id, telebirr_name, telebirr_number, enabled""",
                (name.strip()[:80], number[:24]),
            )).fetchone()
        if not row:
            raise ValueError("This TeleBirr number is already in the saved account list.")
        return {"id": row[0], "telebirr_name": row[1], "telebirr_number": row[2], "enabled": row[3]}

    async def set_owner_payment_account_enabled(self, account_id: int, enabled: bool) -> None:
        async with self.pool.connection() as connection:
            result = await connection.execute(
                "UPDATE owner_payment_accounts SET enabled=%s WHERE id=%s", (enabled, account_id)
            )
            if result.rowcount == 0:
                raise ValueError("Saved TeleBirr account not found.")

    async def delete_payment_account(self, account_id: int) -> None:
        async with self.pool.connection() as connection:
            row = await (await connection.execute(
                "DELETE FROM owner_payment_accounts WHERE id=%s RETURNING id", (account_id,)
            )).fetchone()
        if not row:
            raise ValueError("Saved TeleBirr account not found.")

    async def partner_payment_account(self, telegram_id: str) -> dict[str, Any]:
        async with self.pool.connection() as connection:
            row = await (await connection.execute(
                "SELECT telebirr_name, telebirr_number, account_enabled FROM owner_partners WHERE telegram_id=%s", (telegram_id,)
            )).fetchone()
        return {"telebirr_name": row[0], "telebirr_number": row[1], "enabled": row[2]} if row else {}

    async def set_partner_payment_account(self, telegram_id: str, name: str, number: str) -> dict[str, Any]:
        async with self.pool.connection() as connection:
            row = await (await connection.execute(
                """UPDATE owner_partners SET telebirr_name=%s, telebirr_number=%s
                   WHERE telegram_id=%s RETURNING telegram_id, account_enabled""", (name, number, telegram_id)
            )).fetchone()
        if not row:
            raise ValueError("Partner account not found.")
        return {"telebirr_name": name, "telebirr_number": number, "enabled": row[1]}

    async def set_partner_payment_account_enabled(self, telegram_id: str, enabled: bool) -> None:
        async with self.pool.connection() as connection:
            result = await connection.execute(
                """UPDATE owner_partners SET account_enabled=%s
                   WHERE telegram_id=%s AND telebirr_name<>'' AND telebirr_number<>''""",
                (enabled, telegram_id),
            )
            if result.rowcount == 0:
                raise ValueError("Saved partner TeleBirr account not found.")

    async def deposit_destination(self, role: str = "payment_approver") -> dict[str, str]:
        accounts = await self.payment_accounts(role)
        return random.SystemRandom().choice(accounts) if accounts else {"partner_id": "", "destination_id": "", "telebirr_name": "", "telebirr_number": ""}

    async def payment_accounts(self, role: str | None = "payment_approver") -> list[dict[str, Any]]:
        accounts = []
        async with self.pool.connection() as connection:
            if role in {None, "payment_approver"}:
                owner_rows = await (await connection.execute(
                    """SELECT id, telebirr_name, telebirr_number, enabled FROM owner_payment_accounts
                       WHERE (%s::text IS NULL OR enabled=true) ORDER BY id""", (role,)
                )).fetchall()
            else:
                owner_rows = []
            rows = await (await connection.execute(
                """SELECT telegram_id, display_name, telebirr_name, telebirr_number, role, account_enabled FROM owner_partners
                   WHERE (%s::text IS NULL OR role=%s) AND telebirr_name<>'' AND telebirr_number<>''
                     AND (%s::text IS NULL OR account_enabled=true)
                   ORDER BY display_name, telegram_id""", (role, role, role)
            )).fetchall()
        accounts.extend({"id": r[0], "partner_id": "", "destination_id": f"owner:{r[0]}", "source": "Owner",
                         "telebirr_name": r[1], "telebirr_number": r[2], "enabled": r[3]} for r in owner_rows)
        accounts.extend({"partner_id": r[0], "destination_id": "partner:" + r[0], "source": r[1],
                         "telebirr_name": r[2], "telebirr_number": r[3], "role": r[4], "enabled": r[5]} for r in rows)
        return accounts

    async def skyline_crash_edge(self) -> Decimal:
        async with self.pool.connection() as connection:
            row = await (await connection.execute(
                "SELECT setting_value FROM app_settings WHERE setting_key='skyline_crash_edge'"
            )).fetchone()
        try:
            edge = Decimal(row[0]) if row else Decimal("0.03")
        except Exception:
            edge = Decimal("0.03")
        return min(Decimal("0.20"), max(Decimal("0"), edge))

    async def set_skyline_crash_edge(self, edge: Decimal) -> Decimal:
        edge = edge.quantize(Decimal("0.001"))
        async with self.pool.connection() as connection:
            await connection.execute(
                """INSERT INTO app_settings (setting_key, setting_value) VALUES ('skyline_crash_edge',%s)
                   ON CONFLICT (setting_key) DO UPDATE SET setting_value=EXCLUDED.setting_value, updated_at=now()""",
                (str(edge),),
            )
        return edge

    @staticmethod
    def _skyline_crash_point(edge: Decimal) -> Decimal:
        random_value = secrets.randbits(52) / 2**52
        point = math.floor(100 * (1 - float(edge)) / (1 - random_value)) / 100
        return Decimal(str(min(1000, max(1, point)))).quantize(Decimal("0.01"))

    async def skyline_crash_live_state(self, edge: Decimal) -> dict[str, Any]:
        """Return the shared always-on crash round, advancing it even after downtime."""
        edge = min(Decimal("0.20"), max(Decimal("0"), edge))
        async with self.pool.connection() as connection:
            async with connection.transaction():
                now = await (await connection.execute("SELECT clock_timestamp()")).fetchone()
                now = now[0]
                first_point = self._skyline_crash_point(edge)
                await connection.execute(
                    """INSERT INTO skyline_crash_live (singleton, round_no, started_at, crash_multiplier)
                       VALUES (true, 1, %s, %s) ON CONFLICT (singleton) DO NOTHING""",
                    (now, first_point),
                )
                row = await (await connection.execute(
                    """SELECT round_no, started_at, crash_multiplier FROM skyline_crash_live
                       WHERE singleton=true FOR UPDATE"""
                )).fetchone()
                round_no, started_at, point = int(row[0]), row[1], Decimal(row[2])
                completed = []
                while True:
                    bet_ends_at = started_at + timedelta(seconds=6)
                    crash_at = bet_ends_at + timedelta(seconds=math.log(float(point)) / 0.06)
                    ends_at = crash_at + timedelta(milliseconds=3500)
                    if now < ends_at:
                        break
                    completed.append((round_no, point, crash_at))
                    if len(completed) > 20:
                        completed.pop(0)
                    round_no += 1
                    started_at = ends_at
                    point = self._skyline_crash_point(edge)
                if completed:
                    await connection.executemany(
                        """INSERT INTO skyline_crash_history (round_no, crash_multiplier, crashed_at)
                           VALUES (%s, %s, %s) ON CONFLICT (round_no) DO NOTHING""",
                        completed,
                    )
                    await connection.execute(
                        """UPDATE skyline_crash_live SET round_no=%s, started_at=%s, crash_multiplier=%s
                           WHERE singleton=true""",
                        (round_no, started_at, point),
                    )
                await connection.execute(
                    """DELETE FROM skyline_crash_history WHERE round_no < %s""",
                    (max(1, round_no - 20),),
                )
                phase = "bet" if now < bet_ends_at else "fly" if now < crash_at else "crash"
                history_rows = await (await connection.execute(
                    """SELECT round_no, crash_multiplier FROM skyline_crash_history
                       ORDER BY round_no DESC LIMIT 12"""
                )).fetchall()
        to_ms = lambda value: int(value.timestamp() * 1000)
        return {
            "round": round_no,
            "phase": phase,
            "started_at_ms": to_ms(started_at),
            "bet_ends_at_ms": to_ms(bet_ends_at),
            "crash_at_ms": to_ms(crash_at),
            "round_ends_at_ms": to_ms(ends_at),
            "crash_multiplier": float(point) if phase == "crash" else None,
            "server_now_ms": to_ms(now),
            "edge": float(edge),
            "history": [{"round": int(item[0]), "crash": float(item[1])} for item in history_rows],
        }

    async def create_ad(self, title: str, body: str, image_url: str, target_url: str, actor_id: str,
                        show_in_bot_welcome: bool = False) -> dict[str, Any]:
        async with self.pool.connection() as connection:
            async with connection.transaction():
                if show_in_bot_welcome:
                    await connection.execute("UPDATE adverts SET show_in_bot_welcome=false WHERE show_in_bot_welcome=true")
                row = await (await connection.execute(
                    """INSERT INTO adverts (title, body, image_url, target_url, created_by, show_in_bot_welcome)
                       VALUES (%s,%s,%s,%s,%s,%s)
                       RETURNING id, title, body, image_url, target_url, active, created_at, show_in_bot_welcome""",
                    (title[:120], body[:500], image_url[:4_200_000], target_url[:1000], actor_id, show_in_bot_welcome),
                )).fetchone()
        return self._ad(row)

    async def update_ad(self, ad_id: int, title: str, body: str, image_url: str, target_url: str,
                        show_in_bot_welcome: bool = False) -> dict[str, Any]:
        async with self.pool.connection() as connection:
            async with connection.transaction():
                if show_in_bot_welcome:
                    await connection.execute("UPDATE adverts SET show_in_bot_welcome=false WHERE show_in_bot_welcome=true AND id<>%s", (ad_id,))
                row = await (await connection.execute(
                    """UPDATE adverts SET title=%s, body=%s, image_url=%s, target_url=%s, show_in_bot_welcome=%s
                       WHERE id=%s
                       RETURNING id, title, body, image_url, target_url, active, created_at, show_in_bot_welcome""",
                    (title[:120], body[:500], image_url[:4_200_000], target_url[:1000], show_in_bot_welcome, ad_id),
                )).fetchone()
        if not row:
            raise ValueError("Advertisement not found.")
        return self._ad(row)

    @staticmethod
    def _ad(row: Any) -> dict[str, Any]:
        return {"id": row[0], "title": row[1], "body": row[2], "image_url": row[3], "target_url": row[4], "active": row[5], "created_at": row[6].timestamp(), "show_in_bot_welcome": row[7]}

    async def list_ads(self, active_only: bool = False) -> list[dict[str, Any]]:
        async with self.pool.connection() as connection:
            rows = await (await connection.execute(
                "SELECT id, title, body, image_url, target_url, active, created_at, show_in_bot_welcome FROM adverts WHERE (%s=false OR active=true) ORDER BY created_at DESC",
                (active_only,),
            )).fetchall()
        return [self._ad(r) for r in rows]

    async def set_ad_bot_welcome(self, ad_id: int, enabled: bool) -> None:
        async with self.pool.connection() as connection:
            async with connection.transaction():
                if enabled:
                    await connection.execute("UPDATE adverts SET show_in_bot_welcome=false WHERE show_in_bot_welcome=true AND id<>%s", (ad_id,))
                result = await connection.execute("UPDATE adverts SET show_in_bot_welcome=%s WHERE id=%s", (enabled, ad_id))
                if result.rowcount == 0:
                    raise ValueError("Advertisement not found.")

    async def set_ad_active(self, ad_id: int, active: bool) -> None:
        async with self.pool.connection() as connection:
            result = await connection.execute("UPDATE adverts SET active=%s WHERE id=%s", (active, ad_id))
            if result.rowcount == 0:
                raise ValueError("Advertisement not found.")

    async def delete_ad(self, ad_id: int) -> None:
        async with self.pool.connection() as connection:
            await connection.execute("DELETE FROM adverts WHERE id=%s", (ad_id,))

    async def create_payment(self, telegram_id: str, kind: str, amount: Decimal, reference: str = "", phone: str = "", destination: dict[str, str] | None = None) -> dict[str, Any]:
        async with self.pool.connection() as connection:
            async with connection.transaction():
                if kind == "withdraw":
                    row = await (await connection.execute(
                        "UPDATE members SET balance=balance-%s, locked=locked+%s, phone=COALESCE(NULLIF(%s,''),phone) WHERE telegram_id=%s AND balance >= %s RETURNING balance",
                        (amount, amount, phone[:24], telegram_id, amount),
                    )).fetchone()
                    if not row:
                        raise ValueError("Not have enough money.")
                if reference:
                    duplicate = await (await connection.execute("SELECT 1 FROM payment_requests WHERE reference=%s", (reference,))).fetchone()
                    if duplicate:
                        raise ValueError("This transaction reference has already been submitted.")
                destination = destination or {}
                row = await (await connection.execute(
                    """INSERT INTO payment_requests (telegram_id, kind, amount, reference, phone, assigned_partner, destination_name, destination_number)
                       VALUES (%s,%s,%s,NULLIF(%s,''),NULLIF(%s,''),NULLIF(%s,''),%s,%s)
                       RETURNING id, telegram_id, kind, amount, reference, phone, status, created_at""",
                    (telegram_id, kind, amount, reference[:160], phone[:24], destination.get("partner_id", ""),
                     destination.get("telebirr_name", ""), destination.get("telebirr_number", "")),
                )).fetchone()
                if kind == "withdraw":
                    await connection.execute(
                        "INSERT INTO wallet_ledger (telegram_id, entry_type, amount, fee_amount, note, reference_id) VALUES (%s,'withdraw_lock',0,0,%s,%s)",
                        (telegram_id, f"Withdrawal request {row[0]}", row[0]),
                    )
        return self._payment(row)

    @staticmethod
    def _payment(row: Any) -> dict[str, Any]:
        return {
            "id": row[0], "telegram_id": row[1], "kind": row[2], "amount": float(row[3]),
            "reference": row[4], "phone": row[5], "status": row[6],
            "created_at": row[7].timestamp(), "member_name": row[8] if len(row) > 8 else "",
            "member_no": row[9] if len(row) > 9 else "",
            "reviewed_by": row[10] if len(row) > 10 else None,
            "reviewed_at": row[11].timestamp() if len(row) > 11 and row[11] else None,
            "reviewer_name": row[12] if len(row) > 12 else "",
            "destination_name": row[13] if len(row) > 13 else "",
            "destination_number": row[14] if len(row) > 14 else "",
        }

    async def payment_partner(self, request_id: int) -> str | None:
        async with self.pool.connection() as connection:
            row = await (await connection.execute(
                "SELECT assigned_partner FROM payment_requests WHERE id=%s", (request_id,)
            )).fetchone()
        return row[0] if row else None

    async def payment_requests(self, kind: str | None = None, pending_only: bool = False, user_id: str | None = None, limit: int = 300, partner_id: str | None = None) -> list[dict[str, Any]]:
        async with self.pool.connection() as connection:
            rows = await (await connection.execute(
                """SELECT p.id, p.telegram_id, p.kind, p.amount, p.reference, p.phone, p.status, p.created_at,
                          m.display_name, m.member_no, p.reviewed_by, p.reviewed_at,
                          COALESCE(reviewer_member.display_name, reviewer_partner.display_name, p.reviewed_by, ''),
                          p.destination_name, p.destination_number
                   FROM payment_requests p JOIN members m USING (telegram_id)
                   LEFT JOIN members reviewer_member ON reviewer_member.telegram_id=p.reviewed_by
                   LEFT JOIN owner_partners reviewer_partner ON reviewer_partner.telegram_id=p.reviewed_by
                   WHERE (%s::text IS NULL OR p.kind=%s) AND (%s::boolean=false OR p.status='pending')
                     AND (%s::text IS NULL OR p.telegram_id=%s)
                     AND (%s::text IS NULL OR p.assigned_partner=%s)
                   ORDER BY p.created_at DESC LIMIT %s""",
                (kind, kind, pending_only, user_id, user_id, partner_id, partner_id, limit),
            )).fetchall()
        return [self._payment(r) for r in rows]

    async def payment_kind(self, request_id: int) -> str | None:
        async with self.pool.connection() as connection:
            row = await (await connection.execute(
                "SELECT kind FROM payment_requests WHERE id=%s", (request_id,)
            )).fetchone()
        return row[0] if row else None

    async def decide_payment(self, request_id: int, approve: bool, actor_id: str) -> dict[str, Any]:
        async with self.pool.connection() as connection:
            async with connection.transaction():
                row = await (await connection.execute(
                    """SELECT id, telegram_id, kind, amount, reference, phone, status, created_at
                       FROM payment_requests WHERE id=%s FOR UPDATE""", (request_id,)
                )).fetchone()
                if not row:
                    raise ValueError("Payment request not found.")
                if row[6] != "pending":
                    raise ValueError("This request has already been reviewed.")
                status = "approved" if approve else "rejected"
                amount, user_id, kind = row[3], row[1], row[2]
                if kind == "deposit" and approve:
                    await connection.execute("UPDATE members SET balance=balance+%s WHERE telegram_id=%s", (amount, user_id))
                    ledger_type, ledger_amount, note = "deposit_credit", amount, f"Deposit approved #{request_id}"
                elif kind == "withdraw" and approve:
                    await connection.execute("UPDATE members SET locked=locked-%s WHERE telegram_id=%s", (amount, user_id))
                    ledger_type, ledger_amount, note = "withdraw_paid", -amount, f"Withdrawal approved #{request_id}"
                elif kind == "withdraw":
                    await connection.execute("UPDATE members SET balance=balance+%s, locked=locked-%s WHERE telegram_id=%s", (amount, amount, user_id))
                    ledger_type, ledger_amount, note = "withdraw_refund", amount, f"Withdrawal rejected #{request_id}; funds released"
                else:
                    ledger_type, ledger_amount, note = "deposit_rejected", Decimal("0"), f"Deposit rejected #{request_id}"
                await connection.execute(
                    "INSERT INTO wallet_ledger (telegram_id, entry_type, amount, fee_amount, note, reference_id, actor_id) VALUES (%s,%s,%s,0,%s,%s,%s)",
                    (user_id, ledger_type, ledger_amount, note, request_id, actor_id),
                )
                updated = await (await connection.execute(
                    """UPDATE payment_requests SET status=%s, reviewed_by=%s, reviewed_at=now()
                       WHERE id=%s RETURNING id, telegram_id, kind, amount, reference, phone, status, created_at""",
                    (status, actor_id, request_id),
                )).fetchone()
        return self._payment(updated)

    async def ledger_history(self, limit: int = 400, telegram_id: str | None = None, offset: int = 0, period: str = "all") -> list[dict[str, Any]]:
        async with self.pool.connection() as connection:
            rows = await (await connection.execute(
                """SELECT l.id, l.telegram_id, m.display_name, l.entry_type, l.amount, l.fee_amount,
                          l.note, l.reference_id, l.actor_id, l.created_at,
                          COALESCE(actor_member.display_name, actor_partner.display_name, l.actor_id, 'System')
                   FROM wallet_ledger l JOIN members m USING (telegram_id)
                   LEFT JOIN members actor_member ON actor_member.telegram_id=l.actor_id
                   LEFT JOIN owner_partners actor_partner ON actor_partner.telegram_id=l.actor_id
                   WHERE (%s::text IS NULL OR l.telegram_id=%s)
                     AND (%s::text='all' OR l.created_at >= CASE %s::text
                           WHEN 'day' THEN date_trunc('day', now() AT TIME ZONE 'Africa/Addis_Ababa') AT TIME ZONE 'Africa/Addis_Ababa'
                           WHEN 'week' THEN date_trunc('week', now() AT TIME ZONE 'Africa/Addis_Ababa') AT TIME ZONE 'Africa/Addis_Ababa'
                           WHEN 'month' THEN date_trunc('month', now() AT TIME ZONE 'Africa/Addis_Ababa') AT TIME ZONE 'Africa/Addis_Ababa'
                           WHEN 'year' THEN date_trunc('year', now() AT TIME ZONE 'Africa/Addis_Ababa') AT TIME ZONE 'Africa/Addis_Ababa'
                           ELSE '-infinity'::timestamptz END)
                   ORDER BY l.created_at DESC LIMIT %s OFFSET %s""",
                (telegram_id, telegram_id, period, period, limit, max(0, offset))
            )).fetchall()
        return [{"id": r[0], "telegram_id": r[1], "member_name": r[2], "type": r[3], "amount": float(r[4]), "fee": float(r[5]), "note": r[6], "reference_id": r[7], "actor_id": r[8], "created_at": r[9].timestamp(), "actor_name": r[10]} for r in rows]

    async def owner_summary(self) -> dict[str, Any]:
        async with self.pool.connection() as connection:
            row = await (await connection.execute(
                """SELECT (SELECT count(*) FROM members),
                          (SELECT count(*) FROM payment_requests WHERE status='pending'),
                          (SELECT COALESCE(sum(fee_amount),0) FROM wallet_ledger),
                          (SELECT COALESCE(sum(balance + locked),0) FROM members)"""
            )).fetchone()
        return {
            "members": row[0],
            "pending_requests": row[1],
            "service_fees": float(row[2]),
            "wallet_balances": float(row[3]),
            "member_funds_held": float(row[3]),
        }

    @staticmethod
    def _period_start(period: str) -> str:
        unit = {"day": "day", "week": "week", "month": "month", "year": "year"}.get(period)
        return unit or "all"

    async def owner_money_history(self, period: str, offset: int = 0, limit: int = 100) -> list[dict[str, Any]]:
        unit = self._period_start(period)
        date_unit = unit if unit != "all" else "day"
        async with self.pool.connection() as connection:
            rows = await (await connection.execute(
                """SELECT p.id, p.telegram_id, m.display_name, m.member_no, p.kind, p.amount, p.status,
                          p.reference, p.phone, p.assigned_partner,
                          COALESCE(NULLIF(op.display_name,''), NULLIF(p.destination_name,''),
                                   NULLIF(p.assigned_partner,''), 'Owner account'),
                          p.reviewed_by,
                          COALESCE(reviewer_member.display_name, reviewer_partner.display_name, p.reviewed_by, '—'),
                          p.created_at, p.reviewed_at, COALESCE(p.reviewed_at,p.created_at)
                   FROM payment_requests p
                   JOIN members m USING (telegram_id)
                   LEFT JOIN owner_partners op ON op.telegram_id=p.assigned_partner
                   LEFT JOIN members reviewer_member ON reviewer_member.telegram_id=p.reviewed_by
                   LEFT JOIN owner_partners reviewer_partner ON reviewer_partner.telegram_id=p.reviewed_by
                   WHERE (%s::text='all' OR COALESCE(p.reviewed_at,p.created_at) >=
                     date_trunc(%s::text, now() AT TIME ZONE 'Africa/Addis_Ababa') AT TIME ZONE 'Africa/Addis_Ababa')
                   ORDER BY COALESCE(p.reviewed_at,p.created_at) DESC, p.id DESC
                   LIMIT %s OFFSET %s""", (unit, date_unit, limit, max(0, offset))
            )).fetchall()
        return [{"id": r[0], "telegram_id": r[1], "member_name": r[2], "member_no": r[3],
                 "kind": r[4], "amount": float(r[5]), "status": r[6], "reference": r[7],
                 "phone": r[8], "partner_id": r[9], "partner_name": r[10], "reviewed_by": r[11],
                 "reviewer_name": r[12], "created_at": r[13].timestamp(),
                 "reviewed_at": r[14].timestamp() if r[14] else None,
                 "transaction_at": r[15].timestamp()} for r in rows]

    async def owner_partner_cash_report(self, period: str) -> list[dict[str, Any]]:
        unit = self._period_start(period)
        async with self.pool.connection() as connection:
            if unit == "all":
                start = await (await connection.execute("SELECT '1970-01-01'::timestamptz")).fetchone()
            else:
                start = await (await connection.execute(
                    "SELECT date_trunc(%s::text, now() AT TIME ZONE 'Africa/Addis_Ababa') AT TIME ZONE 'Africa/Addis_Ababa'",
                    (unit,),
                )).fetchone()
            rows = await (await connection.execute(
                """WITH partner_ids AS (
                       SELECT telegram_id AS partner_id FROM owner_partners
                       UNION SELECT assigned_partner FROM payment_requests
                             WHERE COALESCE(assigned_partner,'')<>''
                       UNION SELECT partner_id FROM partner_cash_collections
                   ), payment_totals AS (
                       SELECT assigned_partner AS partner_id,
                         COALESCE(sum(amount) FILTER (WHERE status='approved' AND kind='deposit'),0) AS deposits_all,
                         COALESCE(sum(amount) FILTER (WHERE status='approved' AND kind='withdraw'),0) AS withdrawals_all,
                         COALESCE(sum(amount) FILTER (WHERE status='approved' AND kind='deposit' AND reviewed_at >= %s),0) AS deposits_period,
                         COALESCE(sum(amount) FILTER (WHERE status='approved' AND kind='withdraw' AND reviewed_at >= %s),0) AS withdrawals_period
                       FROM payment_requests WHERE COALESCE(assigned_partner,'')<>'' GROUP BY assigned_partner
                   ), collection_totals AS (
                       SELECT partner_id, COALESCE(sum(amount),0) AS collections_all,
                         COALESCE(sum(amount) FILTER (WHERE collected_at >= %s),0) AS collections_period
                       FROM partner_cash_collections GROUP BY partner_id
                   )
                   SELECT ids.partner_id,
                     COALESCE(NULLIF(op.display_name,''), NULLIF(m.display_name,''), ids.partner_id),
                     op.role, (op.telegram_id IS NOT NULL),
                     COALESCE(pt.deposits_all,0), COALESCE(pt.withdrawals_all,0),
                     COALESCE(ct.collections_all,0), COALESCE(pt.deposits_period,0),
                     COALESCE(pt.withdrawals_period,0), COALESCE(ct.collections_period,0)
                   FROM partner_ids ids
                   LEFT JOIN owner_partners op ON op.telegram_id=ids.partner_id
                   LEFT JOIN members m ON m.telegram_id=ids.partner_id
                   LEFT JOIN payment_totals pt USING (partner_id)
                   LEFT JOIN collection_totals ct USING (partner_id)
                   ORDER BY COALESCE(NULLIF(op.display_name,''), NULLIF(m.display_name,''), ids.partner_id)""",
                (start[0], start[0], start[0]),
            )).fetchall()
        result = []
        for row in rows:
            deposits_all, withdrawals_all, collected_all = (Decimal(str(value)) for value in row[4:7])
            balance = deposits_all - withdrawals_all - collected_all
            result.append({"partner_id": row[0], "name": row[1], "role": row[2] or "former partner",
                           "active": row[3], "deposits": float(row[7]), "withdrawals": float(row[8]),
                           "collected": float(row[9]), "balance_due": float(max(balance, Decimal("0"))),
                           "reimbursement_due": float(max(-balance, Decimal("0")))})
        return result

    async def collect_partner_cash(self, partner_id: str, owner_id: str) -> dict[str, Any]:
        async with self.pool.connection() as connection:
            async with connection.transaction():
                await connection.execute(
                    "SELECT pg_advisory_xact_lock(hashtext(%s))", ("partner-cash:" + partner_id,)
                )
                row = await (await connection.execute(
                    """SELECT
                         COALESCE(sum(amount) FILTER (WHERE status='approved' AND kind='deposit'),0) -
                         COALESCE(sum(amount) FILTER (WHERE status='approved' AND kind='withdraw'),0) -
                         COALESCE((SELECT sum(amount) FROM partner_cash_collections WHERE partner_id=%s),0)
                       FROM payment_requests WHERE assigned_partner=%s""", (partner_id, partner_id)
                )).fetchone()
                balance = Decimal(str(row[0] or 0)).quantize(Decimal("0.01"))
                if balance <= 0:
                    raise ValueError("This partner has no money to collect.")
                inserted = await (await connection.execute(
                    """INSERT INTO partner_cash_collections (partner_id, amount, collected_by)
                       VALUES (%s,%s,%s) RETURNING id, collected_at""",
                    (partner_id, balance, owner_id),
                )).fetchone()
        return {"partner_id": partner_id, "amount": float(balance), "balance_due": 0.0,
                "collection_id": inserted[0], "collected_at": inserted[1].timestamp()}
