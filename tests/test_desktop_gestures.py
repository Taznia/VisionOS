import unittest
from unittest.mock import Mock

from backend.desktop import DesktopTarget
from backend.vision import VisionService


def hand(ratio):
    landmarks = [[0.0, 0.0] for _ in range(21)]
    landmarks[9] = [0.0, 1.0]
    landmarks[8] = [ratio, 0.0]
    return [{"landmarks": landmarks, "confidence": 1.0}]


class DesktopGestureTests(unittest.TestCase):
    def setUp(self):
        self.desktop = Mock(supported=True)
        self.desktop.escape_pressed.return_value = False
        self.browser = DesktopTarget(1, "Browser", "Browser", "Forward in history", (0x12, 0x27))
        self.pdf = DesktopTarget(2, "PDF", "PDF reader", "Page down", (0x22,))
        self.desktop.target.return_value = self.browser
        self.service = VisionService(lambda _: None)
        self.service._desktop = self.desktop
        self.service._set(camera="on", tracking=True)
        self.service.arm("desktop", hold_ms=200)

    def frame(self, ratio, timestamp):
        return self.service._update_intent(hand(ratio) if ratio is not None else [], 1, timestamp)

    def test_pinches_use_the_supported_foreground_profile_once_per_hold(self):
        self.frame(0.1, 0)
        self.frame(0.1, 250)
        self.desktop.send.assert_not_called()
        self.frame(0.8, 300)
        self.frame(0.1, 350)
        self.frame(0.1, 550)
        self.frame(0.1, 700)
        self.desktop.send.assert_called_once_with(self.browser)
        self.desktop.target.return_value = self.pdf
        self.frame(0.8, 900)
        self.frame(0.1, 950)
        self.frame(0.1, 1150)
        self.assertEqual(self.desktop.send.call_args.args, (self.pdf,))

    def test_focus_changes_and_tracking_loss_invalidate_an_in_progress_pinch(self):
        self.frame(0.8, 0)
        self.frame(0.1, 50)
        self.desktop.target.return_value = self.pdf
        self.frame(0.1, 250)
        self.frame(0.1, 500)
        self.frame(0.8, 550)
        self.frame(0.1, 600)
        self.frame(None, 650)
        self.frame(0.1, 800)
        self.frame(0.1, 1100)
        self.desktop.send.assert_not_called()

    def test_escape_disarms_desktop_controls(self):
        self.desktop.escape_pressed.return_value = True
        self.assertEqual(self.frame(0.8, 0)[0].name, "disarmed")
        self.assertFalse(self.service.snapshot()["armed"])

    def test_desktop_can_arm_without_a_hand_and_wait_through_focus_switch(self):
        self.service._set(tracking=False)
        self.assertTrue(self.service.arm("desktop", hold_ms=200)["armed"])
        self.desktop.target.return_value = None
        for timestamp in (0, 500, 1500, 3000):
            self.frame(None, timestamp)
        self.assertTrue(self.service.snapshot()["armed"])
        self.assertEqual(self.service.snapshot()["desktop_hint"], "Switch to a supported window.")

        self.desktop.target.return_value = self.browser
        self.frame(0.1, 3100)
        self.frame(0.1, 3350)
        self.desktop.send.assert_not_called()
        self.frame(0.8, 3400)
        self.frame(0.1, 3500)
        self.frame(0.1, 3710)
        self.desktop.send.assert_called_once_with(self.browser)
        self.assertIn("Sent", self.service.snapshot()["desktop_result"])
