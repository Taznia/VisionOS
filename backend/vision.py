from __future__ import annotations

import threading
import time
from pathlib import Path
from typing import Any, Callable

from backend.desktop import DesktopTarget, WindowsDesktop
from backend.intent import HandFrame, IntentEngine, IntentEvent

MODEL_PATH = Path(__file__).resolve().parent.parent / "models" / "hand_landmarker.task"
RECOVERY_INTERVAL_MS = 180
RECENT_HAND_MS = 900


def hand_observations(
    result: Any, scale_x: float = 1.0, scale_y: float = 1.0,
    offset_x: float = 0.0, offset_y: float = 0.0,
) -> list[dict[str, Any]]:
    hands = []
    for index, landmarks in enumerate(result.hand_landmarks):
        if len(landmarks) != 21:
            continue
        categories = result.handedness[index] if index < len(result.handedness) else []
        category = categories[0] if categories else None
        hands.append({
            "landmarks": [[float(point.x) * scale_x - offset_x, float(point.y) * scale_y - offset_y]
                          for point in landmarks],
            "label": category.category_name if category else "Hand",
            "confidence": float(category.score) if category else 0.0,
        })
    return hands


def recover_hands(detector: Any, rgb: Any) -> list[dict[str, Any]]:
    import cv2
    import mediapipe as mp

    height, width = rgb.shape[:2]
    pad_x, pad_y = width // 8, height // 8
    # Give the detector room to center a hand close to a frame boundary.
    padded = cv2.copyMakeBorder(rgb, pad_y, pad_y, pad_x, pad_x, cv2.BORDER_CONSTANT,
                                value=(128, 128, 128))
    result = detector.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=padded))
    return hand_observations(result, padded.shape[1] / width, padded.shape[0] / height,
                             pad_x / width, pad_y / height)


class VisionService:
    def __init__(self, publish: Callable[[dict[str, Any]], Any]) -> None:
        self.publish = publish
        self._desktop = WindowsDesktop()
        self._pinch_target: DesktopTarget | None = None
        self._control_mode: str | None = None
        self.status: dict[str, Any] = {
            "revision": 0,
            "camera": "off",
            "tracking": False,
            "hands": [],
            "fps": None,
            "latency_ms": None,
            "width": None,
            "height": None,
            "error": None,
            "armed": False,
            "control_mode": None,
            "desktop_supported": self._desktop.supported,
            "desktop_profile": None,
            "desktop_action": None,
            "desktop_hint": None,
            "desktop_result": None,
        }
        self._thread: threading.Thread | None = None
        self._stop = threading.Event()
        self._engine = IntentEngine()
        self._lock = threading.RLock()

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            return dict(self.status)

    def _set(self, **values: Any) -> dict[str, Any]:
        with self._lock:
            self.status["revision"] += 1
            self.status.update(values)
            return dict(self.status)

    def start(self, camera_index: int = 0) -> None:
        if self._thread and self._thread.is_alive():
            if self._stop.is_set() or self.snapshot()["camera"] == "error":
                raise RuntimeError("The camera is still stopping. Please try again in a moment.")
            return
        if not MODEL_PATH.is_file():
            raise FileNotFoundError(
                f"Hand Landmarker model not found at {MODEL_PATH}. "
                "Follow README.md to download the local model."
            )
        self._stop.clear()
        self._engine = IntentEngine()
        self._set(camera="starting", error=None, width=None, height=None)
        self._thread = threading.Thread(
            target=self._capture_loop, args=(camera_index,), daemon=True
        )
        self._thread.start()

    def stop(self) -> None:
        with self._lock:
            self._stop.set()
            self._reset_controls("Camera stopped")
            self._set(camera="off", tracking=False, hands=[])

    def arm(self, mode: str = "workspace", pinch_threshold: float = IntentEngine.PINCH_ENTER,
            hold_ms: int = IntentEngine.HOLD_MS) -> dict[str, Any]:
        with self._lock:
            if mode == "desktop" and not self._desktop.supported:
                raise RuntimeError("Desktop gestures require Windows.")
            if self.status["camera"] != "on":
                raise RuntimeError("Start the camera and wait for it to turn on.")
            if mode == "workspace" and not self.status["tracking"]:
                raise RuntimeError("Show a hand in the camera to arm workspace gestures.")
            self._engine = IntentEngine(pinch_threshold, hold_ms, require_release_after_loss=mode == "desktop")
            self._control_mode = mode
            self._pinch_target = None
            event = self._engine.arm(int(time.monotonic() * 1000), require_release=True)
            snapshot = self._set(
                armed=True, control_mode=mode, desktop_profile=None, desktop_action=None,
                desktop_hint="Switch to a supported window." if mode == "desktop" else None,
                desktop_result=None,
            )
        self.publish({"type": "event", "event": event.__dict__})
        return snapshot

    def disarm(self) -> dict[str, Any]:
        with self._lock:
            event = self._reset_controls("User paused controls")
            snapshot = self.snapshot()
        self.publish({"type": "event", "event": event.__dict__})
        return snapshot

    def _reset_controls(self, reason: str) -> IntentEvent:
        self._control_mode = None
        self._pinch_target = None
        self._set(armed=False, control_mode=None, desktop_profile=None, desktop_action=None,
                  desktop_hint=None, desktop_result=None)
        return self._engine.disarm(int(time.monotonic() * 1000), reason)

    def _update_intent(self, hands: list[dict[str, Any]], aspect: float, timestamp: int) -> list[IntentEvent]:
        desktop = self._control_mode == "desktop"
        if desktop and self._desktop.escape_pressed():
            return [self._reset_controls("Escape pressed")]
        target = self._desktop.target() if desktop else None
        self.status["desktop_profile"] = target.profile if target else None
        self.status["desktop_action"] = target.action if target else None
        if self._pinch_target is not None and target != self._pinch_target:
            self._pinch_target = None
            if hands:
                self._engine.arm(timestamp, require_release=True)
        primary = None
        if hands and (not desktop or (len(hands) == 1 and target)):
            hand = hands[0]
            primary = HandFrame(hand["landmarks"], hand["confidence"], aspect)
        if primary is None:
            self._pinch_target = None
        if desktop and primary is None:
            self._engine.arm(timestamp, require_release=True)
            self.status["desktop_hint"] = (
                "Switch to a supported window." if not target else "Show exactly one open hand."
            )
            return []
        events = []
        for event in self._engine.update(primary, timestamp):
            if event.kind == "tracking":
                continue
            if desktop and event.name == "pinch":
                self._pinch_target = target
            if desktop and event.name == "select":
                if target and self._pinch_target == target:
                    sent = self._desktop.send(target)
                    result = f"Sent {target.action} to the {target.profile.lower()}." if sent else (
                        "Windows blocked the shortcut or the foreground changed. Keep the target focused and release any keyboard modifiers."
                    )
                    self.status["desktop_result"] = result
                    events.append(IntentEvent("action" if sent else "safety",
                                              "desktop_shortcut" if sent else "desktop_shortcut_blocked",
                                              timestamp, result))
                continue
            events.append(event)
        if not self._engine.armed:
            self._control_mode = None
            self.status["desktop_profile"] = None
        elif desktop:
            self.status["desktop_hint"] = {
                "open": "Open your hand to get ready.",
                "ready": "Ready. Pinch your thumb and index finger.",
                "hold": "Pinch detected. Keep holding.",
                "release": "Release the pinch before the next shortcut.",
            }[self._engine.pinch_phase]
        return events

    def _capture_loop(self, camera_index: int) -> None:
        camera = None
        try:
            import cv2
            import mediapipe as mp
            from mediapipe.tasks import python
            from mediapipe.tasks.python import vision

            camera = cv2.VideoCapture(camera_index, cv2.CAP_DSHOW)
            if not camera.isOpened():
                camera.release()
                camera = cv2.VideoCapture(camera_index)
            if not camera.isOpened():
                self._publish_error("Could not open the webcam. Check Windows camera permissions.")
                return
            camera.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
            camera.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)
            camera.set(cv2.CAP_PROP_BUFFERSIZE, 1)
            options = vision.HandLandmarkerOptions(
                base_options=python.BaseOptions(model_asset_path=str(MODEL_PATH)),
                running_mode=vision.RunningMode.VIDEO,
                num_hands=2,
                min_hand_detection_confidence=0.5,
                min_hand_presence_confidence=0.5,
                min_tracking_confidence=0.45,
            )
            recovery_options = vision.HandLandmarkerOptions(
                base_options=python.BaseOptions(model_asset_path=str(MODEL_PATH)),
                running_mode=vision.RunningMode.IMAGE,
                num_hands=2,
                min_hand_detection_confidence=0.45,
                min_hand_presence_confidence=0.45,
            )
            processed = 0
            window_started = time.perf_counter()
            last_timestamp = -1
            last_recovery = -RECOVERY_INTERVAL_MS
            last_hand = -RECENT_HAND_MS
            failed_reads = 0
            with (
                vision.HandLandmarker.create_from_options(options) as model,
                vision.HandLandmarker.create_from_options(recovery_options) as recovery_model,
            ):
                with self._lock:
                    if self._stop.is_set():
                        return
                    self._set(camera="on", error=None)
                while not self._stop.is_set():
                    ok, frame = camera.read()
                    if self._stop.is_set():
                        break
                    if not ok:
                        failed_reads += 1
                        with self._lock:
                            if not self._stop.is_set() and self._control_mode == "desktop":
                                self._update_intent([], 1, int(time.monotonic() * 1000))
                        if failed_reads >= 4:
                            self._publish_error("Webcam stopped returning frames.")
                            break
                        self._stop.wait(0.04)
                        continue
                    failed_reads = 0
                    captured = time.perf_counter()
                    frame = cv2.flip(frame, 1)
                    rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                    image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
                    timestamp = max(int(time.monotonic() * 1000), last_timestamp + 1)
                    last_timestamp = timestamp
                    hands = hand_observations(model.detect_for_video(image, timestamp))
                    if not hands and (timestamp - last_hand < RECENT_HAND_MS
                                      or timestamp - last_recovery >= RECOVERY_INTERVAL_MS):
                        last_recovery = timestamp
                        hands = recover_hands(recovery_model, rgb)
                    if self._stop.is_set():
                        break
                    if hands:
                        last_hand = timestamp

                    processed += 1
                    now = time.perf_counter()
                    elapsed = now - window_started
                    fps = processed / elapsed if elapsed > 0 else None
                    if elapsed >= 1.0:
                        processed = 0
                        window_started = now

                    frame_height, frame_width = frame.shape[:2]
                    with self._lock:
                        if self._stop.is_set():
                            break
                        events = self._update_intent(hands, frame_width / frame_height, timestamp)
                        snapshot = self._set(
                            camera="on", tracking=bool(hands), hands=hands,
                            fps=round(fps, 1) if fps is not None else None,
                            latency_ms=round((time.perf_counter() - captured) * 1000, 1),
                            width=frame_width, height=frame_height, armed=self._engine.armed,
                            control_mode=self._control_mode, error=None,
                        )
                        self._safe_publish({"type": "frame", "state": snapshot, "events": [event.__dict__ for event in events]})
        except Exception as error:
            self._publish_error(f"Vision pipeline failed: {error}")
        finally:
            if camera is not None:
                camera.release()
            with self._lock:
                self._reset_controls("Camera stopped")
                self._set(camera="error" if self.status["error"] else "off", tracking=False, hands=[])

    def _publish_error(self, message: str) -> None:
        with self._lock:
            self._stop.set()
            self._reset_controls(message)
            snapshot = self._set(camera="error", tracking=False, hands=[], error=message)
        self._safe_publish({"type": "state", "state": snapshot})

    def _safe_publish(self, message: dict[str, Any]) -> None:
        try:
            self.publish(message)
        except RuntimeError:
            pass
