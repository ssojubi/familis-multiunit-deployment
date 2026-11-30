import KioskAssignments, { KioskAssignmentControl, type RegisteredKiosk } from "../components/KioskAssignments";
import { useEffect, useRef, useState, useCallback, useMemo, type ReactNode } from "react";
import { io, Socket } from "socket.io-client";
import { useSearchParams } from "react-router-dom";
import { getApiBase, getSocketUrl } from "../apiConfig";
import { apiFetch } from "../lib/api";
import { PageHeader, PageTitle } from "../components/PageHeader";
import { getAdminRoomContext, saveAdminRoomContext } from "../adminRoomContext";
import { WEBRTC_CONFIGURATION } from "../webrtcConfig";
import { receivePeerSignal } from "../lib/peerSignaling";

type RecordingStatus = "ready" | "recording" | "paused" | "completed";
type PresenceStage = "logged_in" | "consent_pending" | "ready" | "survey" | "profile" | "history";
type CameraState = "on" | "off" | "blocked" | "unavailable";
type TesterAccount = { online?: boolean; id: number; username: string; kioskNumber?: number | null; kioskEnabled?: boolean; cameraEnabled?: boolean; lastFrameAt?: number | null };
type ControlNotice = { testerId: number; kind: "ok" | "error"; text: string };
type TesterPresence = {
  testerId: number;
  testerName: string;
  stage: PresenceStage;
  roomCode: string | null;
  foodName: string | null;
  cameraState?: CameraState | null;
};


type Role = "host" | "viewer" | null;

const SOCKET_SERVER_URL = getSocketUrl();
const API_BASE = getApiBase();
const MONITOR_HOSTNAME = window.location.hostname;
const USE_HTTPS_FRAME_RELAY = MONITOR_HOSTNAME !== "localhost" && MONITOR_HOSTNAME !== "127.0.0.1" && MONITOR_HOSTNAME !== "::1" &&
  !/^10\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\./.test(MONITOR_HOSTNAME);

interface ServerToClientEvents {
  "room-error": (data: { error?: string }) => void;
  "viewer-connected": (viewerId: string) => void;
  "host-connected": (peerId: string) => void;
  "user-disconnected": (peerId: string) => void;
  "host-disconnected": () => void;
  signal: (data: {
    from?: string;
    sdp?: RTCSessionDescriptionInit;
    candidate?: RTCIceCandidateInit;
  }) => void;
  
  "tester-session-status": (data: {
    from?: string;
    status: RecordingStatus;
    sessionId?: number;
    foodName?: string;
    testerName?: string;
    testerId?: number;
  }) => void;
  "tester-presence-snapshot": (data: TesterPresence[]) => void;
  "tester-logged-out": (data: { testerId: number }) => void;
  "tester-reconnecting": (data: { testerId: number; sessionId: number; deadline: number; serverNow: number }) => void;
  "tester-reconnect-expired": (data: { testerId: number; sessionId: number }) => void;
  "kiosk-controls-updated": (data: { testerId: number; kioskEnabled: boolean; cameraEnabled: boolean }) => void;
}

interface ClientToServerEvents {
  "monitor-all-rooms": () => void;
  "request-stream": (data: { to: string }) => void;
  "join-room": (roomId: string) => void;
  signal: (data: {
    room: string;
    to?: string;
    sdp?: RTCSessionDescriptionInit;
    candidate?: RTCIceCandidateInit;
  }) => void;
}

type KioskConnectionState = "streaming" | "reconnecting" | "idle" | "offline";

type RemoteKiosk = {
  kioskNumber?: number;
  signalPeerId?: string;
  testerId?: number;
  peerId: string;
  label: string;
  stream: MediaStream;
  status: RecordingStatus | null;
  sessionId: number | null;
  foodName: string | null;
  connectionState: KioskConnectionState;
  workflowStage?: PresenceStage | null;
  roomCode?: string | null;
  reconnectDeadline?: number | null;
  accountName?: string;
  kioskEnabled?: boolean;
  cameraEnabled?: boolean;
  lastFrameAt?: number | null;
  cameraState?: CameraState | null;
};

type ActiveRoom = { id: number; roomCode: string; foodId: number; foodName: string; sessionsActive: number };
type LayoutMode = "icon-grid" | "sidebar-spotlight" | "pinned-grid" | "show-all";
type StatusFilter = "all" | "streaming" | "reconnecting" | "idle" | "offline" | "disabled" | "enabled";
type KioskSort = "tester-asc" | "tester-desc" | "food-asc" | "food-desc";

const MAX_PINNED = 4;

/* ──────────────────────────── SVG Icons ──────────────────────────── */

function IconGrid({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={className ?? "w-4 h-4"}>
      <path d="M3 3h5v5H3V3Zm0 9h5v5H3v-5Zm9-9h5v5h-5V3Zm0 9h5v5h-5v-5Z" />
    </svg>
  );
}

function IconSidebar({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={className ?? "w-4 h-4"}>
      <path d="M2 3h6v14H2V3Zm8 0h8v14h-8V3Z" />
    </svg>
  );
}

function IconPinned({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={className ?? "w-4 h-4"}>
      <path d="M10 2l2 6h6l-5 4 2 6-5-4-5 4 2-6-5-4h6Z" />
    </svg>
  );
}

function IconShowAll({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={className ?? "w-4 h-4"}>
      <path d="M1 4h4v4H1V4Zm6 0h4v4H7V4Zm6 0h4v4h-4V4ZM1 10h4v4H1v-4Zm6 0h4v4H7v-4Zm6 0h4v4h-4v-4Z" />
    </svg>
  );
}

function IconCamera({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={className ?? "w-5 h-5"}>
      <path d="M4 5a2 2 0 00-2 2v6a2 2 0 002 2h8a2 2 0 002-2V7a2 2 0 00-2-2H4zm12.5 1.5l-2 1.5v4l2 1.5a.5.5 0 00.5-.5V7a.5.5 0 00-.5-.5z" />
    </svg>
  );
}

function IconClose({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={className ?? "w-5 h-5"}>
      <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 011.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
    </svg>
  );
}

function IconSearch({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={className ?? "w-4 h-4"}>
      <path fillRule="evenodd" d="M8 4a4 4 0 100 8 4 4 0 000-8zM2 8a6 6 0 1110.89 3.476l4.817 4.817a1 1 0 01-1.414 1.414l-4.816-4.816A6 6 0 012 8z" clipRule="evenodd" />
    </svg>
  );
}

/* ──────────────────────────── Status Badge ──────────────────────────── */

function StatusBadge({ state }: { state: KioskConnectionState }) {
  const config = {
    streaming: { bg: "bg-green-100", text: "text-green-700", dot: "bg-green-500", label: "Recording" },
    reconnecting: { bg: "bg-amber-50", text: "text-amber-700", dot: "bg-amber-500", label: "Reconnecting" },
    idle: { bg: "bg-blue-50", text: "text-blue-700", dot: "bg-blue-500", label: "Online" },
    offline: { bg: "bg-gray-100", text: "text-gray-500", dot: "bg-gray-400", label: "Offline" },
  }[state];

  return (
    <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold ${config.bg} ${config.text}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${config.dot} ${state === "streaming" ? "animate-pulse" : ""}`} />
      {config.label}
    </span>
  );
}

function workflowLabel(kiosk: RemoteKiosk, now = Date.now()): string {
  if (kiosk.connectionState === "offline") return "Not logged in";
  if (kiosk.connectionState === "reconnecting") {
    const seconds = kiosk.reconnectDeadline == null ? 90 : Math.max(0, Math.ceil((kiosk.reconnectDeadline - now) / 1000));
    return `Connection lost · offline in ${seconds}s`;
  }
  if (kiosk.workflowStage === "profile") return "Viewing profile";
  if (kiosk.workflowStage === "history") return "Viewing test history";
  if (kiosk.status === "recording") return "Recording";
  if (kiosk.status === "paused") return "Recording paused";
  if (kiosk.workflowStage === "consent_pending") return "In room · consent pending";
  if (kiosk.workflowStage === "ready") return "Waiting room";
  if (kiosk.workflowStage === "survey") return "Completing survey";
  if (kiosk.status === "completed") return "Session complete";
  return "Logged in · choosing room";
}

function KioskTestInfo({ kiosk }: { kiosk: RemoteKiosk }) {
  return <div className="mt-1 mb-2 space-y-0.5 text-xs text-gray-600">
    <p>Session ID: <span className="font-medium text-gray-800">{kiosk.roomCode || "—"}</span></p>
    <p className="break-words">Food: <span className="font-medium text-gray-800">{kiosk.foodName || "No food being tested"}</span></p>
  </div>;
}

function WorkflowStatus({ kiosk }: { kiosk: RemoteKiosk }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (kiosk.connectionState !== "reconnecting") return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [kiosk.connectionState, kiosk.reconnectDeadline]);
  return <span className="ml-2 text-xs text-gray-600">{workflowLabel(kiosk, now)}</span>;
}

/* ──────────────────────────── Kiosk Status Tile ──────────────────────────── */

function KioskStatusTile({
  kiosk,
  isSelected,
  isPinned,
  showVideo,
  onSelect,
  onTogglePin,
  onToggleVideo,
  layoutMode,
}: {
  kiosk: RemoteKiosk;
  isSelected: boolean;
  isPinned: boolean;
  showVideo: boolean;
  onSelect: () => void;
  onTogglePin: () => void;
  onToggleVideo: () => void;
  layoutMode: LayoutMode;
}) {
  return (
    <div
      onClick={onSelect}
      role="button" tabIndex={0} aria-label={`Open ${kiosk.label}, ${kiosk.accountName}`}
      onKeyDown={event => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); onSelect(); } }}
      className={`
        relative self-start overflow-hidden rounded-xl border transition-all cursor-pointer
        ${isSelected
          ? "border-[#e8174a] bg-red-50/40 shadow-md ring-1 ring-[#e8174a]/20"
          : kiosk.testerId == null || kiosk.kioskEnabled === false ? "border-gray-200 bg-gray-100 text-gray-500 hover:border-gray-400 hover:shadow-sm" : "border-gray-200 bg-white hover:border-gray-300 hover:shadow-sm"
        }
      `}
    >
      <div className="p-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 mb-1">
              <IconCamera className={`w-4 h-4 shrink-0 ${kiosk.connectionState === "streaming" ? "text-green-600" : "text-gray-400"}`} />
              <span className="text-sm font-bold text-gray-900 truncate">{kiosk.label}</span>
            </div>
            <StatusBadge state={kiosk.connectionState} />
            <p className="text-base font-semibold text-gray-800 mt-1">{kiosk.accountName}</p>
            <KioskTestInfo kiosk={kiosk} />
            <WorkflowStatus kiosk={kiosk} />
            <KioskFlags kiosk={kiosk} />

          </div>

          {/* Action buttons */}
          <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
            {layoutMode === "pinned-grid" ? (
              <button
                type="button"
                onClick={onTogglePin}
                title={isPinned ? "Unpin from grid" : "Pin to grid"}
                className={`p-1.5 rounded-md transition-colors text-xs font-bold ${
                  isPinned
                    ? "bg-[#e8174a] text-white hover:bg-[#c9143f]"
                    : "bg-gray-100 text-gray-600 hover:bg-gray-200"
                }`}
              >
                <IconPinned className="w-3.5 h-3.5" />
              </button>
            ) : null}
            <button
              type="button"
              onClick={onToggleVideo}
              title={showVideo ? "Hide video" : "Show video"}
              aria-label={`${showVideo ? "Hide" : "Show"} ${kiosk.label} video`}
              aria-expanded={showVideo}
              className={`p-1.5 rounded-md transition-colors text-xs font-bold ${
                showVideo
                  ? "bg-[#e8174a] text-white hover:bg-[#c9143f]"
                  : "bg-gray-100 text-gray-600 hover:bg-gray-200"
              }`}
            >
              <IconCamera className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
      {showVideo && (
        <div className="aspect-video overflow-hidden border-t border-gray-200 bg-black" onClick={(event) => event.stopPropagation()}>
          <LiveVideoView stream={kiosk.stream} connectionState={kiosk.connectionState} reconnectDeadline={kiosk.reconnectDeadline} sessionId={kiosk.sessionId} recordingStatus={kiosk.status} />
        </div>
      )}
    </div>
  );
}

/* ──────────────────────────── Live Video View ──────────────────────────── */

function LiveVideoView({ stream, connectionState, reconnectDeadline, sessionId, recordingStatus }: { stream: MediaStream; connectionState: KioskConnectionState; reconnectDeadline?: number | null; sessionId?: number | null; recordingStatus?: RecordingStatus | null }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [message, setMessage] = useState<string | null>("Connecting to camera…");
  const [reconnectNow, setReconnectNow] = useState(Date.now());
  const [latestFrameUrl, setLatestFrameUrl] = useState<string | null>(null);
  const useFrameRelay = USE_HTTPS_FRAME_RELAY;
  const cameraActive = recordingStatus === "recording" || recordingStatus === "paused";

  useEffect(() => {
    if (!cameraActive || !useFrameRelay || sessionId == null) {
      setLatestFrameUrl(null);
      return;
    }
    let disposed = false;
    const loadLatestFrame = async () => {
      try {
        const response = await fetch(`${API_BASE}/api/sessions/${sessionId}/latest-frame`, {
          credentials: "include",
          cache: "no-store",
        });
        const payload = await response.json().catch(() => null);
        if (disposed || !response.ok || !payload?.frame?.imageUrl) return;
        const url = new URL(String(payload.frame.imageUrl), window.location.origin);
        url.searchParams.set("frame", String(payload.frame.id));
        setLatestFrameUrl(url.toString());
      } catch {
        // WebRTC remains available if the HTTPS frame fallback is temporarily unavailable.
      }
    };
    void loadLatestFrame();
    const timer = window.setInterval(loadLatestFrame, 1000);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [cameraActive, sessionId, useFrameRelay]);

  useEffect(() => {
    if (connectionState !== "reconnecting") return;
    setReconnectNow(Date.now());
    const timer = window.setInterval(() => setReconnectNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [connectionState, reconnectDeadline]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (!cameraActive) {
      video.srcObject = null;
      setMessage("Camera view will begin when the tasting session starts.");
      return;
    }
    let disposed = false;
    setMessage("Connecting to camera…");
    video.muted = true;
    video.srcObject = stream;
    void video.play().catch(() => {
      if (!disposed) setMessage("Playback paused by the browser. Select Play video.");
    });
    const timeout = window.setTimeout(() => {
      if (video.readyState < 2 || video.videoWidth === 0) {
        setMessage("No camera video received. Retrying automatically. Check that the tester's camera is on and the network allows device-to-device video.");
      }
    }, 12000);
    const ended = () => setMessage("Camera connection ended.");
    const muted = () => setMessage("Waiting for camera video…");
    const tracks = stream.getVideoTracks();
    tracks.forEach((track) => {
      track.addEventListener("ended", ended);
      track.addEventListener("mute", muted);
    });
    return () => {
      disposed = true;
      window.clearTimeout(timeout);
      tracks.forEach((track) => {
        track.removeEventListener("ended", ended);
        track.removeEventListener("mute", muted);
      });
      video.srcObject = null;
    };
  }, [cameraActive, stream]);

  const visibleMessage = !cameraActive
    ? "Camera view will begin when the tasting session starts."
    : latestFrameUrl
    ? null
    : connectionState === "reconnecting"
    ? `Tester lost connection. Reconnecting for ${Math.max(0, Math.ceil(((reconnectDeadline ?? (reconnectNow + 90_000)) - reconnectNow) / 1000))}s before logout and marking the session incomplete.`
    : message;

  return (
    <div className="relative w-full h-full bg-black">
      <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-contain"
        onPlaying={() => setMessage(null)}
        onWaiting={() => setMessage("Waiting for camera video…")}
        onError={() => setMessage("Video playback failed. Refresh this monitoring page.")} />
      {latestFrameUrl && <>
        <img src={latestFrameUrl} alt="Latest tester camera frame" className="absolute inset-0 h-full w-full object-contain" />
        <span className="absolute bottom-2 left-2 rounded bg-black/60 px-2 py-1 text-[10px] font-semibold text-white">Live frame feed</span>
      </>}
      {visibleMessage && <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/75 p-4 text-center text-sm text-white">
        <p role="status">{visibleMessage}</p>
        {visibleMessage.includes("Play video") && <button type="button" className="underline" onClick={() => {
          void videoRef.current?.play().catch(() => setMessage("Unable to play this stream. Refresh this monitoring page."));
        }}>Play video</button>}
      </div>}
    </div>
  );
}

/* ──────────────────────────── Video Modal ──────────────────────────── */

function VideoModal({
  kiosk,
  onClose,
  controls = null,
}: {
  kiosk: RemoteKiosk;
  onClose: () => void;
  controls?: ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />

      {/* Modal content */}
      <div className="relative bg-white rounded-2xl shadow-2xl w-[90vw] max-w-3xl max-h-[90vh] overflow-y-auto flex flex-col z-10">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-gray-200 bg-gray-50/80">
          <div className="flex items-center gap-3 min-w-0">
            <IconCamera className="w-5 h-5 text-[#e8174a] shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-gray-900 truncate">{kiosk.label}</h3>
              <div className="mt-0.5">
                <StatusBadge state={kiosk.connectionState} />
            <p className="text-base font-semibold text-gray-800 mt-1">{kiosk.accountName}</p>
            <KioskTestInfo kiosk={kiosk} />
            <WorkflowStatus kiosk={kiosk} />

              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-gray-500 hover:bg-gray-200 hover:text-gray-700 transition-colors"
            aria-label="Close"
          >
            <IconClose className="w-5 h-5" />
          </button>
        </div>

        {/* Video */}
        <div className="aspect-video bg-black w-full max-h-[40vh] shrink-0">
          <LiveVideoView stream={kiosk.stream} connectionState={kiosk.connectionState} reconnectDeadline={kiosk.reconnectDeadline} sessionId={kiosk.sessionId} recordingStatus={kiosk.status} />
        </div>

        <div className="px-5 pt-2"><KioskFlags kiosk={kiosk} /></div>
        {controls}

        {/* Footer info */}
        <div className="px-5 py-3 border-t border-gray-200 bg-gray-50/50">
          <p className="text-[11px] text-gray-500">
            Live feed from {kiosk.label}. The FER emotion analysis pipeline continues processing frames in the background regardless of this view.
          </p>
        </div>
      </div>
    </div>
  );
}

/* ──────────────────────────── Layout Switcher ──────────────────────────── */

function LayoutSwitcher({
  value,
  onChange,
}: {
  value: LayoutMode;
  onChange: (v: LayoutMode) => void;
}) {
  const modes: Array<{ key: LayoutMode; label: string; Icon: typeof IconGrid }> = [
    { key: "icon-grid", label: "Icon Grid + Modal", Icon: IconGrid },
    { key: "sidebar-spotlight", label: "Sidebar + Spotlight", Icon: IconSidebar },
    { key: "pinned-grid", label: "Pinned Grid (Max 4)", Icon: IconPinned },
    { key: "show-all", label: "Show All Streams", Icon: IconShowAll },
  ];

  return (
    <div className="inline-flex items-center bg-gray-100 rounded-lg p-0.5 gap-0.5">
      {modes.map(({ key, label, Icon }) => {
        const active = value === key;
        return (
          <button
            key={key}
            type="button"
            onClick={() => onChange(key)}
            title={label}
            className={`
              inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-all
              ${active
                ? "bg-white text-[#e8174a] shadow-sm"
                : "text-gray-600 hover:text-gray-800 hover:bg-gray-50"
              }
            `}
          >
            <Icon className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">{label}</span>
          </button>
        );
      })}
    </div>
  );
}

/* ──────────────────────────── Status Filter ──────────────────────────── */

type KioskControlPatch = { kioskEnabled?: boolean; cameraEnabled?: boolean };

/** Small status chips shown on every kiosk card: disabled switches, camera trouble, stalled frames. */
function KioskFlags({ kiosk }: { kiosk: RemoteKiosk }) {
  const [now, setNow] = useState(() => Date.now());
  const streaming = kiosk.connectionState === "streaming" && kiosk.lastFrameAt != null;
  useEffect(() => {
    if (!streaming) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 2000);
    return () => window.clearInterval(timer);
  }, [streaming]);
  const chips: Array<{ text: string; className: string }> = [];
  if (kiosk.kioskEnabled === false) chips.push({ text: "Kiosk off", className: "bg-red-50 text-red-700" });
  if (kiosk.cameraEnabled === false) chips.push({ text: "Camera off", className: "bg-amber-50 text-amber-700" });
  if (kiosk.connectionState !== "offline") {
    if (kiosk.cameraState === "blocked") chips.push({ text: "Camera blocked in browser", className: "bg-amber-50 text-amber-700" });
    else if (kiosk.cameraState === "off") chips.push({ text: "Camera not active", className: "bg-gray-100 text-gray-600" });
  }
  if (streaming) {
    const seconds = Math.max(0, Math.round((now - (kiosk.lastFrameAt as number)) / 1000));
    if (seconds >= 10) chips.push({ text: `No frames for ${seconds}s`, className: "bg-amber-50 text-amber-700" });
  }
  if (!chips.length) return null;
  return (
    <div className="flex flex-wrap gap-1 mt-1.5">
      {chips.map((chip) => (
        <span key={chip.text} className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${chip.className}`}>{chip.text}</span>
      ))}
    </div>
  );
}

/** Admin-only switches for one tester account. Every action confirms and reports what really happened. */
function KioskControlPanel({
  kiosk,
  busy,
  notice,
  onToggleCamera,
  onToggleKiosk,
  onEndSession,
}: {
  kiosk: RemoteKiosk;
  busy: boolean;
  notice: ControlNotice | null;
  onToggleCamera: () => void;
  onToggleKiosk: () => void;
  onEndSession: () => void;
}) {
  const cameraOn = kiosk.cameraEnabled !== false;
  const kioskOn = kiosk.kioskEnabled !== false;
  const live = kiosk.status === "recording" || kiosk.connectionState === "streaming" || kiosk.connectionState === "reconnecting";
  const base = "px-3 py-1.5 rounded-md text-xs font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed";
  const danger = `${base} bg-red-50 text-red-700 hover:bg-red-100`;
  const restore = `${base} bg-green-50 text-green-700 hover:bg-green-100`;
  return (
    <div className="px-5 py-3 border-t border-gray-200 bg-white" onClick={(event) => event.stopPropagation()}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-400 mr-1">Admin controls</span>
        <button type="button" disabled={busy} onClick={onToggleCamera} className={cameraOn ? danger : restore}>
          {cameraOn ? "Disable camera" : "Enable camera"}
        </button>
        <button type="button" disabled={busy} onClick={onToggleKiosk} className={kioskOn ? danger : restore}>
          {kioskOn ? "Disable kiosk" : "Enable kiosk"}
        </button>
        <button type="button" disabled={busy || !live} onClick={onEndSession} className={`${base} bg-gray-100 text-gray-700 hover:bg-gray-200`}>
          End live session
        </button>
      </div>
      <p className="text-[11px] text-gray-500 mt-2">
        Camera off: stops a live recording (saved as incomplete) and turns the tester's camera off; they stay on the
        session page and can record again once you turn it back on. Kiosk off hides the camera and ratings until
        re-enabled, preserving entered answers. End live session saves the recording as incomplete.
      </p>
      {notice && notice.testerId === kiosk.testerId ? (
        <p role="status" className={`text-[12px] font-semibold mt-2 ${notice.kind === "ok" ? "text-green-700" : "text-red-600"}`}>{notice.text}</p>
      ) : null}
    </div>
  );
}

function StatusFilterBar({
  value,
  onChange,
  counts,
}: {
  value: StatusFilter;
  onChange: (v: StatusFilter) => void;
  counts: Record<StatusFilter, number>;
}) {
  const filters: Array<{ key: StatusFilter; label: string }> = [
    { key: "all", label: "All" },
    { key: "streaming", label: "Active" },
    { key: "reconnecting", label: "Reconnecting" },
    { key: "idle", label: "Online" },
    { key: "offline", label: "Offline" },
    { key: "enabled", label: "Enabled only" },
    { key: "disabled", label: "Disabled" },
  ];

  return (
    <div className="inline-flex items-center gap-1">
      {filters.map(({ key, label }) => {
        const active = value === key;
        return (
          <button
            key={key}
            type="button"
            onClick={() => onChange(key)}
            className={`
              px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors
              ${active
                ? "bg-[#e8174a] text-white"
                : "bg-gray-50 text-gray-600 hover:bg-gray-100"
              }
            `}
          >
            {label} ({counts[key]})
          </button>
        );
      })}
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════════════
   Main Component
   ══════════════════════════════════════════════════════════════════════ */

export default function VideoMonitoring() {
  // Browser sessions are discovered through signaling, not the manual kiosk registry.
  return <KioskMonitorDetail />;
}

function KioskMonitorDetail() {
  const [searchParams] = useSearchParams();

  const [{ role }] = useState<{ role: Role }>(() => {
    const storedUser =
      localStorage.getItem("familis.user") || localStorage.getItem("user");
    const user = storedUser ? JSON.parse(storedUser) : null;
    const userRole = user?.role;
    if (userRole && userRole !== "tester") return { role: "viewer" };
    if (userRole === "tester") {
      return { role: "host" };
    }
    return { role: null };
  });
  const [emergencyOpen, setEmergencyOpen] = useState(false);
  const [emergencyBusy, setEmergencyBusy] = useState(false);
  const [emergencyError, setEmergencyError] = useState("");
  const [registeredKiosks, setRegisteredKiosks] = useState<RegisteredKiosk[]>([]);
  const emptyStream = useMemo(() => new MediaStream(), []);
  const [testerAccounts, setTesterAccounts] = useState<TesterAccount[]>([]);
  const [activeRooms, setActiveRooms] = useState<ActiveRoom[]>([]);
  const [deactivatingRoom, setDeactivatingRoom] = useState(false);
  const [roomMessage, setRoomMessage] = useState<string | null>(null);
  const [roomId, setRoomId] = useState(() => searchParams.get("room") || getAdminRoomContext().roomId);
  const [publicAccessUrl, setPublicAccessUrl] = useState<string>("");
  const [remoteKiosks, setRemoteKiosks] = useState<RemoteKiosk[]>([]);
  // Latest kiosks for socket handlers, which are registered once and would otherwise see stale state.
  const remoteKiosksRef = useRef<RemoteKiosk[]>([]);
  useEffect(() => { remoteKiosksRef.current = remoteKiosks; }, [remoteKiosks]);
  const [testerPresence, setTesterPresence] = useState<TesterPresence[]>([]);
  const sessionStatusByPeerRef = useRef<Map<string, { status: RecordingStatus; sessionId: number | null; foodName: string | null; testerId?: number; testerName: string | null }>>(new Map());
  const socketRef = useRef<Socket<ServerToClientEvents, ClientToServerEvents> | null>(
    null,
  );
  const peerConnectionsRef = useRef<Map<string, RTCPeerConnection>>(new Map());

  // Layout & UI state
  const [layoutMode, setLayoutMode] = useState<LayoutMode>("icon-grid");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [selectedKioskId, setSelectedKioskId] = useState<string | null>(null);
  const [modalKioskId, setModalKioskId] = useState<string | null>(null);
  const [pinnedIds, setPinnedIds] = useState<Set<string>>(new Set());
  const [visibleVideoIds, setVisibleVideoIds] = useState<Set<string>>(new Set());
  const [hiddenAllVideoIds, setHiddenAllVideoIds] = useState<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState("");
  const [foodFilter, setFoodFilter] = useState("");
  const [kioskSort, setKioskSort] = useState<KioskSort>("tester-asc");

  const selectedRoom = activeRooms.find((room) => room.roomCode === roomId);
  const validFoodId = selectedRoom?.foodId ?? null;

  // ── Derived data ──

  const presenceByTester = new Map(testerPresence.map((presence) => [presence.testerId, presence]));
  const accountByTester = new Map(testerAccounts.map((account) => [account.id, account]));
  const allKiosks: RemoteKiosk[] = registeredKiosks.map(registered => {
    const account = registered.userId == null ? undefined : accountByTester.get(registered.userId);
    const presence = registered.userId == null ? undefined : presenceByTester.get(registered.userId);
    const remote = registered.userId == null ? undefined : remoteKiosks.find(kiosk => kiosk.testerId === registered.userId);
    return {
      ...remote,
      peerId: `kiosk:${registered.number}`, signalPeerId: remote?.peerId,
      kioskNumber: registered.number, testerId: registered.userId ?? undefined,
      label: `Kiosk ${String(registered.number).padStart(3, "0")}`,
      accountName: registered.userId == null ? "No User" : account?.username || registered.username || "Assigned taster",
      stream: remote?.stream ?? emptyStream, status: remote?.status ?? null,
      sessionId: remote?.sessionId ?? null,
      foodName: presence?.foodName ?? remote?.foodName ?? null,
      connectionState: remote?.connectionState ?? (presence ? "idle" : "offline"),
      workflowStage: presence?.stage ?? null, roomCode: presence?.roomCode ?? null,
      kioskEnabled: registered.enabled, cameraEnabled: account?.cameraEnabled ?? true,
      lastFrameAt: account?.lastFrameAt ?? null, cameraState: presence?.cameraState ?? null,
    };
  });
  const filteredKiosks = allKiosks.filter((k) => {
    if (foodFilter && k.foodName !== foodFilter) return false;
    if (statusFilter === "enabled") { if (k.kioskEnabled !== true) return false; }
    else if (statusFilter === "disabled") { if (k.kioskEnabled !== false && k.cameraEnabled !== false) return false; }
    else if (statusFilter !== "all" && k.connectionState !== statusFilter) return false;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      return (
        k.label.toLowerCase().includes(q) ||
        (k.accountName?.toLowerCase().includes(q) ?? false) ||
        k.peerId.toLowerCase().includes(q) ||
        (k.foodName?.toLowerCase().includes(q) ?? false)
      );
    }
    return true;
  });

  filteredKiosks.sort((a, b) => {
    const byTester = a.label.localeCompare(b.label, undefined, {
      numeric: true,
      sensitivity: "base",
    });
    if (kioskSort === "tester-asc") return byTester;
    if (kioskSort === "tester-desc") return -byTester;

    // Keep accounts without an assigned food together after active rooms.
    const aFood = a.foodName?.trim();
    const bFood = b.foodName?.trim();
    if (!aFood && bFood) return 1;
    if (aFood && !bFood) return -1;
    const byFood = (aFood ?? "").localeCompare(bFood ?? "", undefined, {
      numeric: true,
      sensitivity: "base",
    });
    return (kioskSort === "food-desc" ? -byFood : byFood) || byTester;
  });
  const foodOptions = [...new Set([...activeRooms.map((room) => room.foodName), ...remoteKiosks.map((kiosk) => kiosk.foodName)].filter((name): name is string => Boolean(name)))].sort((a, b) => a.localeCompare(b));

  const statusCounts: Record<StatusFilter, number> = {
    all: allKiosks.length,
    streaming: allKiosks.filter((k) => k.connectionState === "streaming").length,
    reconnecting: allKiosks.filter((k) => k.connectionState === "reconnecting").length,
    idle: allKiosks.filter((k) => k.connectionState === "idle").length,
    offline: allKiosks.filter((k) => k.connectionState === "offline").length,
    enabled: allKiosks.filter(k => k.kioskEnabled === true).length,
    disabled: allKiosks.filter((k) => k.kioskEnabled === false || k.cameraEnabled === false).length,
  };

  const modalKiosk = modalKioskId ? allKiosks.find((k) => k.peerId === modalKioskId) ?? null : null;
  const spotlightKiosk = selectedKioskId ? allKiosks.find((k) => k.peerId === selectedKioskId) ?? null : null;

  const [controlBusy, setControlBusy] = useState(false);
  const [controlNotice, setControlNotice] = useState<ControlNotice | null>(null);

  const refreshKiosks = useCallback(async () => {
    const responses = await Promise.all([apiFetch("/api/kiosk-assignments"), apiFetch("/api/kiosks/testers")]);
    const [registry, testers] = await Promise.all(responses.map(response => response.json()));
    if (!responses[0].ok || !registry.ok || !responses[1].ok || !testers.ok) throw new Error(registry.error || testers.error || "Could not refresh kiosks.");
    const kioskIds = new Set((registry.kiosks as RegisteredKiosk[]).map(kiosk => `kiosk:${kiosk.number}`));
    setModalKioskId(current => current && kioskIds.has(current) ? current : null);
    setSelectedKioskId(current => current && kioskIds.has(current) ? current : null);
    setRegisteredKiosks(registry.kiosks ?? []);
    setTesterAccounts(testers.testers ?? []);
  }, []);

  const describeResult = (json: { endedSessions?: number; notified?: boolean }) =>
    `${json.endedSessions ? ` ${json.endedSessions} live session${json.endedSessions === 1 ? "" : "s"} ended as incomplete.` : ""}${
      json.notified ? " The tester's browser was notified." : " The tester's browser is not connected right now; the change is enforced on their next action."
    }`;

  const runControl = async (kiosk: RemoteKiosk, request: () => Promise<Response>, success: (json: any) => string) => {
    if (kiosk.testerId == null) return;
    setControlBusy(true);
    setControlNotice(null);
    try {
      const response = await request();
      const json = await response.json().catch(() => null);
      if (!response.ok || !json?.ok) throw new Error(json?.error || "The change could not be applied.");
      if (typeof json.kioskEnabled === "boolean" && typeof json.cameraEnabled === "boolean") {
        setTesterAccounts((current) => current.map((account) => account.id === kiosk.testerId
          ? { ...account, kioskEnabled: json.kioskEnabled, cameraEnabled: json.cameraEnabled } : account));
      }
      await refreshKiosks();
      setControlNotice({ testerId: kiosk.testerId, kind: "ok", text: success(json) });
    } catch (error) {
      setControlNotice({ testerId: kiosk.testerId, kind: "error", text: error instanceof Error ? error.message : "The change could not be applied." });
    } finally {
      setControlBusy(false);
    }
  };

  const setKioskControl = (kiosk: RemoteKiosk, change: KioskControlPatch) => {
    const turningOff = change.kioskEnabled === false || change.cameraEnabled === false;
    const what = change.kioskEnabled !== undefined ? "kiosk" : "camera";
    const live = kiosk.status === "recording" || kiosk.connectionState === "streaming";
    if (turningOff && !window.confirm(`Disable the ${what} for ${kiosk.label}?${live ? " Their camera and ratings will be unavailable while disabled." : ""}`)) return;
    void runControl(
      kiosk,
      () => apiFetch(`/api/users/${kiosk.testerId}/kiosk-controls`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change),
      }),
      (json) => `${what === "kiosk" ? "Kiosk" : "Camera"} ${turningOff ? "disabled" : "enabled"} for ${kiosk.label}.${describeResult(json)}`,
    );
  };

  const endKioskSession = (kiosk: RemoteKiosk) => {
    if (!window.confirm(`End ${kiosk.label}'s live recording session? It will be saved as incomplete.`)) return;
    void runControl(
      kiosk,
      () => apiFetch(`/api/users/${kiosk.testerId}/end-session`, { method: "POST" }),
      (json) => json.endedSessions ? `Session ended for ${kiosk.label}.${describeResult(json)}` : `${kiosk.label} had no live session to end.`,
    );
  };

  const renderControls = (kiosk: RemoteKiosk) => role === "viewer" && kiosk.kioskNumber != null ? (
    <div onClick={event => event.stopPropagation()}>
      <KioskAssignmentControl key={kiosk.kioskNumber} kiosk={{ number: kiosk.kioskNumber, enabled: kiosk.kioskEnabled !== false, userId: kiosk.testerId ?? null }} tasters={testerAccounts} onChanged={refreshKiosks} />
      {kiosk.testerId != null &&
    <KioskControlPanel
      kiosk={kiosk}
      busy={controlBusy}
      notice={controlNotice}
      onToggleCamera={() => setKioskControl(kiosk, { cameraEnabled: kiosk.cameraEnabled === false })}
      onToggleKiosk={() => setKioskControl(kiosk, { kioskEnabled: kiosk.kioskEnabled === false })}
      onEndSession={() => endKioskSession(kiosk)}
    />}
    </div>
  ) : null;

  useEffect(() => {
    const clearRooms = () => { setActiveRooms([]); setRoomId(""); };
    window.addEventListener("familis:emergency-stop", clearRooms);
    return () => window.removeEventListener("familis:emergency-stop", clearRooms);
  }, []);

  // ── Data fetching (unchanged) ──

  useEffect(() => {
    if (role !== "viewer") return;
    let cancelled = false;
    let timer: number;
    const refresh = async () => {
      try {
        const response = await apiFetch("/api/testing-rooms?status=active");
        const payload = await response.json();
        if (!response.ok || !payload.ok) throw new Error(payload.error || "Could not load rooms.");
        if (!cancelled) {
          const rooms = (payload.rooms ?? []) as ActiveRoom[];
          setActiveRooms(rooms);
          setRoomId(current => rooms.some(room => room.roomCode === current) ? current : rooms[0]?.roomCode ?? "");
        }
        if (!cancelled) await refreshKiosks();
      } catch (error) {
        if (!cancelled) setRoomMessage(error instanceof Error ? error.message : "Could not refresh monitoring.");
      } finally {
        if (!cancelled) timer = window.setTimeout(refresh, 5000);
      }
    };
    void refresh();
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [role, refreshKiosks]);

  useEffect(() => {
    if (role === "viewer" && roomId) {
      saveAdminRoomContext(roomId, validFoodId);
    }
  }, [role, roomId, validFoodId]);

  useEffect(() => {
    // Quick Tunnel addresses rotate on restart; use the address serving this page.
    if (window.location.protocol === "https:" && window.location.hostname.endsWith(".trycloudflare.com")) {
      setPublicAccessUrl(window.location.origin);
      return;
    }
    let cancelled = false;
    async function loadPublicAccessUrl() {
      try {
        const response = await fetch(`${API_BASE}/api/public-access`);
        const payload = await response.json();
        if (!cancelled) {
          setPublicAccessUrl(response.ok && payload?.ok && payload?.enabled && payload?.url ? String(payload.url) : "");
        }
      } catch {
        // Keep the last known address during a temporary network failure.
      }
    }

    void loadPublicAccessUrl();
    const timer = window.setInterval(loadPublicAccessUrl, 15000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, []);

  const copyPublicAccessUrl = () => {
    if (!publicAccessUrl) return;
    navigator.clipboard.writeText(publicAccessUrl);
    alert("Public mobile access URL copied.");
  };

  const copyRoomCodeToClipboard = () => {
    if (!roomId) return;
    navigator.clipboard.writeText(roomId);
    alert("Session ID copied.");
  };

  const deactivateTestingRoom = async () => {
    if (!selectedRoom || deactivatingRoom) return;
    const closingRoom = selectedRoom;
    if (!window.confirm(`Deactivate session ${closingRoom.roomCode} for ${closingRoom.foodName}? New testers will no longer be able to join this room.`)) return;
    setDeactivatingRoom(true);
    setRoomMessage(null);
    try {
      const response = await apiFetch(`/api/testing-rooms/${closingRoom.id}/complete`, { method: "POST" });
      const payload = await response.json();
      if (!response.ok || !payload?.ok) throw new Error(payload?.error || "Could not deactivate the room.");
      setActiveRooms((rooms) => rooms.filter((room) => room.id !== closingRoom.id));
      setRoomId((current) => current === closingRoom.roomCode ? "" : current);
      setRoomMessage(`Room deactivated: ${closingRoom.foodName}. Activate a room to start another food test.`);
    } catch (error) {
      setRoomMessage(error instanceof Error ? error.message : "Could not deactivate the room.");
    } finally {
      setDeactivatingRoom(false);
    }
  };

  // ── WebRTC peer management ──

  const getKioskConnectionState = useCallback((pc: RTCPeerConnection, peerId: string): KioskConnectionState => {
    const recording = sessionStatusByPeerRef.current.get(peerId)?.status === "recording";
    if (!recording) return "idle";
    // WebRTC may be blocked while Socket.IO and the HTTPS live-frame feed are
    // healthy. Only the server's disconnect event may mark a tester reconnecting.
    if (USE_HTTPS_FRAME_RELAY) return "streaming";
    return pc.connectionState === "connected" ? "streaming" : "idle";
  }, []);
  const cameraRetryRef = useRef(new Map<string, { started: number; attempts: number }>());
  const disconnectTimerRef = useRef(new Map<string, number>());

  const createPeerConnectionFor = (peerId: string): RTCPeerConnection => {
    const existing = peerConnectionsRef.current.get(peerId);
    if (existing) return existing;

    const pc = new RTCPeerConnection(WEBRTC_CONFIGURATION);
    peerConnectionsRef.current.set(peerId, pc);
    const previousRetry = cameraRetryRef.current.get(peerId);
    cameraRetryRef.current.set(peerId, { started: Date.now(), attempts: previousRetry?.attempts ?? 0 });

    pc.onicecandidate = (event) => {
      if (event.candidate && socketRef.current && peerConnectionsRef.current.get(peerId) === pc) {
        socketRef.current.emit("signal", {
          room: roomId,
          to: peerId,
          candidate: event.candidate,
        });
      }
    };

    pc.onconnectionstatechange = () => {
      if (peerConnectionsRef.current.get(peerId) !== pc) return;
      const connState = getKioskConnectionState(pc, peerId);

      setRemoteKiosks((prev) =>
        prev.map((k) =>
          k.peerId === peerId ? { ...k, connectionState: connState } : k
        )
      );
    };

    pc.ontrack = (event) => {
      if (peerConnectionsRef.current.get(peerId) !== pc) return;
      const stream = event.streams[0] ?? new MediaStream([event.track]);
      setRemoteKiosks((prev) => {
        if (prev.some((k) => k.peerId === peerId)) {
          return prev.map((k) => k.peerId === peerId ? { ...k, stream } : k);
        }
        const sessionStatus = sessionStatusByPeerRef.current.get(peerId);
        return [...prev, {
          peerId,
          testerId: sessionStatusByPeerRef.current.get(peerId)?.testerId,
          stream,
          label: sessionStatusByPeerRef.current.get(peerId)?.testerName || `Tester ${peerConnectionsRef.current.size}`,
          status: sessionStatus?.status ?? null,
          sessionId: sessionStatus?.sessionId ?? null,
          foodName: sessionStatus?.foodName ?? null,
          connectionState: getKioskConnectionState(pc, peerId),
        }];

      });
    };

    return pc;
  };

  // Carry what the admin had open for one tile (video shown, pinned, selected, modal) over to another.
  // A tester gets a new socket id whenever their page reloads or the kiosk rejoins (after a survey,
  // or a camera/kiosk re-enable), so this is keyed through the tester's account tile, not the socket.
  // Uses state updaters only, because the socket handlers that call it are registered once.
  const moveWatchState = useCallback((fromId: string, toId: string | null) => {
    const moveIn = (prev: Set<string>) => {
      if (!prev.has(fromId)) return prev;
      const next = new Set(prev);
      next.delete(fromId);
      if (toId) next.add(toId);
      return next;
    };
    setVisibleVideoIds(moveIn);
    setHiddenAllVideoIds(moveIn);
    setPinnedIds(moveIn);
    setSelectedKioskId((current) => current === fromId ? toId : current);
    setModalKioskId((current) => current === fromId ? toId : current);
  }, []);

  const removeKiosk = useCallback((peerId: string) => {
    const testerId = sessionStatusByPeerRef.current.get(peerId)?.testerId
      ?? remoteKiosksRef.current.find((kiosk) => kiosk.peerId === peerId)?.testerId;
    const timer = disconnectTimerRef.current.get(peerId);
    if (timer != null) window.clearTimeout(timer);
    disconnectTimerRef.current.delete(peerId);
    peerConnectionsRef.current.get(peerId)?.close();
    peerConnectionsRef.current.delete(peerId);
    sessionStatusByPeerRef.current.delete(peerId);
    cameraRetryRef.current.delete(peerId);
    setRemoteKiosks((prev) => prev.filter((k) => k.peerId !== peerId));
    // Keep the admin's view on the tester's account tile so it follows them when they reconnect.
    moveWatchState(peerId, testerId != null ? `account:${testerId}` : null);
  }, [moveWatchState]);

  const cleanupAllPeerConnections = useCallback(() => {
    peerConnectionsRef.current.forEach((pc) => pc.close());
    peerConnectionsRef.current.clear();
    sessionStatusByPeerRef.current.clear();
    cameraRetryRef.current.clear();
    disconnectTimerRef.current.forEach((timer) => window.clearTimeout(timer));
    disconnectTimerRef.current.clear();
    setRemoteKiosks([]);
    setPinnedIds(new Set());
    setVisibleVideoIds(new Set());
    setSelectedKioskId(null);
    setModalKioskId(null);
  }, []);

  // ── Socket connection (unchanged logic) ──

  useEffect(() => {
    if (!role || (role !== "viewer" && !roomId)) return;

    const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io(
      SOCKET_SERVER_URL,
      {
        reconnection: true,
        transports: ["websocket", "polling"],
        withCredentials: true,
      },
    );
    socketRef.current = socket;
    const retireStalePeersForTester = (activePeerId: string, testerId?: number) => {
      if (testerId == null) return;
      // The tester is live again: whatever the admin had open on their account tile moves to this kiosk.
      moveWatchState(`account:${testerId}`, activePeerId);
      for (const [otherPeerId, otherStatus] of sessionStatusByPeerRef.current) {
        if (otherPeerId === activePeerId || otherStatus.testerId !== testerId) continue;
        peerConnectionsRef.current.get(otherPeerId)?.close();
        peerConnectionsRef.current.delete(otherPeerId);
        sessionStatusByPeerRef.current.delete(otherPeerId);
        cameraRetryRef.current.delete(otherPeerId);
        const timer = disconnectTimerRef.current.get(otherPeerId);
        if (timer != null) window.clearTimeout(timer);
        disconnectTimerRef.current.delete(otherPeerId);
        setPinnedIds((current) => {
          const next = new Set(current);
          if (next.delete(otherPeerId)) next.add(activePeerId);
          return next;
        });
        setVisibleVideoIds((current) => {
          const next = new Set(current);
          if (next.delete(otherPeerId)) next.add(activePeerId);
          return next;
        });
        setSelectedKioskId((current) => current === otherPeerId ? activePeerId : current);
        setModalKioskId((current) => current === otherPeerId ? activePeerId : current);
      }
    };

    socket.on("connect", () => {

      if (role === "viewer") socket.emit("monitor-all-rooms");
      else socket.emit("join-room", roomId);
    });
    const refreshRooms = window.setInterval(() => {
      if (role !== "viewer" || !socket.connected) return;
      socket.emit("monitor-all-rooms");
      for (const [peerId, pc] of peerConnectionsRef.current) {
        const retry = cameraRetryRef.current.get(peerId);
        const status = sessionStatusByPeerRef.current.get(peerId)?.status;
        if (!retry || (status !== "recording" && status !== "paused")) continue;
        if (pc.connectionState === "connected") { retry.attempts = 0; continue; }
        if (retry.attempts >= 3 || Date.now() - retry.started < 15000) continue;
        retry.attempts += 1;
        pc.close();
        peerConnectionsRef.current.delete(peerId);
        createPeerConnectionFor(peerId);
        socket.emit("request-stream", { to: peerId });
      }
    }, 5000);

    socket.on("disconnect", () => {
      cleanupAllPeerConnections();
      setTesterPresence([]);

    });

    socket.on("connect_error", () => {

    });

    socket.on("room-error", (data) => {

    });

    socket.on("host-connected", (peerId) => {
      if (role !== "viewer") return;
      const incoming = sessionStatusByPeerRef.current.get(peerId);
      retireStalePeersForTester(peerId, incoming?.testerId);
      const reconnectTimer = disconnectTimerRef.current.get(peerId);
      if (reconnectTimer != null) window.clearTimeout(reconnectTimer);
      disconnectTimerRef.current.delete(peerId);
      createPeerConnectionFor(peerId);
      setRemoteKiosks((previous) => {
        const withoutStale = incoming?.testerId == null
          ? previous
          : previous.filter((kiosk) => kiosk.peerId === peerId || kiosk.testerId !== incoming.testerId);
        return withoutStale.some((kiosk) => kiosk.peerId === peerId) ? withoutStale : [...withoutStale, {
        testerId: sessionStatusByPeerRef.current.get(peerId)?.testerId,
        peerId, label: sessionStatusByPeerRef.current.get(peerId)?.testerName || `Tester ${peerConnectionsRef.current.size}`, stream: new MediaStream(),
        status: sessionStatusByPeerRef.current.get(peerId)?.status ?? null,
        sessionId: sessionStatusByPeerRef.current.get(peerId)?.sessionId ?? null,
        foodName: sessionStatusByPeerRef.current.get(peerId)?.foodName ?? null,
        connectionState: sessionStatusByPeerRef.current.get(peerId)?.status === "recording" && USE_HTTPS_FRAME_RELAY ? "streaming" : "idle",
        }];
      });
    });

    socket.on("signal", async (data) => {
      if (role !== "viewer") return;
      const peerId = data.from;
      if (!peerId) return;

      let pc = createPeerConnectionFor(peerId);
      // The tester builds a brand-new connection for every offer (after a restart, or a camera/kiosk
      // re-enable). A connection that already negotiated cannot accept it, so start over.
      if (data.sdp?.type === "offer" && (pc.remoteDescription || pc.signalingState === "closed")) {
        pc.close();
        peerConnectionsRef.current.delete(peerId);
        pc = createPeerConnectionFor(peerId);
      }

      try {
        await receivePeerSignal(pc, data, (answer) => {
          socket.emit("signal", { room: roomId, to: peerId, sdp: answer });
        });
      } catch (error) {
        console.warn("Video connection setup failed", error);

      }
    });

    socket.on("tester-session-status", (data) => {
      const { from, status, sessionId, foodName, testerName, testerId } = data;
      if (!from) return;

      sessionStatusByPeerRef.current.set(from, { status, sessionId: sessionId ?? null, foodName: foodName ?? null, testerId, testerName: testerName ?? null });
      retireStalePeersForTester(from, testerId);
      const nextConnectionState: KioskConnectionState = status === "recording"
        ? USE_HTTPS_FRAME_RELAY || peerConnectionsRef.current.get(from)?.connectionState === "connected" ? "streaming" : "idle"
        : "idle";
      setRemoteKiosks((prev) => {
        const withoutStale = testerId == null
          ? prev
          : prev.filter((kiosk) => kiosk.peerId === from || kiosk.testerId !== testerId);
        const updated = withoutStale.map((k) =>
          k.peerId === from
            ? {
                ...k,
                testerId,
                label: testerName || k.label,
                status,
                sessionId: sessionId ?? null,
                foodName: foodName ?? null,
                connectionState: nextConnectionState,
                reconnectDeadline: null,

              }
            : k,
        );
        if (!updated.some((kiosk) => kiosk.peerId === from)) {
          updated.push({ peerId: from, testerId, label: testerName || "Tester", stream: new MediaStream(),
            status, sessionId: sessionId ?? null, foodName: foodName ?? null, connectionState: nextConnectionState });
        }
        return updated;
      });

    });
    socket.on("kiosk-controls-updated", ({ testerId, kioskEnabled, cameraEnabled }) => {
      // Drop video connections to this tester; a fresh one is negotiated when they record again.
      for (const [peerId, status] of sessionStatusByPeerRef.current) {
        if (status.testerId !== testerId) continue;
        peerConnectionsRef.current.get(peerId)?.close();
        peerConnectionsRef.current.delete(peerId);
        cameraRetryRef.current.delete(peerId);
      }
      setTesterAccounts((current) => current.map((account) => account.id === testerId ? { ...account, kioskEnabled, cameraEnabled } : account));
    });
    socket.on("tester-presence-snapshot", (data) => {
      const nextPresence = Array.isArray(data) ? data : [];
      setTesterPresence(nextPresence);
      setTesterAccounts(current => current.map(account => ({ ...account, online: nextPresence.some(presence => presence.testerId === account.id) })));

    });

    socket.on("tester-logged-out", ({ testerId }) => {
      setTesterPresence((current) => current.filter((presence) => presence.testerId !== testerId));
      for (const [peerId, status] of sessionStatusByPeerRef.current) {
        if (status.testerId === testerId) removeKiosk(peerId);
      }
    });

    socket.on("tester-reconnecting", ({ testerId, deadline, serverNow }) => {
      setRemoteKiosks((current) => current.map((kiosk) => kiosk.testerId === testerId
        ? { ...kiosk, connectionState: "reconnecting", reconnectDeadline: Date.now() + (deadline - serverNow) }
        : kiosk));
    });

    socket.on("tester-reconnect-expired", ({ testerId }) => {
      setTesterPresence((current) => current.filter((presence) => presence.testerId !== testerId));
      for (const [peerId, status] of sessionStatusByPeerRef.current) {
        if (status.testerId === testerId) removeKiosk(peerId);
      }
    });

    socket.on("user-disconnected", (peerId) => {
      const current = sessionStatusByPeerRef.current.get(peerId);
      if (current?.status === "recording") {
        peerConnectionsRef.current.get(peerId)?.close();
        peerConnectionsRef.current.delete(peerId);
        cameraRetryRef.current.delete(peerId);
        setRemoteKiosks((previous) => previous.map((kiosk) =>
          kiosk.peerId === peerId ? { ...kiosk, connectionState: "reconnecting", reconnectDeadline: kiosk.reconnectDeadline } : kiosk
        ));
        const existing = disconnectTimerRef.current.get(peerId);
        if (existing != null) window.clearTimeout(existing);
        disconnectTimerRef.current.delete(peerId);
        // Only the server expiry event may retire a disconnected recording.
      } else {
        removeKiosk(peerId);
      }

    });

    socket.on("host-disconnected", () => {

    });

    return () => {
      window.clearInterval(refreshRooms);
      socket.disconnect();
      cleanupAllPeerConnections();
    };
    // Admin monitoring spans all rooms; management selection must not disconnect feeds.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role, role === "viewer" ? "all" : roomId]);

  // ── Layout action handlers ──

  const handleTileClick = (peerId: string) => {
    const signalId = allKiosks.find(kiosk => kiosk.peerId === peerId)?.signalPeerId;
    const pc = signalId ? peerConnectionsRef.current.get(signalId) : undefined;
    if (signalId && pc && pc.connectionState !== "connected") {
      pc.close();
      peerConnectionsRef.current.delete(signalId);
      cameraRetryRef.current.delete(signalId);
      createPeerConnectionFor(signalId);
      socketRef.current?.emit("request-stream", { to: signalId });
    }
    if (layoutMode === "sidebar-spotlight") setSelectedKioskId(peerId);
    else setModalKioskId(peerId);
  };

  const togglePin = (peerId: string) => {
    setPinnedIds((prev) => {
      const next = new Set(prev);
      if (next.has(peerId)) {
        next.delete(peerId);
      } else if (next.size < MAX_PINNED) {
        next.add(peerId);
      }
      return next;
    });
  };

  const toggleVideoVisibility = (peerId: string) => {
    const setIds = layoutMode === "show-all" ? setHiddenAllVideoIds : setVisibleVideoIds;
    setIds((prev) => {
      const next = new Set(prev);
      if (next.has(peerId)) {
        next.delete(peerId);
      } else {
        next.add(peerId);
      }
      return next;
    });
  };

  // ── Render ──

  const pinnedKiosks = filteredKiosks.filter((k) => pinnedIds.has(k.peerId));

  return (
    <PageHeader variant="expanded">
      <main className="px-4 sm:px-6 py-6 sm:py-8">
        <div className="max-w-[1400px] mx-auto">
          {/* Title section */}
          <div className="mb-5">
            <div className="flex items-start justify-between gap-4">
              <PageTitle title="Kiosk Management" subtitle="Assign kiosk numbers, manage access, and view live testing sessions." />
              {role === "viewer" && <button className="rounded-lg bg-red-700 px-4 py-3 font-semibold text-white" onClick={() => setEmergencyOpen(true)}>Emergency Button</button>}
            </div>
            {emergencyOpen && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="emergency-title">
              <div className="max-w-md rounded-xl bg-white p-6 shadow-xl">
                <h2 id="emergency-title" className="text-xl font-bold">Stop all sessions?</h2>
                <p className="my-4">This will stop all sessions and active recordings, mark interrupted sessions as Incomplete, and log out all logged-in operators and tasters. Administrator accounts will remain signed in.</p>
                {emergencyError && <p role="alert" className="text-red-700">{emergencyError}</p>}
                <div className="flex justify-end gap-3">
                  <button disabled={emergencyBusy} onClick={() => setEmergencyOpen(false)}>Cancel</button>
                  <button disabled={emergencyBusy} className="rounded-lg bg-red-700 px-4 py-2 text-white" onClick={async () => {
                    setEmergencyBusy(true); setEmergencyError("");
                    try {
                      const response = await fetch(`${API_BASE}/api/kiosks/emergency-stop`, { method: "POST", credentials: "include" });
                      const data = await response.json();
                      if (!response.ok) throw new Error(data.error || "Emergency stop failed.");
                      setEmergencyOpen(false);
                    } catch (error) { setEmergencyError((error as Error).message); }
                    finally { setEmergencyBusy(false); }
                  }}>{emergencyBusy ? "Stopping…" : "Proceed"}</button>
                </div>
              </div>
            </div>}
            <p className="text-[12px] text-gray-500 mt-1">
              Activate a food on the dashboard, share its session ID, then tasters log in, join, consent, and start recording. Their camera feed and captured frames go through the existing kiosk and FER pipeline.
            </p>
          </div>

          {role === "viewer" && <KioskAssignments kiosks={registeredKiosks} onChanged={refreshKiosks} />}

          {/* Top controls bar */}
          <section className="bg-white rounded-xl border border-gray-100 shadow-sm p-4 sm:p-5 mb-5">
            <div className="flex flex-col gap-3">
              {/* Row 1: Status & room controls */}
              <div className="flex flex-wrap justify-between items-center gap-3">
                <p className="text-[13px] text-gray-500">
                  <span className="font-semibold text-gray-700">
                    {remoteKiosks.length} kiosk{remoteKiosks.length === 1 ? "" : "s"} connected
                  </span>
                </p>

                <div className="inline-flex items-center gap-2 flex-wrap">
                  <span className="text-xs text-gray-500">Manage session:</span>
                  <select aria-label="Active food test" value={roomId} onChange={(event) => setRoomId(event.target.value)} className="max-w-[260px] rounded-md border border-gray-200 bg-white px-3 py-2 text-xs font-semibold text-gray-700" disabled={!activeRooms.length || deactivatingRoom}>
                    {activeRooms.length ? activeRooms.map((room) => <option key={room.id} value={room.roomCode}>{room.foodName} · {room.roomCode}</option>) : <option value="">No active food tests</option>}
                  </select>
                  <button
                    type="button"
                    onClick={copyPublicAccessUrl}
                    disabled={!publicAccessUrl}
                    className="inline-flex items-center gap-2 bg-gray-50 hover:bg-gray-100 text-gray-700 border border-gray-200 px-3 py-2 rounded-md text-xs font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    Copy Mobile Access URL
                  </button>
                  <button
                    type="button"
                    onClick={copyRoomCodeToClipboard}
                    disabled={!roomId}
                    className="inline-flex items-center gap-2 bg-gray-50 hover:bg-gray-100 text-gray-700 border border-gray-200 px-3 py-2 rounded-md text-xs font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    Copy Session ID
                  </button>
                  {role === "viewer" ? <button type="button" onClick={() => void deactivateTestingRoom()} disabled={!selectedRoom || deactivatingRoom} className="rounded-md border border-red-200 bg-white px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-40 disabled:cursor-not-allowed">
                    {deactivatingRoom ? "Deactivating…" : "Deactivate Session"}
                  </button> : null}
                </div>
              </div>

              {roomMessage ? <p role="status" className={`text-xs ${(roomMessage.startsWith("Room ready") || roomMessage.startsWith("Room deactivated")) ? "text-green-700" : "text-red-600"}`}>{roomMessage}</p> : null}
            </div>
          </section>

          {/* Layout toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <LayoutSwitcher value={layoutMode} onChange={(mode) => {
              setLayoutMode(mode);
              if (mode === "show-all") setHiddenAllVideoIds(new Set());
            }} />
            <label className="text-xs text-gray-700">Food
              <select aria-label="Filter kiosks by food" value={foodFilter} onChange={(event) => setFoodFilter(event.target.value)} className="ml-2 rounded-md border border-gray-200 px-3 py-2">
                <option value="">All foods</option>
                {foodOptions.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            </label>
            <select aria-label="Sort testers" value={kioskSort} onChange={(event) => setKioskSort(event.target.value as KioskSort)} className="rounded-md border border-gray-200 px-3 py-2 text-xs">
              <option value="tester-asc">Tester A–Z</option>
              <option value="tester-desc">Tester Z–A</option>
              <option value="food-asc">Food A–Z</option>
              <option value="food-desc">Food Z–A</option>
            </select>

            <div className="flex items-center gap-3">
              <StatusFilterBar value={statusFilter} onChange={setStatusFilter} counts={statusCounts} />
              <div className="relative">
                <IconSearch className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search kiosks…"
                  className="pl-8 pr-3 py-1.5 text-xs border border-gray-200 rounded-md bg-white focus:outline-none focus:ring-1 focus:ring-[#e8174a]/30 focus:border-[#e8174a]/50 w-40"
                />
              </div>
            </div>
          </div>

          {/* Main content area */}
          <section className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden">
            {filteredKiosks.length === 0 ? (
              <div className="p-12 flex flex-col items-center justify-center text-center">
                <IconCamera className="w-12 h-12 text-gray-300 mb-3" />
                <p className="text-gray-500 text-sm font-semibold">
                  {allKiosks.length ? "No testers match these filters." : "Waiting for tasters across all active food rooms…"}
                </p>
                <p className="text-gray-400 text-xs mt-1">
                  Connected kiosks will appear here as status tiles.
                </p>
              </div>
            ) : layoutMode === "sidebar-spotlight" ? (
              /* ── Sidebar + Spotlight ── */
              <div className="grid grid-cols-1 md:grid-cols-[260px_minmax(0,1fr)]">
                {/* Sidebar list */}
                <div className="relative min-h-0 border-b md:border-b-0 md:border-r border-gray-200 bg-gray-50/50">
                  <div className="max-h-[240px] overflow-y-auto overscroll-contain p-2 space-y-1.5 md:absolute md:inset-0 md:max-h-none">
                    {filteredKiosks.map((kiosk) => (
                      <KioskStatusTile
                        key={kiosk.peerId}
                        kiosk={kiosk}
                        isSelected={selectedKioskId === kiosk.peerId}
                        isPinned={false}
                        showVideo={visibleVideoIds.has(kiosk.peerId)}
                        onSelect={() => handleTileClick(kiosk.peerId)}
                        onTogglePin={() => {}}
                        onToggleVideo={() => toggleVideoVisibility(kiosk.peerId)}
                        layoutMode={layoutMode}
                      />
                    ))}
                  </div>
                </div>

                {/* Spotlight panel */}
                <div className="min-w-0 w-full flex-1 flex flex-col">
                  {spotlightKiosk ? (
                    <>
                      <div className="flex items-center gap-3 px-5 py-3 border-b border-gray-200 bg-gray-50/80">
                        <IconCamera className="w-5 h-5 text-[#e8174a] shrink-0" />
                        <div className="min-w-0">
                          <h3 className="text-sm font-bold text-gray-900 truncate">{spotlightKiosk.label}</h3>
                          <div className="mt-0.5">
                            <StatusBadge state={spotlightKiosk.connectionState} />
                            <WorkflowStatus kiosk={spotlightKiosk} />
                            {spotlightKiosk.foodName ? (
                              <span className="text-[11px] text-gray-500">
                                🍽️ {spotlightKiosk.foodName}
                                {spotlightKiosk.roomCode ? ` · Session ID ${spotlightKiosk.roomCode}` : ""}
                                {spotlightKiosk.sessionId != null ? ` · Attempt #${spotlightKiosk.sessionId}` : ""}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </div>
                      <div className="aspect-video w-full max-w-[720px] max-h-[40vh] self-center overflow-hidden bg-black">
                        <LiveVideoView stream={spotlightKiosk.stream} connectionState={spotlightKiosk.connectionState} reconnectDeadline={spotlightKiosk.reconnectDeadline} sessionId={spotlightKiosk.sessionId} recordingStatus={spotlightKiosk.status} />
                      </div>
                      <div className="px-5 pt-2"><KioskFlags kiosk={spotlightKiosk} /></div>
                      {renderControls(spotlightKiosk)}
                    </>
                  ) : (
                    <div className="aspect-video w-full max-w-[720px] self-center flex items-center justify-center text-center p-8">
                      <div>
                        <IconCamera className="w-10 h-10 text-gray-300 mx-auto mb-2" />
                        <p className="text-gray-500 text-sm font-semibold">Select a kiosk</p>
                        <p className="text-gray-400 text-xs mt-1">Click a kiosk tile on the left to view its live feed</p>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ) : layoutMode === "pinned-grid" ? (
              /* ── Pinned Grid ── */
              <div className="p-4 sm:p-5">
                {/* Pinned 2×2 grid */}
                {pinnedKiosks.length > 0 ? (
                  <div className="mb-5">
                    <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-3">
                      📌 Pinned Streams ({pinnedKiosks.length}/{MAX_PINNED})
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {pinnedKiosks.map((kiosk) => (
                        <div key={kiosk.peerId} className="relative bg-black aspect-video rounded-xl overflow-hidden border border-gray-200 group">
                          <LiveVideoView stream={kiosk.stream} connectionState={kiosk.connectionState} reconnectDeadline={kiosk.reconnectDeadline} sessionId={kiosk.sessionId} recordingStatus={kiosk.status} />
                          <span className="absolute top-2 left-2 text-[11px] text-white bg-black/50 px-2 py-0.5 rounded font-semibold">
                            {kiosk.label}
                          </span>
                          <StatusBadge state={kiosk.connectionState} />
            <p className="text-base font-semibold text-gray-800 mt-1">{kiosk.accountName}</p>
            <KioskTestInfo kiosk={kiosk} />
            <WorkflowStatus kiosk={kiosk} />
                          {kiosk.sessionId != null && (
                            <span className="absolute top-2 right-2 text-[10px] text-white bg-green-600/80 px-2 py-0.5 rounded font-semibold">
                              Recording{kiosk.foodName ? ` · ${kiosk.foodName}` : ""} · Attempt #{kiosk.sessionId}
                            </span>
                          )}
                          <div className="absolute bottom-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity">
                            <button
                              type="button"
                              onClick={() => togglePin(kiosk.peerId)}
                              className="bg-red-500/80 hover:bg-red-600 text-white text-[10px] font-semibold px-2 py-1 rounded"
                            >
                              Unpin
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="mb-5 bg-gray-50 rounded-lg p-4 text-center">
                    <p className="text-xs text-gray-500">Pin up to {MAX_PINNED} kiosks to watch simultaneously in a 2×2 grid.</p>
                  </div>
                )}

                {/* Remaining kiosks as tiles */}
                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-3">
                  All Kiosks
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
                  {filteredKiosks.map((kiosk) => (
                    <KioskStatusTile
                      key={kiosk.peerId}
                      kiosk={kiosk}
                      isSelected={selectedKioskId === kiosk.peerId}
                      isPinned={pinnedIds.has(kiosk.peerId)}
                      showVideo={visibleVideoIds.has(kiosk.peerId)}
                      onSelect={() => handleTileClick(kiosk.peerId)}
                      onTogglePin={() => togglePin(kiosk.peerId)}
                      onToggleVideo={() => toggleVideoVisibility(kiosk.peerId)}
                      layoutMode={layoutMode}
                    />
                  ))}
                </div>
              </div>
            ) : layoutMode === "show-all" ? (
              /* ── Show All Streams (toggle individual) ── */
              <div className="p-4 sm:p-5">
                <div className="flex items-center justify-between mb-3">
                  <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
                    Toggle individual kiosk streams
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setHiddenAllVideoIds(new Set())}
                      className="text-[11px] font-semibold text-[#e8174a] hover:underline"
                    >
                      Show All
                    </button>
                    <button
                      type="button"
                      onClick={() => setHiddenAllVideoIds(new Set(allKiosks.map((kiosk) => kiosk.peerId)))}
                      className="text-[11px] font-semibold text-gray-500 hover:underline"
                    >
                      Hide All
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
                  {filteredKiosks.map((kiosk) => (
                    <KioskStatusTile
                      key={kiosk.peerId}
                      kiosk={kiosk}
                      isSelected={selectedKioskId === kiosk.peerId}
                      isPinned={false}
                      showVideo={!hiddenAllVideoIds.has(kiosk.peerId)}
                      onSelect={() => setModalKioskId(kiosk.peerId)}
                      onTogglePin={() => {}}
                      onToggleVideo={() => toggleVideoVisibility(kiosk.peerId)}
                      layoutMode={layoutMode}
                    />
                  ))}
                </div>
              </div>
            ) : (
              /* ── Default: Icon Grid + Modal ── */
              <div className="p-4 sm:p-5">
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
                  {filteredKiosks.map((kiosk) => (
                    <KioskStatusTile
                      key={kiosk.peerId}
                      kiosk={kiosk}
                      isSelected={false}
                      isPinned={false}
                      showVideo={visibleVideoIds.has(kiosk.peerId)}
                      onSelect={() => handleTileClick(kiosk.peerId)}
                      onTogglePin={() => {}}
                      onToggleVideo={() => toggleVideoVisibility(kiosk.peerId)}
                      layoutMode={layoutMode}
                    />
                  ))}
                </div>
              </div>
            )}

          </section>


          {/* Public access URL info */}
          <div className="mt-4">
            {publicAccessUrl ? (
              <div className="text-[12px] text-gray-500 bg-white border border-gray-100 rounded-lg px-4 py-3 break-all shadow-sm">
                <span className="font-semibold text-gray-700">Mobile Access URL: </span>
                <span className="text-gray-600">{publicAccessUrl}</span>
                <p className="text-[11px] text-gray-400 mt-1">
                  Testers open this address, log in, select the active food test,
                  and enter room {roomId}.
                </p>
              </div>
            ) : (
              <div className="text-[12px] text-gray-500 bg-white border border-gray-100 rounded-lg px-4 py-3 shadow-sm">
                Public mobile access URL is not configured. A Cloudflare tunnel may still be running.
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Video Modal (for icon-grid and show-all modes) */}
      {modalKiosk ? (
        <VideoModal
          kiosk={modalKiosk}
          onClose={() => setModalKioskId(null)}
          controls={renderControls(modalKiosk)}
        />
      ) : null}
    </PageHeader>
  );
}
