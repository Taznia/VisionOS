import type { Hand } from "../types";

const bones = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15],
  [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17]
];

export default function HandViz({ hand, className = "", fillStage = false }: {
  hand?: Hand;
  className?: string;
  fillStage?: boolean;
}) {
  if (!hand) {
    return (
      <div className={`tracking-empty ${className}`}>
        <div className="hand-placeholder"><span /></div>
        <strong>Hand not detected</strong>
      </div>
    );
  }

  return (
    <svg
      className={`hand-viz ${className}`}
      viewBox="0 0 100 100"
      preserveAspectRatio={fillStage ? "none" : "xMidYMid meet"}
      role="img"
      aria-label={`${hand.label} hand landmarks`}
    >
      {bones.map(([from, to]) => (
        <line
          key={`${from}-${to}`}
          x1={hand.landmarks[from][0] * 100}
          y1={hand.landmarks[from][1] * 100}
          x2={hand.landmarks[to][0] * 100}
          y2={hand.landmarks[to][1] * 100}
        />
      ))}
      {hand.landmarks.map(([x, y], index) => (
        <circle key={index} cx={x * 100} cy={y * 100} r={index === 0 ? 2.2 : 1.5} />
      ))}
    </svg>
  );
}
