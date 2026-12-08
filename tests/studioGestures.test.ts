import { expect, it } from "vitest";
import type { WorkspaceHand } from "../src/handTracking";
import { StudioGesture } from "../src/studioGestures";

function hand(id: number, pinch: number, x = 0.4, palmAngle = 0): WorkspaceHand {
  const landmarks = Array.from({ length: 21 }, (): [number, number] => [x, 0.5]);
  for (const joint of [5, 9, 13]) {
    landmarks[joint] = [x + Math.cos(palmAngle) * 0.1, 0.5 + Math.sin(palmAngle) * 0.1];
  }
  return { id, pinch, landmarks, observed: true, observedAt: 0, confidence: 1, label: "Right" };
}

it("requires a fresh pinch and handles moving, turning, releasing, and tracking loss with one hand", () => {
  const gesture = new StudioGesture();
  const update = (hands: WorkspaceHand[], time: number) => gesture.update(hands, time, 1, 0.32, 100);
  expect(update([hand(1, 0.1)], 0)).toEqual({ count: 0 });
  update([hand(1, 0.7)], 50);
  update([hand(1, 0.1)], 100);
  expect(update([hand(1, 0.1)], 199)).toEqual({ count: 0 });
  expect(update([hand(1, 0.38)], 200)).toEqual({ count: 1 });
  const movement = update([hand(1, 0.1, 0.6, 0.5)], 240);
  expect(movement.motion?.x).toBeCloseTo(1.4);
  expect(movement.motion?.rz).toBeCloseTo(-0.5);
  expect(update([], 260)).toEqual({ count: 0 });
  expect(update([hand(1, 0.1)], 300)).toEqual({ count: 0 });
  expect(gesture.expire(900)).toBe(true);
});

it("rebases the grab as the second hand joins and leaves so switching modes does not move the object", () => {
  const gesture = new StudioGesture();
  const update = (hands: WorkspaceHand[], time: number) => gesture.update(hands, time, 1, 0.32, 100);
  update([hand(1, 0.7), hand(2, 0.7, 0.65)], 0);
  update([hand(1, 0.1), hand(2, 0.7, 0.65)], 50);
  expect(update([hand(1, 0.1), hand(2, 0.7, 0.65)], 150)).toEqual({ count: 1 });
  update([hand(2, 0.1, 0.65), hand(1, 0.1)], 200);
  expect(update([hand(2, 0.1, 0.65), hand(1, 0.1)], 300)).toEqual({ count: 2 });
  expect(update([hand(2, 0.1, 0.9), hand(1, 0.1)], 320).motion?.scale).toBeCloseTo(2);
  expect(update([hand(1, 0.1)], 350)).toEqual({ count: 1 });
  expect(update([hand(1, 0.8)], 370)).toEqual({ count: 0 });
});

it("filters sub-pixel jitter and accumulates slow motion until it is visible", () => {
  const gesture = new StudioGesture();
  const update = (pinch: number, x: number, time: number) =>
    gesture.update([hand(1, pinch, x)], time, 1, 0.32, 50);
  update(0.8, 0.4, 0);
  update(0.1, 0.4, 10);
  update(0.1, 0.4, 60);
  expect(update(0.1, 0.401, 80).motion?.x).toBe(0);
  expect(update(0.1, 0.402, 100).motion?.x).toBe(0);
  expect(update(0.1, 0.404, 120).motion?.x).toBeCloseTo(0.028);
});
