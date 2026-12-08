import { describe, expect, it } from "vitest";
import { WorkspaceHandTracker } from "../src/handTracking";
import type { Hand } from "../src/types";

function hand(wristX: number, tipX = wristX, label = "Right"): Hand {
  const landmarks = Array.from({ length: 21 }, (): [number, number] => [wristX, 0.5]);
  landmarks[8] = [tipX, 0.3];
  return { label, confidence: 0.95, landmarks };
}

describe("workspace tracking", () => {
  it("dampens small fingertip jitter and adapts to a deliberate movement", () => {
    const tracker = new WorkspaceHandTracker();
    tracker.update([hand(0.4)], 0, 4 / 3);
    const [jitter] = tracker.update([hand(0.4, 0.405)], 65, 4 / 3);
    expect(jitter.landmarks[8][0]).toBeLessThan(0.403);

    const [swipe] = tracker.update([hand(0.48, 0.54)], 130, 4 / 3);
    expect(swipe.landmarks[8][0]).toBeGreaterThan(0.485);
  });

  it("keeps a hand's identity through a brief dropout and expires it after a longer gap", () => {
    const tracker = new WorkspaceHandTracker();
    const [original] = tracker.update([hand(0.3)], 0, 4 / 3);
    expect(tracker.update([], 65, 4 / 3)[0]).toMatchObject({ id: original.id, observed: false });
    expect(tracker.update([hand(0.32, 0.32, "Left")], 125, 4 / 3)[0]).toMatchObject({ id: original.id, observed: true });
    expect(tracker.update([], 345, 4 / 3)[0]).toMatchObject({ id: original.id, observed: false, observedAt: 125 });
    expect(tracker.update([], 560, 4 / 3)).toEqual([]);
    expect(tracker.update([hand(0.32)], 575, 4 / 3)[0].id).not.toEqual(original.id);
  });

  it("keeps both hands in order if the detector reverses their order", () => {
    const tracker = new WorkspaceHandTracker();
    const initial = tracker.update([hand(0.25), hand(0.7, 0.7, "Left")], 0, 4 / 3);
    const moved = tracker.update([hand(0.71, 0.71, "Left"), hand(0.26)], 65, 4 / 3);
    expect(moved.map((item) => item.id)).toEqual(initial.map((item) => item.id));
  });
});
