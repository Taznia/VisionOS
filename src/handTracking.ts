import type { Hand } from "./types";
import { pinchRatio } from "./gestures";

type Landmark = Hand["landmarks"][number];

export type WorkspaceHand = Hand & {
  id: number;
  observed: boolean;
  observedAt: number;
  pinch: number;
};

type Track = {
  hand: WorkspaceHand;
  raw: Hand["landmarks"];
  velocity: Landmark[];
  seenAt: number;
};

const MAX_GAP_MS = 420;

function distance(a: Landmark, b: Landmark, aspect: number) {
  return Math.hypot((a[0] - b[0]) * aspect, a[1] - b[1]);
}

function filterWeight(seconds: number, cutoff: number) {
  return 1 - Math.exp(-2 * Math.PI * cutoff * seconds);
}

export class WorkspaceHandTracker {
  private tracks: Track[] = [];
  private nextId = 0;

  reset() {
    this.tracks = [];
  }

  update(hands: Hand[], now: number, aspect: number): WorkspaceHand[] {
    this.tracks = this.tracks.filter((track) => now - track.seenAt <= MAX_GAP_MS);
    const candidates = this.tracks.flatMap((track) => hands.flatMap((hand, index) => {
      const wrist = hand.landmarks[0];
      if (!wrist) return [];
      const travel = distance(wrist, track.raw[0], aspect);
      const labelPenalty = hand.label === track.hand.label ? 0 : 0.025;
      return travel <= 0.3 ? [{ track, index, score: travel + labelPenalty }] : [];
    })).sort((a, b) => a.score - b.score);

    const matches = new Map<number, Track>();
    const used = new Set<Track>();
    for (const { track, index } of candidates) {
      if (used.has(track) || matches.has(index)) continue;
      matches.set(index, track);
      used.add(track);
    }

    const observed = hands.flatMap((hand, index): Track[] => {
      if (hand.landmarks.length !== 21) return [];
      const previous = matches.get(index);
      const elapsed = previous ? Math.max(0.01, (now - previous.seenAt) / 1000) : 0;
      const velocityWeight = filterWeight(elapsed, 1.1);
      const velocity: Landmark[] = hand.landmarks.map(([x, y], joint) => {
        if (!previous) return [0, 0];
        const [oldX, oldY] = previous.raw[joint];
        const [vx, vy] = previous.velocity[joint];
        return [vx + ((x - oldX) / elapsed - vx) * velocityWeight, vy + ((y - oldY) / elapsed - vy) * velocityWeight];
      });
      const landmarks = hand.landmarks.map(([x, y], joint): Landmark => {
        if (!previous) return [x, y];
        const [vx, vy] = velocity[joint];
        // Keep a steady hand still while letting the pen catch up during deliberate movement.
        const speed = Math.hypot(vx * aspect, vy);
        const weight = filterWeight(elapsed, 1.15 + Math.min(9, 6 * speed));
        const [oldX, oldY] = previous.hand.landmarks[joint];
        return [oldX + (x - oldX) * weight, oldY + (y - oldY) * weight];
      });
      return [{
        raw: hand.landmarks,
        velocity,
        seenAt: now,
        hand: { ...hand, landmarks, id: previous?.hand.id ?? this.nextId++, observed: true, observedAt: now, pinch: pinchRatio(hand, aspect) }
      }];
    });

    const missing = this.tracks.filter((track) => !used.has(track)).slice(0, Math.max(0, 2 - observed.length));
    this.tracks = [...observed, ...missing.map((track) => ({ ...track, hand: { ...track.hand, observed: false } }))]
      .sort((a, b) => a.hand.id - b.hand.id);
    return this.tracks.map((track) => track.hand);
  }
}
