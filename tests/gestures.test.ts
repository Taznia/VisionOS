import { describe, expect, it } from "vitest";
import { getTwoHandMotion, getTwoHandPose, pinchRatio } from "../src/gestures";
import type { Hand } from "../src/types";

function hand(wrist: [number, number], pinchGap = 0.1): Hand {
  const landmarks = Array.from({ length: 21 }, (): [number, number] => [0, 0]);
  landmarks[0] = wrist;
  landmarks[4] = [0, 0];
  landmarks[8] = [pinchGap, 0];
  landmarks[9] = [0, 1];
  return { landmarks, label: "Right", confidence: 1 };
}

describe("gesture controls", () => {
  it("measures pinch relative to palm size", () => {
    expect(pinchRatio(hand([0, 0], 0.2))).toBeCloseTo(0.2);
    expect(pinchRatio()).toBe(1);
  });

  it("corrects normalized pinch distances for the camera aspect ratio", () => {
    expect(pinchRatio(hand([0, 0], 0.2), 4 / 3)).toBeCloseTo(0.2 * 4 / 3);
  });

  it("requires both hands to pinch before creating a transform pose", () => {
    expect(getTwoHandPose([hand([0, 0])])).toBeNull();
    expect(getTwoHandPose([hand([0, 0]), hand([1, 0], 0.5)])).toBeNull();
    expect(getTwoHandPose([hand([0, 0]), hand([0.4, 0])])).toMatchObject({
      x: 0.2,
      y: 0,
      distance: 0.4
    });
  });

  it("maps two-hand movement to translation, scaling, and rotation", () => {
    const previous = { x: 0.2, y: 0, distance: 0.4, angle: 0 };
    const current = { x: 0.4, y: 0.2, distance: 0.8, angle: Math.PI / 4 };

    const motion = getTwoHandMotion(previous, current);
    expect(motion.scaleFactor).toBeCloseTo(2);
    expect(motion.translateX).toBeCloseTo(-1);
    expect(motion.translateY).toBeCloseTo(-0.8);
    expect(motion.rotateX).toBeCloseTo(0.6);
    expect(motion.rotateY).toBeCloseTo(-0.6);
    expect(motion.rotateZ).toBeCloseTo(Math.PI / 4);
  });

  it("keeps the two-hand angle stable when tracking order changes", () => {
    const left = { ...hand([0.2, 0.3]), label: "Left" };
    const right = hand([0.5, 0.6]);
    expect(getTwoHandPose([left, right])).not.toBeNull();
    expect(getTwoHandPose([left, right])).toEqual(getTwoHandPose([right, left]));
  });
});
