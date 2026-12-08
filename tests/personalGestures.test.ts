import { expect, it } from "vitest";
import { calibrate, matchPose, PoseIntent, poseFeatures } from "../src/personalGestures";
import type { GestureBinding } from "../src/personalGestures";
import type { Hand } from "../src/types";

it("recognizes the same pose when translated, scaled or rotated", () => {
  const landmarks = Array.from({ length: 21 }, (_, index): [number, number] => [index * 0.02, index * 0.01]);
  const original: Hand = { landmarks, label: "Right", confidence: 1 };
  const shifted: Hand = { ...original, landmarks: landmarks.map(([x, y]) => [0.1 - y / 2, 0.3 + x / 2]) };
  const examples = Array.from({ length: 3 }, () => poseFeatures(original, 1)!);
  const binding: GestureBinding = { id: "first", name: "Test", context: "Workspace only", action: "Open air canvas", examples };
  expect(matchPose(poseFeatures(shifted, 1)!, [binding], 0.1)).toBe(binding);
  expect(matchPose(poseFeatures(shifted, 1)!, [binding, { ...binding, id: "other" }], 0.1)).toBeNull();
});

it("requires neutral, a continuous hold, and a release between actions", () => {
  const intent = new PoseIntent();
  expect(intent.update("pose", 0, 200)).toBe(false);
  intent.update(null, 50, 200);
  intent.update("pose", 100, 200);
  expect(intent.update("pose", 299, 200)).toBe(false);
  expect(intent.update("pose", 300, 200)).toBe(true);
  expect(intent.update("pose", 400, 200)).toBe(false);
  intent.update(null, 450, 200);
  intent.update("pose", 500, 200);
  expect(intent.update("pose", 800, 200)).toBe(false);
});

it("calibrates the pinch limit and scales measured jitter to palm length", () => {
  const open = Array.from({ length: 10 }, (_, index) => ({ ratio: 0.9, palm: 0.2, x: 0.5 + (index % 2) * 0.02, y: 0.6 }));
  const pinched = open.map((frame) => ({ ...frame, ratio: 0.16 }));
  const profile = calibrate(open, pinched);
  expect(profile?.pinch).toBeCloseTo(0.382);
  expect(profile?.jitter).toBeCloseTo(0.1);
  expect(calibrate(open, open)).toBeNull();
});
