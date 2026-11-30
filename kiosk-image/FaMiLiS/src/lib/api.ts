import { getApiBase } from "../apiConfig";

/**
 * The kiosk is served by the same HTTPS origin as the API in Kubernetes.
 * Keeping this dynamic also preserves direct development access on port 8080.
 */
export const API_BASE = getApiBase();

const TOKEN_KEY = "familis.token";
const USER_KEY = "familis.user";
const CURRENT_SESSION_KEY = "familis.currentSession";

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string): void {
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    /* ignore storage failures */
  }
}

export function clearToken(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

let emergencyInterruptionPending = false;

export function setEmergencyInterruptionPending(pending: boolean): void {
  emergencyInterruptionPending = pending;
}

function clearSessionAndRedirect(): void {
  if (emergencyInterruptionPending) return;
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem(CURRENT_SESSION_KEY);
  } catch {
    /* ignore */
  }
  if (window.location.pathname !== "/") {
    window.location.assign("/");
  }
}

/**
 * fetch wrapper that targets the Express API, attaches the bearer token, and
 * forces re-login on 401. Pass an API path (e.g. "/api/foods"); FormData bodies
 * are passed through untouched so the browser sets the multipart boundary.
 */
export async function apiFetch(path: string, options: RequestInit = {}): Promise<Response> {
  const headers = new Headers(options.headers ?? {});
  // Production authentication is the Secure, HttpOnly cookie issued by the
  // deployed Express API. Keep a legacy bearer token if one exists so this UI
  // remains usable with the stand-alone development server.
  const token = getToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
    credentials: "include",
  });
  if (res.status === 401) {
    clearSessionAndRedirect();
  }
  // Gateways return plain text or HTML when no application backend is ready.
  // Do not let callers turn that outage into a misleading JSON.parse error.
  if (!res.ok && !res.headers.get("content-type")?.toLowerCase().includes("json")) {
    if ([502, 503, 504].includes(res.status)) {
      throw new Error("The server is temporarily unavailable. Please wait a moment, then try again.");
    }
    throw new Error(`The server could not complete the request (HTTP ${res.status}). Please try again.`);
  }
  return res;
}
