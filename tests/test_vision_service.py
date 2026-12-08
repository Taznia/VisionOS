import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from backend.vision import VisionService


class ClosedCamera:
    def isOpened(self) -> bool:
        return False

    def release(self) -> None:
        pass


class VisionServiceTests(unittest.TestCase):
    def test_camera_open_failure_is_preserved_and_published(self) -> None:
        messages = []
        service = VisionService(messages.append)

        with patch("cv2.VideoCapture", return_value=ClosedCamera()):
            service._capture_loop(0)

        snapshot = service.snapshot()
        self.assertEqual(snapshot["camera"], "error")
        self.assertIn("Could not open the webcam", snapshot["error"])
        self.assertTrue(service._stop.is_set())
        self.assertEqual(messages[0]["state"]["camera"], "error")

    def test_tracking_recovers_after_a_missing_camera_frame_and_video_detection(self) -> None:
        import numpy as np

        frame = np.zeros((480, 640, 3), dtype=np.uint8)
        camera = MagicMock()
        camera.read.side_effect = [(True, frame), (False, None), (True, frame)]
        camera.get.side_effect = [640, 480]
        centered_hand = SimpleNamespace(
            hand_landmarks=[[SimpleNamespace(x=0.5, y=0.5)] * 21], handedness=[]
        )
        near_edge_hand = SimpleNamespace(
            hand_landmarks=[[SimpleNamespace(x=0.18, y=0.5)] * 21], handedness=[]
        )
        video = MagicMock()
        video.__enter__.return_value.detect_for_video.side_effect = [
            centered_hand, SimpleNamespace(hand_landmarks=[], handedness=[])
        ]
        fallback = MagicMock()
        fallback.__enter__.return_value.detect.return_value = near_edge_hand

        messages = []

        def publish(message):
            messages.append(message)
            if len(messages) == 2:
                service.stop()

        service = VisionService(publish)
        with (
            patch("cv2.VideoCapture", return_value=camera),
            patch("mediapipe.tasks.python.vision.HandLandmarker.create_from_options",
                  side_effect=[video, fallback]),
        ):
            service._capture_loop(0)

        self.assertEqual(camera.read.call_count, 3)
        self.assertEqual([message["state"]["tracking"] for message in messages], [True, True])
        recovered = messages[1]["state"]["hands"][0]["landmarks"][8]
        self.assertAlmostEqual(recovered[0], 0.1)
        self.assertAlmostEqual(recovered[1], 0.5)
        self.assertNotIn("preview", messages[1])


if __name__ == "__main__":
    unittest.main()
