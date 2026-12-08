import { useEffect, useRef, useState } from "react";
import { calibrate, calibrationFrame } from "../personalGestures";
import type { Calibration as Profile, CalibrationFrame } from "../personalGestures";
import type { Hand } from "../types";

export default function Calibration({ hands, aspect, value, onChange, disabled }: {
  hands: Hand[];
  aspect: number;
  value: Profile | null;
  onChange: (value: Profile | null) => void;
  disabled: boolean;
}) {
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const open = useRef<CalibrationFrame[]>([]);
  const recording = useRef<CalibrationFrame[] | null>(null);
  const timer = useRef(0);

  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    if (!recording.current || hands.length !== 1 || disabled) return;
    const frame = calibrationFrame(hands[0], aspect);
    if (frame) recording.current.push(frame);
  }, [hands, aspect, disabled]);

  function capture(phase: "open" | "pinched") {
    setBusy(true);
    setStatus(phase === "open" ? "Show a relaxed open hand and hold still." : "Touch your thumb to your index finger and hold still.");
    timer.current = window.setTimeout(() => {
      const frames: CalibrationFrame[] = [];
      recording.current = frames;
      timer.current = window.setTimeout(() => {
        recording.current = null;
        setBusy(false);
        if (frames.length < 8) {
          setStatus("Too few frames. Keep one hand in view and try again.");
          return;
        }
        if (phase === "open") {
          open.current = frames;
          setStatus("Open hand captured. Continue with the same hand for the pinch.");
          return;
        }
        const profile = calibrate(open.current, frames);
        if (profile) {
          onChange(profile);
          open.current = [];
        }
        setStatus(profile ? "Calibration saved." : "The poses were too similar. Retake both poses with your fingers clearly apart, then touching.");
      }, 1500);
    }, 1500);
  }

  return (
    <article className="panel settings-panel">
      <div className="panel-title-row"><span className="section-index">PERSONAL CALIBRATION</span></div>
      <p>Start the camera and disarm controls. Use one hand at your normal distance from the camera.</p>
      <div className="config-actions">
        <button className="button button-ghost" disabled={disabled || busy} onClick={() => capture("open")}>Record open hand</button>
        <button className="button button-primary" disabled={disabled || busy || open.current.length < 8} onClick={() => capture("pinched")}>Record pinch</button>
        {value && <button className="button button-ghost" disabled={busy || disabled} onClick={() => { onChange(null); setStatus("Default calibration restored."); }}>Restore defaults</button>}
      </div>
      <p aria-live="polite">{status || (value ? "Personal calibration active." : "Default sensitivity active.")}</p>
    </article>
  );
}
