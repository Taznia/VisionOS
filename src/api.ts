import type { VisionState } from "./types";
import type { GestureBinding } from "./personalGestures";

const API = "";

export type Account = { id: string; email: string };
export type AuthStatus = { configured: boolean; user: Account | null };

export class SignInRequired extends Error {
  constructor() { super("Sign in with Google to continue."); }
}

export async function getAuthStatus(signal?: AbortSignal): Promise<AuthStatus> {
  const response = await fetch("/api/auth/status", { signal, cache: "no-store" });
  if (!response.ok) throw new Error("The VisionOS service is offline.");
  return response.json();
}

export async function signOut(accountId: string) {
  const token = await getSessionToken(accountId).catch((error: unknown) => {
    if (error instanceof SignInRequired) return null;
    throw error;
  });
  if (!token) return;
  const response = await fetch("/api/auth/logout", {
    method: "POST", headers: { "X-Auralis-Token": token }, signal: AbortSignal.timeout(8000),
  });
  if (!response.ok && response.status !== 401) throw new Error("Sign-out could not be completed. Try again.");
}

export async function getSessionToken(expectedAccount?: string): Promise<string> {
  const response = await fetch(`${API}/api/session`);
  if (response.status === 401) throw new SignInRequired();
  if (!response.ok) throw new Error("Local vision service is unavailable.");
  const body: { token: string; account_id: string } = await response.json();
  if (expectedAccount && body.account_id !== expectedAccount) throw new SignInRequired();
  return body.token;
}

export async function getHealth(): Promise<{ ok: boolean; state: VisionState }> {
  const response = await fetch(`${API}/api/health`);
  if (response.status === 401) throw new SignInRequired();
  if (!response.ok) throw new Error("Local vision service is unavailable.");
  return response.json();
}

async function gestureRequest(path = "", method = "GET", token?: string, body?: GestureBinding | GestureBinding[]) {
  const response = await fetch(`/api/gestures${path}`, {
    method, signal: AbortSignal.timeout(8000),
    headers: token ? { "Content-Type": "application/json", "X-Auralis-Token": token } : undefined,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  if (response.status === 401) throw new SignInRequired();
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
  if (response.status === 401) throw new SignInRequired();
  const result = await response.json();
  if (!response.ok) throw new Error(result.detail ?? "The request could not be completed.");
  return result;
}

export function getWebSocketUrl(): string {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/ws`;
}
