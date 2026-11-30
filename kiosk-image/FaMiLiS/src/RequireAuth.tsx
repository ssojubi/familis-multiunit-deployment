import {
  Navigate,
  Outlet,
  type NavigateFunction,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { useEffect, useState } from "react";
import { useRef } from "react";
import { io, type Socket } from "socket.io-client";
import { getSocketUrl } from "./apiConfig";
import { setEmergencyInterruptionPending } from "./lib/api";
import { captureTesterContext } from "./testerContext";

export const FAMILIS_USER_KEY = "familis.user";
export const FAMILIS_CURRENT_SESSION_KEY = "familis.currentSession";
export const FAMILIS_TOKEN_KEY = "familis.token";

export type UserRole = string;

/** Removes only the booth session pointer (keeps auth for handoff flows). */
export function clearStoredSession(): void {
  try {
    localStorage.removeItem(FAMILIS_CURRENT_SESSION_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Clears auth and navigates to login.
 * Pass `{ clearSession: true }` to also wipe the booth session pointer
 * (use only for full participant reset, e.g. tester auto-logout after survey).
 * Default keeps `familis.currentSession` so admin → tester handoff works
 * across the normal logout flow.
 */
export function performLogout(
  navigate: NavigateFunction,
  options?: { clearSession?: boolean },
) {
  void fetch("/api/logout", {
    method: "POST",
    credentials: "include",
    keepalive: true,
  }).catch(() => undefined);
  try {
    localStorage.removeItem(FAMILIS_USER_KEY);
    localStorage.removeItem(FAMILIS_TOKEN_KEY);
    if (options?.clearSession === true) {
      localStorage.removeItem(FAMILIS_CURRENT_SESSION_KEY);
    }
  } catch {
    /* ignore */
  }
  navigate("/", { replace: true });
}

/** Reads the stored user role, or null when no valid user is present. */
export function getStoredRole(): UserRole | null {
  try {
    const raw = localStorage.getItem(FAMILIS_USER_KEY);
    if (!raw) return null;
    const u = JSON.parse(raw) as { role?: unknown };
    if (typeof u?.role === "string" && u.role.trim()) return u.role;
    return null;
  } catch {
    return null;
  }
}

export function isAdminRole(role: UserRole | null): boolean {
  return role === "admin" || role === "staff";
}

/** True when an active session is stored locally (booth handoff to a tester). */
export function hasActiveSession(): boolean {
  return getStoredSessionId() != null;
}

export function sessionConsentKey(sessionId: number): string {
  return `familis.sessionConsent.${sessionId}`;
}

export function markSessionConsented(sessionId: number): void {
  try {
    localStorage.setItem(sessionConsentKey(sessionId), "1");
  } catch {
    /* ignore */
  }
}

export function hasSessionConsent(sessionId: number): boolean {
  try {
    return localStorage.getItem(sessionConsentKey(sessionId)) === "1";
  } catch {
    return false;
  }
}

export function getStoredSessionId(): number | null {
  try {
    const raw = localStorage.getItem(FAMILIS_CURRENT_SESSION_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as { id?: unknown };
    const id = s?.id;
    if (typeof id === "number" && Number.isFinite(id)) return id;
    if (typeof id === "string") {
      const n = Number.parseInt(id, 10);
      return Number.isFinite(n) ? n : null;
    }
    return null;
  } catch {
    return null;
  }
}

/** True when a booth session exists locally and consent was recorded for it. */
export function hasConsentedSession(): boolean {
  const sessionId = getStoredSessionId();
  if (sessionId == null) return false;
  return hasSessionConsent(sessionId);
}

/** Testers join an active room before consent and recording. */
export function testerLandingPath(): string {
  return "/tester-join";
}

export function hasStoredUser(): boolean {
  try {
    const raw = localStorage.getItem(FAMILIS_USER_KEY);
    if (!raw) return false;
    const u = JSON.parse(raw) as { id?: unknown };
    return u != null && (typeof u.id === "number" || typeof u.id === "string");
  } catch {
    return false;
  }
}

type PresenceStage = "logged_in" | "consent_pending" | "ready" | "survey" | "profile" | "history";

function EmergencyListener({ onInterrupt }: { onInterrupt: (message: string) => void }) {
  useEffect(() => {
    const socket = io(getSocketUrl(), { withCredentials: true });
    socket.on("emergency-stop", ({ message }: { message: string }) => {
      window.dispatchEvent(new Event("familis:emergency-stop"));
      if (getStoredRole() === "admin") return;
      setEmergencyInterruptionPending(true);
      onInterrupt(message);
    });
    return () => { socket.disconnect(); };
  }, [onInterrupt]);
  return null;
}

function TesterPresence() {
  const location = useLocation();
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  useEffect(() => { navigateRef.current = navigate; }, [navigate]);
  const socketRef = useRef<Socket | null>(null);
  const latestRef = useRef<{ stage: PresenceStage; roomCode: string }>({
    stage: "logged_in",
    roomCode: "",
  });

  const pathname = location.pathname;
  let consentComplete = false;
  try {
    const stored = JSON.parse(localStorage.getItem("familis.consent") || "null") as {
      answers?: Record<string, boolean>;
      version?: string;
    } | null;
    consentComplete = Boolean(
      stored?.version &&
      stored.answers &&
      Object.keys(stored.answers).length > 0 &&
      Object.values(stored.answers).every(Boolean),
    );
  } catch {
    consentComplete = false;
  }
  const stage: PresenceStage = pathname.startsWith("/tester-consent")
    ? "consent_pending"
    : pathname.startsWith("/tester-session")
      ? consentComplete ? "ready" : "consent_pending"
      : pathname.startsWith("/tester-survey") || pathname.startsWith("/survey")
        ? "survey"
        : pathname.startsWith("/tester-profile") ? "profile"
          : pathname.startsWith("/tester-history") ? "history" : "logged_in";
  const roomCode = ["logged_in", "profile", "history"].includes(stage) ? "" : captureTesterContext(location.search).roomId;
  latestRef.current = { stage, roomCode };

  useEffect(() => {
    const socket = io(getSocketUrl(), {
      reconnection: true,
      transports: ["websocket", "polling"],
      withCredentials: true,
    });
    socketRef.current = socket;
    const publish = () => socket.emit("tester-presence-update", latestRef.current);
    socket.on("connect", publish);
;
    // An administrator deleted, deactivated, or reset this account: sign out here too.
    const endSession = () => performLogout(navigateRef.current, { clearSession: true });
    socket.on("access-revoked", endSession);
    socket.on("connect_error", (error) => {
      if (error?.message === "Authentication required.") endSession();
    });
    return () => {
      socket.off("connect", publish);
      socket.off("access-revoked", endSession);
      socket.disconnect();
      socketRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (socketRef.current?.connected) {
      socketRef.current.emit("tester-presence-update", latestRef.current);
    }
  }, [pathname, location.search, stage, roomCode]);

  return null;
}

/**
 * Parent route: verifies the HttpOnly cookie used by the HTTPS deployment and
 * refreshes the small client-side role cache used by nested route guards.
 */
export default function RequireAuth() {
  const navigate = useNavigate();
  const [interruption, setInterruption] = useState<string | null>(null);
  const location = useLocation();
  const [state, setState] = useState<"checking" | "authenticated" | "anonymous">("checking");
  const [role, setRole] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/auth/me", { credentials: "include", signal: controller.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => null);
        if (!response.ok || !data?.user) {
          setState("anonymous");
          return;
        }
        localStorage.setItem(FAMILIS_USER_KEY, JSON.stringify(data.user));
        setRole(typeof data.user.role === "string" ? data.user.role : null);
        setState("authenticated");
      })
      .catch((error: unknown) => {
        if ((error as { name?: string })?.name !== "AbortError") setState("anonymous");
      });
    return () => controller.abort();
  }, []);

  if (state === "checking") {
    return <div className="min-h-screen grid place-items-center bg-[#f6f7fb] text-sm text-gray-600">Checking session...</div>;
  }
  if (state === "anonymous") {
    const returnTo = `${location.pathname}${location.search}${location.hash}`;
    return <Navigate to="/" replace state={{ returnTo }} />;
  }
  return (
    <>
      <EmergencyListener onInterrupt={setInterruption} />
      {interruption ? <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4" role="alertdialog" aria-modal="true" aria-labelledby="interruption-title" aria-describedby="interruption-message">
        <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
          <h2 id="interruption-title" className="text-xl font-bold text-gray-900">Technical interruption</h2>
          <p id="interruption-message" className="my-4 text-gray-700">{interruption}</p>
          <div className="flex justify-end"><button autoFocus className="rounded-lg bg-[#e8174a] px-5 py-2 font-semibold text-white" onClick={() => {
            setEmergencyInterruptionPending(false);
            performLogout(navigate, { clearSession: true });
          }}>Okay</button></div>
        </div>
      </div> : <>
        {role === "tester" ? <TesterPresence /> : null}
        <Outlet />
      </>}
    </>
  );
}
