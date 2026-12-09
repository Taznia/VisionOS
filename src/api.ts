import type { VisionState } from "./types";
import type { GestureBinding } from "./personalGestures";

const API = "";

export async function getSessionToken(): Promise<string> {
  const response = await fetch(`${API}/api/session`);
  if (!response.ok) throw new Error("Local vision service is unavailable.");
  const body: { token: string } = await response.json();
  return body.token;
}

export async function getHealth(): Promise<{ ok: boolean; state: VisionState }> {
  const response = await fetch(`${API}/api/health`);
  if (!response.ok) throw new Error("Local vision service is unavailable.");
  return response.json();
}

async function gestureRequest(path = "", method = "GET", token?: string, body?: GestureBinding | GestureBinding[]) {
  const response = await fetch(`/api/gestures${path}`, {
    method, signal: AbortSignal.timeout(8000),
    headers: token ? { "Content-Type": "application/json", "X-Auralis-Token": token } : undefined,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  if (response.status === 422) throw new Error("The gesture contains invalid details. Check its name and recorded examples.");
  if (!response.ok) throw new Error("VisionOS could not access the saved gestures. Try again.");
  return response;
}

export async function getGestureBindings(): Promise<GestureBinding[]> {
  return (await gestureRequest()).json();
}
export async function importGestureBindings(token: string, bindings: GestureBinding[]) {
  await gestureRequest("/import", "POST", token, bindings);
}
export async function putGestureBinding(token: string, binding: GestureBinding): Promise<GestureBinding> {
  return (await gestureRequest("", "PUT", token, binding)).json();
}
export async function deleteGestureBinding(token: string, id: string) {
  await gestureRequest(`/${encodeURIComponent(id)}`, "DELETE", token);
}

export async function postControl(
  path: string,
  token: string,
  body?: Record<string, unknown>
): Promise<VisionState> {
  const response = await fetch(`${API}${path}`, {
    method: "POST",
    signal: AbortSignal.timeout(8000),
    headers: {
      "Content-Type": "application/json",
      "X-Auralis-Token": token
    },
    body: JSON.stringify(body ?? {})
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.detail ?? "The request could not be completed.");
  return result;
}

export function getWebSocketUrl(): string {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/ws`;
}
