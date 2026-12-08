import { useCallback, useEffect, useRef } from "react";
import type { PointerEvent as ReactPointerEvent, RefObject } from "react";
import type { WorkspaceHand } from "../handTracking";

type Point = { x: number; y: number };
export type Stroke = { color: string; width: number; points: Point[]; smooth?: boolean };

function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export default function AirCanvas({
  hands,
  canvasRef,
  strokesRef,
  drawing,
  paused,
  pinchOnly,
  pinchThreshold,
  clearKey,
  color,
  lineWidth,
  trackingLabel
}: {
  hands: WorkspaceHand[];
  canvasRef: RefObject<HTMLCanvasElement | null>;
  strokesRef: RefObject<Stroke[]>;
  drawing: boolean;
  paused: boolean;
  pinchOnly: boolean;
  pinchThreshold: number;
  clearKey: number;
  color: string;
  lineWidth: number;
  trackingLabel: string;
}) {
  const handStrokeRef = useRef<{ id: number; stroke: Stroke; lastSeenAt: number } | null>(null);
  const pointerStrokeRef = useRef<{ id: number; stroke: Stroke } | null>(null);
  const cursorRef = useRef<HTMLSpanElement>(null);
  const pinching = useRef(false);
  const sizeRef = useRef({ width: 1, height: 1 });

  const paintSegment = useCallback(
    (context: CanvasRenderingContext2D, from: Point, to: Point, stroke: Stroke) => {
      const { width, height } = sizeRef.current;
      context.beginPath();
      context.moveTo(from.x * width, from.y * height);
      context.lineTo(to.x * width, to.y * height);
      context.strokeStyle = stroke.color;
      context.lineWidth = stroke.width;
      context.stroke();
    },
    []
  );

  const paintDot = useCallback((context: CanvasRenderingContext2D, point: Point, stroke: Stroke) => {
    const { width, height } = sizeRef.current;
    context.beginPath();
    context.arc(point.x * width, point.y * height, stroke.width / 2, 0, 2 * Math.PI);
    context.fillStyle = stroke.color;
    context.fill();
  }, []);

  const paintCurve = useCallback((context: CanvasRenderingContext2D, stroke: Stroke, index: number) => {
    const { width, height } = sizeRef.current;
    const previous = stroke.points[index - 1];
    const start = midpoint(stroke.points[index - 2] ?? previous, previous);
    const end = midpoint(previous, stroke.points[index]);
    context.beginPath();
    context.moveTo(start.x * width, start.y * height);
    context.quadraticCurveTo(previous.x * width, previous.y * height, end.x * width, end.y * height);
    context.strokeStyle = stroke.color;
    context.lineWidth = stroke.width;
    context.stroke();
  }, []);

  const paintTail = useCallback((context: CanvasRenderingContext2D, stroke: Stroke) => {
    const last = stroke.points.length - 1;
    if (last < 1) return;
    const tip = stroke.points[last];
    paintSegment(context, midpoint(stroke.points[last - 1], tip), tip, stroke);
  }, [paintSegment]);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const { width, height } = sizeRef.current;
    context.save();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.restore();
    for (const stroke of strokesRef.current) {
      if (stroke.smooth) {
        for (let index = 1; index < stroke.points.length; index += 1) paintCurve(context, stroke, index);
        if (stroke !== handStrokeRef.current?.stroke) paintTail(context, stroke);
        continue;
      }
      if (stroke.points.length === 1) {
        paintDot(context, stroke.points[0], stroke);
        continue;
      }
      context.beginPath();
      context.moveTo(stroke.points[0].x * width, stroke.points[0].y * height);
      for (let index = 1; index < stroke.points.length; index += 1) {
        context.lineTo(stroke.points[index].x * width, stroke.points[index].y * height);
      }
      context.strokeStyle = stroke.color;
      context.lineWidth = stroke.width;
      context.stroke();
    }
  }, [canvasRef, paintCurve, paintDot, paintTail, strokesRef]);

  // Track element size (including DPR changes and layout resizes) and keep strokes.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const applySize = () => {
      const bounds = canvas.getBoundingClientRect();
      const ratio = window.devicePixelRatio || 1;
      const width = Math.max(1, bounds.width);
      const height = Math.max(1, bounds.height);
      sizeRef.current = { width, height };
      canvas.width = Math.max(1, Math.round(width * ratio));
      canvas.height = Math.max(1, Math.round(height * ratio));
      const context = canvas.getContext("2d");
      if (context) {
        context.setTransform(ratio, 0, 0, ratio, 0, 0);
        context.lineCap = "round";
        context.lineJoin = "round";
      }
      redraw();
    };
    applySize();
    const observer = new ResizeObserver(applySize);
    observer.observe(canvas);
    window.addEventListener("resize", applySize);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", applySize);
    };
  }, [canvasRef, redraw]);

  useEffect(() => {
    handStrokeRef.current = null;
    pointerStrokeRef.current = null;
    redraw();
  }, [clearKey, redraw]);

  useEffect(() => {
    const pointer = pointerStrokeRef.current;
    const canvas = canvasRef.current;
    if ((paused || !drawing) && pointer) {
      pointerStrokeRef.current = null;
      if (canvas?.hasPointerCapture(pointer.id)) canvas.releasePointerCapture(pointer.id);
    }
  }, [canvasRef, drawing, paused]);

  useEffect(() => {
    const cursor = cursorRef.current;
    const context = canvasRef.current?.getContext("2d");
    if (!cursor || !context) return;
    const active = handStrokeRef.current;
    const finishStroke = () => {
      if (active) paintTail(context, active.stroke);
      handStrokeRef.current = null;
    };
    const hand = hands.find(({ id, observed }) => observed && id === active?.id) ?? hands.find(({ observed }) => observed);
    const tip = drawing ? hand?.landmarks[8] : undefined;
    cursor.hidden = !tip;
    if (!tip) {
      pinching.current = false;
      finishStroke();
      return;
    }

    const point = { x: Math.min(1, Math.max(0, tip[0])), y: Math.min(1, Math.max(0, tip[1])) };
    cursor.style.left = `${point.x * 100}%`;
    cursor.style.top = `${point.y * 100}%`;
    const stayingPinched = pinching.current && active?.id === hand?.id;
    pinching.current = !paused && Boolean(hand && hand.pinch < pinchThreshold + (stayingPinched ? 0.1 : 0));
    const inking = !paused && (!pinchOnly || pinching.current);
    cursor.classList.toggle("drawing", inking);

    if (!hand || !inking) {
      finishStroke();
      return;
    }
    const previous = active && active.stroke.points[active.stroke.points.length - 1];
    const gap = active ? hand.observedAt - active.lastSeenAt : 0;
    if (!active || !previous || active.id !== hand.id || gap > 300) {
      finishStroke();
      handStrokeRef.current = { id: hand.id, lastSeenAt: hand.observedAt, stroke: { color, width: lineWidth, points: [point], smooth: true } };
      return;
    }
    active.lastSeenAt = hand.observedAt;
    const { width, height } = sizeRef.current;
    const travel = Math.hypot((point.x - previous.x) * width, (point.y - previous.y) * height);
    if (travel < 1) return;
    const { stroke } = active;
    if (stroke.points.length === 1) strokesRef.current.push(stroke);
    stroke.points.push(point);
    paintCurve(context, stroke, stroke.points.length - 1);
  }, [canvasRef, color, drawing, hands, lineWidth, paintCurve, paintTail, paused, pinchOnly, pinchThreshold, strokesRef]);

  const pointFromEvent = (event: ReactPointerEvent<HTMLCanvasElement>): Point => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      x: (event.clientX - bounds.left) / Math.max(1, bounds.width),
      y: (event.clientY - bounds.top) / Math.max(1, bounds.height)
    };
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const context = canvasRef.current?.getContext("2d");
    if (!drawing || paused || event.button !== 0 || pointerStrokeRef.current || !context) return;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointers (and some touch devices) cannot be captured.
    }
    const point = pointFromEvent(event);
    const stroke = { color, width: lineWidth, points: [point] };
    pointerStrokeRef.current = { id: event.pointerId, stroke };
    strokesRef.current.push(stroke);
    paintDot(context, point, stroke);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const pointer = pointerStrokeRef.current;
    const context = canvasRef.current?.getContext("2d");
    if (!drawing || paused || !pointer || pointer.id !== event.pointerId || !context) return;
    const { stroke } = pointer;
    const point = pointFromEvent(event);
    const previous = stroke.points[stroke.points.length - 1];
    stroke.points.push(point);
    paintSegment(context, previous, point, stroke);
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (pointerStrokeRef.current?.id === event.pointerId) pointerStrokeRef.current = null;
  };

  return (
    <div className={`air-canvas-layer ${drawing ? "is-active" : ""}${paused ? " is-paused" : ""}`}>
      <canvas
        ref={canvasRef}
        className="air-canvas"
        aria-label="Air writing canvas"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onLostPointerCapture={handlePointerUp}
        onPointerLeave={handlePointerUp}
      />
      <span ref={cursorRef} className="air-cursor" style={{ borderColor: color }} aria-hidden="true" hidden />
      {drawing && !hands.length && (
        <div className="stage-empty">{paused ? "Drawing paused" : `${trackingLabel}. You can also draw here with a mouse or touch.`}</div>
      )}
    </div>
  );
}
