import type { Preferences } from "./accountStorage";
import { pinchRatio } from "./gestures";
import type { Hand } from "./types";

export const contexts = ["All gesture views", "Workspace only", "3D studio only"] as const;
export const actions = ["Open workspace", "Open air canvas", "Open 3D studio", "Disarm controls"] as const;
export const MIN_EXAMPLES = 3;

export type GestureBinding = {
  id: string;
  name: string;
  context: typeof contexts[number];
  action: typeof actions[number];
  examples: number[][];
};

export function poseFeatures(hand: Hand, aspect: number): number[] | null {
  if (hand.landmarks.length !== 21) return null;
  const [wx, wy] = hand.landmarks[0];
  const dx = (hand.landmarks[9][0] - wx) * aspect;
  const dy = hand.landmarks[9][1] - wy;
  const palm = Math.hypot(dx, dy);
  if (palm < 0.035 || !Number.isFinite(palm)) return null;
  const mirror = hand.label.toLowerCase() === "left" ? -1 : 1;
  const features = hand.landmarks.slice(1).flatMap(([x, y]) => {
    const px = (x - wx) * aspect / palm;
    const py = (y - wy) / palm;
    return [(px * dy - py * dx) / palm * mirror, (px * dx + py * dy) / palm];
  });
  return features.every(Number.isFinite) ? features : null;
}

function poseDistance(a: number[], b: number[]) {
  return Math.sqrt(a.reduce((sum, value, index) => sum + (value - b[index]) ** 2, 0) / a.length);
}

export function matchPose(features: number[], bindings: GestureBinding[], tolerance: number) {
  const ranked = bindings.map((binding) => ({
    binding,
    distance: Math.min(...binding.examples.map((example) => poseDistance(features, example)))
  })).sort((a, b) => a.distance - b.distance);
  const [best, runnerUp] = ranked;
  if (!best || best.distance > tolerance || (runnerUp && runnerUp.distance - best.distance < 0.035)) return null;
  return best.binding;
}

export class PoseIntent {
  private hasNeutral = false;
  private blocked = false;
  private candidate: string | null = null;
  private started = 0;
  private lastFrame = -Infinity;

  reset() {
    this.hasNeutral = false;
    this.blocked = false;
    this.candidate = null;
    this.lastFrame = -Infinity;
  }

  update(pose: string | null, now: number, holdMs: number) {
    if (now - this.lastFrame > 250) {
      this.hasNeutral = false;
      this.candidate = null;
    }
    this.lastFrame = now;
    if (!pose) {
      this.hasNeutral = true;
      this.blocked = false;
      this.candidate = null;
      return false;
    }
    if (!this.hasNeutral || this.blocked) return false;
    if (pose !== this.candidate) {
      this.candidate = pose;
      this.started = now;
      return false;
    }
    if (now - this.started < holdMs) return false;
    this.blocked = true;
    return true;
  }
}

export type Calibration = { pinch: number; pinchLimit: number; jitter: number };
export type CalibrationFrame = { ratio: number; palm: number; x: number; y: number };

export function calibrationFrame(hand: Hand, aspect: number): CalibrationFrame | null {
  if (!poseFeatures(hand, aspect)) return null;
  const [wx, wy] = hand.landmarks[0];
  const [mx, my] = hand.landmarks[9];
  const [x, y] = hand.landmarks[8];
  return { ratio: pinchRatio(hand, aspect), palm: Math.hypot((wx - mx) * aspect, wy - my), x: x * aspect, y };
}

function percentile(values: number[], fraction: number) {
  return [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) * fraction)];
}

export function calibrate(open: CalibrationFrame[], pinched: CalibrationFrame[]): Calibration | null {
  if (open.length < 8 || pinched.length < 8) return null;
  const closed = percentile(pinched.map(({ ratio }) => ratio), 0.8);
  const released = percentile(open.map(({ ratio }) => ratio), 0.2);
  if (closed >= 0.57 || released < 0.35 || released - closed < 0.24) return null;
  const pinch = Math.max(0.14, Math.min(0.58, closed + (released - closed) * 0.3, released - 0.21));
  const pinchLimit = Math.min(0.65, released - 0.17);
  const centerX = percentile(open.map(({ x }) => x), 0.5);
  const centerY = percentile(open.map(({ y }) => y), 0.5);
  const jitter = percentile(open.map(({ x, y, palm }) => Math.hypot(x - centerX, y - centerY) / palm), 0.8);
  return { pinch, pinchLimit, jitter: Math.min(jitter, 0.3) };
}

export function readGestures(storage: Preferences = localStorage): GestureBinding[] {
  try {
    const values: GestureBinding[] = JSON.parse(storage.getItem("visionos.gestures") ?? "[]");
    return values.filter((value) => value && typeof value.id === "string" && typeof value.name === "string"
      && contexts.includes(value.context) && actions.includes(value.action)
      && Array.isArray(value.examples) && value.examples.length >= MIN_EXAMPLES
      && value.examples.every((example) => Array.isArray(example) && example.length === 40 && example.every(Number.isFinite)));
  } catch {
    return [];
  }
}

export function readCalibration(storage: Preferences = localStorage): Calibration | null {
  try {
    const value: Calibration | null = JSON.parse(storage.getItem("visionos.calibration") ?? "null");
    return value && value.pinch >= 0.14 && value.pinch <= 0.58
      && value.pinchLimit >= value.pinch && value.pinchLimit <= 0.65
      && value.jitter >= 0 && value.jitter <= 0.3 ? value : null;
  } catch {
    return null;
  }
}
