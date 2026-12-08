import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { getAuthStatus, signOut } from "./api";
import type { AuthStatus } from "./api";
import Landing from "./components/Landing";

const Workspace = lazy(() => import("./App"));
const workspacePages = new Set(["workspace", "studio", "gestures", "activity", "settings"]);
const currentPage = () => window.location.hash.slice(1);

export default function AuthShell() {
  const [auth, setAuth] = useState<AuthStatus>({ configured: false, user: null });
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState(() => workspacePages.has(currentPage()));
  const [expired, setExpired] = useState(false);
  const [loginResult, setLoginResult] = useState(() => new URLSearchParams(location.search).get("signin"));

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    getAuthStatus(AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]))
      .then((result) => {
        if (controller.signal.aborted) return;
        setAuth(result);
        setUnavailable(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) setUnavailable(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [attempt]);

  useEffect(() => {
    const followHash = () => setOpen(workspacePages.has(currentPage()));
    window.addEventListener("hashchange", followHash);
    return () => window.removeEventListener("hashchange", followHash);
  }, []);

  const onExpired = useCallback(() => {
    setAuth((previous) => ({ ...previous, user: null }));
    setExpired(true);
  }, []);

  const onSignOut = useCallback(async () => {
    if (auth.user) await signOut(auth.user.id);
    setAuth((previous) => ({ ...previous, user: null }));
    setExpired(false);
    setLoginResult(null);
    setOpen(false);
    window.history.replaceState(null, "", "/");
  }, [auth.user]);

  if (open && auth.user) {
    return (
      <Suspense fallback={<div className="workspace-loading" role="status">Opening workspace...</div>}>
        <Workspace key={auth.user.id} account={auth.user} onExpired={onExpired} onSignOut={onSignOut} />
      </Suspense>
    );
  }

  const notice = unavailable ? "The VisionOS service is offline."
    : !loading && !auth.configured ? "Google sign-in needs to be configured on this installation."
    : expired ? "Your session ended. Sign in again to continue."
    : loginResult === "cancelled" ? "Sign-in cancelled. You can try again."
    : loginResult === "connection" ? "VisionOS couldn't reach Google to finish signing you in. Try again when the server has internet access."
    : loginResult === "failed" ? "Google sign-in could not be completed. Try again."
    : "";
  const page = workspacePages.has(currentPage()) ? currentPage() : "workspace";

  return (
    <Landing
      account={auth.user} configured={auth.configured} loading={loading} unavailable={unavailable}
      onOpen={() => { window.location.hash = "#workspace"; setOpen(true); }}
      onRetry={() => setAttempt((value) => value + 1)}
      signInUrl={`/api/auth/google?next=${encodeURIComponent(page)}`}
      notice={notice}
    />
  );
}
