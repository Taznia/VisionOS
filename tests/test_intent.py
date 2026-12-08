import unittest

from backend.intent import HandFrame, IntentEngine


def hand_with_pinch_ratio(ratio: float) -> HandFrame:
    landmarks = [(0.0, 0.0) for _ in range(21)]
    landmarks[0] = (0.0, 0.0)
    landmarks[9] = (0.0, 1.0)
    landmarks[4] = (0.0, 0.0)
    landmarks[8] = (ratio, 0.0)
    return HandFrame(landmarks)


class IntentEngineTests(unittest.TestCase):
    def test_select_is_ignored_while_disarmed(self) -> None:
        engine = IntentEngine()
        engine.update(hand_with_pinch_ratio(0.2), 0)
        events = engine.update(hand_with_pinch_ratio(0.2), 150)
        self.assertNotIn("select", [event.name for event in events])

    def test_select_requires_armed_hold_and_cooldown(self) -> None:
        engine = IntentEngine()
        engine.arm(0)
        self.assertNotIn("select", [event.name for event in engine.update(hand_with_pinch_ratio(0.2), 0)])
        self.assertIn("select", [event.name for event in engine.update(hand_with_pinch_ratio(0.2), 150)])
        self.assertNotIn("select", [event.name for event in engine.update(hand_with_pinch_ratio(0.2), 300)])

    def test_arming_during_a_pinch_requires_release_before_select(self) -> None:
        engine = IntentEngine()
        engine.update(hand_with_pinch_ratio(0.2), 10)
        engine.arm(20)
        held = engine.update(hand_with_pinch_ratio(0.2), 500)
        self.assertNotIn("select", [event.name for event in held])
        engine.update(hand_with_pinch_ratio(0.7), 510)
        engine.update(hand_with_pinch_ratio(0.2), 520)
        selected = engine.update(hand_with_pinch_ratio(0.2), 670)
        self.assertIn("select", [event.name for event in selected])

    def test_hysteresis_keeps_pinch_until_exit_threshold(self) -> None:
        engine = IntentEngine()
        engine.update(hand_with_pinch_ratio(0.2), 10)
        events = engine.update(hand_with_pinch_ratio(0.3), 20)
        self.assertNotIn("pinch", [event.name for event in events])

    def test_select_fires_only_once_until_pinch_is_released(self) -> None:
        engine = IntentEngine()
        engine.arm(0)
        engine.update(hand_with_pinch_ratio(0.2), 10)
        first = engine.update(hand_with_pinch_ratio(0.2), 160)
        held = engine.update(hand_with_pinch_ratio(0.2), 600)
        self.assertIn("select", [event.name for event in first])
        self.assertNotIn("select", [event.name for event in held])

    def test_tracking_loss_disarms_and_reports_safety_event(self) -> None:
        engine = IntentEngine()
        engine.arm(0)
        engine.update(hand_with_pinch_ratio(0.7), 10)
        self.assertEqual(engine.update(None, 20), [])
        self.assertEqual(engine.update(None, 500), [])
        self.assertTrue(engine.armed)
        events = engine.update(None, 1000)
        self.assertFalse(engine.armed)
        self.assertEqual(events[0].name, "tracking_lost")

    def test_brief_tracking_loss_resets_pinch_hold_timer(self) -> None:
        engine = IntentEngine()
        engine.arm(0)
        engine.update(hand_with_pinch_ratio(0.2), 10)
        engine.update(None, 30)
        engine.update(hand_with_pinch_ratio(0.2), 200)
        self.assertNotIn("select", [event.name for event in engine.update(hand_with_pinch_ratio(0.2), 349)])
        self.assertIn("select", [event.name for event in engine.update(hand_with_pinch_ratio(0.2), 350)])

    def test_invalid_palm_scale_does_not_trigger_pinch(self) -> None:
        hand = HandFrame([(0.0, 0.0)] * 21)
        engine = IntentEngine()
        engine.arm(0)
        events = engine.update(hand, 500)
        self.assertNotIn("select", [event.name for event in events])


if __name__ == "__main__":
    unittest.main()
