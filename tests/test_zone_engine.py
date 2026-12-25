import math
import unittest
from unittest.mock import patch

import zone_engine as zone


class ZoneShotTests(unittest.TestCase):
    def setUp(self):
        self.players = [{'id': 'a', 'name': 'A'}, {'id': 'b', 'name': 'B'}]
        self.state = zone.new_state(self.players, 'First to 5 goals')

    def test_shot_has_timed_frames_and_passes_turn(self):
        result = zone.shot(self.state, 'a', 0, -math.pi / 2, .65)
        animation = result['animation']
        self.assertEqual(result['turn_player_id'], 'b')
        self.assertEqual(len(animation['frames']), len(animation['frame_ticks']))
        self.assertEqual(animation['frame_ticks'][0], 0)
        self.assertEqual(animation['frame_ticks'][-1], animation['ticks'])
        self.assertEqual(animation['frames'][0][0], [round(self.state['balls'][0]['x'], 2),
                                                      round(self.state['balls'][0]['y'], 2)])
        self.assertAlmostEqual(result['turn_deadline'] - result['ready_at'], zone.TURN_SECONDS)

    def test_goal_pauses_then_hands_turn_to_other_player(self):
        puck = self.state['balls'][-1]
        puck.update(x=zone.W/2, y=5, vx=0, vy=-1000)
        result = zone.shot(self.state, 'a', 0, 0, .1)
        animation = result['animation']
        self.assertEqual(animation['goal'], 0)
        self.assertEqual(result['turn_player_id'], 'b')
        self.assertAlmostEqual(result['ready_at'] - animation['started_at'],
                               animation['ticks'] / 60 + zone.GOAL_PAUSE_SECONDS)

    def test_third_timeout_awards_opponent(self):
        import app
        import asyncio

        room = app.Room(code='test', game_id='zone', host_id='a', mode='1 vs 1',
                        stake='FREE', option='First to 5 goals', private=True,
                        max_players=2, status='started', state=self.state)
        self.state['timeouts'] = [2, 0]
        self.state['turn_deadline'] = self.state['match_deadline'] - 10

        async def noop(*args, **kwargs):
            pass

        with patch.object(app, 'broadcast', noop), patch.object(app, 'persist_room', noop):
            asyncio.run(app.expire_zone_turn(room, self.state['turn_deadline']))
        self.assertEqual(room.status, 'finished')
        self.assertEqual(room.state['winner_id'], 'b')
        self.assertEqual(room.state['timeouts'], [3, 0])
        self.assertEqual(room.state['finish_reason'], 'timeouts')


if __name__ == '__main__':
    unittest.main()
