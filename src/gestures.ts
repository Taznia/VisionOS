import type { Hand } from "./types";

export const DEFAULT_PINCH_THRESHOLD = 0.32;

export type TwoHandPose = {
  x: number;
  y: number;
  distance: number;
  angle: number;
};

export type TwoHandMotion = {
  scaleFactor: number;
  translateX: number;
  translateY: number;
  rotateX: number;
  rotateY: number;
  rotateZ: number;
};

export function pinchRatio(hand?: Hand, frameAspect = 1): number {
  if (!hand || hand.landmarks.length < 10) return 1;
  const points = hand.landmarks;
  const gap = Math.hypot((points[4][0] - points[8][0]) * frameAspect, points[4][1] - points[8][1]);
  const palm = Math.hypot((points[0][0] - points[9][0]) * frameAspect, points[0][1] - points[9][1]);
  return palm > 1e-6 ? gap / palm : 1;
}

export function isPinching(hand: Hand | undefined, threshold = DEFAULT_PINCH_THRESHOLD): boolean {
  return pinchRatio(hand) < threshold;
}

export function getTwoHandPose(
  hands: Hand[],
  pinchThreshold = DEFAULT_PINCH_THRESHOLD,
  frameAspect = 1
): TwoHandPose | null {
  if (hands.length < 2 || hands.slice(0, 2).some((hand) => pinchRatio(hand, frameAspect) >= pinchThreshold)) {
    return null;
  }
  const [first, second] = hands;
  const firstKey = "id" in first && typeof first.id === "number" ? first.id : first.label;
  const secondKey = "id" in second && typeof second.id === "number" ? second.id : second.label;
  const [a, b] = firstKey <= secondKey ? [first, second] : [second, first];
  const ax = a.landmarks[0]?.[0] ?? 0;
  const ay = a.landmarks[0]?.[1] ?? 0;
  const bx = b.landmarks[0]?.[0] ?? 0;
  const by = b.landmarks[0]?.[1] ?? 0;
  const distance = Math.hypot((bx - ax) * frameAspect, by - ay);
  if (distance < 0.035) return null;
  return {
    x: (ax + bx) / 2,
    y: (ay + by) / 2,
    distance,
    angle: Math.atan2(by - ay, (bx - ax) * frameAspect)
  };
}

export function getTwoHandMotion(previous: TwoHandPose, current: TwoHandPose): TwoHandMotion {
  const angle = ((current.angle - previous.angle + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  return {
    scaleFactor: previous.distance > 1e-6 ? current.distance / previous.distance : 1,
    translateX: (previous.x - current.x) * 5,
    translateY: (previous.y - current.y) * 4,
    rotateX: (current.y - previous.y) * 3,
    rotateY: (previous.x - current.x) * 3,
    rotateZ: angle
  };
}
