from __future__ import annotations

from dataclasses import dataclass
from math import hypot
from typing import Literal


@dataclass(frozen=True)
class HandFrame:
    landmarks: list[tuple[float, float]]
    confidence: float = 1.0
    aspect: float = 1.0

    @property
    def pinch_ratio(self) -> float:
        if len(self.landmarks) < 10:
            return 1.0
        thumb, index = self.landmarks[4], self.landmarks[8]
        wrist, middle_base = self.landmarks[0], self.landmarks[9]
        palm_scale = self.distance(wrist, middle_base)
        if palm_scale <= 1e-6:
            return 1.0
        return self.distance(thumb, index) / palm_scale

    def distance(self, a: tuple[float, float], b: tuple[float, float]) -> float:
        return hypot((a[0] - b[0]) * self.aspect, a[1] - b[1])


@dataclass(frozen=True)
class IntentEvent:
    kind: Literal["tracking", "gesture", "action", "safety"]
    name: str
    timestamp_ms: int
    detail: str = ""


class IntentEngine:
    """Converts hand observations into app-scoped intents; never emits OS input."""

    PINCH_ENTER = 0.25
    PINCH_EXIT = 0.40
    HOLD_MS = 150
    COOLDOWN_MS = 400
    TRACKING_LOSS_MS = 900

    def __init__(self, pinch_threshold: float = PINCH_ENTER, hold_ms: int = HOLD_MS,
                 require_release_after_loss: bool = False) -> None:
        self.pinch_enter = pinch_threshold
        self.pinch_exit = pinch_threshold + 0.15
        self.hold_ms = hold_ms
        self.require_release_after_loss = require_release_after_loss
        self.armed = False
        self.pinch_active = False
        self._pinch_started_ms: int | None = None
        self._last_action_ms = -self.COOLDOWN_MS
        self._action_fired = False
        self._tracking_lost_ms: int | None = None
        self._awaiting_release = False

    def arm(self, timestamp_ms: int, require_release: bool = False) -> IntentEvent:
        was_pinching = self.pinch_active or require_release
        self.armed = True
        self.pinch_active = False
        self._pinch_started_ms = None
        self._action_fired = False
        self._awaiting_release = was_pinching
        self._tracking_lost_ms = None
        return IntentEvent("safety", "armed", timestamp_ms, "In-app controls enabled")

    @property
    def pinch_phase(self) -> Literal["open", "ready", "hold", "release"]:
        if self._awaiting_release:
            return "open"
        if self._action_fired:
            return "release"
        return "hold" if self.pinch_active else "ready"

    def disarm(self, timestamp_ms: int, reason: str = "User paused controls") -> IntentEvent:
        self.armed = False
        self.pinch_active = False
        self._pinch_started_ms = None
        self._action_fired = False
        self._awaiting_release = False
        return IntentEvent("safety", "disarmed", timestamp_ms, reason)

    def update(self, frame: HandFrame | None, timestamp_ms: int) -> list[IntentEvent]:
        if frame is None:
            if self._tracking_lost_ms is None:
                self._tracking_lost_ms = timestamp_ms
                self.pinch_active = False
                self._pinch_started_ms = None
                self._action_fired = False
                if self.require_release_after_loss:
                    self._awaiting_release = True
            if self.armed and timestamp_ms - self._tracking_lost_ms >= self.TRACKING_LOSS_MS:
                self.disarm(timestamp_ms, "Tracking lost; controls released")
                return [IntentEvent("safety", "tracking_lost", timestamp_ms)]
            return []

        self._tracking_lost_ms = None
        events = [IntentEvent("tracking", "hand_detected", timestamp_ms)]
        ratio = frame.pinch_ratio

        if ratio >= self.pinch_exit:
            self.pinch_active = False
            self._pinch_started_ms = None
            self._action_fired = False
            self._awaiting_release = False
            return events

        if self._awaiting_release:
            return events

        if not self.pinch_active and ratio > self.pinch_enter:
            return events

        if not self.pinch_active:
            self.pinch_active = True
            self._pinch_started_ms = timestamp_ms
            self._action_fired = False
            events.append(IntentEvent("gesture", "pinch", timestamp_ms, "Pinch detected"))

        held_ms = timestamp_ms - (
            self._pinch_started_ms if self._pinch_started_ms is not None else timestamp_ms
        )
        if (
            self.armed
            and not self._action_fired
            and held_ms >= self.hold_ms
            and timestamp_ms - self._last_action_ms >= self.COOLDOWN_MS
        ):
            self._last_action_ms = timestamp_ms
            self._action_fired = True
            events.append(IntentEvent("action", "select", timestamp_ms, "In-app select"))
        return events
