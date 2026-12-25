import asyncio
import time
import unittest
from unittest.mock import patch

import app


class XOWaitTests(unittest.TestCase):
    def test_wait_is_two_minutes(self):
        room = app.Room(code="TEST", game_id="xo", host_id="a", mode="Classic XO",
                        stake="FREE", option="3 × 3 board", private=False, max_players=2)
        self.assertEqual(app.room_wait_seconds(room), 120)
        self.assertGreater(app.room_view(room)["expires_in"], 119)

    def test_expired_search_closes_without_starting(self):
        room = app.Room(code="TEST", game_id="xo", host_id="a", mode="Classic XO",
                        stake="FREE", option="3 × 3 board", private=False, max_players=2,
                        created_at=time.time()-121,
                        players=[app.Player("a", "A", "Player 1", "token")])
        class StopLoop(BaseException):
            pass

        async def sleep_once(_):
            if room.status == "cancelled":
                raise StopLoop()

        async def noop(*args, **kwargs):
            pass

        async def run():
            with patch.object(app, "rooms", {"TEST": room}), patch.object(app.asyncio, "sleep", sleep_once), \
                    patch.object(app, "persist_room", noop), patch.object(app, "broadcast", noop):
                try:
                    await app.expire_waiting_rooms()
                except StopLoop:
                    pass

        asyncio.run(run())
        self.assertEqual(room.status, "cancelled")
        self.assertIsNone(room.state)

    def test_match_accepted_before_deadline_can_start_after_it(self):
        room = app.Room(code="TEST", game_id="xo", host_id="a", mode="Classic XO",
                        stake="FREE", option="3 × 3 board", private=False, max_players=2,
                        created_at=time.time()-121,
                        players=[app.Player("a", "A", "Player 1", "one"),
                                 app.Player("b", "B", "Player 2", "two")])

        async def noop(*args, **kwargs):
            pass

        async def run():
            with patch.object(app, "persist_room", noop), patch.object(app, "broadcast", noop):
                await app.start_room_game(room, matched=True)

        asyncio.run(run())
        self.assertEqual(room.status, "started")
        self.assertEqual(room.state["kind"], "xo")


if __name__ == "__main__":
    unittest.main()
