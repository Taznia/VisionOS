import { describe, expect, it } from "vitest";
import { AirPen } from "../src/airPen";
import type { WorkspaceHand } from "../src/handTracking";

const size = { width: 800, height: 600 };

function frame(at: number, { x = 0.4, fingerShift = 0, pinch = 0.18, observed = true, id = 1 } = {}): WorkspaceHand {
  const landmarks = Array.from({ length: 21 }, (): [number, number] => [x, 0.6]);
  landmarks[4] = [x - 0.005, 0.4];
  landmarks[8] = [x + 0.005 + fingerShift, 0.4];
  return { id, label: "Right", confidence: 1, observed, observedAt: at, pinch, landmarks };
}

function observe(pen: AirPen, at: number, options?: Parameters<typeof frame>[1]) {
  return pen.update([frame(at, options)], at, size, true, 0.3)!;
}

function beginStroke(pen: AirPen) {
  observe(pen, 0);
  return observe(pen, 70);
}

describe("Air Canvas pen", () => {
  it("dampens fingertip jitter and follows deliberate movement at 14 FPS", () => {
    const pen = new AirPen();
    const start = beginStroke(pen);
    const jitter = observe(pen, 140, { fingerShift: 0.025 });
    expect(jitter.point).toEqual(start.point);
    const move = observe(pen, 210, { x: 0.48 });
    expect(move.point.x).toBeGreaterThan(0.46);
    expect(move.stroke).toBe(start.stroke);
  });

  it("requires a pinch across distinct observations to start a stroke", () => {
    const pen = new AirPen();
    observe(pen, 0, { pinch: 0.7 });
    expect(observe(pen, 70).stroke).toBeNull();
    expect(observe(pen, 70).stroke).toBeNull();
    expect(observe(pen, 140, { pinch: 0.7 }).stroke).toBeNull();
    expect(observe(pen, 210).stroke).toBeNull();
    expect(observe(pen, 280).stroke).not.toBeNull();
  });

  it("ignores one borderline release frame and lifts immediately on a clear release", () => {
    const pen = new AirPen();
    const start = beginStroke(pen);
    expect(start.stroke).not.toBeNull();
    expect(observe(pen, 140, { pinch: 0.48, fingerShift: 0.09 })).toEqual(start);
    expect(observe(pen, 210).stroke).toBe(start.stroke);
    expect(observe(pen, 280, { pinch: 0.55, fingerShift: 0.15 }).stroke).toBeNull();
    const reposition = observe(pen, 350, { pinch: 0.65, x: 0.70 });
    expect(reposition.stroke).toBeNull();
  });

  it("lifts when a borderline release persists across frames", () => {
    const pen = new AirPen();
    const start = beginStroke(pen);
    expect(observe(pen, 140, { pinch: 0.46 }).stroke).toBe(start.stroke);
    expect(observe(pen, 210, { pinch: 0.46 }).stroke).toBeNull();
  });

  it("holds the original hand through brief occlusion and avoids connecting a large jump", () => {
    const pen = new AirPen();
    const start = beginStroke(pen);
    const otherHand = frame(105, { id: 2, x: 0.7 });
    expect(pen.update([frame(70, { observed: false }), otherHand], 105, size, true, 0.3)).toEqual(start);
    expect(observe(pen, 140, { x: 0.42 }).stroke).toBe(start.stroke);
    pen.update([frame(140, { observed: false })], 175, size, true, 0.3);
    expect(observe(pen, 210, { x: 0.8 }).stroke).toBeNull();
    expect(observe(pen, 280, { x: 0.8 }).stroke).toBeNull();
    const resumed = observe(pen, 350, { x: 0.8 });
    expect(resumed.stroke).not.toBeNull();
    expect(resumed.stroke).not.toBe(start.stroke);
  });

  it("keeps the stroke on a slower camera while the hand stays visible", () => {
    const pen = new AirPen();
    const start = beginStroke(pen);
    const next = observe(pen, 310, { x: 0.42 });
    expect(next.stroke).toBe(start.stroke);
  });

  it("draws with an open hand in continuous ink mode and resets after tracking expires", () => {
    const pen = new AirPen();
    const start = pen.update([frame(0, { pinch: 0.8 })], 0, size, false, 0.3)!;
    expect(start.stroke).not.toBeNull();
    expect(pen.update([frame(0, { pinch: 0.8, observed: false })], 200, size, false, 0.3)).toBeNull();
    expect(pen.update([frame(250, { pinch: 0.8 })], 250, size, false, 0.3)?.stroke).not.toBe(start.stroke);
  });
});
