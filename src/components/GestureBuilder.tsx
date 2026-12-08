import { useEffect, useRef, useState } from "react";
import { Save, Trash2 } from "lucide-react";
import { actions, contexts, MIN_EXAMPLES, poseFeatures } from "../personalGestures";
import type { GestureBinding } from "../personalGestures";
import type { Hand } from "../types";
import HandViz from "./HandViz";

export default function GestureBuilder({ hands, aspect, bindings, ready, loadError, onRetry, onSave, onDelete, cameraButton }: {
  hands: Hand[];
  aspect: number;
  bindings: GestureBinding[];
  ready: boolean;
  loadError: string;
  onRetry: () => void;
  onSave: (binding: GestureBinding) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  cameraButton: React.ReactNode;
}) {
  const [name, setName] = useState("");
  const [context, setContext] = useState<GestureBinding["context"]>(contexts[0]);
  const [action, setAction] = useState<GestureBinding["action"]>(actions[0]);
  const [examples, setExamples] = useState<number[][]>([]);
  const [editing, setEditing] = useState<string>();
  const [draftId, setDraftId] = useState(() => crypto.randomUUID());
  const [saving, setSaving] = useState(false);
  const [recording, setRecording] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const latest = useRef({ hands, aspect });
  latest.current = { hands, aspect };
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  function capture() {
    setRecording(true);
    setError("");
    setStatus("Hold your pose. Capture starts in two seconds.");
    timer.current = window.setTimeout(() => {
      setRecording(false);
      const current = latest.current;
      const features = current.hands.length === 1 ? poseFeatures(current.hands[0], current.aspect) : null;
      if (!features) {
        setStatus("Show one hand clearly and try again.");
        return;
      }
      setExamples((previous) => [...previous, features]);
      setStatus("Example recorded.");
    }, 2000);
  }

  function edit(binding?: GestureBinding) {
    setEditing(binding?.id);
    setName(binding?.name ?? "");
    setContext(binding?.context ?? contexts[0]);
    setAction(binding?.action ?? actions[0]);
    setExamples(binding?.examples ?? []);
    setDraftId(crypto.randomUUID());
    setStatus("");
    setError("");
  }

  async function persist(operation: () => Promise<void>) {
    if (saving || !ready || recording) return;
    setSaving(true);
    setError("");
    setStatus("");
    try {
      await operation();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The gesture could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  function save() {
    const binding = { id: editing ?? draftId, name: name.trim(), context, action, examples };
    void persist(async () => {
      await onSave(binding);
      setEditing(binding.id);
      setStatus(`Saved “${binding.name}” to your account on this device.`);
    });
  }

  return (
    <section className="lab-layout">
      <article className="panel lab-sample-panel">
        <div className="panel-title-row"><span className="section-index">HAND POSE EXAMPLES</span></div>
        <div className="sample-hands">
          {[0, 1].map((index) => (
            <div className="sample-hand" key={index}>
              <HandViz hand={hands[index]} />
              <span>{hands[index]?.label ?? `HAND ${index + 1}`}</span>
            </div>
          ))}
        </div>
        <p>Hold the same pose with one hand. Record three examples, then give it a name and save it.</p>
        <p aria-live="polite">{hands.length === 1 ? "One hand detected."
          : hands.length === 2 ? "Lower one hand before recording." : "Start the camera and show one hand."}</p>
        <div className="camera-footer">
          {cameraButton}
          <button className="button button-primary" disabled={saving || recording || hands.length !== 1 || examples.length >= 20} onClick={capture}>
            {recording ? "Waiting for pose…" : "Record example"}
          </button>
        </div>
      </article>
      <article className="panel config-panel">
        <div className="gesture-library">
          <div className="panel-title-row">
            <h2>Saved gestures</h2>
            <button className="button button-ghost small" disabled={recording || saving} onClick={() => edit()}>New gesture</button>
          </div>
          {!ready && <p role="status">{loadError || "Loading saved gestures..."}</p>}
          {loadError && <button className="button button-ghost small" onClick={onRetry}>Retry loading</button>}
          {ready && !bindings.length && <p>Your saved gestures will appear here.</p>}
          {bindings.map((binding) => (
            <button key={binding.id} className="gesture-library-item" aria-pressed={editing === binding.id}
              disabled={recording || saving} onClick={() => edit(binding)}>
              <strong>{binding.name}</strong><span>{binding.action}</span>
            </button>
          ))}
        </div>
        <fieldset disabled={saving}>
        <legend>{editing ? "Edit gesture" : "New gesture"}</legend>
        <label className="field">
          <span>Name</span>
          <input value={name} maxLength={32} onChange={(event) => setName(event.target.value)} placeholder="Open palm" />
        </label>
        <label className="field">
          <span>Where it runs</span>
          <select value={context} onChange={(event) => setContext(event.target.value as GestureBinding["context"])}>
            {contexts.map((value) => <option key={value}>{value}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Action</span>
          <select value={action} onChange={(event) => setAction(event.target.value as GestureBinding["action"])}>
            {actions.map((value) => <option key={value}>{value}</option>)}
          </select>
        </label>
        <p aria-live="polite">{examples.length} / {MIN_EXAMPLES} examples required. {status}</p>
        {error && <p className="gesture-error" role="alert">{error}</p>}
        {!name.trim() && examples.length >= MIN_EXAMPLES && <p>Enter a name to enable Save gesture.</p>}
        <div className="config-actions">
          <button className="button button-primary" disabled={!ready || recording || !name.trim() || examples.length < MIN_EXAMPLES} onClick={save}><Save size={14} />{saving ? "Saving..." : "Save gesture"}</button>
          <button className="button button-ghost" disabled={recording || !examples.length} onClick={() => setExamples([])}>Reset examples</button>
          {editing && <button className="button button-danger" disabled={!ready || recording} onClick={() => void persist(async () => {
            await onDelete(editing);
            edit();
            setStatus("Gesture deleted.");
          })}><Trash2 size={14} />Delete gesture</button>}
        </div>
        </fieldset>
      </article>
    </section>
  );
}
