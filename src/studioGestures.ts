import type { WorkspaceHand } from "./handTracking";

export type GrabCount = 0 | 1 | 2;
type Pinch = { since: number | null };
type Pose = { x: number; y: number; angle: number; distance: number };

export const STUDIO_TRACKING_TIMEOUT_MS = 500;

function getPinchPoint(hand: WorkspaceHand) {
  const [thumbX, thumbY] = hand.landmarks[4];
  const [indexX, indexY] = hand.landmarks[8];
  return { x: (thumbX + indexX) / 2, y: (thumbY + indexY) / 2 };
}

function getPose(first: WorkspaceHand, second: WorkspaceHand | undefined, aspect: number): Pose {
  const a = getPinchPoint(first);
  if (second) {
    const b = getPinchPoint(second);
    const dx = (b.x - a.x) * aspect;
    const dy = b.y - a.y;
    const distance = Math.hypot(dx, dy);
    if (distance >= 0.06) return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, angle: Math.atan2(dy, dx), distance };
  }
  const [wx, wy] = first.landmarks[0];
  const [x, y] = [5, 9, 13].reduce(([x, y], index) => [
    x + (first.landmarks[index][0] - wx) / 3,
    y + (first.landmarks[index][1] - wy) / 3
  ], [0, 0]);
  return { ...a, angle: Math.atan2(y, x * aspect), distance: 0 };
}

export class StudioGesture {
  private pinches = new Map<number, Pinch>();
  private anchor: { key: string; pose: Pose } | null = null;
  private lastFrame = -Infinity;

  reset() {
    this.pinches.clear();
    this.anchor = null;
    this.lastFrame = -Infinity;
  }

  expire(now: number) {
    if (now - this.lastFrame <= STUDIO_TRACKING_TIMEOUT_MS) return false;
    this.reset();
    return true;
  }

  update(hands: WorkspaceHand[], now: number, aspect: number, threshold: number, holdMs: number) {
    this.expire(now);
    this.lastFrame = now;
    const openOrHeld = new Map<number, Pinch>();
    const gripped: WorkspaceHand[] = [];
    for (const hand of hands) {
      if (!hand.observed) continue;
      const pinch = this.pinches.get(hand.id);
      const ratio = hand.pinch;
      if (ratio >= threshold + 0.1) {
        openOrHeld.set(hand.id, { since: null });
      } else if (pinch) {
        if (ratio <= threshold && pinch.since === null) pinch.since = now;
        openOrHeld.set(hand.id, pinch);
        if (pinch.since !== null && now - pinch.since >= holdMs) gripped.push(hand);
      }
    }
    this.pinches = openOrHeld;
    const [first, second] = gripped.sort((a, b) => a.id - b.id);
    if (!first) {
      this.anchor = null;
      return { count: 0 as GrabCount };
    }

    const pose = getPose(first, second, aspect);
    const count: GrabCount = second && pose.distance > 0 ? 2 : 1;
    const key = count === 2 ? `${first.id}/${second.id}` : String(first.id);
    const previous = this.anchor?.key === key ? this.anchor.pose : null;
    if (!previous) {
      this.anchor = { key, pose };
      return { count };
    }

    const angle = Math.atan2(Math.sin(pose.angle - previous.angle), Math.cos(pose.angle - previous.angle));
    const still = Math.hypot((pose.x - previous.x) * aspect, pose.y - previous.y) < 0.0025;
    const turning = Math.abs(angle) >= 0.012 ? angle : 0;
    const ratio = count === 2 ? pose.distance / previous.distance : 1;
    const scale = Math.abs(ratio - 1) >= 0.009 ? ratio : 1;
    // Keep the previous anchor inside a dead zone so slow, deliberate motion can accumulate.
    this.anchor = { key, pose: {
      x: still ? previous.x : pose.x,
      y: still ? previous.y : pose.y,
      angle: turning ? pose.angle : previous.angle,
      distance: scale === 1 ? previous.distance : pose.distance,
    } };
    return {
      count,
      motion: {
        x: still ? 0 : (pose.x - previous.x) * 7,
        y: still ? 0 : (previous.y - pose.y) * 5,
        rx: count === 1 ? turning * 0.6 : 0,
        ry: count === 1 ? -turning * 1.7 : 0,
        rz: -turning,
        scale
      }
    };
  }
}
