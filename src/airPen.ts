import type { WorkspaceHand } from "./handTracking";

export type Point = { x: number; y: number };
type Size = { width: number; height: number };
type PenSample = { id: number; point: Point; stroke: symbol | null };

const TRACKING_GRACE_MS = 180;
const MAX_FRAME_GAP_MS = 300;
const RELEASE_MS = 65;

function distance(a: Point, b: Point, size: Size) {
  return Math.hypot((a.x - b.x) * size.width, (a.y - b.y) * size.height);
}

function clamp(value: number) {
  return Math.max(0, Math.min(1, value));
}

export class AirPen {
  private sample: PenSample | null = null;
  private lastSeen = 0;
  private releaseSince: number | null = null;
  private pinchCandidate = false;
  private pinchOffset: Point | null = null;
  private missing = false;

  reset() {
    this.sample = null;
    this.releaseSince = null;
    this.pinchCandidate = false;
    this.pinchOffset = null;
    this.missing = false;
  }

  update(hands: WorkspaceHand[], now: number, size: Size, pinchOnly: boolean, threshold: number): PenSample | null {
    const tracked = hands.find(({ id }) => id === this.sample?.id);
    if (this.sample && tracked && now - this.lastSeen <= TRACKING_GRACE_MS && !tracked.observed) {
      this.missing = true;
      this.releaseSince = null;
      this.pinchCandidate = false;
      return this.sample;
    }

    const hand = tracked?.observed ? tracked : hands.find(({ observed }) => observed);
    if (!hand) {
      this.reset();
      return null;
    }
    const elapsed = hand.observedAt - this.lastSeen;
    const maxGap = this.missing ? TRACKING_GRACE_MS : MAX_FRAME_GAP_MS;
    if (hand.id !== this.sample?.id || elapsed > maxGap) this.reset();
    if (this.sample && elapsed <= 0) return this.sample;
    this.lastSeen = hand.observedAt;
    const [tipX, tipY] = hand.landmarks[8];
    const previous = this.sample;
    const wasPinching = this.pinchOffset !== null;

    if (pinchOnly && wasPinching && hand.pinch >= threshold + 0.1) {
      this.releaseSince ??= hand.observedAt;
      // Hold the pen still during release so opening the fingers cannot flick the stroke.
      const clearlyOpen = hand.pinch >= threshold + 0.22;
      if (!clearlyOpen && hand.observedAt - this.releaseSince < RELEASE_MS) return previous;
      this.pinchOffset = null;
    } else {
      this.releaseSince = null;
    }

    const closing = pinchOnly && hand.pinch < threshold;
    const startPinch = closing && this.pinchCandidate;
    this.pinchCandidate = closing;
    let target = { x: tipX, y: tipY };
    if (pinchOnly && (this.pinchOffset || startPinch)) {
      const [thumbX, thumbY] = hand.landmarks[4];
      const [baseX, baseY] = hand.landmarks[5];
      const [middleX, middleY] = hand.landmarks[9];
      // Blend the contact point with the palm so squeezing harder moves the pen less.
      const x = (tipX + thumbX) * 0.175 + (baseX + middleX) * 0.325;
      const y = (tipY + thumbY) * 0.175 + (baseY + middleY) * 0.325;
      this.pinchOffset ??= {
        x: (previous?.point.x ?? tipX) - x,
        y: (previous?.point.y ?? tipY) - y
      };
      target = { x: x + this.pinchOffset.x, y: y + this.pinchOffset.y };
    } else {
      this.pinchOffset = null;
    }
    target = { x: clamp(target.x), y: clamp(target.y) };
    const inking = !pinchOnly || this.pinchOffset !== null;
    const travel = previous ? distance(previous.point, target, size) : 0;
    if (this.missing && travel > Math.min(size.width, size.height) * 0.15) {
      // Large jumps after occlusion should start a fresh stroke.
      this.reset();
      this.lastSeen = hand.observedAt;
      this.sample = { id: hand.id, point: target, stroke: null };
      return this.sample;
    }
    this.missing = false;

    // Filter small movements in canvas pixels. A faster response preserves longer strokes.
    const radius = pinchOnly ? 4 : 2.5;
    let point = target;
    if (previous) {
      const responseMs = pinchOnly ? Math.max(36, 115 - travel * 1.5) : Math.max(18, 70 - travel * 2);
      const smoothing = 1 - Math.exp(-Math.max(8, elapsed) / responseMs);
      const weight = travel > radius ? (1 - radius / travel) * smoothing : 0;
      point = {
        x: previous.point.x + (target.x - previous.point.x) * weight,
        y: previous.point.y + (target.y - previous.point.y) * weight
      };
    }
    const stroke = inking ? (previous?.stroke ?? Symbol()) : null;
    this.sample = { id: hand.id, point, stroke };
    return this.sample;
  }
}
