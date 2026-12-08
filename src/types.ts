export type Hand = {
  landmarks: [number, number][];
  label: string;
  confidence: number;
};

export type VisionState = {
  revision?: number;
  camera: "off" | "starting" | "on" | "error";
  tracking: boolean;
  hands: Hand[];
  fps: number | null;
  latency_ms: number | null;
  width: number | null;
  height: number | null;
  error: string | null;
  armed: boolean;
  control_mode: "workspace" | "desktop" | null;
  desktop_supported: boolean;
  desktop_profile: string | null;
  desktop_action?: string | null;
  desktop_hint?: string | null;
  desktop_result?: string | null;
};

export type ActivityEvent = {
  kind: string;
  name: string;
  timestamp_ms: number;
  detail?: string;
};

export type VisionMessage = {
  type: "state" | "frame" | "event" | "error";
  state?: VisionState;
  events?: ActivityEvent[];
  event?: ActivityEvent;
  message?: string;
};

export type TransformReadout = {
  px: number;
  py: number;
  pz: number;
  rx: number;
  ry: number;
  rz: number;
  scale: number;
};

export type PageId = "workspace" | "gestures" | "studio" | "activity" | "settings";
