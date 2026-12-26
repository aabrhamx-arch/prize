import unittest

import chess_engine as chess


class ChessEngineTests(unittest.TestCase):
    def setUp(self):
        self.state = chess.new_state([{"id": "a", "name": "A"}, {"id": "b", "name": "B"}], "FREE")

    def play(self, *moves):
        for uci in moves:
            self.state = chess.move(self.state, self.state["turn_player_id"], uci)
        return self.state

    def test_turn_validation_and_checkmate(self):
        with self.assertRaises(ValueError):
            chess.move(self.state, "b", "e2e4")
        with self.assertRaises(ValueError):
            chess.move(self.state, "a", "e2e5")
        result = self.play("f2f3", "e7e5", "g2g4", "d8h4")
        self.assertEqual((result["status"], result["winner_id"], result["result"]), ("done", "b", "Checkmate"))

    def test_castling_and_en_passant(self):
        self.play("e2e4", "a7a6", "e4e5", "d7d5")
        self.assertIn("e5d6", self.state["legal_moves"])
        self.play("e5d6", "e7d6", "g1f3", "g8f6", "f1e2", "c8f5")
        self.assertIn("e1g1", self.state["legal_moves"])
        self.play("e1g1")
        self.assertEqual(self.state["san"][-1], "O-O")

    def test_undo_requires_opponent_approval(self):
        self.play("e2e4")
        with self.assertRaises(ValueError):
            chess.undo(self.state, "b", "request")
        requested = chess.undo(self.state, "a", "request")
        with self.assertRaises(ValueError):
            chess.undo(requested, "a", "accept")
        restored = chess.undo(requested, "b", "accept")
        self.assertEqual(restored["moves"], [])
        self.assertEqual(restored["turn_player_id"], "a")

    def test_promotion_choices(self):
        self.play("a2a4", "h7h5", "a4a5", "h5h4", "a5a6", "h4h3", "a6b7", "h3g2")
        for piece in "qrbn":
            self.assertIn("b7a8" + piece, self.state["legal_moves"])

    def test_three_missed_turns_lose(self):
        state = self.state
        for _ in range(5):
            state = chess.expire(state, state["turn_deadline"])
        self.assertEqual(state["status"], "done")
        self.assertEqual(state["winner_id"], "b")
        self.assertEqual(state["timeouts"], [3, 2])

    def test_checked_timeout_makes_a_legal_move(self):
        self.play("e2e4", "e7e5", "d1h5", "b8c6", "f1b5", "g8f6", "h5e5")
        self.assertGreaterEqual(self.state["check"], 0)
        before = self.state
        result = chess.expire(before, before["turn_deadline"])
        self.assertIn(result["moves"][-1], before["legal_moves"])


if __name__ == "__main__":
    unittest.main()
