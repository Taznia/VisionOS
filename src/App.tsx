import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Camera, Hand, Pause, PenLine, Play, RotateCcw, Save, Square, Trash2 } from "lucide-react";
import {
  deleteGestureBinding, getGestureBindings, getHealth, getSessionToken, getWebSocketUrl,
  importGestureBindings, postControl, putGestureBinding, SignInRequired
} from "./api";
import type { Account } from "./api";
import { accountStorage } from "./accountStorage";
import AirCanvas from "./components/AirCanvas";
import type { Stroke } from "./components/AirCanvas";
import HandViz from "./components/HandViz";
import type { ObjectId } from "./components/SpatialStudio";
import type { GrabCount } from "./studioGestures";
import Calibration from "./components/Calibration";
import GestureBuilder from "./components/GestureBuilder";
import { matchPose, PoseIntent, poseFeatures, readCalibration, readGestures } from "./personalGestures";
import type { Calibration as CalibrationProfile, GestureBinding } from "./personalGestures";
import { WorkspaceHandTracker } from "./handTracking";
import type { WorkspaceHand } from "./handTracking";
import type {
  ActivityEvent, Hand as TrackedHand, PageId, TransformReadout, VisionMessage, VisionState
} from "./types";

const SpatialStudio = lazy(() => import("./components/SpatialStudio"));
const NO_HANDS: TrackedHand[] = [];

const initialState: VisionState = {
  camera: "off", tracking: false, hands: [], fps: null, latency_ms: null,
  width: null, height: null, error: null, armed: false,
  control_mode: null, desktop_supported: false, desktop_profile: null
};

const navigation: { id: PageId; label: string }[] = [
  { id: "workspace", label: "Workspace" },
  { id: "gestures", label: "Gesture Lab" },
  { id: "studio", label: "3D Studio" },
  { id: "activity", label: "Activity" },
  { id: "settings", label: "Settings" }
];

const inkColors = ["#63f2d2", "#7fb8ff", "#c6a3ff", "#ffb27f", "#ff7f9a", "#e8fff9"];

function timestampLabel(time: number) {
  return new Date(time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export default function App({ account, onExpired, onSignOut }: {
  account: Account;
  onExpired: () => void;
  onSignOut: () => Promise<void>;
}) {
  const [storage] = useState(() => accountStorage(account.id));
  const [signingOut, setSigningOut] = useState(false);
  const [page, setPage] = useState<PageId>(() => {
    const hash = window.location.hash.replace("#", "") as PageId;
    return navigation.some((item) => item.id === hash) ? hash : "workspace";
  });
  const [state, setState] = useState(initialState);
  const [connected, setConnected] = useState(false);
  const [workspaceHands, setWorkspaceHands] = useState<WorkspaceHand[]>([]);
  const [token, setToken] = useState("");
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [notice, setNotice] = useState("");
  const [drawMode, setDrawMode] = useState(true);
  const [drawingPaused, setDrawingPaused] = useState(false);
  const [pinchInk, setPinchInk] = useState(true);
  const [strokeColor, setStrokeColor] = useState(inkColors[0]);
  const [strokeWidth, setStrokeWidth] = useState(5);
  const [clearKey, setClearKey] = useState(0);
  const [studioObject, setStudioObject] = useState<ObjectId>("cube");
  const [studioResets, setStudioResets] = useState({ cube: 0, sphere: 0 });
  const [studioEnabled, setStudioEnabled] = useState(false);
  const [studioGrab, setStudioGrab] = useState<GrabCount>(0);
  const [, refreshWindowFocus] = useState(0);
  const windowFocused = document.hasFocus() && !document.hidden;
  const [controlPending, setControlPending] = useState(false);
  const controlRequest = useRef<string | null>(null);
  const stateRevision = useRef(-1);
  const connectionGeneration = useRef(0);
  const [transform, setTransform] = useState<TransformReadout>({
    px: 0, py: -0.1, pz: 0, rx: -18.3, ry: 24.1, rz: 0, scale: 1
  });

  const [sensitivity, setSensitivity] = useState(() => Math.max(10, Math.min(100, Number(storage.getItem("auralis.sensitivity")) || 68)));
  const [showLandmarks, setShowLandmarks] = useState(() => storage.getItem("auralis.show-landmarks") !== "false");
  const [reducedMotion, setReducedMotion] = useState(() => storage.getItem("auralis.reduced-motion") === "true");
  const [bindings, setBindings] = useState<GestureBinding[]>([]);
  const [bindingsReady, setBindingsReady] = useState(false);
  const [bindingsError, setBindingsError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [calibration, setCalibration] = useState(() => readCalibration(storage));
  const poseIntent = useRef(new PoseIntent());

  useEffect(() => {
    if (!token) return;
    let active = true;
    setBindingsError("");
    setBindingsReady(false);
    async function loadBindings() {
      try {
        const existing = readGestures(storage);
        if (existing.length) {
          await importGestureBindings(token, existing);
          storage.removeItem("visionos.gestures");
        }
        const saved = await getGestureBindings();
        if (active) {
          setBindings(saved);
          setBindingsReady(true);
        }
      } catch (error) {
        if (!active) return;
        if (error instanceof SignInRequired) onExpired();
        else setBindingsError("Saved gestures could not be loaded. Retry to reconnect to the local database.");
      }
    }
    void loadBindings();
    return () => { active = false; };
  }, [loadAttempt, onExpired, storage, token]);

  async function saveBinding(binding: GestureBinding) {
    const saved = await putGestureBinding(token, binding);
    setBindings((current) => current.some(({ id }) => id === saved.id)
      ? current.map((item) => item.id === saved.id ? saved : item) : [...current, saved]);
  }

  async function removeBinding(id: string) {
    await deleteGestureBinding(token, id);
    setBindings((current) => current.filter((binding) => binding.id !== id));
  }

  function saveCalibration(next: CalibrationProfile | null) {
    if (next) storage.setItem("visionos.calibration", JSON.stringify(next));
    else storage.removeItem("visionos.calibration");
    setCalibration(next);
  }

  const drawingRef = useRef<HTMLCanvasElement>(null);
  const drawingStrokes = useRef<Stroke[]>([]);

  useEffect(() => {
    const onHashChange = () => {
      const hash = window.location.hash.replace("#", "") as PageId;
      if (navigation.some((item) => item.id === hash)) setPage(hash);
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  useEffect(() => {
    if (window.location.hash !== `#${page}`) {
      window.history.replaceState(null, "", `#${page}`);
    }
  }, [page]);

  const pinchThreshold = calibration
    ? Math.max(0.12, Math.min(calibration.pinchLimit, calibration.pinch + (sensitivity - 68) / 700))
    : 0.22 + (sensitivity / 100) * 0.15;
  const pinchHoldMs = Math.round(180 + (calibration?.jitter ?? 0) * 450);

  useEffect(() => {
    storage.setItem("auralis.sensitivity", String(sensitivity));
  }, [sensitivity, storage]);

  const addEvent = useCallback((event: ActivityEvent) => {
    setEvents((current) => [{ ...event, timestamp_ms: Date.now() }, ...current].slice(0, 100));
  }, []);

  const acceptState = useCallback((next: VisionState) => {
    if (next.revision !== undefined) {
      if (next.revision < stateRevision.current) return false;
      stateRevision.current = next.revision;
    }
    setState(next);
    return true;
  }, []);

  const runControl = useCallback(async (path: string, body?: Record<string, unknown>) => {
    if (!token || !connected) {
      setNotice("The local vision service is not connected. Start it, then reload this page.");
      return;
    }
    if (controlRequest.current) return;
    controlRequest.current = path;
    setControlPending(true);
    const generation = connectionGeneration.current;
    try {
      const next = await postControl(path, token, body);
      if (generation !== connectionGeneration.current) return;
      if (acceptState(next)) setNotice(next.error ?? "");
      const name = path.split("/").pop() ?? "control";
      if (name === "arm" || name === "disarm") return;
      addEvent({
        kind: "camera",
        name: name.replaceAll("-", "_"),
        timestamp_ms: Date.now(),
        detail: name === "start" ? "Camera start requested" : "Camera stopped"
      });
    } catch (error) {
      if (generation === connectionGeneration.current) {
        if (error instanceof SignInRequired) onExpired();
        else setNotice(error instanceof Error ? error.message : "The local request failed.");
      }
    } finally {
      controlRequest.current = null;
      setControlPending(false);
    }
  }, [acceptState, addEvent, connected, onExpired, token]);

  useEffect(() => {
    let active = true;
    let socket: WebSocket | undefined;
    let reconnectTimer = 0;
    const tracker = new WorkspaceHandTracker();
    const connect = async () => {
      try {
        const sessionToken = await getSessionToken(account.id);
        const health = await getHealth();
        if (!active) return;
        setToken(sessionToken);
        stateRevision.current = -1;
        acceptState(health.state);
        if (health.state.error) setNotice(health.state.error);

        socket = new WebSocket(getWebSocketUrl());
        socket.onopen = () => socket?.send(JSON.stringify({ type: "authenticate", token: sessionToken }));
        socket.onclose = () => {
          if (!active) return;
          connectionGeneration.current++;
          tracker.reset();
          setWorkspaceHands([]);
          setState(initialState);
          setConnected(false);
          reconnectTimer = window.setTimeout(connect, 2500);
        };
        socket.onerror = () => socket?.close();
        socket.onmessage = (message) => {
          if (!active) return;
          const payload = JSON.parse(message.data) as VisionMessage;
          if (payload.type === "state") setConnected(true);
          if (payload.state) {
            const next = payload.state;
            if (!acceptState(next)) return;
            if (next.camera === "on" && payload.type === "frame") {
              const aspect = next.width && next.height ? next.width / next.height : 4 / 3;
              setWorkspaceHands(tracker.update(next.hands, performance.now(), aspect));
            } else if (next.camera !== "on") {
              tracker.reset();
              setWorkspaceHands([]);
            }
            if (next.error) setNotice(next.error);
          }
          payload.events?.forEach(addEvent);
          if (payload.event) addEvent(payload.event);
          if (payload.type === "error" && payload.message) setNotice(payload.message);
        };
      } catch (error) {
        if (!active) return;
        if (error instanceof SignInRequired) {
          onExpired();
          return;
        }
        setConnected(false);
        reconnectTimer = window.setTimeout(connect, 3000);
      }
    };
    void connect();
    return () => {
      active = false;
      window.clearTimeout(reconnectTimer);
      socket?.close();
    };
  }, [acceptState, account.id, addEvent, onExpired]);

  useEffect(() => {
    const refresh = () => refreshWindowFocus((version) => version + 1);
    window.addEventListener("focus", refresh);
    window.addEventListener("blur", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("blur", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (event.repeat) return;
        if (page === "workspace" && drawMode) setDrawingPaused(true);
        if (page === "studio") setStudioEnabled(false);
        if (state.armed) void runControl("/api/controls/disarm");
        return;
      }
      if (event.code !== "Space" || page !== "workspace" || !drawMode || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.repeat) {
        event.preventDefault();
        return;
      }
      if (event.target instanceof Element && event.target.closest("button, a, input, select, textarea, [contenteditable]")) return;
      event.preventDefault();
      setDrawingPaused((paused) => !paused);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawMode, page, state.armed, runControl]);

  const toggleArm = () => {
    if (state.armed) void runControl("/api/controls/disarm");
    else void runControl("/api/controls/arm", { mode: "workspace", pinch_threshold: pinchThreshold, hold_ms: pinchHoldMs });
  };

  const toggleDesktop = () => {
    if (state.control_mode === "desktop") void runControl("/api/controls/disarm");
    else void runControl("/api/controls/arm", { mode: "desktop", pinch_threshold: pinchThreshold, hold_ms: pinchHoldMs });
  };

  const clearDrawing = () => {
    drawingStrokes.current = [];
    setDrawMode(true);
    setClearKey((key) => key + 1);
    setNotice("Air canvas cleared.");
  };

  const saveDrawing = () => {
    const canvas = drawingRef.current;
    if (!canvas) {
      setNotice("Open the air canvas before exporting a drawing.");
      return;
    }
    const output = document.createElement("canvas");
    output.width = canvas.width;
    output.height = canvas.height;
    const context = output.getContext("2d");
    if (!context) {
      setNotice("Could not export the drawing.");
      return;
    }
    context.fillStyle = "#09090d";
    context.fillRect(0, 0, output.width, output.height);
    context.drawImage(canvas, 0, 0);
    output.toBlob((blob) => {
      if (!blob) {
        setNotice("Could not export the drawing.");
        return;
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "visionos-air-canvas.png";
      link.click();
      URL.revokeObjectURL(url);
      setNotice("Air canvas exported as PNG.");
    }, "image/png");
  };

  const cameraOn = state.camera === "on";
  const hands = connected && cameraOn ? state.hands : NO_HANDS;
  const frameAspect = state.width && state.height ? state.width / state.height : 4 / 3;
  const workspaceArmed = connected && state.armed && state.control_mode === "workspace";
  const desktopArmed = connected && state.armed && state.control_mode === "desktop";
  const studioHands = useMemo(() => workspaceHands.filter(({ observed }) => observed), [workspaceHands]);
  const studioActive = studioEnabled && !desktopArmed;
  const activeGrab = studioActive && windowFocused ? studioGrab : 0;
  const customEnabled = page === "workspace" ? workspaceArmed : page === "studio" && studioActive;
  const primaryStudioHand = studioHands[0];

  function selectStudioObject(object: ObjectId) {
    if (object === studioObject) return;
    setStudioGrab(0);
    setStudioObject(object);
  }

  useEffect(() => {
    poseIntent.current.reset();
    const reset = () => poseIntent.current.reset();
    window.addEventListener("blur", reset);
    return () => window.removeEventListener("blur", reset);
  }, [page, customEnabled, bindings]);

  useEffect(() => {
    if (!customEnabled || !windowFocused || hands.length !== 1 || (page === "studio" && (primaryStudioHand?.pinch ?? 1) < pinchThreshold + 0.1)) {
      poseIntent.current.reset();
      return;
    }
    const features = poseFeatures(hands[0], frameAspect);
    if (!features) {
      poseIntent.current.reset();
      return;
    }
    const candidates = bindings.filter(({ context }) => context === "All gesture views"
      || (context === "Workspace only" && page === "workspace") || (context === "3D studio only" && page === "studio"));
    const match = matchPose(features, candidates, 0.08 + sensitivity * 0.001);
    if (!poseIntent.current.update(match?.id ?? null, performance.now(), 350 + (calibration?.jitter ?? 0) * 500) || !match) return;

    addEvent({ kind: "action", name: match.name, detail: match.action, timestamp_ms: Date.now() });
    if (match.action === "Disarm controls") {
      if (page === "studio") setStudioEnabled(false);
      if (state.armed) void runControl("/api/controls/disarm");
    }
    if (match.action === "Open 3D studio") setPage("studio");
    if (match.action === "Open workspace" || match.action === "Open air canvas") {
      setDrawMode(match.action === "Open air canvas");
      setPage("workspace");
    }
  }, [addEvent, bindings, calibration, customEnabled, frameAspect, hands, page, pinchThreshold, primaryStudioHand, runControl, sensitivity, state.armed, windowFocused]);
  const cameraButton = cameraOn
    ? <button className="button button-ghost" disabled={controlPending} onClick={() => void runControl("/api/camera/stop")}>
        <Square size={14} />Stop camera
      </button>
    : <button
        className="button button-primary"
        disabled={!connected || controlPending || state.camera === "starting"}
        onClick={() => void runControl("/api/camera/start", { camera_index: 0 })}
      ><Play size={15} />{state.camera === "starting" ? "Starting…" : "Start camera"}</button>;
  const averageConfidence = state.hands.length
    ? Math.round((state.hands.reduce((sum, hand) => sum + hand.confidence, 0) / state.hands.length) * 100)
    : null;

  const hasTrackedHands = workspaceHands.some(({ observed }) => observed);
  const stageStatus = drawMode
    ? drawingPaused ? "Drawing paused" : hasTrackedHands ? pinchInk ? "Pinch to write" : "Index finger drawing" : "Mouse or touch ready"
    : hasTrackedHands ? "Tracking ready" : "Show your hand";

  return (
    <div className={`app-shell ${reducedMotion ? "reduce-motion" : ""}`}>
      <aside className="sidebar">
        <div className="brand">
          <a className="workspace-brand" href="/#home">VisionOS</a>
        </div>
        <nav className="main-nav" aria-label="Main navigation">
          {navigation.map(({ id, label }) => (
            <button
              key={id}
              className={`nav-item ${page === id ? "active" : ""}`}
              aria-current={page === id ? "page" : undefined}
              onClick={() => setPage(id)}
            >
              <span className="nav-label">{label}</span>
              <span className="nav-active-bar" />
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="camera-state-card">
            <div className="camera-state-top">
              <span className={`dot ${cameraOn ? "live" : ""}`} />
              <span>{cameraOn ? "CAMERA ON" : "CAMERA OFF"}</span>
            </div>
            <strong>{cameraOn ? "Front camera" : "No active feed"}</strong>
            <small>{connected ? "Local engine connected" : "Local engine offline"}</small>
          </div>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <span className="topbar-tag">{navigation.find(({ id }) => id === page)?.label}</span>
          <div className="topbar-right">
            {account.email && <span className="account-email" title={account.email}>{account.email}</span>}
            <button className="button button-ghost" disabled={signingOut} onClick={async () => {
              setSigningOut(true);
              try {
                await onSignOut();
              } catch (error) {
                setNotice(error instanceof Error ? error.message : "Sign-out could not be completed.");
                setSigningOut(false);
              }
            }}>{signingOut ? "Signing out..." : "Sign out"}</button>
          </div>
        </header>

        <div className="page-content">
          {notice && (
            <div className="notice" role="status">
              <span>{notice}</span>
              <button type="button" onClick={() => setNotice("")}>Dismiss</button>
            </div>
          )}

          {page === "workspace" && (
            <>
              <PageHeader
                eyebrow="MAIN WORKSPACE"
                title="Main Workspace"
                subtitle="Real-time hand tracking, gesture control and workspace interaction."
                badge={cameraOn ? (state.armed ? "CONTROLS ARMED" : "CAMERA CONNECTED") : "CAMERA STOPPED"}
                live={cameraOn}
              />

              <section className="workspace-layout">
                <article className="panel stage-panel">
                  <div className="stage-toolbar">
                    <div className="panel-title">
                      <div><strong>Live tracking</strong><small>Front camera</small></div>
                    </div>
                    <div className="stage-top-actions">
                      {cameraButton}
                      {drawMode && (
                        <button type="button" className="button button-primary drawing-toggle" aria-keyshortcuts="Space" onClick={() => setDrawingPaused((paused) => !paused)}>
                          {drawingPaused ? <><Play size={16} />Resume drawing</> : <><Pause size={16} />Pause drawing</>}
                        </button>
                      )}
                      <div className="segmented">
                      <button className={!drawMode ? "active" : ""} onClick={() => setDrawMode(false)}>
                        <Hand size={14} />Tracking
                      </button>
                      <button className={drawMode ? "active" : ""} onClick={() => setDrawMode(true)}>
                        <PenLine size={14} />Air canvas
                      </button>
                      </div>
                    </div>
                  </div>

                  <div
                    className="camera-stage"
                    style={{ aspectRatio: state.width && state.height ? `${state.width} / ${state.height}` : "4 / 3" }}
                  >
                    {!workspaceHands.length && (!drawMode || state.error) && (
                      <div className="camera-placeholder">
                        <Camera size={34} strokeWidth={1.3} />
                        <strong>
                          {state.camera === "starting" ? "Connecting to camera…"
                            : state.camera === "error" ? "Camera needs attention"
                            : cameraOn && connected ? "Show your hand" : "Start the camera to track your hand"}
                        </strong>
                        {state.error && <span>{state.error}</span>}
                      </div>
                    )}

                    <AirCanvas
                      canvasRef={drawingRef}
                      strokesRef={drawingStrokes}
                      hands={workspaceHands}
                      drawing={drawMode}
                      paused={drawingPaused}
                      pinchOnly={pinchInk}
                      pinchThreshold={pinchThreshold}
                      clearKey={clearKey}
                      color={strokeColor}
                      lineWidth={strokeWidth}
                      trackingLabel={cameraOn && connected ? "Keep your palm and index fingertip in view" : "Start the camera for hand drawing"}
                    />

                    {showLandmarks && workspaceHands.map((hand, index) => (
                      <HandViz key={hand.id} hand={hand} className={`camera-landmarks hand-${index}${hand.observed ? "" : " is-missing"}`} fillStage />
                    ))}

                    <div className="stage-overlay-top">
                      <span className={`stage-chip ${cameraOn ? "live" : ""}`}><i />{cameraOn ? "LIVE" : "OFFLINE"}</span>
                      <span className="stage-chip">{state.width && state.height ? `${state.width} × ${state.height}` : "CAMERA RES."}</span>
                      <span className="stage-chip">{state.fps ? `${state.fps} FPS` : "-- FPS"}</span>
                    </div>
                    <div className="stage-overlay-bottom">
                      <span className="stage-chip strong">{stageStatus}</span>
                      <span className="stage-chip subtle">{workspaceHands.length} / 2 HANDS</span>
                    </div>
                  </div>

                  {drawMode && (
                    <div className="stage-tools">
                      <div className="ink-colors" aria-label="Ink color">
                        {inkColors.map((color) => (
                          <button
                            key={color}
                            aria-label={`Set ink color ${color}`}
                            className={`color-swatch ${strokeColor === color ? "selected" : ""}`}
                            style={{ backgroundColor: color }}
                            onClick={() => setStrokeColor(color)}
                          />
                        ))}
                      </div>
                      <label className="stroke-control" htmlFor="stroke-width">
                        WIDTH
                        <input
                          id="stroke-width"
                          type="range"
                          min={2}
                          max={14}
                          value={strokeWidth}
                          onChange={(event) => setStrokeWidth(Number(event.target.value))}
                        />
                        <span>{strokeWidth}px</span>
                      </label>
                      <div className="stage-tool-actions">
                        <label className="ink-mode">
                          <span>Hand input</span>
                          <select value={pinchInk ? "pinch" : "continuous"} onChange={(event) => setPinchInk(event.target.value === "pinch")}>
                            <option value="pinch">Pinch to write</option>
                            <option value="continuous">Continuous ink</option>
                          </select>
                        </label>
                        <button className="tool-button" onClick={clearDrawing}>
                          <Trash2 size={15} />Clear
                        </button>
                        <button className="button button-primary small" onClick={saveDrawing}>
                          <Save size={14} />Save PNG
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="camera-footer">
                    <div className="status-line">
                      <span className={`dot ${state.tracking ? "live" : ""}`} />
                      <span>{state.tracking ? `${state.hands.length} hand${state.hands.length === 1 ? "" : "s"} tracked` : "Waiting for hand tracking"}</span>
                    </div>
                  </div>
                </article>

                <aside className="side-stack">
                  <article className="panel control-panel">
                    <div className="control-head">
                      <div><strong>Control panel</strong></div>
                      <span className={`mode-chip ${state.armed ? "armed" : ""}`}>{state.armed ? "ARMED" : "DISARMED"}</span>
                    </div>
                    <ControlRow label="Mode" value={drawMode ? "Air canvas" : "Workspace"} />
                    <ControlRow label="Confidence" value={averageConfidence !== null ? `${averageConfidence}%` : "—"} live={averageConfidence !== null} />
                    <ControlRow label="Latency" value={state.latency_ms !== null ? `${Math.round(state.latency_ms)} ms` : "—"} />
                    <ControlRow label="FPS" value={state.fps !== null ? `${Math.round(state.fps)} fps` : "—"} />
                    <ControlRow label="Tracking" value={state.hands.length ? `${state.hands.length} hand${state.hands.length === 1 ? "" : "s"}` : "None"} live={state.tracking} />
                  </article>

                  <article className="panel arm-panel">
                    <div className="arm-status">
                      <span className={`arm-label ${state.armed ? "armed" : ""}`}>{state.armed ? "CONTROLS ARMED" : "SAFE · DISARMED"}</span>
                    </div>
                    <h2>{state.armed ? "Gesture controls on" : "Workspace gestures"}</h2>
                    <p>
                      {desktopArmed ? "Windows desktop gestures are active."
                        : workspaceArmed ? "Your saved workspace gestures are ready."
                        : "Arm controls to use gestures saved for the workspace."}
                    </p>
                    <button
                      className={`button ${state.armed ? "button-danger" : "button-primary"} button-wide`}
                      disabled={controlPending || (!state.armed && (!connected || !state.tracking))}
                      onClick={toggleArm}
                    >
                      {state.armed
                        ? <><Pause size={15} />Disarm now</>
                        : <><Hand size={15} />Arm controls</>}
                    </button>
                    <div className="escape-hint">Press <kbd>Esc</kbd> to disarm</div>
                    {!state.tracking && <div className="arm-note">Show a hand in the camera to enable arming.</div>}
                  </article>
                </aside>
              </section>



              <footer className="page-footer">
                <span>Camera frames are processed locally. The workspace receives hand landmarks.</span>
                <span>PRESS ESC TO EXIT DRAWING OR DISARM</span>
              </footer>
            </>
          )}

          {page === "gestures" && (
            <>
              <PageHeader
                eyebrow="GESTURE CONFIGURATION · LOCAL DATA"
                title="Teach and personalize"
                subtitle="Record a one-hand pose and assign an action in the workspace or 3D Studio."
                badge={`${bindings.length} SAVED GESTURES`}
                live={hands.length > 0}
              />
              <GestureBuilder
                hands={hands} aspect={frameAspect} bindings={bindings} ready={bindingsReady}
                loadError={bindingsError} onRetry={() => setLoadAttempt((attempt) => attempt + 1)}
                onSave={saveBinding} onDelete={removeBinding} cameraButton={cameraButton}
              />
            </>
          )}

          {page === "studio" && (
            <>
              <PageHeader
                eyebrow="3D WORKSPACE"
                title="Spatial Studio"
                subtitle="Pinch with one hand to move and turn an object. Add a second pinch to resize it."
                badge={cameraOn ? `${studioHands.length} hands tracked` : "Camera off"}
                live={studioHands.length > 0}
              />
              <section className="studio-layout">
                <article className="panel studio-panel">
                  <div className="studio-toolbar">
                    <label className="field studio-object-select">
                      <span>Selected object</span>
                      <select value={studioObject} onChange={(event) => selectStudioObject(event.target.value as ObjectId)}>
                        <option value="cube">Cube</option>
                        <option value="sphere">Sphere</option>
                      </select>
                    </label>
                    <div className="studio-actions">
                      <button className="tool-button" onClick={() => setStudioResets((keys) => ({ ...keys, [studioObject]: keys[studioObject] + 1 }))}>
                        <RotateCcw size={16} />Reset object
                      </button>
                      {cameraButton}
                      <button type="button" className={`button ${studioActive ? "button-ghost" : "button-primary"}`}
                        aria-pressed={studioActive} disabled={desktopArmed}
                        onClick={() => setStudioEnabled((enabled) => !enabled)}>
                        <Hand size={17} />{studioActive ? "Disable hand controls" : "Enable hand controls"}
                      </button>
                    </div>
                  </div>
                  <div className="scene-wrap">
                    <Suspense fallback={<div className="studio-loading">Preparing the spatial scene...</div>}>
                      <SpatialStudio
                        hands={studioHands}
                        resets={studioResets}
                        selected={studioObject}
                        enabled={studioActive && cameraOn && windowFocused}
                        holdMs={Math.round(pinchHoldMs * 0.55)}
                        threshold={pinchThreshold}
                        frameAspect={frameAspect}
                        onGrabChange={setStudioGrab}
                        onSelect={selectStudioObject}
                        onTransform={setTransform}
                      />
                    </Suspense>
                    <div className="scene-overlay top-left">
                      <span className={`stage-chip ${activeGrab ? "live" : ""}`}>
                        <i />{activeGrab === 2 ? "Two-hand resize" : activeGrab === 1 ? "Grabbed" : studioActive ? "Hand controls on" : "Mouse controls"}
                      </span>
                    </div>
                    <div className="scene-overlay bottom-left">
                      <span className="stage-chip strong">Scale {transform.scale.toFixed(2)}x</span>
                    </div>
                  </div>
                  <div className="studio-hint" role="status">
                    {desktopArmed ? "Disarm desktop gestures in Settings to use hand controls here."
                      : !studioActive ? "Click a shape to select it. Drag the scene to orbit."
                      : !cameraOn ? "Start the camera to use hand controls."
                      : !studioHands.length ? "Show an open hand in the camera."
                      : activeGrab === 2 ? "Spread or close your hands to resize. Twist both hands to rotate."
                      : activeGrab === 1 ? "Move your hand to drag, or turn your wrist to rotate."
                      : "Open your hand, then pinch your thumb and index finger to grab the selected shape."}
                  </div>
                </article>

                <aside className="studio-side">
                  <article className="panel info-card">
                    <span className="section-index">TRANSFORM</span>
                    <div className="transform-table">
                      <div className="transform-row head"><span /><span>X</span><span>Y</span><span>Z</span></div>
                      <div className="transform-row">
                        <span>Position</span>
                        <span>{transform.px.toFixed(2)}</span>
                        <span>{transform.py.toFixed(2)}</span>
                        <span>{transform.pz.toFixed(2)}</span>
                      </div>
                      <div className="transform-row">
                        <span>Rotation</span>
                        <span>{transform.rx.toFixed(1)}</span>
                        <span>{transform.ry.toFixed(1)}</span>
                        <span>{transform.rz.toFixed(1)}</span>
                      </div>
                      <div className="transform-row">
                        <span>Scale</span>
                        <span>{transform.scale.toFixed(2)}</span>
                        <span>{transform.scale.toFixed(2)}</span>
                        <span>{transform.scale.toFixed(2)}</span>
                      </div>
                    </div>
                  </article>

                  <article className="panel info-card">
                    <span className="section-index">CAMERA / TRACKING</span>
                    <div className="tracking-list">
                      <div><span>Front camera</span><strong>{cameraOn ? "On" : "Off"}</strong></div>
                      <div><span>Tracking</span><strong>{state.hands.length ? `${state.hands.length} hand${state.hands.length === 1 ? "" : "s"}` : "None"}</strong></div>
                      <div><span>Latency</span><strong>{state.latency_ms !== null ? `${Math.round(state.latency_ms)} ms` : "—"}</strong></div>
                      <div><span>Confidence</span><strong>{averageConfidence !== null ? `${averageConfidence}%` : "—"}</strong></div>
                    </div>
                  </article>

                </aside>
              </section>
            </>
          )}

          {page === "activity" && (
            <>
              <PageHeader
                eyebrow="LOCAL SESSION HISTORY"
                title="Activity log"
                subtitle="Camera and control-state changes from this session."
                badge={`${events.length} EVENTS`}
              />
              <section className="panel activity-panel">
                <div className="activity-toolbar">
                  <span className="section-index">SESSION EVENTS</span>
                  <button className="button button-ghost small" onClick={() => setEvents([])}><Trash2 size={14} />Clear history</button>
                </div>
                {events.length ? events.map((event, index) => (
                  <div className="activity-row" key={`${event.timestamp_ms}-${index}`}>
                    <span className="activity-marker" />
                    <div><strong>{event.detail || event.name.replaceAll("_", " ")}</strong><small>{event.name.replaceAll("_", " ")}</small></div>
                    <time>{timestampLabel(event.timestamp_ms)}</time>
                  </div>
                )) : (
                  <div className="empty-activity">
                    <strong>No activity in this session</strong>
                    <span>Camera and control events will appear here.</span>
                  </div>
                )}
              </section>
            </>
          )}

          {page === "settings" && (
            <>
              <PageHeader
                eyebrow="PRIVACY & SAFETY"
                title="Settings & safeguards"
                subtitle="Manage camera tracking, gestures and interface preferences."
                badge={connected ? "SERVICE CONNECTED" : "SERVICE OFFLINE"}
                live={connected}
              />
              <section className="settings-layout">
                <article className="panel settings-panel">
                  <div className="panel-title-row"><span className="section-index">INTERFACE</span></div>
                  <SettingToggle
                    title="Show hand landmarks"
                    detail="Show hand joints and connections in the workspace."
                    on={showLandmarks}
                    onChange={(next) => { setShowLandmarks(next); storage.setItem("auralis.show-landmarks", String(next)); }}
                  />
                  <SettingToggle
                    title="Reduced motion"
                    detail="Minimize transitions and animation in the interface."
                    on={reducedMotion}
                    onChange={(next) => { setReducedMotion(next); storage.setItem("auralis.reduced-motion", String(next)); }}
                  />
                  <label className="field">
                    <span>Gesture sensitivity <b>{sensitivity}</b></span>
                    <input type="range" min={10} max={100} disabled={state.armed} value={sensitivity} onChange={(event) => setSensitivity(Number(event.target.value))} />
                    <small>Lower values require a tighter thumb–index pinch. Pinch threshold {pinchThreshold.toFixed(2)}. Changes apply when controls are armed.</small>
                  </label>
                </article>

                <Calibration hands={hands} aspect={frameAspect} value={calibration} onChange={saveCalibration} disabled={!cameraOn || state.armed} />
                <article className="panel settings-panel">
                  <div className="panel-title-row"><span className="section-index">WINDOWS DESKTOP GESTURES</span></div>
                  <ol className="desktop-steps">
                    <li>Start the camera and click <strong>Arm desktop gestures</strong>.</li>
                    <li>Switch to Chrome, Edge, Firefox, Brave, a supported PDF reader, or an image viewer.</li>
                    <li>Show one open hand, then hold a thumb–index pinch. Release to repeat. Press <kbd>Esc</kbd> to disarm.</li>
                  </ol>
                  <p>Try a scrollable page in Chrome. One pinch sends Page Down. In Photos or IrfanView, it advances to the next image.</p>
                  <div className="camera-footer">
                    {cameraButton}
                    <button className={`button ${desktopArmed ? "button-danger" : "button-primary"}`} disabled={controlPending || (!desktopArmed && (!connected || !state.desktop_supported || !cameraOn))} onClick={toggleDesktop}>
                      {desktopArmed ? "Disarm desktop gestures" : "Arm desktop gestures"}
                    </button>
                  </div>
                  <div className="desktop-status" aria-live="polite">
                    <strong>{desktopArmed ? "Armed" : "Disarmed"}</strong>
                    <span>{desktopArmed ? state.desktop_hint ?? "Switch to a supported window."
                      : !connected ? "Waiting for the local vision service."
                      : !state.desktop_supported ? "Desktop gestures require Windows."
                      : cameraOn ? "Ready to arm." : "Start the camera to enable arming."}</span>
                    {desktopArmed && state.desktop_profile && <small>{state.desktop_profile} · {state.desktop_action}</small>}
                    {desktopArmed && state.desktop_result && <small>{state.desktop_result}</small>}
                  </div>
                </article>
                <article className="panel settings-panel">
                  <div className="panel-title-row"><span className="section-index">CAMERA PRIVACY</span></div>
                  <SettingItem title="Camera frames" detail="Camera images stay in memory. Saved gesture examples contain landmark coordinates." />
                  <SettingItem title="Hand landmarks" detail="Streamed only to this local interface over loopback." />
                  <SettingItem title="Air canvas" detail="Drawing stays in the browser until you export a PNG." />
                </article>

                <article className="panel settings-panel">
                  <div className="panel-title-row"><span className="section-index">CONTROL SAFETY</span></div>
                  <SettingItem title="Spatial Studio controls" detail="Enable hand controls in Spatial Studio to grab, rotate and resize objects." />
                  <SettingItem title="Escape shortcut" detail="Press Escape to pause drawing and disarm gesture controls." />
                  <SettingItem title="Mouse fallback" detail="Air canvas and 3D orbit remain usable without the camera." />
                </article>
              </section>
            </>
          )}
        </div>
      </main>
    </div>
  );
}

function PageHeader({ eyebrow, title, subtitle, badge, live }: {
  eyebrow: string;
  title: string;
  subtitle: string;
  badge: string;
  live?: boolean;
}) {
  return (
    <section className="page-heading">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>
      <div className={`heading-badge ${live ? "live" : ""}`}>
        <span className={`dot ${live ? "live" : ""}`} />{badge}
      </div>
    </section>
  );
}

function ControlRow({ label, value, live }: { label: string; value: string; live?: boolean }) {
  return (
    <div className="control-row">
      <span>{label}</span>
      <strong>{value}</strong>
      <span className={`dot ${live ? "live" : ""}`} />
    </div>
  );
}

function SettingToggle({ title, detail, on, onChange }: {
  title: string;
  detail: string;
  on: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button className="setting-row" onClick={() => onChange(!on)} aria-pressed={on}>
      <div><strong>{title}</strong><small>{detail}</small></div>
      <span className={`switch ${on ? "on" : ""}`}><span /></span>
    </button>
  );
}

function SettingItem({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="setting-item">
      <div><strong>{title}</strong><small>{detail}</small></div>
    </div>
  );
}
