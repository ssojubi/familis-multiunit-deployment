import { writeBackupArchive } from "./backupArchive.js";
import { mutateKiosk, bulkKiosks, kioskAccess } from "./kioskAssignments.js";
import express from "express";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { initDb } from "./init.js";
import { evaluateAccess, wouldLeaveNoAdmin } from "./accessControl.js";
import { isValidEmail, normalizeEmail, parseProfileInput, usernameFromEmail } from "./accountProfile.js";
import multer from "multer";
import { mkdir, readFile } from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";

const app = express();
app.use(express.json());

let poolPromise = null;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const uploadsRoot = path.resolve(__dirname, "uploads");
const foodUploadsDir = path.join(uploadsRoot, "foods");
const frameLogsRoot = path.join(uploadsRoot, "frame_logs");
const frameImageRecycleRoot = path.join(uploadsRoot, "frame_image_recycle_bin");
const kiosksUploadsDir = path.join(uploadsRoot, "kiosks");
const participantsUploadsDir = path.join(uploadsRoot, "participants");
await mkdir(foodUploadsDir, { recursive: true });
await mkdir(frameLogsRoot, { recursive: true });
await mkdir(frameImageRecycleRoot, { recursive: true });
await mkdir(kiosksUploadsDir, { recursive: true });
await mkdir(participantsUploadsDir, { recursive: true });

function localUploadPath(uploadUrl) {
  if (typeof uploadUrl !== "string" || !uploadUrl.startsWith("/uploads/")) {
    return null;
  }
  const candidate = path.resolve(uploadsRoot, uploadUrl.slice("/uploads/".length));
  return candidate.startsWith(`${uploadsRoot}${path.sep}`) ? candidate : null;
}

function recycledFramePath(fileName) {
  if (typeof fileName !== "string" || !/^[A-Za-z0-9_-]+\.(?:jpg|jpeg|png|webp)$/i.test(fileName)) return null;
  return path.join(frameImageRecycleRoot, fileName);
}

async function removeUploadedFiles(uploadUrls) {
  const paths = [...new Set(uploadUrls.map(localUploadPath).filter(Boolean))];
  await Promise.all(
    paths.map(async (filePath) => {
      try {
        await fs.promises.unlink(filePath);
      } catch (err) {
        if (err?.code !== "ENOENT") {
          console.warn(`Could not remove upload ${filePath}:`, err?.message || err);
        }
      }
    }),
  );
}

const CENTRAL_SERVER_URL = (process.env.CENTRAL_SERVER_URL || "http://127.0.0.1:8000").replace(/\/$/, "");
const INTERNAL_API_TOKEN = process.env.INTERNAL_API_TOKEN || "";
const AUTH_COOKIE_NAME = "familis_session";
const AUTH_TOKEN_SECRET =
  process.env.AUTH_TOKEN_SECRET ||
  crypto.randomBytes(32).toString("hex");
const AUTH_TOKEN_TTL_SECONDS = 12 * 60 * 60;
const BASE_USER_ROLES = ["admin", "staff", "tester"];
const DEFAULT_PREFERENCES = {
  consent: {
    facialRecording: { label: "I agree to facial recording and camera capture for analysis", helper: "Your webcam feed is captured locally during the session for emotion analysis. No video is stored, only individual frames.", required: true },
    dataUsage: { label: "I agree to the use of session data to improve the company's model", helper: "The company may use your session data to improve its model. Frame images are retained for five years.", required: true },
    participant: { label: "I confirm I am a willing participant in this study", helper: "Participation is voluntary. You may stop the session at any time.", required: true },
    dataStorage: { label: "I understand data is stored locally on this lab system", helper: "All data stays on-premises. This is a lab demo, not a clinical or commercial deployment.", required: true },
    foodTasteTesting: { label: "I have read and understood the Data Privacy Notice and voluntarily consent to the collection, processing, storage, and authorized use of my personal data, including captured facial images, facial expression analysis results, survey responses, and session information, for food taste testing and product evaluation.", helper: "Consent for Food Taste Testing and Product Evaluation (Required)", required: true },
    aiModelTraining: { label: "I voluntarily consent to the additional use of my captured facial images and relevant taste-test data for training, testing, validating, and improving the Facial Expression Recognition model. I understand that this consent is optional and that declining it will not affect my eligibility to participate in the food taste test.", helper: "Consent for AI Model Training and Improvement (Optional)", required: false },
  },
  consentPage: {
    body: `Company XYZ recognizes and respects your right to privacy. In accordance with Republic Act No. 10173, otherwise known as the Data Privacy Act of 2012, its Implementing Rules and Regulations, and applicable issuances of the National Privacy Commission (NPC), we are committed to protecting your personal data.

Please read and understand the following information before providing your consent.

1. Purpose of Data Collection and Processing

Company XYZ collects and processes your personal data for the following purposes:

- Conducting food taste tests and evaluating food products based on participant feedback and facial expressions.
- Analyzing consumer preferences and responses to food products.
- Generating individual and aggregated reports for product research, development, and improvement.
- Training, testing, validating, and improving the accuracy and performance of the Facial Expression Recognition (FER) model, subject to your separate consent.

Your personal data will not be processed for unrelated purposes without an appropriate lawful basis and, where required, additional consent.

2. Personal Data Collected

During your participation, the system may collect and process the following information:

- Participant identification and profile information, including name, email address, age, gender, and dietary information, where applicable.
- Facial images or individual camera frames captured during the taste-testing session.
- Facial expression classifications and automated analysis results.
- Survey responses, product ratings, and taste-test feedback.
- Session details, timestamps, and participant identifiers associated with the taste test.

The system captures and processes individual camera frames and does not store a continuous video recording. However, captured facial images may be stored and may contain information that can identify you.

3. Automated Processing and Artificial Intelligence

The system uses an artificial intelligence-based Facial Expression Recognition model to analyze visible facial expressions captured during the taste-testing session.

The results represent model-generated estimates and may not accurately reflect your actual emotions, preferences, or satisfaction. These results are intended to supplement survey responses and other product evaluation methods.

The automated analysis will not serve as the sole basis for decisions that significantly affect your rights, interests, or eligibility.

4. Data Access and Disclosure

Access to your personal data shall be limited to authorized personnel whose responsibilities require such access, including designated system administrators, taste-test facilitators, and relevant Sales, Marketing, and Research and Development (R&D) personnel.

Authorized personnel may access individual or aggregated results and generate reports for the declared purposes.

Personal data shall not be disclosed to unauthorized individuals or organizations. Any necessary disclosure to authorized third-party service providers or government authorities shall be conducted in accordance with applicable data privacy laws and appropriate safeguards.

5. Data Retention and Disposal

All personal data collected, including captured facial images, facial expression analysis results, survey responses, participant information, session records, and consent records, shall be retained for a maximum period of five (5) years from the date of collection, provided that continued retention remains necessary for the declared purposes.

Upon expiration of the retention period, or when the data is no longer necessary, personal data shall be securely deleted, destroyed, or irreversibly anonymized, unless further retention is required or otherwise permitted by law.

6. Data Privacy and Security

Company XYZ shall implement appropriate organizational, physical, and technical security measures to protect your personal data against unauthorized access, disclosure, alteration, loss, misuse, or destruction.

Access to personal data shall be restricted according to authorized roles and legitimate operational requirements.

7. Voluntary Participation and Withdrawal of Consent

Your participation in the taste-testing activity is voluntary. You may refuse to participate or discontinue your participation at any time without penalty.

You may withdraw your consent to the processing of your personal data through the designated system administrator or the available privacy request mechanism.

Withdrawal of consent shall not affect the lawfulness of processing conducted before its withdrawal. Further processing based solely on your consent shall cease, subject to applicable legal requirements.

Declining consent for AI model training and improvement shall not affect your eligibility to participate in the food taste test.

8. Rights of the Data Subject

Under the Data Privacy Act of 2012 and applicable regulations, you have the following rights, subject to applicable legal conditions and limitations:

- Right to be informed – To know how and why your personal data is collected and processed.
- Right to access – To obtain information regarding your personal data being processed.
- Right to object – To object to the processing of your personal data.
- Right to rectification – To request correction of inaccurate or incomplete personal data.
- Right to erasure or blocking – To request the deletion, blocking, or removal of personal data when legally applicable.
- Right to data portability – To obtain your personal data in an applicable electronic or structured format.
- Right to damages – To seek compensation for damages arising from unlawful processing of personal data.
- *Right to file a complaint* – To lodge a complaint with the National Privacy Commission.

9. Personal Information Controller

Company XYZ serves as the Personal Information Controller (PIC) responsible for the collection, processing, storage, and protection of your personal data.

For privacy-related inquiries, concerns, withdrawal of consent, or requests to exercise your data privacy rights, you may coordinate with the designated system administrator.

You may also contact the National Privacy Commission through its official website at (https://privacy.gov.ph/).



ELECTRONIC DECLARATION OF CONSENT

By selecting the applicable checkboxes below, you acknowledge that you have read and understood this Data Privacy Notice and Informed Consent Form, including the purposes of data collection, automated facial expression analysis, retention period, and your rights as a data subject.

Your electronic consent shall be recorded by the system as evidence of your voluntary and informed agreement.`,
  },
  additionalRoles: [],
  operatorStatsDefaultApplied: true,
  roleTabAccess: { staff: ["food", "participants", "monitor", "stats"], tester: [] },
  frameRetentionYears: 5,
  retainFramesManually: false,
  backup: { frequency: "weekly", destination: "local", time: "02:00", cloudUrl: "" },
};

function makeConsentVersion(preferences) {
  const content = { consent: preferences.consent, consentPage: preferences.consentPage, frameRetentionYears: preferences.frameRetentionYears, retainFramesManually: preferences.retainFramesManually };
  return `1.1-${crypto.createHash("sha256").update(JSON.stringify(content)).digest("hex").slice(0, 12)}`;
}

if (!process.env.AUTH_TOKEN_SECRET) {
  console.warn("AUTH_TOKEN_SECRET is not set; login sessions will reset when the server restarts.");
}

function encodeBase64Url(value) {
  return Buffer.from(value).toString("base64url");
}

function signAuthToken(user) {
  const payload = encodeBase64Url(
    JSON.stringify({
      id: Number(user.id),
      username: String(user.username),
      email: String(user.email),
      role: String(user.role),
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + AUTH_TOKEN_TTL_SECONDS,
    }),
  );
  const signature = crypto
    .createHmac("sha256", AUTH_TOKEN_SECRET)
    .update(payload)
    .digest("base64url");
  return `${payload}.${signature}`;
}

function verifyAuthToken(token) {
  if (typeof token !== "string") return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  const expected = crypto
    .createHmac("sha256", AUTH_TOKEN_SECRET)
    .update(payload)
    .digest();
  let provided;
  try {
    provided = Buffer.from(signature, "base64url");
  } catch {
    return null;
  }
  if (expected.length !== provided.length || !crypto.timingSafeEqual(expected, provided)) {
    return null;
  }
  try {
    const auth = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (
      !Number.isFinite(Number(auth.id)) ||
      typeof auth.role !== "string" || !auth.role.trim() ||
      Number(auth.exp) <= Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return auth;
  } catch {
    return null;
  }
}

function authFromCookieHeader(cookieHeader) {
  const cookies = Object.fromEntries(
    String(cookieHeader || "")
      .split(";")
      .map((part) => part.trim().split("="))
      .filter(([key, value]) => key && value)
      .map(([key, ...value]) => [key, decodeURIComponent(value.join("="))]),
  );
  return verifyAuthToken(cookies[AUTH_COOKIE_NAME]);
}

function setAuthCookie(req, res, user) {
  const forwardedProto = String(req.headers["x-forwarded-proto"] || "")
    .split(",")[0]
    .trim();
  const secure = req.secure || forwardedProto === "https";
  res.cookie(AUTH_COOKIE_NAME, signAuthToken(user), {
    httpOnly: true,
    secure,
    sameSite: "lax",
    maxAge: AUTH_TOKEN_TTL_SECONDS * 1000,
    path: "/",
  });
}

const ACCESS_CACHE_TTL_MS = 5_000;
const accessCache = new Map();

function invalidateAccessCache(userId) {
  if (userId == null) accessCache.clear();
  else accessCache.delete(Number(userId));
}

async function getAccessRow(userId) {
  const id = Number(userId);
  const cached = accessCache.get(id);
  if (cached && Date.now() - cached.at < ACCESS_CACHE_TTL_MS) return cached.row;
  if (!poolPromise) throw new Error("Database is not ready.");
  const pool = await poolPromise;
  const [rows] = await pool.query(
    `SELECT u.role, u.is_active, u.kiosk_number, COALESCE(k.enabled, 0) AS kiosk_enabled, k.enabled AS registry_enabled, u.camera_enabled,
            UNIX_TIMESTAMP(u.access_revoked_at) AS revoked_at_epoch
       FROM users u LEFT JOIN kiosk_assignments k ON k.kiosk_number = u.kiosk_number WHERE u.user_id = ?`,
    [id],
  );
  const row = rows[0] ?? null;
  accessCache.set(id, { at: Date.now(), row });
  return row;
}

const ACCESS_DENIED_MESSAGES = {
  missing: "This account no longer exists.",
  inactive: "This account has been deactivated.",
  revoked: "Your access was reset by an administrator. Please sign in again.",
};

// Verifies the signed cookie, then checks the account's current database state so
// deactivation, deletion, and "reset access" take effect without waiting for expiry.
async function checkAuth(auth) {
  const row = await getAccessRow(auth.id);
  const verdict = evaluateAccess(auth, row, AUTH_TOKEN_TTL_SECONDS);
  if (!verdict.allowed) return { ok: false, reason: verdict.reason };
  return {
    ok: true,
    auth: { ...auth, role: String(row.role) },
    access: kioskAccess(row),
  };
}

async function requireAuth(req, res, next) {
  const auth = authFromCookieHeader(req.headers.cookie);
  if (!auth) {
    return res.status(401).json({ ok: false, error: "Authentication required." });
  }
  try {
    const result = await checkAuth(auth);
    if (!result.ok) {
      return res.status(401).json({ ok: false, error: ACCESS_DENIED_MESSAGES[result.reason] ?? "Authentication required.", code: `ACCESS_${String(result.reason).toUpperCase()}` });
    }
    req.auth = result.auth;
    req.access = result.access;
    next();
  } catch (err) {
    console.error("Access check failed:", err);
    return res.status(503).json({ ok: false, error: "Could not verify access. Please retry." });
  }
}

function requireAdmin(req, res, next) {
  if (req.auth?.role !== "admin") {
    return res.status(403).json({ ok: false, error: "Administrator access required." });
  }
  next();
}

import { createServer as createHttpServer } from 'http';
import { createServer as createHttpsServer } from 'https';
import { Server } from 'socket.io';
import fs from 'fs';
import os from 'os';


// Use HTTPS only when requested; Kubernetes runs plain HTTP inside the cluster.
let http;
if (process.env.USE_HTTPS === "true") {
  try {
    const sslOptions = {
      key: fs.readFileSync(process.env.SSL_KEY_FILE || './key.pem'),
      cert: fs.readFileSync(process.env.SSL_CERT_FILE || './cert.pem'),
    };
    http = createHttpsServer(sslOptions, app);
    console.log('Running in HTTPS mode');
  } catch {
    http = createHttpServer(app);
    console.log('cert/key not found; running in HTTP mode');
  }
} else {
  http = createHttpServer(app);
  console.log('Running in HTTP mode');
}
const io = new Server(http, {
  // Detect a vanished kiosk promptly through proxies such as Cloudflare.
  // The last-frame timestamp below keeps the 90-second recovery deadline stable.
  pingTimeout: 10000,
  pingInterval: 5000
});

function getLocalIP() {
  const interfaces = os.networkInterfaces();
  const addresses = [];

  Object.keys(interfaces).forEach((name) => {
    interfaces[name].forEach((net) => {
      if (net.family === "IPv4" && !net.internal) {
        console.log(`Found IP on ${name}:`, net.address);
        addresses.push(net.address);
      }
    });
  });

  return addresses.length > 0 ? addresses[0] : '127.0.0.1';
}

const localIP = getLocalIP();
const hostLanIP = process.env.HOST_LAN_IP?.trim() || "";
const publicAccessUrl = process.env.PUBLIC_ACCESS_URL?.trim() || "";

// Cached reachability of the public (Cloudflare) URL, so admin pages polling every 15 s do not
// each trigger an outbound request. A dead Quick Tunnel fails DNS or returns a Cloudflare 5xx.
const PUBLIC_URL_CHECK_TTL_MS = 30_000;
const publicUrlChecks = new Map();
async function isPublicUrlReachable(url) {
  const cached = publicUrlChecks.get(url);
  if (cached && Date.now() - cached.checkedAt < PUBLIC_URL_CHECK_TTL_MS) return cached.pending ?? cached.ok;
  const pending = fetch(`${url}/api/health`, { signal: AbortSignal.timeout(4000), redirect: "manual" })
    .then((response) => response.status < 500)
    .catch(() => false)
    .then((ok) => {
      publicUrlChecks.set(url, { ok, checkedAt: Date.now() });
      return ok;
    });
  publicUrlChecks.set(url, { ok: cached?.ok ?? false, checkedAt: Date.now(), pending });
  return pending;
}
console.log('Using IO:', localIP);

app.get('/config', (req, res) => {
  res.json({ serverIP: hostLanIP || localIP, hostLanIP: hostLanIP || null });
});

const rooms = new Map();

io.use(async (socket, next) => {
  const auth = authFromCookieHeader(socket.request.headers.cookie);
  if (!auth) return next(new Error("Authentication required."));
  try {
    const result = await checkAuth(auth);
    if (!result.ok) return next(new Error("Authentication required."));
    socket.data.auth = result.auth;
    next();
  } catch (err) {
    console.error("Socket access check failed:", err);
    next(new Error("Authentication required."));
  }
});

// Tell every live socket of an account that its access ended, then close them.
// Returns how many sockets were reached so admin responses can report it honestly.
function disconnectUserSockets(userId, reason = "revoked") {
  let count = 0;
  for (const s of io.sockets.sockets.values()) {
    if (Number(s.data?.auth?.id) !== Number(userId)) continue;
    s.emit("access-revoked", { reason });
    s.disconnect(true);
    count += 1;
  }
  return count;
}

const ADMIN_PRESENCE_ROOM = "__familis_admin_presence__";
const testerPresenceSockets = new Map();
const testerPresenceDisconnectTimers = new Map();
const TESTER_RECONNECT_TIMEOUT_MS = 90_000;
const testerReconnectTimers = new Map();
const sessionLastFrameActivity = new Map();

function clearTesterReconnectTimer(testerId) {
  const pending = testerReconnectTimers.get(Number(testerId));
  if (!pending) return;
  clearTimeout(pending.timer);
  testerReconnectTimers.delete(Number(testerId));
}

function scheduleTesterReconnectTimeout(entry) {
  const testerId = Number(entry?.status?.testerId);
  const sessionId = Number(entry?.status?.sessionId);
  if (!Number.isFinite(testerId) || !Number.isFinite(sessionId) || entry?.status?.status !== "recording") return;
  if (testerReconnectTimers.has(testerId)) return;
  const lastActivity = sessionLastFrameActivity.get(sessionId) ?? Date.now();
  const deadline = lastActivity + TESTER_RECONNECT_TIMEOUT_MS;
  const remainingMs = Math.max(0, deadline - Date.now());
  io.to(ADMIN_PRESENCE_ROOM).emit("tester-reconnecting", { testerId, sessionId, deadline, serverNow: Date.now() });
  const timer = setTimeout(async () => {
    testerReconnectTimers.delete(testerId);
    try {
      const pool = await poolPromise;
      await pool.query(
        `UPDATE sessions
         SET status = 'pending', end_time = COALESCE(end_time, NOW())
         WHERE session_id = ? AND user_id = ? AND status = 'active'`,
        [sessionId, testerId],
      );
    } catch (err) {
      console.error("Reconnect timeout could not end session:", err);
    }
    sessionLastFrameActivity.delete(sessionId);
    io.to(ADMIN_PRESENCE_ROOM).emit("tester-reconnect-expired", { testerId, sessionId });
  }, remainingMs);
  timer.unref?.();
  testerReconnectTimers.set(testerId, { timer, sessionId, deadline });
}

function currentTesterPresence() {
  const byTester = new Map();
  for (const presence of testerPresenceSockets.values()) {
    const previous = byTester.get(presence.testerId);
    if (!previous || presence.updatedAt >= previous.updatedAt) {
      byTester.set(presence.testerId, presence);
    }
  }
  return [...byTester.values()].map(({ updatedAt: _updatedAt, ...presence }) => ({ ...presence, cameraState: testerCameraStatus.get(presence.testerId)?.state ?? null }));
}

function emitTesterPresenceSnapshot(target = io.to(ADMIN_PRESENCE_ROOM)) {
  target.emit("tester-presence-snapshot", currentTesterPresence());
}


// Admin kiosk/camera controls: runtime state and helpers.
const testerCameraStatus = new Map();
const testerLastFrameAt = new Map();

function testerSockets(userId) {
  return [...io.sockets.sockets.values()].filter((s) => Number(s.data?.auth?.id) === Number(userId));
}

// Creates or updates the taster profile (participants row) that belongs to an account. The link is the
// email address, like everywhere else (session start, taster list), never the name: names derived from
// emails are not unique. `profile` keys that are absent are left unchanged.
async function syncTasterProfile(db, { email, previousEmail = null, name = null, previousName = null, profile = {}, contactNumber, gcashNumber }) {
  const lookupEmail = previousEmail || email;
  const [[existing]] = await db.query(
    "SELECT participant_id, name FROM participants WHERE email IS NOT NULL AND LOWER(email) = LOWER(?) ORDER BY participant_id LIMIT 1",
    [lookupEmail],
  );
  if (!existing) {
    const [result] = await db.query(
      "INSERT INTO participants (name, email, age, gender, dietary_restrictions, contact_number, gcash_number) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [name || usernameFromEmail(email), email, profile.age ?? null, profile.gender ?? null, profile.dietaryRestrictions ?? null, contactNumber ?? null, gcashNumber ?? null],
    );
    return Number(result.insertId);
  }
  const sets = ["email = ?"];
  const values = [email];
  // Keep a custom profile name; only follow the account when the name was the derived one.
  if (name && (existing.name == null || existing.name === previousName)) { sets.push("name = ?"); values.push(name); }
  if ("age" in profile) { sets.push("age = ?"); values.push(profile.age); }
  if ("gender" in profile) { sets.push("gender = ?"); values.push(profile.gender); }
  if ("dietaryRestrictions" in profile) { sets.push("dietary_restrictions = ?"); values.push(profile.dietaryRestrictions); }
  if (contactNumber !== undefined) { sets.push("contact_number = ?"); values.push(contactNumber); }
  if (gcashNumber !== undefined) { sets.push("gcash_number = ?"); values.push(gcashNumber); }
  values.push(Number(existing.participant_id));
  await db.query(`UPDATE participants SET ${sets.join(", ")} WHERE participant_id = ?`, values);
  return Number(existing.participant_id);
}

// Ends every live session of a tester as incomplete (same state a manual stop leaves) and records
// why, so the survey the tester is sent to afterwards does not mark the session completed.
async function endLiveSessionsForUser(pool, userId, reason) {
  const [live] = await pool.query("SELECT session_id FROM sessions WHERE user_id = ? AND status = 'active'", [userId]);
  const sessionIds = live.map((row) => Number(row.session_id));
  if (!sessionIds.length) return { sessionIds, notified: false };
  await pool.query(
    "UPDATE sessions SET status = 'pending', end_time = COALESCE(end_time, NOW()), admin_end_reason = ? WHERE session_id IN (?) AND status = 'active'",
    [reason, sessionIds],
  );
  clearTesterReconnectTimer(userId);
  for (const sessionId of sessionIds) sessionLastFrameActivity.delete(sessionId);
  for (const [roomId, room] of rooms) {
    for (const [peerId, entry] of room) {
      if (Number(entry.status?.testerId) !== Number(userId)) continue;
      entry.status = { ...entry.status, status: "completed" };
      io.to(roomId).emit("tester-session-status", { ...entry.status, from: peerId });
    }
  }
  const sockets = testerSockets(userId);
  for (const s of sockets) s.emit("session-ended-by-admin", { sessionIds, reason });
  emitTesterPresenceSnapshot();
  return { sessionIds, notified: sockets.length > 0 };
}

// Removes a tester's sockets from their rooms without closing the connection.
function removeTesterFromRooms(userId) {
  for (const s of testerSockets(userId)) {
    for (const roomId of s.data.roomIds ?? []) {
      const room = rooms.get(roomId);
      if (room) {
        room.delete(s.id);
        if (room.size === 0) rooms.delete(roomId);
      }
      s.leave(roomId);
      s.to(roomId).emit("host-disconnected");
      s.to(roomId).emit("user-disconnected", s.id);
    }
    s.data.roomIds?.clear();
    s.data.roomId = null;
  }
}

async function canAccessTabs(role, tabs) {
  if (role === "admin") return true;
  try {
    const pool = await poolPromise;
    const [[row]] = await pool.query("SELECT setting_value FROM app_settings WHERE setting_key = 'preferences'");
    const prefs = row ? (typeof row.setting_value === "string" ? JSON.parse(row.setting_value) : row.setting_value) : DEFAULT_PREFERENCES;
    if (role === "staff" && tabs.includes("stats") && prefs.operatorStatsDefaultApplied !== true) return true;
    const allowed = prefs.roleTabAccess?.[role] ?? DEFAULT_PREFERENCES.roleTabAccess[role] ?? [];
    return tabs.some(tab => allowed.includes(tab));
  } catch { return false; }
}
const canMonitor = role => canAccessTabs(role, ["monitor"]);
function requireMediaTabs(...tabs) {
  return async (req, res, next) => {
    if (await canAccessTabs(req.auth.role, tabs)) return next();
    res.status(403).json({ ok: false, error: "Your role does not have access to this media." });
  };
}

async function publishKioskAccess(userIds) {
  for (const userId of userIds) {
    invalidateAccessCache(userId);
    const row = await getAccessRow(userId);
    for (const socket of testerSockets(userId)) socket.emit("kiosk-controls-changed", kioskAccess(row ?? {}));
  }
  io.to(ADMIN_PRESENCE_ROOM).emit("kiosk-bindings-updated");
}

async function releaseKioskUser(userId, { unbind = false } = {}) {
  const pool = await poolPromise;
  await endLiveSessionsForUser(pool, userId, "user-left");
  if (unbind) {
    const result = await mutateKiosk(pool, { userId, releaseUser: true });
    await publishKioskAccess(result.affected);
  }
  removeTesterFromRooms(userId);
}

io.on('connection', (socket) => {
  console.log(`User connected: ${socket.id}`);

  const joinRoom = async (roomId) => {
    let normalizedRoomId = String(roomId || "").trim();
    if (!normalizedRoomId) return;
    const role = await canMonitor(socket.data.auth.role) ? "viewer" : "host";
    if (role === "host" && socket.data.auth.role !== "tester") return;
    try {
      const pool = await poolPromise;
      if (socket.data.auth.role === "tester") {
        const access = await getAccessRow(socket.data.auth.id);
        if (!access?.kiosk_enabled) {
          socket.emit("room-error", { error: "This kiosk was disabled by an administrator.", code: "KIOSK_DISABLED" });
          return;
        }
      }
      if (normalizedRoomId.startsWith("session:")) {
        if (socket.data.auth.role !== "tester") return;
        const sessionId = Number(normalizedRoomId.slice(8));
        if (!Number.isSafeInteger(sessionId) || sessionId <= 0) return;
        const [assigned] = await pool.query(
          `SELECT s.session_id, tr.testing_room_id, tr.room_code
           FROM sessions s JOIN testing_rooms tr ON tr.food_id = s.food_id AND tr.status = 'active'
             AND (s.testing_room_id IS NULL OR s.testing_room_id = tr.testing_room_id)
           WHERE s.session_id = ? AND s.user_id = ? AND s.status = 'active' AND s.invalidated_at IS NULL
           ORDER BY tr.testing_room_id DESC LIMIT 1`,
          [sessionId, socket.data.auth.id],
        );
        if (!assigned.length) {
          socket.emit("room-error", { error: "Activate a room for this session's food before monitoring." });
          return;
        }
        await pool.query("UPDATE sessions SET testing_room_id = ? WHERE session_id = ? AND user_id = ? AND testing_room_id IS NULL AND status = 'active'", [assigned[0].testing_room_id, sessionId, socket.data.auth.id]);
        normalizedRoomId = String(assigned[0].room_code);
      }
      const [activeRooms] = await pool.query(
        "SELECT testing_room_id FROM testing_rooms WHERE room_code = ? AND status = 'active' LIMIT 1",
        [normalizedRoomId],
      );
      if (activeRooms.length === 0) {
        socket.emit("room-error", { error: "Testing room is not active." });
        return;
      }
    } catch (err) {
      console.error("Socket room validation failed:", err);
      socket.emit("room-error", { error: "Could not validate the testing room." });
      return;
    }

    if (socket.disconnected || rooms.get(normalizedRoomId)?.has(socket.id)) return;

    socket.data.roomIds ??= new Set();
    socket.data.roomIds.add(normalizedRoomId);
    socket.join(normalizedRoomId);
    socket.data.roomId = normalizedRoomId;
    socket.data.role = role;

    if (!rooms.has(normalizedRoomId)) rooms.set(normalizedRoomId, new Map());
    rooms.get(normalizedRoomId).set(socket.id, {
      role,
      ...(role === 'host' ? { status: { status: 'ready', testerId: socket.data.auth.id, testerName: socket.data.auth.username || `Tester ${socket.data.auth.id}` } } : {}),
    });

    socket.emit('room-joined');
    if (role === 'viewer') {
      rooms.get(normalizedRoomId).forEach((entry, peerId) => {
        if (entry.status) socket.emit('tester-session-status', { ...entry.status, from: peerId });
      });
      socket.to(normalizedRoomId).emit('viewer-connected', socket.id);
      rooms.get(normalizedRoomId).forEach((entry, peerId) => {
        if (entry.role === 'host') {
          socket.emit('host-connected', peerId);
        }
      });
    } else if (role === 'host') {
      rooms.get(normalizedRoomId).forEach((entry, peerId) => {
        if (entry.role === 'viewer') {
          socket.emit('viewer-connected', peerId);
          io.to(peerId).emit('tester-session-status', { ...rooms.get(normalizedRoomId).get(socket.id).status, from: socket.id });
          io.to(peerId).emit('host-connected', socket.id);
        }
      });
    }
  };
  socket.on('join-room', joinRoom);
  socket.on('monitor-all-rooms', async () => {
    if (!(await canMonitor(socket.data.auth.role)) || socket.data.refreshingRooms) return;
    socket.join(ADMIN_PRESENCE_ROOM);
    emitTesterPresenceSnapshot(socket);
    socket.data.refreshingRooms = true;
    try {
      const pool = await poolPromise;
      const [active] = await pool.query("SELECT room_code FROM testing_rooms WHERE status = 'active'");
      for (const room of active) await joinRoom(String(room.room_code));
    } catch (err) {
      socket.emit("room-error", { error: "Could not refresh monitoring rooms." });
    } finally {
      socket.data.refreshingRooms = false;
    }
  });
  socket.on('tester-presence-update', async (data) => {
    if (socket.data.auth.role !== "tester") return;
    const allowedStages = new Set(["logged_in", "consent_pending", "ready", "survey", "profile", "history"]);
    let stage = allowedStages.has(data?.stage) ? data.stage : "logged_in";
    const revision = (socket.data.presenceRevision ?? 0) + 1;
    socket.data.presenceRevision = revision;
    const requestedRoomCode = String(data?.roomCode || "").trim();
    let roomCode = null;
    let foodName = null;
    if (requestedRoomCode) {
      try {
        const pool = await poolPromise;
        const [active] = await pool.query(
          `SELECT tr.room_code, fp.name AS food_name
           FROM testing_rooms tr
           JOIN food_products fp ON fp.food_id = tr.food_id
           WHERE tr.room_code = ? AND tr.status = 'active'
           LIMIT 1`,
          [requestedRoomCode],
        );
        if (active.length) {
          roomCode = String(active[0].room_code);
          foodName = String(active[0].food_name);
        }
      } catch (err) {
        console.error("Tester presence room lookup failed:", err);
      }
    }
    if (socket.disconnected || revision !== socket.data.presenceRevision) return;
    const testerId = Number(socket.data.auth.id);
    const recording = [...rooms.values()].some((room) => [...room.values()].some(
      (entry) => Number(entry.status?.testerId) === testerId && entry.status?.status === "recording",
    ));
    if (recording && stage === "survey") stage = "ready";
    const pendingPresenceRemoval = testerPresenceDisconnectTimers.get(testerId);
    if (pendingPresenceRemoval) clearTimeout(pendingPresenceRemoval);
    testerPresenceDisconnectTimers.delete(testerId);
    testerPresenceSockets.set(socket.id, {
      testerId,
      testerName: socket.data.auth.username || `Tester ${socket.data.auth.id}`,
      stage,
      roomCode,
      foodName,
      updatedAt: Date.now(),
    });
    emitTesterPresenceSnapshot();
  });

  const sharedRoom = (peerId) => [...(socket.data.roomIds ?? [])].find((id) => rooms.get(id)?.has(socket.id) && rooms.get(id)?.has(peerId));

  socket.on('signal', (data) => {
    const { to, ...rest } = data ?? {};
    const roomId = sharedRoom(to);
    const destination = rooms.get(roomId)?.get(to);
    if (roomId && to && destination) {
      io.to(to).emit('signal', { ...rest, from: socket.id });
    }
  });

  socket.on('request-stream', async (data) => {
    if (!(await canMonitor(socket.data.auth.role)) || !socket.data.roomId) return;
    const destination = rooms.get(sharedRoom(data?.to))?.get(data?.to);
    if (data?.to && destination?.role === "host") {
      io.to(data.to).emit("stream-request", { from: socket.id });
    }
  });

  socket.on('stop-stream', async (data) => {
    if (!(await canMonitor(socket.data.auth.role)) || !socket.data.roomId) return;
    const destination = rooms.get(sharedRoom(data?.to))?.get(data?.to);
    if (data?.to && destination?.role === "host") {
      io.to(data.to).emit("stream-stop", { from: socket.id });
    }
  });

  socket.on('admin-start-stream', async (data) => {
    if (!(await canMonitor(socket.data.auth.role)) || !socket.data.roomId) return;
    const { room: _room, ...rest } = data ?? {};
    socket.to(socket.data.roomId).emit('admin-start-stream', rest);
  });

  socket.on('admin-stop-stream', async () => {
    if (!(await canMonitor(socket.data.auth.role)) || !socket.data.roomId) return;
    socket.to(socket.data.roomId).emit('admin-stop-stream');
  });

  const renewRecordingLease = () => {
    const entry = rooms.get(socket.data.roomId)?.get(socket.id);
    if (entry?.status?.status !== "recording") return;
    const serverNow = Date.now();
    sessionLastFrameActivity.set(Number(entry.status.sessionId), serverNow);
    socket.emit("session-reconnect-lease", {
      sessionId: Number(entry.status.sessionId), serverNow,
      deadline: serverNow + TESTER_RECONNECT_TIMEOUT_MS,
    });
  };
  socket.on("tester-recording-heartbeat", renewRecordingLease);

  socket.on('tester-session-status', async (data) => {
    if (socket.data.auth.role !== "tester" || !socket.data.roomId) return;
    const { status, sessionId, foodName } = data ?? {};
    if (!['ready', 'recording', 'paused', 'completed'].includes(status)) return;
    if (status === "recording") {
      try {
        const pool = await poolPromise;
        const [active] = await pool.query(
          "SELECT session_id FROM sessions WHERE session_id = ? AND user_id = ? AND status = 'active' LIMIT 1",
          [Number(sessionId), Number(socket.data.auth.id)],
        );
        if (!active.length) {
          socket.emit("session-reconnect-expired", { sessionId: Number(sessionId) });
          return;
        }
      } catch (err) {
        console.error("Could not validate tester recording status:", err);
        return;
      }
    }
    const entry = rooms.get(socket.data.roomId)?.get(socket.id);
    if (!entry) return;
    entry.status = { status, sessionId, foodName, testerId: socket.data.auth.id, testerName: socket.data.auth.username || `Tester ${socket.data.auth.id}` };
    if (status === "recording") {
      clearTesterReconnectTimer(socket.data.auth.id);
      renewRecordingLease();
    }
    socket.to(socket.data.roomId).emit('tester-session-status', { ...entry.status, from: socket.id });
  });

  socket.on('tester-camera-status', (data) => {
    if (socket.data.auth.role !== "tester") return;
    const state = ["on", "off", "blocked", "unavailable"].includes(data?.state) ? data.state : null;
    if (!state) return;
    testerCameraStatus.set(Number(socket.data.auth.id), { state, updatedAt: Date.now() });
    emitTesterPresenceSnapshot();
  });

  socket.on('disconnect', () => {
    const hadPresence = testerPresenceSockets.delete(socket.id);
    for (const roomId of socket.data.roomIds ?? []) {
    if (rooms.has(roomId)) {
      const room = rooms.get(roomId);
      const entry = room.get(socket.id);
      room.delete(socket.id);
      if (room.size === 0) rooms.delete(roomId);

      if (entry?.role === 'host') {
        scheduleTesterReconnectTimeout(entry);
        socket.to(roomId).emit('host-disconnected');
      }
      socket.to(roomId).emit('user-disconnected', socket.id);
    }
    }
    if (hadPresence) {
      const testerId = Number(socket.data.auth.id);
      const existing = testerPresenceDisconnectTimers.get(testerId);
      if (existing) clearTimeout(existing);
      const timer = setTimeout(() => {
        if ([...testerPresenceSockets.values()].some(p => p.testerId === testerId)) return;
        void releaseKioskUser(testerId).catch(error => console.error("Could not release offline kiosk:", error));
        testerPresenceDisconnectTimers.delete(testerId);
        testerCameraStatus.delete(testerId);
        emitTesterPresenceSnapshot();
      }, 20_000);
      timer.unref?.();
      testerPresenceDisconnectTimers.set(testerId, timer);
    }
    console.log(`User disconnected: ${socket.id}`);
  });
});

const port = process.env.PORT || 8080;

const foodStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, foodUploadsDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    const safeExt = [".jpg", ".jpeg", ".png", ".webp", ".gif"].includes(ext) ? ext : ".jpg";
    cb(null, `food-${req.params.foodId}-${Date.now()}${safeExt}`);
  },
});

const uploadFoodImage = multer({
  storage: foodStorage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!file.mimetype?.startsWith("image/")) {
      cb(new Error("Only image uploads are supported."));
      return;
    }
    cb(null, true);
  },
});

const uploadSessionFrame = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype?.startsWith("image/")) {
      cb(null, true);
    } else {
      cb(new Error("Only image uploads are supported."));
    }
  },
}).single("frame");

// Kiosk image storage
const kioskStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, kiosksUploadsDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    const safeExt = [".jpg", ".jpeg", ".png", ".webp", ".gif"].includes(ext) ? ext : ".jpg";
    cb(null, `kiosk-${req.params.kioskId || 'new'}-${Date.now()}${safeExt}`);
  },
});

const uploadKioskImage = multer({
  storage: kioskStorage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!file.mimetype?.startsWith("image/")) {
      cb(new Error("Only image uploads are supported."));
      return;
    }
    cb(null, true);
  },
}).single("image");

// Participant photo storage
const participantStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, participantsUploadsDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    const safeExt = [".jpg", ".jpeg", ".png", ".webp", ".gif"].includes(ext) ? ext : ".jpg";
    cb(null, `participant-${req.params.id || 'new'}-${Date.now()}${safeExt}`);
  },
});

const uploadParticipantPhoto = multer({
  storage: participantStorage,
  limits: { fileSize: 3 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!file.mimetype?.startsWith("image/")) {
      cb(new Error("Only image uploads are supported."));
      return;
    }
    cb(null, true);
  },
}).single("photo");

app.use("/uploads/frame_logs", requireAuth, requireMediaTabs("monitor", "stats"), express.static(frameLogsRoot));
app.use("/uploads/participants", requireAuth, requireMediaTabs("participants"), express.static(participantsUploadsDir));
app.use("/uploads/kiosks", requireAuth, requireMediaTabs("monitor"), express.static(kiosksUploadsDir));
app.use("/uploads/foods", requireAuth, express.static(foodUploadsDir));
app.use("/uploads", requireAuth, (_req, res) => {
  return res.status(404).json({ ok: false, error: "Upload not found." });
});

async function start() {
  if (!poolPromise) {
    poolPromise = initDb();
  }
  const pool = await poolPromise;

  async function purgeExpiredFrameImages() {
    try {
      const [expired] = await pool.query("SELECT recycled_image_id, recycle_file_name FROM deleted_frame_images WHERE deleted_at <= DATE_SUB(NOW(), INTERVAL 30 DAY)");
      for (const item of expired) {
        const filePath = recycledFramePath(String(item.recycle_file_name));
        if (!filePath) continue;
        try {
          await fs.promises.unlink(filePath);
        } catch (error) {
          if (error?.code !== "ENOENT") {
            console.warn("Could not permanently remove expired frame image:", error?.message || error);
            continue;
          }
        }
        await pool.query("DELETE FROM deleted_frame_images WHERE recycled_image_id = ?", [item.recycled_image_id]);
      }
    } catch (error) {
      console.error("Recycle bin cleanup failed:", error?.message || error);
    }
  }
  void purgeExpiredFrameImages();
  setInterval(() => void purgeExpiredFrameImages(), 60 * 60 * 1000).unref();

  function toIsoOrNull(v) {
    if (!v) return null;
    const d = v instanceof Date ? v : new Date(v);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const allowedSessionStatuses = new Set(["pending", "active", "completed", "cancelled"]);
  const staleSessionMinutes = Math.max(
    1,
    Number.parseInt(process.env.STALE_SESSION_MINUTES || "10", 10) || 10,
  );

  async function completeStaleSessions() {
    const cutoff = new Date(Date.now() - staleSessionMinutes * 60 * 1000);
    try {
      const [result] = await pool.query(
        `
        UPDATE sessions s
        LEFT JOIN (
          SELECT session_id, MAX(timestamp) AS last_frame_at
          FROM frame_logs
          GROUP BY session_id
        ) fl ON fl.session_id = s.session_id
        SET s.status = 'pending',
            s.end_time = COALESCE(s.end_time, fl.last_frame_at, s.start_time, NOW())
        WHERE s.status = 'active'
          AND NOT EXISTS (SELECT 1 FROM users u LEFT JOIN kiosk_assignments k ON k.kiosk_number = u.kiosk_number WHERE u.user_id = s.user_id AND (k.enabled = 0 OR u.camera_enabled = 0))
          AND COALESCE(fl.last_frame_at, s.start_time, s.created_at) < ?
        `,
        [cutoff],
      );
      if (result.affectedRows > 0) {
        console.log(`Completed ${result.affectedRows} stale session(s).`);
      }
    } catch (err) {
      console.error("Failed to complete stale sessions:", err);
    }
  }

  await completeStaleSessions();
  const staleSessionTimer = setInterval(() => {
    void completeStaleSessions();
  }, 60 * 1000);
  staleSessionTimer.unref?.();

  async function prepareSessionFrameUpload(req, res, next) {
    const sessionId = Number.parseInt(req.params.sessionId, 10);
    if (!Number.isFinite(sessionId)) {
      return res.status(400).json({ ok: false, error: "Invalid sessionId." });
    }
    req._frameSessionId = sessionId;
    return next();
  }

  // Simple health endpoint to verify server + DB
  app.get("/api/health", async (_req, res) => {
    try {
      const [rows] = await pool.query("SELECT NOW() as now");
      res.json({ ok: true, dbTime: rows[0].now });
    } catch (err) {
      console.error("Health check failed:", err);
      res.status(500).json({ ok: false, error: "DB error" });
    }
  });

  app.get("/api/public-access", async (req, res) => {
    const forwardedHost = String(req.headers["x-forwarded-host"] || req.headers.host || "")
      .split(",")[0]
      .trim();
    const forwardedProtocol = String(req.headers["x-forwarded-proto"] ?? "")
      .split(",")[0]
      .trim();
    const requestTunnelUrl = forwardedHost.endsWith(".trycloudflare.com")
      ? `${forwardedProtocol || "https"}://${forwardedHost}`
      : "";
    // A request through the current tunnel takes precedence over an older startup URL.
    let discoveredUrl = null;
    try {
      const current = JSON.parse(await readFile("/app/public-access/current.json", "utf8"));
      const fresh = Number.isFinite(current.updatedAt) && Date.now() / 1000 - current.updatedAt < 180;
      discoveredUrl = fresh && /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(current.url) ? current.url : "";
    } catch {
      // Deployments without the local discovery service retain startup configuration.
    }
    const configuredUrl = requestTunnelUrl || (discoveredUrl ?? publicAccessUrl);
    // Quick Tunnel URLs die with the cloudflared process, but PUBLIC_ACCESS_URL stays set until
    // stop-familis.ps1 clears it. Only advertise a configured URL that still reaches this app.
    // (A request that arrived through the tunnel already proves it is up.)
    const url = configuredUrl && (requestTunnelUrl || await isPublicUrlReachable(configuredUrl)) ? configuredUrl : "";
    res.set("Cache-Control", "no-store");

    return res.json({
      ok: true,
      enabled: Boolean(url),
      url: url || null,
    });
  });

  app.post("/api/login", async (req, res) => {
    const { email, password } = req.body ?? {};

    if (!email || !password) {
      return res.status(400).json({ ok: false, error: "Email and password are required." });
    }

    try {
      await completeStaleSessions();
      const [rows] = await pool.query(
        `
        SELECT user_id, username, email, password_hash, role, is_active
        FROM users
        WHERE email = ?
      `,
        [email]
      );

      if (rows.length === 0) {
        return res.status(401).json({ ok: false, error: "Invalid email or password." });
      }

      const user = rows[0];
      if (!user.is_active) {
        return res.status(403).json({ ok: false, error: "This account has been deactivated." });
      }
      const stored = user.password_hash;

      const isBcrypt =
        typeof stored === "string" && /^\$2[aby]\$\d{2}\$/.test(stored);

      let passwordOk = false;
      if (isBcrypt) {
        passwordOk = await bcrypt.compare(password, stored);
      } else if (stored === password) {
        // Legacy plain-text row: migrate in place on first successful login.
        passwordOk = true;
        try {
          const newHash = await bcrypt.hash(password, 10);
          await pool.query("UPDATE users SET password_hash = ? WHERE user_id = ?", [
            newHash,
            user.user_id,
          ]);
        } catch (migrateErr) {
          console.error("Password hash migration failed:", migrateErr);
        }
      }

      if (!passwordOk) {
        return res.status(401).json({ ok: false, error: "Invalid email or password." });
      }

      const responseUser = {
        id: Number(user.user_id),
        username: user.username,
        email: user.email,
        role: user.role,
      };
      // Booth handoff validates credentials before it starts the session.  Do
      // not replace the operator's cookie during that validation request.
      if (!req.body?.validateOnly) {
        setAuthCookie(req, res, responseUser);
        pool.query("UPDATE users SET last_login = NOW() WHERE user_id = ?", [user.user_id]).catch((err) => console.error("last_login update failed:", err));
      }
      return res.json({ ok: true, user: responseUser });
    } catch (err) {
      console.error("Login error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    }
  });

  app.get("/api/kiosks/testers", requireAuth, requireTabAccess("monitor"), async (_req, res) => {
    try {
      const [rows] = await pool.query("SELECT u.user_id, u.username, u.kiosk_number, COALESCE(k.enabled, 0) AS kiosk_enabled, u.camera_enabled FROM users u LEFT JOIN kiosk_assignments k ON k.kiosk_number = u.kiosk_number WHERE u.role = 'tester' AND u.is_active = 1 ORDER BY u.username, u.user_id");
      res.json({ ok: true, testers: rows.map(row => ({
        id: Number(row.user_id), username: String(row.username), kioskNumber: row.kiosk_number,
        online: [...testerPresenceSockets.values()].some(presence => presence.testerId === Number(row.user_id)),
        kioskEnabled: Boolean(row.kiosk_enabled), cameraEnabled: Boolean(row.camera_enabled),
        lastFrameAt: testerLastFrameAt.get(Number(row.user_id)) ?? null,
      })) });
    } catch (error) {
      res.status(500).json({ ok: false, error: "Could not load tester accounts." });
    }
  });

  app.get("/api/kiosk-assignments", requireAuth, requireTabAccess("monitor"), async (_req, res) => {
    try {
      const [kiosks] = await pool.query(`SELECT k.kiosk_number AS number, k.enabled, u.user_id AS userId, u.username
        FROM kiosk_assignments k LEFT JOIN users u ON u.kiosk_number = k.kiosk_number ORDER BY k.kiosk_number`);
      res.json({ ok: true, kiosks: kiosks.map(k => ({ ...k, enabled: Boolean(k.enabled) })) });
    } catch { res.status(500).json({ ok: false, error: "Could not load kiosks." }); }
  });

  app.post("/api/kiosk-assignments/bulk", requireAuth, requireTabAccess("monitor"), async (req, res) => {
    try {
      const result = await bulkKiosks(pool, req.body?.action);
      invalidateAccessCache();
      if (req.body.action === "unbind-all") {
        for (const userId of result.affected) {
          await endLiveSessionsForUser(pool, userId, "user-left");
          removeTesterFromRooms(userId);
        }
      }
      await publishKioskAccess(result.affected);
      res.json({ ok: true });
    } catch (error) { res.status(error.status || 500).json({ ok: false, error: error.status ? error.message : "Could not update kiosks." }); }
  });

  app.patch("/api/kiosk-assignments/:number", requireAuth, requireTabAccess("monitor"), async (req, res) => {
    const number = Number(req.params.number);
    const { userId, enabled } = req.body ?? {};
    if (number > 30) return res.status(400).json({ ok: false, error: "This system can only handle 30 kiosks. Use kiosk IDs 001–030." });
    if (!Number.isInteger(number) || number < 1 || number > 30 ||
        (enabled !== undefined && typeof enabled !== "boolean") ||
        (enabled === undefined && userId !== null && (!Number.isInteger(userId) || userId < 1))) {
      return res.status(400).json({ ok: false, error: "Provide a valid kiosk and taster or enabled state." });
    }
    try {
      const result = await mutateKiosk(pool, { number, userId: enabled === undefined ? userId : null, enabled });
      if (enabled === undefined && userId === null) {
        for (const id of result.affected) {
          await endLiveSessionsForUser(pool, id, "user-left");
          removeTesterFromRooms(id);
        }
      }
      await publishKioskAccess(result.affected);
      res.json({ ok: true });
    } catch (error) { res.status(error.status || 500).json({ ok: false, error: error.status ? error.message : "Could not update kiosk." }); }
  });

  app.delete("/api/kiosk-assignments/:number", requireAuth, requireTabAccess("monitor"), async (req, res) => {
    const number = Number(req.params.number);
    if (!Number.isInteger(number) || number < 1 || number > 30) return res.status(400).json({ ok: false, error: "Use kiosk IDs 001–030." });
    try {
      const result = await mutateKiosk(pool, { number, remove: true });
      invalidateAccessCache();
      for (const userId of result.affected) {
        await endLiveSessionsForUser(pool, userId, "user-left");
        removeTesterFromRooms(userId);
      }
      await publishKioskAccess(result.affected);
      res.json({ ok: true });
    } catch (error) { res.status(error.status || 500).json({ ok: false, error: error.status ? error.message : "Could not delete kiosk." }); }
  });

  app.post("/api/kiosks/emergency-stop", requireAuth, requireTabAccess("monitor"), async (_req, res) => {
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query("UPDATE users SET access_revoked_at = NOW(), kiosk_number = CASE WHEN role = 'tester' THEN NULL ELSE kiosk_number END WHERE role <> 'admin'");
      const [result] = await connection.query("UPDATE sessions SET status = 'pending', end_time = COALESCE(end_time, NOW()), admin_end_reason = 'emergency-stop' WHERE status = 'active'");
      await connection.query("UPDATE testing_rooms SET status = 'completed', ended_at = NOW() WHERE status = 'active'");
      await connection.commit();
      invalidateAccessCache();
      for (const userId of testerReconnectTimers.keys()) clearTesterReconnectTimer(userId);
      sessionLastFrameActivity.clear();
      io.emit("emergency-stop", { message: "A technical interruption has stopped all testing sessions and recordings. You will be signed out. Please wait for assistance before signing in again." });
      for (const room of rooms.values()) for (const entry of room.values()) {
        if (entry.status) entry.status = { ...entry.status, status: "completed" };
      }
      for (const socket of io.sockets.sockets.values()) {
        if (socket.data.auth?.role !== 'admin') socket.disconnect(true);
      }
      res.json({ ok: true, interruptedSessions: result.affectedRows });
    } catch (error) {
      await connection.rollback();
      console.error("Emergency stop failed:", error);
      res.status(500).json({ ok: false, error: "Could not complete emergency stop. Please retry." });
    } finally { connection.release(); }
  });

  app.post("/api/tester/end-session", requireAuth, async (req, res) => {
    if (req.auth.role !== "tester") return res.status(403).json({ ok: false, error: "Taster account required." });
    try {
      const access = await getAccessRow(req.auth.id);
      if (!access || (access.registry_enabled !== 0 && Number(access.camera_enabled) !== 0)) return res.status(403).json({ ok: false, error: "You can only end this session while your kiosk or camera is disabled." });
      await endLiveSessionsForUser(pool, req.auth.id, "user-left");
      removeTesterFromRooms(req.auth.id);
      res.json({ ok: true });
    } catch { res.status(500).json({ ok: false, error: "Could not end your session. Please retry." }); }
  });

  app.post("/api/users/:userId/kiosk-number/auto", requireAuth, requireTabAccess("monitor"), async (req, res) => {
    try {
      const result = await mutateKiosk(pool, { userId: Number(req.params.userId), auto: true });
      await publishKioskAccess(result.affected);
      res.json({ ok: true, kioskNumber: result.kioskNumber });
    } catch (error) { res.status(error.status || 500).json({ ok: false, error: error.status ? error.message : "Could not assign kiosk." }); }
  });

  app.patch("/api/users/:userId/kiosk-number", requireAuth, requireTabAccess("monitor"), async (req, res) => {
    const number = req.body?.kioskNumber;
    if (number !== null && (!Number.isInteger(number) || number < 1 || number > 30)) return res.status(400).json({ ok: false, error: "This system can only handle 30 kiosks. Use kiosk IDs 001–030." });
    try {
      const result = await mutateKiosk(pool, { userId: Number(req.params.userId), number });
      await publishKioskAccess(result.affected);
      res.json({ ok: true, kioskNumber: result.kioskNumber });
    } catch (error) { res.status(error.status || 500).json({ ok: false, error: error.status ? error.message : "Could not bind kiosk." }); }
  });

  // Admin-user management for the imported FaMiLis operator UI. These routes
  // keep the deployment's cookie authentication and MySQL pool intact.
  app.get("/api/users", requireAuth, requireAdmin, async (_req, res) => {
    try {
      // Taster profile fields come from the participants row linked by email (first one if duplicated).
      const [rows] = await pool.query(
        `SELECT u.user_id, u.username, u.email, u.contact_number, u.gcash_number, u.role, u.is_active, u.created_at, u.last_login,
                u.kiosk_enabled, u.camera_enabled, p.participant_id, p.age, p.gender, p.dietary_restrictions
         FROM users u
         LEFT JOIN (
           SELECT LOWER(email) AS email_key, MIN(participant_id) AS participant_id
           FROM participants WHERE email IS NOT NULL GROUP BY LOWER(email)
         ) pm ON pm.email_key = LOWER(u.email)
         LEFT JOIN participants p ON p.participant_id = pm.participant_id
         ORDER BY u.user_id DESC`,
      );
      return res.json({ ok: true, users: rows.map((user) => ({
        id: Number(user.user_id), username: user.username, email: user.email, contactNumber: user.contact_number ?? null, gcashNumber: user.gcash_number ?? null,
        role: user.role, isActive: Boolean(user.is_active), createdAt: toIsoOrNull(user.created_at), lastLogin: toIsoOrNull(user.last_login),
        kioskEnabled: Boolean(user.kiosk_enabled), cameraEnabled: Boolean(user.camera_enabled),
        participantId: user.participant_id == null ? null : Number(user.participant_id),
        age: user.age == null ? null : Number(user.age), gender: user.gender ?? null, dietaryRestrictions: user.dietary_restrictions ?? null,
      })) });
    } catch (err) {
      console.error("GET /api/users error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    }
  });

  async function readPreferences() {
    const [[row]] = await pool.query("SELECT setting_value FROM app_settings WHERE setting_key = 'preferences'");
    if (!row) return DEFAULT_PREFERENCES;
    try {
      const stored = typeof row.setting_value === "string" ? JSON.parse(row.setting_value) : row.setting_value;
      const roleTabAccess = { ...DEFAULT_PREFERENCES.roleTabAccess, ...(stored.roleTabAccess || {}) };
      if (stored.operatorStatsDefaultApplied !== true) roleTabAccess.staff = [...new Set([...(roleTabAccess.staff || []), "stats"] )];
      for (const role of stored.additionalRoles || []) roleTabAccess[role] ||= [];
      const hasCurrentConsent = stored.consent?.foodTasteTesting && stored.consent?.aiModelTraining;
      const consent = hasCurrentConsent ? { ...DEFAULT_PREFERENCES.consent, ...stored.consent } : DEFAULT_PREFERENCES.consent;
      for (const field of Object.values(consent)) field.helper = String(field.helper || "").replace(/retained(?: for)? up to five years[^.]*/i, "retained {{IMAGE_RETENTION}}");
      const oldPage = stored.consentPage || {};
      const migratedBody = oldPage.body || [oldPage.introduction, ...Object.values(oldPage.sections || {}).flatMap(section => [section.heading, section.body])].filter(Boolean).join("\n\n");
      const savedConsentBody = migratedBody || DEFAULT_PREFERENCES.consentPage.body;
      const consentPage = { body: (/^(?:#{1,6}\s*)?1\. Purpose of Data Collection and Processing/m.test(savedConsentBody) ? savedConsentBody : DEFAULT_PREFERENCES.consentPage.body).replace(/^#{1,6}\s+/gm, "") };
      const frameRetentionYears = Math.min(20, Math.max(1, Number(stored.frameRetentionYears) || 5));
      return { ...DEFAULT_PREFERENCES, ...stored, consent, consentPage, frameRetentionYears, retainFramesManually: Boolean(stored.retainFramesManually), roleTabAccess, backup: { ...DEFAULT_PREFERENCES.backup, ...(stored.backup || {}) } };
    }
    catch { return DEFAULT_PREFERENCES; }
  }
  async function hasRoleTabAccess(role, tab) {
    if (role === "admin") return true;
    if (tab === "users") return false; // user management is administrator-only
    const preferences = await readPreferences();
    return Boolean(preferences.roleTabAccess?.[role]?.includes(tab));
  }
  function requireTabAccess(tab) {
    return async (req, res, next) => {
      try {
        if (await hasRoleTabAccess(req.auth?.role, tab)) return next();
        return res.status(403).json({ ok: false, error: "Your role does not have access to this tab." });
      } catch (err) {
        console.error("Role tab authorization failed:", err);
        return res.status(500).json({ ok: false, error: "Could not check role access." });
      }
    };
  }
  // Local backups live on the uploads volume (the familis-uploads PVC in Kubernetes) so they survive
  // pod restarts. Only the uploads subfolders mounted explicitly above are web-served, so this
  // folder is not reachable over HTTP (backups contain password hashes).
  const localBackupDirectory = path.join(uploadsRoot, "backups");
  let backupJobRunning = false;
  async function createScheduledBackup() {
    if (backupJobRunning) return;
    backupJobRunning = true;
    try {
      const preferences = await readPreferences();
      const now = new Date();
      const [hour, minute] = String(preferences.backup.time || "02:00").split(":").map(Number);
      if (now.getHours() < hour || (now.getHours() === hour && now.getMinutes() < minute)) return;
      const day = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
      if (preferences.backup.frequency === "weekly" && now.getDay() !== 1) return;
      if (preferences.backup.frequency === "monthly" && now.getDate() !== 1) return;
      const weekDate = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
      weekDate.setUTCDate(weekDate.getUTCDate() + 4 - (weekDate.getUTCDay() || 7));
      const isoYearStart = new Date(Date.UTC(weekDate.getUTCFullYear(), 0, 1));
      const isoWeek = Math.ceil((((weekDate.getTime() - isoYearStart.getTime()) / 86_400_000) + 1) / 7);
      const periodKey = preferences.backup.frequency === "monthly" ? day.slice(0, 7) : preferences.backup.frequency === "weekly" ? `${weekDate.getUTCFullYear()}-W${String(isoWeek).padStart(2, "0")}` : day;
      const [[lastRun]] = await pool.query("SELECT setting_value FROM app_settings WHERE setting_key='backup_last_run'");
      // setting_value is a JSON column: mysql2 usually returns it decoded ("2026-W43" as a plain
      // string, which JSON.parse rejects), but tolerate raw JSON text too.
      let lastKey = lastRun?.setting_value ?? null;
      if (typeof lastKey === "string") {
        try { const parsed = JSON.parse(lastKey); if (typeof parsed === "string") lastKey = parsed; } catch { /* already decoded */ }
      }
      if (lastKey === periodKey) return;

      await fs.promises.mkdir(localBackupDirectory, { recursive: true });
      const stamp = now.toISOString().replace(/[:.]/g, "-");
      const archivePath = path.join(localBackupDirectory, `familis-${stamp}.json.gz`);
      const temporaryPath = `${archivePath}.partial`;
      console.log(`Starting scheduled backup for ${periodKey} (streaming).`);
      try {
        await writeBackupArchive({ pool, uploadsRoot, excludedDirectory: localBackupDirectory,
          outputPath: temporaryPath, createdAt: now.toISOString() });
        if (preferences.backup.destination === "cloud") {
          const { size } = await fs.promises.stat(temporaryPath);
          const body = fs.createReadStream(temporaryPath);
          try {
            const response = await fetch(preferences.backup.cloudUrl, { method: "PUT",
              headers: { "Content-Type": "application/gzip", "Content-Length": String(size) },
              body, duplex: "half", signal: AbortSignal.timeout(300_000) });
            await response.body?.cancel();
            if (!response.ok) throw new Error(`Cloud upload returned HTTP ${response.status}.`);
          } finally { body.destroy(); }
        } else {
          await fs.promises.rename(temporaryPath, archivePath);
        }
      } finally { await fs.promises.rm(temporaryPath, { force: true }); }
      await pool.query("INSERT INTO app_settings (setting_key, setting_value) VALUES ('backup_last_run', ?) ON DUPLICATE KEY UPDATE setting_value=VALUES(setting_value)", [JSON.stringify(periodKey)]);
      console.log(`Scheduled ${preferences.backup.destination} backup completed for ${periodKey}.`);
    } catch (error) { console.error("Scheduled backup failed:", error?.message || error); }
    finally { backupJobRunning = false; }
  }
  setInterval(() => void createScheduledBackup(), 60 * 1000).unref();
  app.get("/api/preferences", requireAuth, async (_req, res) => {
    try { const preferences = await readPreferences(); const consentVersion = makeConsentVersion(preferences); return res.json({ ok: true, preferences, consentVersion }); }
    catch (err) { console.error("Read preferences failed:", err); return res.status(500).json({ok:false,error:"Could not load preferences."}); }
  });
  app.put("/api/preferences", requireAuth, requireTabAccess("preferences"), async (req, res) => {
    const p = req.body?.preferences;
    const consentEntries = p?.consent && typeof p.consent === "object" ? Object.entries(p.consent) : [];
    const pageBody = p?.consentPage?.body;
    if (!p || consentEntries.length === 0 || consentEntries.some(([key, field]) => !/^[a-zA-Z0-9_-]{1,64}$/.test(key) || typeof field?.label !== "string" || !field.label.trim() || field.label.length > 1000 || typeof field.helper !== "string" || field.helper.length > 3000 || (field.required !== undefined && typeof field.required !== "boolean")) || typeof pageBody !== "string" || !pageBody.trim() || pageBody.length > 12000 || !Number.isInteger(Number(p.frameRetentionYears)) || Number(p.frameRetentionYears) < 1 || Number(p.frameRetentionYears) > 20 || typeof p.retainFramesManually !== "boolean" || !Array.isArray(p.additionalRoles) || !["daily","weekly","monthly"].includes(p.backup?.frequency) || !["local","cloud"].includes(p.backup?.destination) || (p.backup?.destination === "cloud" && !String(p.backup?.cloudUrl || "").startsWith("https://"))) return res.status(400).json({ok:false,error:"Complete the consent text and check the image retention, role, and backup settings. Cloud backups require an HTTPS upload endpoint."});
    try {
      const additionalRoles = [...new Set(p.additionalRoles.map(v=>String(v).trim().toLowerCase()).filter(v=>/^[a-z][a-z0-9_-]{1,24}$/.test(v) && !BASE_USER_ROLES.includes(v)))];
      const grantableTabs = new Set(["food", "participants", "stats", "monitor", "preferences"]);
      const accessInput = p.roleTabAccess && typeof p.roleTabAccess === "object" ? p.roleTabAccess : {};
      const roleTabAccess = {
        staff: (Array.isArray(accessInput.staff) ? accessInput.staff : DEFAULT_PREFERENCES.roleTabAccess.staff).filter(tab=>grantableTabs.has(tab)),
        tester: (Array.isArray(accessInput.tester) ? accessInput.tester : DEFAULT_PREFERENCES.roleTabAccess.tester).filter(tab=>grantableTabs.has(tab)),
      };
      for (const role of additionalRoles) roleTabAccess[role] = (Array.isArray(accessInput[role]) ? accessInput[role] : []).filter(tab=>grantableTabs.has(tab));
      const saved = { ...DEFAULT_PREFERENCES, ...p, operatorStatsDefaultApplied: true, consent: Object.fromEntries(consentEntries.map(([key, field]) => [key, { ...field, required: field.required !== false }])), consentPage: { body: pageBody }, roleTabAccess, frameRetentionYears: Number(p.frameRetentionYears), retainFramesManually: p.retainFramesManually, additionalRoles, backup: { ...DEFAULT_PREFERENCES.backup, ...p.backup } };
      await pool.query("INSERT INTO app_settings (setting_key, setting_value) VALUES ('preferences', ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)",[JSON.stringify(saved)]);
      const consentVersion = makeConsentVersion(saved);
      return res.json({ok:true,preferences:saved,consentVersion});
    } catch (err) { console.error("Save preferences failed:", err); return res.status(500).json({ok:false,error:"Could not save preferences."}); }
  });

  const parseManualDeleteRange = body => {
    const foodId = body?.foodId === "all" ? null : Number(body?.foodId);
    const startDate = String(body?.startDate || "");
    const endDate = String(body?.endDate || "");
    const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
    if ((foodId !== null && (!Number.isInteger(foodId) || foodId < 1)) || !validDate(startDate) || !validDate(endDate) || startDate > endDate) return null;
    return { foodId, startDate, endDate };
  };

  app.get("/api/preferences/manual-delete/foods", requireAuth, requireTabAccess("preferences"), async (_req, res) => {
    try {
      const [foods] = await pool.query("SELECT food_id, name FROM food_products ORDER BY name ASC");
      return res.json({ ok: true, foods: foods.map(food => ({ id: Number(food.food_id), name: String(food.name) })) });
    } catch (err) {
      console.error("Load manual frame deletion foods failed:", err);
      return res.status(500).json({ ok: false, error: "Could not load food products." });
    }
  });

  app.post("/api/preferences/manual-delete/preview", requireAuth, requireTabAccess("preferences"), async (req, res) => {
    const range = parseManualDeleteRange(req.body);
    if (!range) return res.status(400).json({ ok: false, error: "Choose a food and a valid start and end date." });
    try {
      const [[counts]] = await pool.query(
        `SELECT COUNT(DISTINCT s.session_id) AS session_count,
                COUNT(DISTINCT fl.frame_log_id) AS image_count
         FROM sessions s
         LEFT JOIN frame_logs fl ON fl.session_id = s.session_id AND fl.frame_image_url IS NOT NULL
         WHERE (? IS NULL OR s.food_id = ?) AND DATE(s.start_time) BETWEEN ? AND ?`,
        [range.foodId, range.foodId, range.startDate, range.endDate],
      );
      const [[food]] = range.foodId === null
        ? [[{ name: "All foods" }]]
        : await pool.query("SELECT name FROM food_products WHERE food_id = ?", [range.foodId]);
      if (!food) return res.status(404).json({ ok: false, error: "Food product not found." });
      return res.json({ ok: true, foodName: String(food.name), sessionCount: Number(counts.session_count || 0), imageCount: Number(counts.image_count || 0) });
    } catch (err) {
      console.error("Preview manual frame deletion failed:", err);
      return res.status(500).json({ ok: false, error: "Could not preview matching frame images." });
    }
  });

  app.post("/api/preferences/manual-delete/confirm", requireAuth, requireTabAccess("preferences"), async (req, res) => {
    const range = parseManualDeleteRange(req.body);
    const expectedImageCount = Number.parseInt(req.body?.expectedImageCount, 10);
    if (!range || !Number.isInteger(expectedImageCount) || expectedImageCount < 0) return res.status(400).json({ ok: false, error: "Choose a food, valid dates, and preview the matching images before deleting." });
    let connection;
    let movedFiles = [];
    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();
      const [frames] = await connection.query(
        `SELECT fl.frame_log_id, fl.frame_image_url, fl.image_expires_at,
                s.session_id, s.food_id, fp.name AS food_name
         FROM frame_logs fl
         INNER JOIN sessions s ON s.session_id = fl.session_id
         INNER JOIN food_products fp ON fp.food_id = s.food_id
         WHERE (? IS NULL OR s.food_id = ?) AND DATE(s.start_time) BETWEEN ? AND ?
           AND fl.frame_image_url IS NOT NULL
         FOR UPDATE`,
        [range.foodId, range.foodId, range.startDate, range.endDate],
      );
      const ids = frames.map(frame => Number(frame.frame_log_id));
      if (ids.length !== expectedImageCount) {
        await connection.rollback();
        return res.status(409).json({ ok: false, error: "The matching image count changed since preview. Preview again before deleting." });
      }
      let unavailableCount = 0;
      for (const frame of frames) {
        const originalUrl = String(frame.frame_image_url);
        const sourcePath = localUploadPath(originalUrl);
        if (!sourcePath) throw new Error("A selected frame image has an invalid storage path.");
        const extension = path.extname(sourcePath).toLowerCase();
        const recycleName = `${Number(frame.frame_log_id)}-${crypto.randomUUID()}${extension}`;
        const recyclePath = recycledFramePath(recycleName);
        if (!recyclePath) throw new Error("Could not create a safe recycle-bin path.");
        try {
          await fs.promises.rename(sourcePath, recyclePath);
          movedFiles.push({ sourcePath, recyclePath });
          await connection.query(
            `INSERT INTO deleted_frame_images
              (session_id, frame_log_id, food_id, food_name, original_frame_image_url, recycle_file_name, original_image_expires_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [Number(frame.session_id), Number(frame.frame_log_id), Number(frame.food_id), String(frame.food_name), originalUrl, recycleName, frame.image_expires_at],
          );
        } catch (error) {
          if (error?.code === "ENOENT") unavailableCount += 1;
          else throw error;
        }
      }
      for (let offset = 0; offset < ids.length; offset += 500) {
        await connection.query(
          "UPDATE frame_logs SET frame_image_url = NULL, image_expires_at = NULL WHERE frame_log_id IN (?)",
          [ids.slice(offset, offset + 500)],
        );
      }
      await connection.commit();
      return res.json({ ok: true, recycledImageCount: movedFiles.length, unavailableImageCount: unavailableCount });
    } catch (err) {
      if (connection) await connection.rollback();
      for (const moved of movedFiles.reverse()) {
        try { await fs.promises.rename(moved.recyclePath, moved.sourcePath); } catch (restoreError) { console.error("Could not roll back recycled frame file:", restoreError?.message || restoreError); }
      }
      console.error("Manual frame image deletion failed:", err);
      return res.status(500).json({ ok: false, error: "Could not delete the selected frame images." });
    } finally {
      connection?.release();
    }
  });

  app.get("/api/preferences/manual-delete/recycle-bin", requireAuth, requireTabAccess("preferences"), async (_req, res) => {
    try {
      const [rows] = await pool.query(
        `SELECT d.recycled_image_id, d.session_id, d.frame_log_id, d.food_id, d.food_name,
                d.deleted_at, fl.timestamp AS captured_at,
                DATE_ADD(d.deleted_at, INTERVAL 30 DAY) AS purge_at,
                TIMESTAMPDIFF(DAY, NOW(), DATE_ADD(d.deleted_at, INTERVAL 30 DAY)) AS days_left,
                (fl.frame_log_id IS NOT NULL) AS can_restore
         FROM deleted_frame_images d
         LEFT JOIN frame_logs fl ON fl.frame_log_id = d.frame_log_id
         WHERE d.deleted_at > DATE_SUB(NOW(), INTERVAL 30 DAY)
         ORDER BY d.deleted_at DESC, d.recycled_image_id DESC`,
      );
      return res.json({ ok: true, images: rows.map(row => ({
        id: Number(row.recycled_image_id),
        sessionId: Number(row.session_id),
        frameLogId: Number(row.frame_log_id),
        foodId: Number(row.food_id),
        foodName: String(row.food_name),
        capturedAt: toIsoOrNull(row.captured_at),
        deletedAt: toIsoOrNull(row.deleted_at),
        purgeAt: toIsoOrNull(row.purge_at),
        daysLeft: Math.max(0, Number(row.days_left || 0)),
        canRestore: Boolean(row.can_restore),
      })) });
    } catch (err) {
      console.error("Load frame recycle bin failed:", err);
      return res.status(500).json({ ok: false, error: "Could not load the recycle bin." });
    }
  });

  app.get("/api/preferences/manual-delete/recycle-bin/:imageId/preview", requireAuth, requireTabAccess("preferences"), async (req, res) => {
    const imageId = Number(req.params.imageId);
    if (!Number.isInteger(imageId) || imageId < 1) return res.status(400).json({ ok: false, error: "Invalid recycle-bin image." });
    try {
      const [[item]] = await pool.query(
        "SELECT recycle_file_name FROM deleted_frame_images WHERE recycled_image_id = ? AND deleted_at > DATE_SUB(NOW(), INTERVAL 30 DAY)",
        [imageId],
      );
      const filePath = item && recycledFramePath(String(item.recycle_file_name));
      if (!filePath) return res.status(404).json({ ok: false, error: "Image preview is no longer available." });
      res.set("Cache-Control", "private, no-store");
      return res.sendFile(filePath, error => {
        if (error && !res.headersSent) res.status(error.statusCode === 404 ? 404 : 500).json({ ok: false, error: "Image preview is unavailable." });
      });
    } catch (error) {
      console.error("Preview recycled frame image failed:", error);
      return res.status(500).json({ ok: false, error: "Could not load the image preview." });
    }
  });

  app.post("/api/preferences/manual-delete/recycle-bin/:imageId/restore", requireAuth, requireTabAccess("preferences"), async (req, res) => {
    const imageId = Number.parseInt(req.params.imageId, 10);
    if (!Number.isInteger(imageId) || imageId < 1) return res.status(400).json({ ok: false, error: "Invalid recycle-bin image." });
    let connection;
    let movedFile = null;
    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();
      const [[item]] = await connection.query(
        `SELECT d.*, fl.frame_log_id AS live_frame_log_id
         FROM deleted_frame_images d
         LEFT JOIN frame_logs fl ON fl.frame_log_id = d.frame_log_id
         WHERE d.recycled_image_id = ? FOR UPDATE`,
        [imageId],
      );
      if (!item) { await connection.rollback(); return res.status(404).json({ ok: false, error: "Recycle-bin image not found." }); }
      if (!item.live_frame_log_id) { await connection.rollback(); return res.status(409).json({ ok: false, error: "The original session no longer exists, so this image cannot be restored." }); }
      const [[expiry]] = await connection.query("SELECT deleted_at <= DATE_SUB(NOW(), INTERVAL 30 DAY) AS expired FROM deleted_frame_images WHERE recycled_image_id = ?", [imageId]);
      if (Boolean(expiry?.expired)) { await connection.rollback(); return res.status(410).json({ ok: false, error: "This image's 30-day recycle period has ended." }); }
      const sourcePath = recycledFramePath(String(item.recycle_file_name));
      const destinationPath = localUploadPath(String(item.original_frame_image_url));
      if (!sourcePath || !destinationPath) throw new Error("Invalid image storage path.");
      await mkdir(path.dirname(destinationPath), { recursive: true });
      await fs.promises.rename(sourcePath, destinationPath);
      movedFile = { sourcePath, destinationPath };
      await connection.query(
        "UPDATE frame_logs SET frame_image_url = ?, image_expires_at = ? WHERE frame_log_id = ?",
        [String(item.original_frame_image_url), item.original_image_expires_at, Number(item.frame_log_id)],
      );
      await connection.query("DELETE FROM deleted_frame_images WHERE recycled_image_id = ?", [imageId]);
      await connection.commit();
      return res.json({ ok: true });
    } catch (err) {
      if (connection) await connection.rollback();
      if (movedFile) {
        try { await fs.promises.rename(movedFile.destinationPath, movedFile.sourcePath); } catch (restoreError) { console.error("Could not return failed restore to recycle bin:", restoreError?.message || restoreError); }
      }
      console.error("Restore frame image failed:", err);
      return res.status(500).json({ ok: false, error: "Could not restore this image." });
    } finally {
      connection?.release();
    }
  });

  app.delete("/api/preferences/manual-delete/recycle-bin/:imageId", requireAuth, requireTabAccess("preferences"), async (req, res) => {
    const imageId = Number.parseInt(req.params.imageId, 10);
    if (!Number.isInteger(imageId) || imageId < 1) return res.status(400).json({ ok: false, error: "Invalid recycle-bin image." });
    let connection;
    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();
      const [[item]] = await connection.query("SELECT recycle_file_name FROM deleted_frame_images WHERE recycled_image_id = ? FOR UPDATE", [imageId]);
      if (!item) { await connection.rollback(); return res.status(404).json({ ok: false, error: "Recycle-bin image not found." }); }
      const filePath = recycledFramePath(String(item.recycle_file_name));
      if (!filePath) throw new Error("Invalid recycle-bin storage path.");
      try { await fs.promises.unlink(filePath); } catch (error) { if (error?.code !== "ENOENT") throw error; }
      await connection.query("DELETE FROM deleted_frame_images WHERE recycled_image_id = ?", [imageId]);
      await connection.commit();
      return res.json({ ok: true });
    } catch (err) {
      if (connection) await connection.rollback();
      console.error("Permanently delete recycled frame image failed:", err);
      return res.status(500).json({ ok: false, error: "Could not permanently delete this image." });
    } finally {
      connection?.release();
    }
  });

  // Account Management: create an account. The email is the identifier; the internal username is
  // derived from it. Taster accounts also get their profile (age, gender, dietary information).
  app.post("/api/users", requireAuth, requireAdmin, async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const username = usernameFromEmail(email);
    const password = String(req.body?.password || "");
    const role = String(req.body?.role || "tester");
    const allowedRoles = [...BASE_USER_ROLES, ...(await readPreferences()).additionalRoles];
    if (!email || password.length < 6 || !allowedRoles.includes(role)) {
      return res.status(400).json({ ok: false, error: "Email, password (6+ characters), and a valid role are required." });
    }
    if (!isValidEmail(email)) return res.status(400).json({ ok: false, error: "Please enter a valid email address." });
    const parsed = parseProfileInput(req.body);
    if (!parsed.ok) return res.status(400).json({ ok: false, error: parsed.error });
    const contactNumber = String(req.body?.contactNumber ?? "").trim() || null;
    const gcashNumber = String(req.body?.gcashNumber ?? "").trim() || null;
    if (role === "tester" && !contactNumber) return res.status(400).json({ ok: false, error: "Phone number is required for taster accounts." });
    let connection;
    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();
      const [result] = await connection.query(
        "INSERT INTO users (username, email, contact_number, gcash_number, password_hash, role, is_active) VALUES (?, ?, ?, ?, ?, ?, 1)",
        [username, email, contactNumber, gcashNumber, await bcrypt.hash(password, 10), role],
      );
      if (role === "tester") {
        await syncTasterProfile(connection, { email, name: username, profile: parsed.profile, contactNumber, gcashNumber });
      }
      await connection.commit();
      return res.status(201).json({ ok: true, user: { id: Number(result.insertId), username, email, contactNumber, gcashNumber, role, isActive: true, ...(role === "tester" ? parsed.profile : {}) } });
    } catch (err) {
      if (connection) await connection.rollback().catch(() => {});
      if (err?.code === "ER_DUP_ENTRY") return res.status(409).json({ ok: false, error: "An account with that email already exists." });
      console.error("POST /api/users error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    } finally {
      connection?.release();
    }
  });

  app.patch("/api/users/:userId", requireAuth, requireAdmin, async (req, res) => {
    const userId = Number.parseInt(req.params.userId, 10);
    if (!Number.isFinite(userId)) return res.status(400).json({ ok: false, error: "Invalid user id." });
    const fields = [];
    const values = [];
    const nextEmail = req.body?.email != null ? normalizeEmail(req.body.email) : null;
    if (nextEmail !== null && !isValidEmail(nextEmail)) return res.status(400).json({ ok: false, error: "Please enter a valid email address." });
    const parsedProfile = parseProfileInput(req.body);
    if (!parsedProfile.ok) return res.status(400).json({ ok: false, error: parsedProfile.error });
    const profileChanged = Object.keys(parsedProfile.profile).length > 0;
    const contactNumber = req.body?.contactNumber !== undefined ? String(req.body.contactNumber || "").trim() || null : undefined;
    const gcashNumber = req.body?.gcashNumber !== undefined ? String(req.body.gcashNumber || "").trim() || null : undefined;
    if (contactNumber !== undefined) { fields.push("contact_number = ?"); values.push(contactNumber); }
    if (gcashNumber !== undefined) { fields.push("gcash_number = ?"); values.push(gcashNumber); }
    if (req.body?.password != null) { fields.push("password_hash = ?"); values.push(await bcrypt.hash(String(req.body.password), 10)); }
    if (req.body?.role != null && [...BASE_USER_ROLES, ...(await readPreferences()).additionalRoles].includes(req.body.role)) { fields.push("role = ?"); values.push(req.body.role); }
    if (req.body?.isActive != null) { fields.push("is_active = ?"); values.push(req.body.isActive ? 1 : 0); }
    if (!fields.length && nextEmail === null && !profileChanged) return res.status(400).json({ ok: false, error: "No valid changes supplied." });
    const passwordIdx = fields.indexOf("password_hash = ?");
    const roleIdx = fields.indexOf("role = ?");
    const activeIdx = fields.indexOf("is_active = ?");
    if (passwordIdx >= 0 && String(req.body.password).length < 6) {
      return res.status(400).json({ ok: false, error: "Password must be at least 6 characters." });
    }
    try {
      const [[target]] = await pool.query("SELECT role, is_active, email, username FROM users WHERE user_id = ?", [userId]);
      if (!target) return res.status(404).json({ ok: false, error: "User not found." });
      // The email is the identifier; the internal username follows it, but only when the email changes.
      const emailChanged = nextEmail !== null && nextEmail !== normalizeEmail(target.email);
      if (emailChanged) {
        fields.push("email = ?", "username = ?");
        values.push(nextEmail, usernameFromEmail(nextEmail));
      }
      const isSelf = userId === Number(req.auth.id);
      const targetActive = Boolean(target.is_active);
      const newRole = roleIdx >= 0 ? values[roleIdx] : target.role;
      const newActive = activeIdx >= 0 ? Number(values[activeIdx]) === 1 : targetActive;
      if (isSelf && (newRole !== target.role || newActive !== targetActive)) {
        return res.status(400).json({ ok: false, error: "You cannot change your own role or active status." });
      }
      if (target.role === "admin" && targetActive && (newRole !== "admin" || !newActive)) {
        const [admins] = await pool.query("SELECT user_id FROM users WHERE role = 'admin' AND is_active = 1");
        if (wouldLeaveNoAdmin(admins.map((r) => Number(r.user_id)), userId)) {
          return res.status(409).json({ ok: false, error: "At least one active administrator must remain." });
        }
      }
      const revoke = !isSelf && (passwordIdx >= 0 || newRole !== target.role || !newActive);
      if (revoke) fields.push("access_revoked_at = NOW()");
      if (fields.length) {
        const [result] = await pool.query(`UPDATE users SET ${fields.join(", ")} WHERE user_id = ?`, [...values, userId]);
        if (!result.affectedRows) return res.status(404).json({ ok: false, error: "User not found." });
      }
      const finalEmail = emailChanged ? nextEmail : normalizeEmail(target.email);
      if (newRole === "tester") {
        // Taster accounts keep one profile, linked by email, with age, gender and dietary information.
        await syncTasterProfile(pool, {
          email: finalEmail,
          previousEmail: emailChanged ? target.email : null,
          name: emailChanged ? usernameFromEmail(nextEmail) : null,
          previousName: target.username,
          profile: parsedProfile.profile,
          contactNumber,
          gcashNumber,
        });
      } else if (emailChanged) {
        // Keep any existing profile (for example from an earlier taster role) linked to the account.
        await pool.query("UPDATE participants SET email = ? WHERE email IS NOT NULL AND LOWER(email) = LOWER(?)", [nextEmail, target.email]);
      }
      invalidateAccessCache(userId);
      const notified = revoke ? disconnectUserSockets(userId, "revoked") > 0 : false;
      return res.json({ ok: true, revoked: revoke, notified });
    } catch (err) {
      if (err?.code === "ER_DUP_ENTRY") return res.status(409).json({ ok: false, error: "That email is already in use." });
      console.error("PATCH /api/users error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    }
  });

  // Admin-only: set a temporary password and sign the account out everywhere.
  app.post("/api/users/:userId/reset-access", requireAuth, requireAdmin, async (req, res) => {
    const userId = Number.parseInt(req.params.userId, 10);
    if (!Number.isFinite(userId)) return res.status(400).json({ ok: false, error: "Invalid user id." });
    const password = String(req.body?.password || "");
    if (password.length < 6) return res.status(400).json({ ok: false, error: "Password must be at least 6 characters." });
    try {
      const isSelf = userId === Number(req.auth.id);
      const hash = await bcrypt.hash(password, 10);
      // Resetting your own access only changes the password; revoking would sign you out mid-action.
      const [result] = await pool.query(
        `UPDATE users SET password_hash = ?${isSelf ? "" : ", access_revoked_at = NOW()"} WHERE user_id = ?`,
        [hash, userId],
      );
      if (!result.affectedRows) return res.status(404).json({ ok: false, error: "User not found." });
      invalidateAccessCache(userId);
      const notified = isSelf ? false : disconnectUserSockets(userId, "revoked") > 0;
      return res.json({ ok: true, revoked: !isSelf, notified });
    } catch (err) {
      console.error("POST /api/users/:userId/reset-access error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    }
  });

  // Admin-only hard delete. Removes the account, its sessions/frames, and its participant row.
  app.delete("/api/users/:userId", requireAuth, requireAdmin, async (req, res) => {
    const userId = Number.parseInt(req.params.userId, 10);
    if (!Number.isFinite(userId)) return res.status(400).json({ ok: false, error: "Invalid user id." });
    if (userId === Number(req.auth.id)) {
      return res.status(400).json({ ok: false, error: "You cannot delete your own account." });
    }
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [[target]] = await connection.query("SELECT user_id, email, role, is_active FROM users WHERE user_id = ? FOR UPDATE", [userId]);
      if (!target) {
        await connection.rollback();
        return res.status(404).json({ ok: false, error: "User not found." });
      }
      if (target.role === "admin" && target.is_active) {
        const [admins] = await connection.query("SELECT user_id FROM users WHERE role = 'admin' AND is_active = 1 FOR UPDATE");
        if (wouldLeaveNoAdmin(admins.map((r) => Number(r.user_id)), userId)) {
          await connection.rollback();
          return res.status(409).json({ ok: false, error: "At least one active administrator must remain." });
        }
      }
      const [sessions] = await connection.query("SELECT session_id FROM sessions WHERE user_id = ?", [userId]);
      const sessionIds = sessions.map((s) => Number(s.session_id));
      let frameUrls = [];
      if (sessionIds.length) {
        const [frames] = await connection.query("SELECT frame_image_url FROM frame_logs WHERE session_id IN (?)", [sessionIds]);
        frameUrls = frames.map((f) => f.frame_image_url);
        await connection.query("DELETE FROM emotion_results WHERE session_id IN (?)", [sessionIds.map(String)]);
      }
      let photoUrl = null;
      if (target.email) {
        const [[participant]] = await connection.query("SELECT participant_id, photo_url FROM participants WHERE LOWER(email) = LOWER(?) FOR UPDATE", [target.email]);
        if (participant) {
          photoUrl = participant.photo_url;
          await connection.query("DELETE FROM participants WHERE participant_id = ?", [participant.participant_id]);
        }
      }
      // Keep rooms this admin created alive by handing them to the acting admin.
      await connection.query("UPDATE testing_rooms SET created_by = ? WHERE created_by = ?", [Number(req.auth.id), userId]);
      await connection.query("DELETE FROM users WHERE user_id = ?", [userId]);
      await connection.commit();
      invalidateAccessCache(userId);
      for (const sessionId of sessionIds) sessionLastFrameActivity.delete(sessionId);
      clearTesterReconnectTimer(userId);
      const notified = disconnectUserSockets(userId, "deleted") > 0;
      await removeUploadedFiles([...frameUrls, photoUrl].filter(Boolean));
      return res.json({ ok: true, deletedUserId: userId, deletedSessions: sessionIds.length, notified });
    } catch (err) {
      try { await connection.rollback(); } catch { /* keep original error */ }
      console.error("DELETE /api/users/:userId error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    } finally {
      connection.release();
    }
  });

  // Facilitator kiosk/camera switches for a tester account. Enforcement lives on the
  // server (sessions/start, frames, room validation, socket join), not just in the UI.
  app.patch("/api/users/:userId/kiosk-controls", requireAuth, requireTabAccess("monitor"), async (req, res) => {
    const userId = Number.parseInt(req.params.userId, 10);
    if (!Number.isFinite(userId)) return res.status(400).json({ ok: false, error: "Invalid user id." });
    const { kioskEnabled, cameraEnabled } = req.body ?? {};
    if ((kioskEnabled !== undefined && typeof kioskEnabled !== "boolean") || (cameraEnabled !== undefined && typeof cameraEnabled !== "boolean")
      || (kioskEnabled === undefined && cameraEnabled === undefined)) {
      return res.status(400).json({ ok: false, error: "Provide kioskEnabled and/or cameraEnabled as booleans." });
    }
    try {
      const target = await getAccessRow(userId);
      if (!target) return res.status(404).json({ ok: false, error: "User not found." });
      if (target.role !== "tester") return res.status(400).json({ ok: false, error: "Kiosk controls apply to tester accounts only." });
      const nextKiosk = kioskEnabled ?? Boolean(target.kiosk_enabled);
      const nextCamera = cameraEnabled ?? Boolean(target.camera_enabled);
      if (kioskEnabled !== undefined) {
        if (target.kiosk_number == null) return res.status(409).json({ ok: false, error: "Assign a kiosk first." });
        await mutateKiosk(pool, { number: Number(target.kiosk_number), enabled: nextKiosk });
      }
      await pool.query("UPDATE users SET camera_enabled = ? WHERE user_id = ?", [nextCamera ? 1 : 0, userId]);
      invalidateAccessCache(userId);
      // Disabling access pauses capture; preserve the active session and its ratings.
      const sockets = testerSockets(userId);
      for (const s of sockets) s.emit("kiosk-controls-changed", { kioskEnabled: nextKiosk, cameraEnabled: nextCamera });
      io.to(ADMIN_PRESENCE_ROOM).emit("kiosk-controls-updated", { testerId: userId, kioskEnabled: nextKiosk, cameraEnabled: nextCamera });
      return res.json({
        ok: true, kioskEnabled: nextKiosk, cameraEnabled: nextCamera,
        endedSessions: 0, notified: sockets.length > 0,
      });
    } catch (err) {
      console.error("PATCH /api/users/:userId/kiosk-controls error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    }
  });

  // Facilitators can end a taster's live recording session (stored as incomplete).
  app.post("/api/users/:userId/end-session", requireAuth, requireTabAccess("monitor"), async (req, res) => {
    const userId = Number.parseInt(req.params.userId, 10);
    if (!Number.isFinite(userId)) return res.status(400).json({ ok: false, error: "Invalid user id." });
    try {
      const [[target]] = await pool.query("SELECT role FROM users WHERE user_id = ?", [userId]);
      if (!target) return res.status(404).json({ ok: false, error: "User not found." });
      if (target.role !== "tester") return res.status(400).json({ ok: false, error: "Only tester sessions can be ended here." });
      const ended = await endLiveSessionsForUser(pool, userId, "ended-by-admin");
      return res.json({ ok: true, endedSessions: ended.sessionIds.length, notified: ended.notified });
    } catch (err) {
      console.error("POST /api/users/:userId/end-session error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    }
  });

  // Registration step 1: the email is the account identifier, so only it has to be unique.
  app.post("/api/signup/check", async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    if (!email) {
      return res.status(400).json({ ok: false, error: "Email is required." });
    }
    if (!isValidEmail(email)) {
      return res.status(400).json({ ok: false, error: "Please enter a valid email address." });
    }

    try {
      const [rows] = await pool.query("SELECT user_id FROM users WHERE LOWER(email) = ? LIMIT 1", [email]);

      if (rows.length > 0) {
        return res.status(409).json({
          ok: false,
          error: "An account with that email already exists.",
        });
      }

      return res.json({ ok: true });
    } catch (err) {
      console.error("Signup uniqueness check error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    }
  });

  async function upsertParticipantRecord(db, participantInput) {
    const name =
      typeof participantInput?.name === "string"
        ? participantInput.name.trim()
        : "";
    const email =
      typeof participantInput?.email === "string"
        ? participantInput.email.trim()
        : null;
    const kioskId = participantInput?.kioskId ?? null;
    const age = participantInput?.age ?? null;
    const gender = participantInput?.gender ?? null;
    const contactNumber = participantInput?.contactNumber ?? null;
    const gcashNumber = participantInput?.gcashNumber ?? null;

    if (!name) {
      throw new Error("name is required.");
    }

    const [[existing]] = await db.query(
      `
      SELECT participant_id, name, email, kiosk_id, age, gender, contact_number, gcash_number, photo_url, created_at
      FROM participants
      WHERE name = ?
      LIMIT 1
    `,
      [name],
    );

    if (existing) {
      await db.query(
        `
        UPDATE participants
        SET kiosk_id = COALESCE(?, kiosk_id),
            email = COALESCE(?, email),
            age = COALESCE(?, age),
            gender = COALESCE(?, gender),
            contact_number = COALESCE(?, contact_number),
            gcash_number = COALESCE(?, gcash_number)
        WHERE participant_id = ?
      `,
        [kioskId, email, age, gender, contactNumber, gcashNumber, Number(existing.participant_id)],
      );

      const [[updated]] = await db.query(
        `
        SELECT participant_id, name, email, kiosk_id, contact_number, gcash_number, age, gender, photo_url, created_at
        FROM participants
        WHERE participant_id = ?
        LIMIT 1
      `,
        [Number(existing.participant_id)],
      );

      return {
        ok: true,
        participant: {
          id: Number(updated.participant_id),
          name: updated.name == null ? null : String(updated.name),
          email: updated.email == null ? null : String(updated.email),
          kioskId: updated.kiosk_id == null ? null : Number(updated.kiosk_id),
          contactNumber:
            updated.contact_number == null ? null : String(updated.contact_number),
          gcashNumber:
            updated.gcash_number == null ? null : String(updated.gcash_number),
          age: updated.age == null ? null : Number(updated.age),
          gender: updated.gender == null ? null : String(updated.gender),
          photoUrl: updated.photo_url == null ? null : String(updated.photo_url),
          createdAt: toIsoOrNull(updated.created_at),
        },
        reused: true,
      };
    }

    const [result] = await db.query(
      `
      INSERT INTO participants (name, email, kiosk_id, contact_number, gcash_number, age, gender)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `,
      [name, email, kioskId, contactNumber, gcashNumber, age, gender],
    );

    const [[inserted]] = await db.query(
      `
      SELECT participant_id, name, email, kiosk_id, contact_number, gcash_number, age, gender, photo_url, created_at
      FROM participants
      WHERE participant_id = ?
      LIMIT 1
    `,
      [Number(result.insertId)],
    );

    return {
      ok: true,
      participant: {
        id: Number(result.insertId),
        name,
        email,
        kioskId: kioskId == null ? null : Number(kioskId),
        contactNumber,
        gcashNumber,
        age,
        gender,
        photoUrl: inserted.photo_url == null ? null : String(inserted.photo_url),
        createdAt: toIsoOrNull(inserted.created_at),
      },
      reused: false,
    };
  }

  // Registration: creates a taster account identified by email (no email confirmation in the demo;
  // placeholder addresses are fine). The internal username is derived from the email.
  app.post("/api/signup", async (req, res) => {
    const rawEmail = req.body?.email;
    const rawPassword = req.body?.password;
    const rawContactNumber = req.body?.contactNumber ?? req.body?.contact_number;
    const rawGcashNumber = req.body?.gcashNumber ?? req.body?.gcash_number;

    const email = normalizeEmail(rawEmail);
    const username = usernameFromEmail(email);
    const password =
      typeof rawPassword === "string" ? rawPassword : "";
    const parsedProfile = parseProfileInput({
      age: req.body?.age ?? null,
      gender: req.body?.gender ?? null,
      dietaryRestrictions: req.body?.dietaryRestrictions ?? null,
    });
    if (!parsedProfile.ok) {
      return res.status(400).json({ ok: false, error: parsedProfile.error });
    }
    const contactNumber =
      rawContactNumber == null || rawContactNumber === ""
        ? null
        : String(rawContactNumber).trim();
    if (!contactNumber) return res.status(400).json({ ok: false, error: "Phone number is required." });
    const gcashNumber =
      rawGcashNumber == null || rawGcashNumber === ""
        ? null
        : String(rawGcashNumber).trim();

    if (!email || !password) {
      return res.status(400).json({
        ok: false,
        error: "Email and password are required.",
      });
    }

    if (email.length > 255) {
      return res
        .status(400)
        .json({ ok: false, error: "Email must be 255 characters or less." });
    }

    if (password.length < 8) {
      return res.status(400).json({
        ok: false,
        error: "Password must be at least 8 characters long.",
      });
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({
        ok: false,
        error: "Please enter a valid email address.",
      });
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();

      const [existingRows] = await connection.query(
        "SELECT user_id FROM users WHERE LOWER(email) = ? LIMIT 1",
        [email],
      );

      if (existingRows.length > 0) {
        await connection.rollback();
        return res.status(409).json({
          ok: false,
          error: "An account with that email already exists.",
        });
      }

      const passwordHash = await bcrypt.hash(password, 10);
      const [result] = await connection.query(
        `
        INSERT INTO users (username, email, contact_number, gcash_number, password_hash, role)
        VALUES (?, ?, ?, ?, ?, 'tester')
      `,
        [username, email, contactNumber, gcashNumber, passwordHash],
      );

      const participantId = await syncTasterProfile(connection, {
        email,
        name: username,
        profile: parsedProfile.profile,
        contactNumber,
        gcashNumber,
      });
      const participantResult = { participant: { id: participantId, name: username, email, ...parsedProfile.profile } };

      const [rows] = await connection.query(
        `
        SELECT user_id, username, email, role
        FROM users
        WHERE user_id = ?
      `,
        [result.insertId],
      );

      const createdUser = rows[0];

      await connection.commit();

      const responseUser = {
        id: Number(createdUser.user_id),
        username: createdUser.username,
        email: createdUser.email,
        role: createdUser.role,
      };
      setAuthCookie(req, res, responseUser);
      return res.status(201).json({
        ok: true,
        user: responseUser,
        participant: participantResult.participant,
      });
    } catch (err) {
      try {
        await connection.rollback();
      } catch {
        // ignore rollback failures
      }

      if (err?.code === "ER_DUP_ENTRY") {
        return res.status(409).json({
          ok: false,
          error: "An account with that email already exists.",
        });
      }

      console.error("Signup error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    } finally {
      connection.release();
    }
  });

  // Consent copy is safe to read before authentication. Keeping this endpoint
  // separate prevents a transient login-cookie check from blanking the form.
  app.get("/api/consent-form", async (_req, res) => {
    try {
      const preferences = await readPreferences();
      const consentVersion = makeConsentVersion(preferences);
      return res.json({ ok: true, consent: preferences.consent, consentPage: preferences.consentPage, retention: { years: preferences.frameRetentionYears, manual: preferences.retainFramesManually }, consentVersion });
    } catch (err) {
      console.error("Read consent form failed:", err);
      return res.status(500).json({ ok: false, error: "Could not load the current consent form." });
    }
  });

  // Public on purpose: pipeline status only (no user data), used by the installation manual's
  // health check and by session recovery before sign-in.
  app.get("/api/emotion/health", async (_req, res) => {
    try {
      const r = await fetch(`${CENTRAL_SERVER_URL}/api/health`, { signal: AbortSignal.timeout(3000) });
      const j = await r.json().catch(() => null);
      const ok = r.ok && j?.status === "ok" && j?.kafka_ready === true;
      return res.status(ok ? 200 : 503).json({
        ok,
        processing: "kubernetes-fer-workers",
        emotion: {
          modelLoaded: ok,
          backend: "kubernetes-fer-workers",
        },
        central: j,
      });
    } catch (err) {
      console.warn("GET /api/emotion/health: central processing unavailable:", err?.message || err);
      return res.status(503).json({
        ok: false,
        processing: "kubernetes-fer-workers",
        emotion: {
          modelLoaded: false,
          backend: "kubernetes-fer-workers",
        },
        error: "Central API or Kafka is unavailable.",
      });
    }
  });

  app.use("/api", requireAuth);

  app.get("/api/auth/me", (req, res) => {
    return res.json({ ok: true, user: req.auth, access: req.access });
  });

  // The authenticated account is the sole source of the history owner.
  app.get("/api/tester/profile", async (req, res) => {
    try {
      const [[profile]] = await pool.query("SELECT username, email, contact_number AS contactNumber, kiosk_number AS kioskNumber FROM users WHERE user_id = ?", [req.auth.id]);
      const [history] = await pool.query(`SELECT s.session_id AS id, f.name AS foodName, s.kiosk_number_snapshot AS kioskNumber,
        s.admin_end_reason AS interruptionReason, tr.room_code AS sessionCode, s.start_time AS startedAt, s.end_time AS endedAt,
        CASE WHEN s.admin_end_reason IS NOT NULL THEN 'incomplete'
          WHEN sr.session_id IS NOT NULL THEN 'completed'
          WHEN s.status = 'active' THEN 'active' ELSE 'incomplete' END AS status,
        sr.final_overall_rating AS overall, s.food_id AS foodId, f.category AS foodCategory,
        f.image_url AS foodImageUrl, s.invalidated_at AS invalidatedAt,
        sr.color_rating AS color, sr.flavor_aroma_rating AS flavorAroma,
        sr.salt_sweet_rating AS saltSweet, sr.texture_rating AS texture, sr.remarks,
        (SELECT COUNT(*) FROM frame_logs fl WHERE fl.session_id = s.session_id) AS frameCount,
        EXISTS(SELECT 1 FROM session_consents sc WHERE sc.session_id = s.session_id) AS hasConsent
        FROM sessions s JOIN food_products f ON f.food_id = s.food_id
        LEFT JOIN testing_rooms tr ON tr.testing_room_id = s.testing_room_id
        LEFT JOIN survey_results sr ON sr.session_id = s.session_id
        WHERE s.user_id = ? ORDER BY s.session_id DESC`, [req.auth.id]);
      return res.json({ ok: true, profile, history: history.map(row => ({
        ...row, startTime: toIsoOrNull(row.startedAt), endTime: toIsoOrNull(row.endedAt),
        invalidatedAt: toIsoOrNull(row.invalidatedAt), frameCount: Number(row.frameCount || 0),
        hasConsent: Boolean(row.hasConsent), hasSurvey: row.overall != null,
        survey: row.overall == null ? null : {
          color: row.color, flavorAroma: row.flavorAroma, saltSweet: row.saltSweet,
          texture: row.texture, overall: Number(row.overall),
        },
      })) });
    } catch (error) {
      return res.status(500).json({ ok: false, error: "Could not load your profile and history." });
    }
  });

  app.post("/api/logout", async (req, res) => {
    const testerId = Number(req.auth?.id);
    if (req.auth?.role === "tester" && Number.isFinite(testerId)) {
      try { await releaseKioskUser(testerId, { unbind: true }); } catch (error) { return res.status(500).json({ ok: false, error: "Could not release your kiosk. Please retry logout." }); }
      const pendingPresenceRemoval = testerPresenceDisconnectTimers.get(testerId);
      if (pendingPresenceRemoval) clearTimeout(pendingPresenceRemoval);
      testerPresenceDisconnectTimers.delete(testerId);
      for (const [socketId, presence] of testerPresenceSockets) {
        if (presence.testerId === testerId) testerPresenceSockets.delete(socketId);
      }
      emitTesterPresenceSnapshot();
      io.to(ADMIN_PRESENCE_ROOM).emit("tester-logged-out", { testerId });
    }
    const forwardedProto = String(req.headers["x-forwarded-proto"] || "")
      .split(",")[0]
      .trim();
    res.clearCookie(AUTH_COOKIE_NAME, {
      httpOnly: true,
      secure: req.secure || forwardedProto === "https",
      sameSite: "lax",
      path: "/",
    });
    return res.json({ ok: true });
  });

  app.use("/api", async (req, res, next) => {
    const routePath = req.path;
    const permissionTab = routePath.startsWith("/participants")
      ? "participants"
      : routePath.startsWith("/kiosks") || routePath === "/emotion/health" ||
        (routePath.startsWith("/testing-rooms") && routePath !== "/testing-rooms/active" && routePath !== "/testing-rooms/validate")
        ? "monitor"
        : routePath.startsWith("/sessions") && (/^\/sessions\/\d+\/(details|latest-frame|status|invalidate|revalidate|export)$/.test(routePath) || (req.method === "DELETE" && /^\/sessions\/\d+(?:\/frames\/\d+)?$/.test(routePath)))
          ? "stats"
          : routePath.startsWith("/foods")
            ? routePath.includes("/analytics") || routePath.endsWith("/export") || /^\/foods\/\d+\/(sessions|incomplete-sessions)$/.test(routePath) ? "stats" : "food"
            : null;
    if (permissionTab && req.auth.role !== "admin") {
      try {
        const preferences = await readPreferences();
        const hasTab = preferences.roleTabAccess?.[req.auth.role]?.includes(permissionTab);
        const canReadFoodsForStats = routePath === "/foods" && req.method === "GET" && preferences.roleTabAccess?.[req.auth.role]?.includes("stats");
        const canManageFoodSessions = routePath.startsWith("/testing-rooms") && preferences.roleTabAccess?.[req.auth.role]?.includes("food");
        const canReadMonitorFrames = /^\/sessions\/\d+\/(latest-frame|status)$/.test(routePath) && req.method === "GET" && preferences.roleTabAccess?.[req.auth.role]?.includes("monitor");
        // View Taster Profile: opening a session from a taster's history and generating its report
        // only needs taster profile access, not the Statistics tab.
        const canReadTasterHistory = /^\/sessions\/\d+\/(details|export)$/.test(routePath) && req.method === "GET" && preferences.roleTabAccess?.[req.auth.role]?.includes("participants");
        if (!hasTab && !canReadFoodsForStats && !canManageFoodSessions && !canReadMonitorFrames && !canReadTasterHistory) {
          return res.status(403).json({ ok: false, error: "Your role does not have access to this tab." });
        }
      } catch (err) {
        console.error("Role tab authorization failed:", err);
        return res.status(500).json({ ok: false, error: "Could not check role access." });
      }
    }

    if (req.auth.role === "tester" && req.method === "POST" && /^\/sessions\/\d+\/survey$/.test(routePath) && !req.access?.kioskEnabled) {
      return res.status(403).json({ ok: false, error: "Your kiosk must be enabled to submit ratings." });
    }
    const sessionMatch = routePath.match(/^\/sessions\/(\d+)(?:\/(frames|stop|survey))?$/);
    if (sessionMatch && req.auth.role !== "admin") {
      try {
        const [[session]] = await pool.query(
          "SELECT user_id FROM sessions WHERE session_id = ? LIMIT 1",
          [Number(sessionMatch[1])],
        );
        if (!session) {
          return res.status(404).json({ ok: false, error: "Session not found." });
        }
        if (Number(session.user_id) !== Number(req.auth.id)) {
          return res.status(403).json({ ok: false, error: "This session belongs to another tester." });
        }
      } catch (err) {
        console.error("Session authorization failed:", err);
        return res.status(500).json({ ok: false, error: "Server error." });
      }
    }
    next();
  });

  app.get("/api/participants", async (_req, res) => {
    try {
      // Backfill participant rows for tester accounts created by older flows.
      const [orphanedTesters] = await pool.query(
        `SELECT u.user_id, u.username, u.email
         FROM users u
         WHERE u.role = 'tester'
           AND u.email IS NOT NULL
           AND NOT EXISTS (
             SELECT 1 FROM participants p
             WHERE p.email IS NOT NULL
               AND LOWER(p.email) = LOWER(u.email)
           )`
      );
      if (orphanedTesters.length > 0) {
        for (const u of orphanedTesters) {
          await pool.query(
            `INSERT IGNORE INTO participants (name, email) VALUES (?, ?)`,
            [u.username, u.email],
          );
        }
      }

      const [rows] = await pool.query(
        `
        SELECT
          p.participant_id, p.name, p.email, COALESCE(p.tester_label, p.name) AS tester_label, p.kiosk_id,
          p.contact_number, p.gcash_number, p.age, p.gender, p.photo_url,
          p.dietary_restrictions, p.created_at,
          COUNT(s.session_id) AS session_count,
          MAX(s.start_time) AS last_session_at,
          SUBSTRING_INDEX(GROUP_CONCAT(fp.name ORDER BY s.start_time DESC), ',', 1) AS last_food_name,
          COUNT(DISTINCT s.food_id) AS foods_tasted_count,
          (SELECT MIN(u.user_id) FROM users u WHERE p.email IS NOT NULL AND LOWER(u.email) = LOWER(p.email)) AS user_id
        FROM participants p
        LEFT JOIN sessions s ON s.participant_id = p.participant_id
        LEFT JOIN food_products fp ON fp.food_id = s.food_id
        GROUP BY p.participant_id
        ORDER BY p.created_at DESC, p.participant_id DESC
      `
      );
      return res.json({
        ok: true,
        participants: rows.map((r) => ({
          id: Number(r.participant_id),
          name: r.name == null ? null : String(r.name),
          email: r.email == null ? null : String(r.email),
          testerLabel: r.tester_label == null ? null : String(r.tester_label),
          kioskId: r.kiosk_id == null ? null : Number(r.kiosk_id),
          contactNumber: r.contact_number == null ? null : String(r.contact_number),
          gcashNumber: r.gcash_number == null ? null : String(r.gcash_number),
          age: r.age == null ? null : Number(r.age),
          gender: r.gender == null ? null : String(r.gender),
          photoUrl: r.photo_url == null ? null : String(r.photo_url),
          dietaryRestrictions: r.dietary_restrictions == null ? null : String(r.dietary_restrictions),
          createdAt: toIsoOrNull(r.created_at),
          sessionCount: Number(r.session_count ?? 0),
          lastSessionAt: toIsoOrNull(r.last_session_at),
          lastFoodName: r.last_food_name == null ? null : String(r.last_food_name),
          foodsTastedCount: Number(r.foods_tasted_count ?? 0),
          userId: r.user_id == null ? null : Number(r.user_id),
        })),
      });
    } catch (err) {
      console.error("GET /api/participants error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    }
  });


  app.post("/api/participants", async (req, res) => {
    const rawName = req.body?.name ?? req.body?.testerLabel;
    const name = typeof rawName === "string" ? rawName.trim() : "";
    const kioskIdRaw = req.body?.kioskId ?? req.body?.kiosk_id;
    const ageRaw = req.body?.age;
    const genderRaw = req.body?.gender;
    const contactNumberRaw = req.body?.contactNumber ?? req.body?.contact_number;
    const gcashNumberRaw = req.body?.gcashNumber ?? req.body?.gcash_number;

    if (!name) {
      return res.status(400).json({ ok: false, error: "Name is required." });
    }

    const kioskId = kioskIdRaw == null || kioskIdRaw === "" ? null : Number.parseInt(String(kioskIdRaw), 10);
    const age =
      ageRaw == null || ageRaw === ""
        ? null
        : Number.isFinite(Number(ageRaw))
        ? Math.round(Number(ageRaw))
        : null;
    if (age != null && (age < 0 || age > 120)) {
      return res.status(400).json({ ok: false, error: "Age must be between 0 and 120." });
    }
    const allowedGenders = new Set(["male", "female", "other"]);
    const gender = genderRaw == null || genderRaw === "" ? null : String(genderRaw);
    if (gender != null && !allowedGenders.has(gender)) {
      return res.status(400).json({ ok: false, error: "Gender must be male, female, or other." });
    }
    const contactNumber =
      contactNumberRaw == null || contactNumberRaw === "" ? null : String(contactNumberRaw);
    const gcashNumber =
      gcashNumberRaw == null || gcashNumberRaw === "" ? null : String(gcashNumberRaw);
    const dietaryRestrictions =
      req.body?.dietaryRestrictions == null || req.body.dietaryRestrictions === ""
        ? null
        : String(req.body.dietaryRestrictions).trim();

    try {
      // A taster profile is not necessarily an account.  Reuse the profile by
      // its label so Quick Setup never creates duplicate profiles.
      const [[existing]] = await pool.query(
        `SELECT participant_id FROM participants WHERE LOWER(COALESCE(tester_label, name)) = LOWER(?) LIMIT 1`,
        [name],
      );
      if (existing) {
        await pool.query(
          `UPDATE participants
           SET age = COALESCE(?, age), gender = COALESCE(?, gender),
               dietary_restrictions = COALESCE(?, dietary_restrictions)
           WHERE participant_id = ?`,
          [age, gender, dietaryRestrictions, Number(existing.participant_id)],
        );
        const [[participant]] = await pool.query(
          `SELECT participant_id, name, email, tester_label, age, gender, dietary_restrictions, created_at
           FROM participants WHERE participant_id = ?`,
          [Number(existing.participant_id)],
        );
        return res.json({ ok: true, reused: true, participant: {
          id: Number(participant.participant_id), name: participant.name == null ? null : String(participant.name),
          email: participant.email == null ? null : String(participant.email),
          testerLabel: participant.tester_label == null ? null : String(participant.tester_label),
          age: participant.age == null ? null : Number(participant.age), gender: participant.gender == null ? null : String(participant.gender),
          dietaryRestrictions: participant.dietary_restrictions == null ? null : String(participant.dietary_restrictions),
          createdAt: toIsoOrNull(participant.created_at),
        }});
      }
      const [insertResult] = await pool.query(
        `INSERT INTO participants (name, tester_label, kiosk_id, contact_number, gcash_number, age, gender, dietary_restrictions)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [name, name, kioskId, contactNumber, gcashNumber, age, gender, dietaryRestrictions],
      );
      const newParticipantId = insertResult.insertId;

      const [[inserted]] = await pool.query(
        `SELECT participant_id, name, email, tester_label, kiosk_id, contact_number, gcash_number, age, gender, photo_url, dietary_restrictions, created_at
         FROM participants WHERE participant_id = ? LIMIT 1`,
        [newParticipantId],
      );

      return res.json({
        ok: true,
        participant: {
          id: Number(inserted.participant_id),
          name: inserted.name == null ? null : String(inserted.name),
          email: inserted.email == null ? null : String(inserted.email),
          testerLabel: inserted.tester_label == null ? null : String(inserted.tester_label),
          kioskId: inserted.kiosk_id == null ? null : Number(inserted.kiosk_id),
          contactNumber: inserted.contact_number == null ? null : String(inserted.contact_number),
          gcashNumber: inserted.gcash_number == null ? null : String(inserted.gcash_number),
          age: inserted.age == null ? null : Number(inserted.age),
          gender: inserted.gender == null ? null : String(inserted.gender),
          photoUrl: inserted.photo_url == null ? null : String(inserted.photo_url),
          dietaryRestrictions: inserted.dietary_restrictions == null ? null : String(inserted.dietary_restrictions),
          createdAt: toIsoOrNull(inserted.created_at),
        },
      });
    } catch (err) {
      console.error("POST /api/participants error:", err);
      if (err?.code === "ER_DUP_ENTRY") {
        return res.status(409).json({ ok: false, error: "A participant with that email already exists." });
      }
      return res.status(500).json({ ok: false, error: String(err?.message || "Server error.") });
    }
  });

  app.delete("/api/participants/:id", async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) {
      return res.status(400).json({ ok: false, error: "Invalid id." });
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();

      const [[participant]] = await connection.query(
        `SELECT participant_id, email, photo_url FROM participants WHERE participant_id = ? FOR UPDATE`,
        [id],
      );
      if (!participant) {
        await connection.rollback();
        return res.status(404).json({ ok: false, error: "Participant not found." });
      }

      let deletedTesterAccount = false;
      if (participant.email) {
        const [userResult] = await connection.query(
          `DELETE FROM users WHERE LOWER(email) = LOWER(?) AND role = 'tester'`,
          [participant.email],
        );
        deletedTesterAccount = userResult.affectedRows > 0;
      }

      const [result] = await connection.query(
        `DELETE FROM participants WHERE participant_id = ?`,
        [id]
      );
      await connection.commit();
      await removeUploadedFiles([participant.photo_url]);
      return res.json({ ok: true, deletedTesterAccount, deletedParticipantId: id });
    } catch (err) {
      try {
        await connection.rollback();
      } catch {
        // Ignore rollback failures so the original error is returned.
      }
      console.error("DELETE /api/participants error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    } finally {
      connection.release();
    }
  });


  // Upload participant photo
  app.post("/api/participants/:id/photo", uploadParticipantPhoto, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return res.status(400).json({ ok: false, error: "Invalid id." });
    if (!req.file) return res.status(400).json({ ok: false, error: "Photo file is required (field: photo)." });
    try {
      const imageUrl = `/uploads/participants/${req.file.filename}`;
      const [[participant]] = await pool.query(
        "SELECT photo_url FROM participants WHERE participant_id = ? LIMIT 1",
        [id],
      );
      if (!participant) {
        await removeUploadedFiles([imageUrl]);
        return res.status(404).json({ ok: false, error: "Participant not found." });
      }
      const [result] = await pool.query(`UPDATE participants SET photo_url = ? WHERE participant_id = ?`, [imageUrl, id]);
      if (result.affectedRows === 0) {
        await removeUploadedFiles([imageUrl]);
        return res.status(404).json({ ok: false, error: "Participant not found." });
      }
      await removeUploadedFiles([participant.photo_url]);
      return res.json({ ok: true, photoUrl: imageUrl });
    } catch (err) {
      console.error("POST /api/participants/:id/photo error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    }
  });

  const updateParticipant = async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) {
      return res.status(400).json({ ok: false, error: "Invalid id." });
    }
    const rawName = req.body?.name ?? req.body?.testerLabel;
    const name = typeof rawName === "string" ? rawName.trim() : "";
    const testerLabel = typeof req.body?.testerLabel === "string" ? req.body.testerLabel.trim() : name;
    const kioskIdRaw = req.body?.kioskId ?? req.body?.kiosk_id;
    const ageRaw = req.body?.age;
    const genderRaw = req.body?.gender;
    const contactNumberRaw = req.body?.contactNumber ?? req.body?.contact_number;
    const gcashNumberRaw = req.body?.gcashNumber ?? req.body?.gcash_number;

    if (!name) {
      return res.status(400).json({ ok: false, error: "name is required." });
    }

    const kioskId = kioskIdRaw == null || kioskIdRaw === "" ? null : Number.parseInt(String(kioskIdRaw), 10);
    const age =
      ageRaw == null || ageRaw === ""
        ? null
        : Number.isFinite(Number(ageRaw))
        ? Math.round(Number(ageRaw))
        : null;
    const allowedGenders = new Set(["male", "female", "other"]);
    const gender = genderRaw == null || genderRaw === "" ? null : String(genderRaw);
    if (gender != null && !allowedGenders.has(gender)) {
      return res.status(400).json({ ok: false, error: "gender must be male, female, or other." });
    }

    const contactNumber = contactNumberRaw == null || contactNumberRaw === "" ? null : String(contactNumberRaw);
    const gcashNumber = gcashNumberRaw == null || gcashNumberRaw === "" ? null : String(gcashNumberRaw);
    const dietaryRestrictions =
      req.body?.dietaryRestrictions == null || req.body.dietaryRestrictions === ""
        ? null
        : String(req.body.dietaryRestrictions).trim();

    try {
      const [result] = await pool.query(
        `UPDATE participants
        SET name = ?, tester_label = ?, kiosk_id = ?, contact_number = ?, gcash_number = ?, age = ?, gender = ?, dietary_restrictions = ?
        WHERE participant_id = ?`,
        [
          name,
          testerLabel,
          kioskId,
          contactNumber,
          gcashNumber,
          age,
          gender,
          dietaryRestrictions,
          id,
        ],
      );
      if (result.affectedRows === 0) {
        return res.status(404).json({ ok: false, error: "Participant not found." });
      }

      const [[updated]] = await pool.query(
        `SELECT participant_id, name, email, tester_label, kiosk_id, contact_number, gcash_number, age, gender, photo_url, dietary_restrictions, created_at
         FROM participants WHERE participant_id = ? LIMIT 1`,
        [id],
      );

      return res.json({
        ok: true,
        participant: {
          id: Number(updated.participant_id),
          name: updated.name == null ? null : String(updated.name),
          email: updated.email == null ? null : String(updated.email),
          testerLabel: updated.tester_label == null ? null : String(updated.tester_label),
          kioskId: updated.kiosk_id == null ? null : Number(updated.kiosk_id),
          contactNumber: updated.contact_number == null ? null : String(updated.contact_number),
          gcashNumber: updated.gcash_number == null ? null : String(updated.gcash_number),
          age: updated.age == null ? null : Number(updated.age),
          gender: updated.gender == null ? null : String(updated.gender),
          photoUrl: updated.photo_url == null ? null : String(updated.photo_url),
          dietaryRestrictions: updated.dietary_restrictions == null ? null : String(updated.dietary_restrictions),
          createdAt: toIsoOrNull(updated.created_at),
        },
      });
    } catch (err) {
      console.error("UPDATE /api/participants error:", err);
      return res.status(500).json({ ok: false, error: String(err?.message || "Server error.") });
    }
  };
  app.put("/api/participants/:id", updateParticipant);
  app.patch("/api/participants/:id", updateParticipant);

  app.get("/api/participants/:id", async (req, res) => {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(400).json({ ok: false, error: "Invalid id." });
    try {
      const [[row]] = await pool.query(
        `SELECT p.participant_id, COALESCE(p.tester_label, p.name) AS tester_label, p.email, p.age, p.gender, p.dietary_restrictions, p.created_at,
                (SELECT MIN(u.user_id) FROM users u WHERE p.email IS NOT NULL AND LOWER(u.email) = LOWER(p.email)) AS user_id,
                COUNT(s.session_id) AS session_count, MAX(s.start_time) AS last_session_at
         FROM participants p LEFT JOIN sessions s ON s.participant_id = p.participant_id
         WHERE p.participant_id = ? GROUP BY p.participant_id`, [id],
      );
      if (!row) return res.status(404).json({ ok: false, error: "Taster not found." });
      return res.json({ ok: true, participant: {
        id: Number(row.participant_id), testerLabel: row.tester_label == null ? null : String(row.tester_label),
        age: row.age == null ? null : Number(row.age), gender: row.gender == null ? null : String(row.gender),
        dietaryRestrictions: row.dietary_restrictions == null ? null : String(row.dietary_restrictions),
        createdAt: toIsoOrNull(row.created_at),
        email: row.email == null ? null : String(row.email), userId: row.user_id == null ? null : Number(row.user_id),
      }, sessionCount: Number(row.session_count ?? 0), lastSessionAt: toIsoOrNull(row.last_session_at) });
    } catch (err) {
      console.error("GET /api/participants/:id error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    }
  });

  app.get("/api/participants/:id/sessions", async (req, res) => {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(400).json({ ok: false, error: "Invalid id." });
    try {
      const [rows] = await pool.query(
        `SELECT s.session_id, s.food_id, fp.name AS food_name, fp.category AS food_category, fp.image_url AS food_image_url,
                s.start_time, s.end_time, s.status, s.admin_end_reason, s.invalidated_at, COUNT(fl.frame_log_id) AS frame_count,
                AVG(fl.confidence_score) AS mean_confidence, sr.final_overall_rating
         FROM sessions s LEFT JOIN food_products fp ON fp.food_id = s.food_id
         LEFT JOIN frame_logs fl ON fl.session_id = s.session_id
         LEFT JOIN survey_results sr ON sr.session_id = s.session_id
         WHERE s.participant_id = ?
         GROUP BY s.session_id, fp.food_id, fp.name, fp.category, fp.image_url, sr.final_overall_rating, s.invalidated_at
         ORDER BY s.start_time DESC, s.session_id DESC`, [id],
      );
      return res.json({ ok: true, sessions: rows.map((row) => ({
        id: Number(row.session_id), foodId: row.food_id == null ? null : Number(row.food_id),
        foodName: row.food_name == null ? null : String(row.food_name), foodCategory: row.food_category == null ? null : String(row.food_category),
        foodImageUrl: row.food_image_url == null ? null : String(row.food_image_url),
        startTime: toIsoOrNull(row.start_time), endTime: toIsoOrNull(row.end_time), status: String(row.status), interruptionReason: row.admin_end_reason,
        frameCount: Number(row.frame_count ?? 0), meanConfidence: row.mean_confidence == null ? null : Number(row.mean_confidence),
        invalidatedAt: toIsoOrNull(row.invalidated_at), hasConsent: true, hasSurvey: row.final_overall_rating != null,
        survey: row.final_overall_rating == null ? null : { color: null, flavorAroma: null, saltSweet: null, texture: null, overall: Number(row.final_overall_rating) },
      })) });
    } catch (err) {
      console.error("GET /api/participants/:id/sessions error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    }
  });

  // Foods list for dashboard
  app.get("/api/foods", async (_req, res) => {
    try {
      const [rows] = await pool.query(
        `
        SELECT
          fp.food_id,
          fp.name,
          fp.category,
          fp.image_url,
          fp.created_at,
          COUNT(s.session_id) AS sessions_total,
          SUM(CASE WHEN s.status = 'active' THEN 1 ELSE 0 END) AS sessions_active,
          AVG(
            CASE
              WHEN s.start_time IS NOT NULL AND s.end_time IS NOT NULL THEN TIMESTAMPDIFF(SECOND, s.start_time, s.end_time) / 60.0
              ELSE NULL
            END
          ) AS avg_duration_min,
          (
            SELECT CASE
              WHEN latest.status = 'pending' OR (latest.status = 'completed' AND NOT EXISTS (
                SELECT 1 FROM survey_results latest_sr WHERE latest_sr.session_id = latest.session_id
              )) THEN 'incomplete'
              ELSE latest.status
            END
            FROM sessions latest
            WHERE latest.food_id = fp.food_id
            ORDER BY latest.session_id DESC
            LIMIT 1
          ) AS latest_session_status
        FROM food_products fp
        LEFT JOIN sessions s ON s.food_id = fp.food_id
        GROUP BY fp.food_id, fp.name, fp.category, fp.image_url, fp.created_at
        ORDER BY fp.created_at DESC, fp.food_id DESC
      `
      );

      const foods = rows.map((r) => ({
        id: Number(r.food_id),
        name: r.name,
        category: r.category,
        imageUrl: r.image_url == null ? null : String(r.image_url),
        createdAt: toIsoOrNull(r.created_at),
        sessionsTotal: Number(r.sessions_total ?? 0),
        sessionsActive: Number(r.sessions_active ?? 0),
        latestSessionStatus: r.latest_session_status == null ? null : String(r.latest_session_status),
        avgDurationMin: r.avg_duration_min == null ? null : Number(r.avg_duration_min),
      }));

      return res.json({ ok: true, foods });
    } catch (err) {
      console.error("GET /api/foods error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    }
  });

  // Create food
  app.post("/api/foods", async (req, res) => {
    const { name, category } = req.body ?? {};
    const trimmedName = typeof name === "string" ? name.trim() : "";
    const trimmedCategory = typeof category === "string" ? category.trim() : "";

    if (!trimmedName || !trimmedCategory) {
      return res.status(400).json({ ok: false, error: "name and category are required." });
    }

    try {
      const [result] = await pool.query(
        `
        INSERT INTO food_products (name, category)
        VALUES (?, ?)
      `,
        [trimmedName, trimmedCategory]
      );

      return res.json({
        ok: true,
        food: {
          id: Number(result.insertId),
          name: trimmedName,
          category: trimmedCategory,
          createdAt: new Date().toISOString(),
        },
      });
    } catch (err) {
      console.error("POST /api/foods error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    }
  });

  app.post("/api/foods/:foodId/image", uploadFoodImage.single("image"), async (req, res) => {
    const foodId = Number.parseInt(req.params.foodId, 10);
    if (!Number.isFinite(foodId)) {
      return res.status(400).json({ ok: false, error: "Invalid foodId." });
    }
    if (!req.file) {
      return res.status(400).json({ ok: false, error: "Image file is required." });
    }

    try {
      const imageUrl = `/uploads/foods/${req.file.filename}`;
      const [[food]] = await pool.query(
        "SELECT image_url FROM food_products WHERE food_id = ? LIMIT 1",
        [foodId],
      );
      if (!food) {
        await removeUploadedFiles([imageUrl]);
        return res.status(404).json({ ok: false, error: "Food not found." });
      }
      const [result] = await pool.query(
        `
        UPDATE food_products
        SET image_url = ?
        WHERE food_id = ?
      `,
        [imageUrl, foodId]
      );
      if (result.affectedRows === 0) {
        await removeUploadedFiles([imageUrl]);
        return res.status(404).json({ ok: false, error: "Food not found." });
      }
      await removeUploadedFiles([food.image_url]);
      return res.json({ ok: true, imageUrl });
    } catch (err) {
      console.error("POST /api/foods/:foodId/image error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    }
  });

  // Kiosk endpoints
  app.get("/api/kiosks", async (_req, res) => {
    try {
      const [rows] = await pool.query(`SELECT kiosk_id, name, location, image_url, created_at FROM kiosk ORDER BY created_at DESC, kiosk_id DESC`);
      return res.json({ ok: true, kiosks: rows.map((r) => ({ id: Number(r.kiosk_id), name: r.name, location: r.location, imageUrl: r.image_url == null ? null : String(r.image_url), createdAt: toIsoOrNull(r.created_at) })) });
    } catch (err) {
      console.error("GET /api/kiosks error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    }
  });

  app.post("/api/kiosks", async (req, res) => {
    const nameRaw = req.body?.name;
    const locationRaw = req.body?.location;
    const name = typeof nameRaw === "string" ? nameRaw.trim() : "";
    const location = typeof locationRaw === "string" ? locationRaw.trim() : null;
    if (!name) return res.status(400).json({ ok: false, error: "name is required." });
    try {
      const [result] = await pool.query(`INSERT INTO kiosk (name, location) VALUES (?, ?)`, [name, location]);
      return res.json({ ok: true, kiosk: { id: Number(result.insertId), name, location, createdAt: new Date().toISOString() } });
    } catch (err) {
      console.error("POST /api/kiosks error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    }
  });

  app.post("/api/kiosks/:kioskId/image", uploadKioskImage, async (req, res) => {
    const kioskId = Number.parseInt(req.params.kioskId, 10);
    if (!Number.isFinite(kioskId)) return res.status(400).json({ ok: false, error: "Invalid kioskId." });
    if (!req.file) return res.status(400).json({ ok: false, error: "Image file is required (field: image)." });
    try {
      const imageUrl = `/uploads/kiosks/${req.file.filename}`;
      const [[kiosk]] = await pool.query(
        "SELECT image_url FROM kiosk WHERE kiosk_id = ? LIMIT 1",
        [kioskId],
      );
      if (!kiosk) {
        await removeUploadedFiles([imageUrl]);
        return res.status(404).json({ ok: false, error: "Kiosk not found." });
      }
      const [result] = await pool.query(`UPDATE kiosk SET image_url = ? WHERE kiosk_id = ?`, [imageUrl, kioskId]);
      if (result.affectedRows === 0) {
        await removeUploadedFiles([imageUrl]);
        return res.status(404).json({ ok: false, error: "Kiosk not found." });
      }
      await removeUploadedFiles([kiosk.image_url]);
      return res.json({ ok: true, imageUrl });
    } catch (err) {
      console.error("POST /api/kiosks/:kioskId/image error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    }
  });

  // Delete food (cascades sessions/frame_logs/survey_results via FKs)
  app.delete("/api/foods/:foodId", async (req, res) => {
    const foodId = Number.parseInt(req.params.foodId, 10);
    if (!Number.isFinite(foodId)) {
      return res.status(400).json({ ok: false, error: "Invalid foodId." });
    }

    let conn;
    try {
      conn = await pool.getConnection();
      await conn.beginTransaction();

      const [[food]] = await conn.query(
        "SELECT image_url FROM food_products WHERE food_id = ? FOR UPDATE",
        [foodId],
      );
      const [frames] = await conn.query(
        `SELECT fl.frame_image_url
         FROM frame_logs fl
         JOIN sessions s ON s.session_id = fl.session_id
         WHERE s.food_id = ?`,
        [foodId],
      );
      const [sessionDelete] = await conn.query(`DELETE FROM sessions WHERE food_id = ?`, [foodId]);
      const [result] = await conn.query(`DELETE FROM food_products WHERE food_id = ?`, [foodId]);
      if (result.affectedRows === 0) {
        await conn.rollback();
        return res.status(404).json({ ok: false, error: "Food not found." });
      }

      await conn.commit();
      await removeUploadedFiles([
        food?.image_url,
        ...frames.map((frame) => frame.frame_image_url),
      ]);
      return res.json({
        ok: true,
        deletedSessions: Number(sessionDelete?.affectedRows ?? 0),
      });
    } catch (err) {
      if (conn) await conn.rollback();
      console.error("DELETE /api/foods/:foodId error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    } finally {
      conn?.release();
    }
  });

  // Sessions for a specific food (for "View Sessions" in dashboard)
  app.get("/api/foods/:foodId/sessions", async (req, res) => {
    const foodId = Number.parseInt(req.params.foodId, 10);
    if (!Number.isFinite(foodId)) {
      return res.status(400).json({ ok: false, error: "Invalid foodId." });
    }

    try {
      const [rows] = await pool.query(
        `
        SELECT
          s.session_id,
          (SELECT COUNT(*) FROM sessions numbered WHERE numbered.food_id = s.food_id AND numbered.session_id <= s.session_id) AS display_number,
          s.user_id,
          COALESCE(p.tester_label, p.name, u.username) AS tester_label,
          s.start_time,
          s.end_time,
          s.status,
          MAX(CASE WHEN sr.session_id IS NOT NULL THEN 1 ELSE 0 END) AS has_survey,
          COUNT(fl.frame_log_id) AS frames,
          AVG(fl.confidence_score) AS mean_confidence
        FROM sessions s
        LEFT JOIN users u ON u.user_id = s.user_id
        LEFT JOIN participants p ON p.participant_id = s.participant_id
        LEFT JOIN survey_results sr ON sr.session_id = s.session_id
        LEFT JOIN frame_logs fl ON fl.session_id = s.session_id
        WHERE s.food_id = ?
        GROUP BY s.session_id, s.user_id, p.tester_label, p.name, u.username, s.start_time, s.end_time, s.status
        ORDER BY COALESCE(s.start_time, s.created_at) DESC, s.session_id DESC
      `,
        [foodId]
      );

      const sessions = rows.map((r) => ({
        id: Number(r.session_id),
        displayNumber: Number(r.display_number),
        userId: Number(r.user_id),
        testerLabel: r.tester_label == null ? null : String(r.tester_label),
        startTime: toIsoOrNull(r.start_time),
        endTime: toIsoOrNull(r.end_time),
        status: r.status, // 'pending' | 'active' | 'completed' | 'cancelled'
        completionStatus: r.status === "pending" || (r.status === "completed" && !Boolean(r.has_survey)) ? "incomplete" : r.status,
        hasSurvey: Boolean(r.has_survey),
        frames: Number(r.frames ?? 0),
        meanConfidence: r.mean_confidence == null ? null : Number(r.mean_confidence),
      }));

      return res.json({ ok: true, sessions });
    } catch (err) {
      console.error("GET /api/foods/:foodId/sessions error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    }
  });

  // Permanently remove ended sessions that never received a survey for one food.
  app.delete("/api/foods/:foodId/incomplete-sessions", async (req, res) => {
    const foodId = Number.parseInt(req.params.foodId, 10);
    if (!Number.isFinite(foodId)) {
      return res.status(400).json({ ok: false, error: "Invalid foodId." });
    }
    let connection;
    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();
      const [frames] = await connection.query(
        `SELECT fl.frame_image_url
         FROM frame_logs fl
         JOIN sessions s ON s.session_id = fl.session_id
         WHERE s.food_id = ? AND s.invalidated_at IS NULL
           AND (s.status = 'pending' OR (s.status = 'completed'
             AND NOT EXISTS (SELECT 1 FROM survey_results sr WHERE sr.session_id = s.session_id)))`,
        [foodId],
      );
      const [result] = await connection.query(
        `DELETE s FROM sessions s
         WHERE s.food_id = ? AND s.invalidated_at IS NULL
           AND (s.status = 'pending' OR (s.status = 'completed'
             AND NOT EXISTS (SELECT 1 FROM survey_results sr WHERE sr.session_id = s.session_id)))`,
        [foodId],
      );
      await connection.commit();
      await removeUploadedFiles(frames.map((frame) => frame.frame_image_url));
      return res.json({ ok: true, deletedCount: Number(result.affectedRows ?? 0) });
    } catch (err) {
      if (connection) await connection.rollback();
      console.error("DELETE /api/foods/:foodId/incomplete-sessions error:", err);
      return res.status(500).json({ ok: false, error: "Could not delete incomplete sessions." });
    } finally {
      connection?.release();
    }
  });

  // Analytics for a specific food
  app.get("/api/foods/:foodId/analytics", async (req, res) => {
    const foodId = Number.parseInt(req.params.foodId, 10);
    if (!Number.isFinite(foodId)) {
      return res.status(400).json({ ok: false, error: "Invalid foodId." });
    }

    const completion = String(req.query.completion || "all").toLowerCase();
    if (!["all", "complete", "incomplete"].includes(completion)) {
      return res.status(400).json({ ok: false, error: "completion must be all, complete, or incomplete." });
    }
    // These fragments are selected from a fixed allowlist above. A submitted
    // survey makes a session complete; an ended session without one is incomplete.
    const completionSql = completion === "complete"
      ? " AND s.invalidated_at IS NULL AND EXISTS (SELECT 1 FROM survey_results completion_sr WHERE completion_sr.session_id = s.session_id)"
      : completion === "incomplete"
        ? " AND s.invalidated_at IS NULL AND (s.status = 'pending' OR (s.status = 'completed' AND NOT EXISTS (SELECT 1 FROM survey_results completion_sr WHERE completion_sr.session_id = s.session_id)))"
        : " AND s.invalidated_at IS NULL";

    try {
      const [[completionCountsRow]] = await pool.query(
        `
        SELECT
          SUM(CASE WHEN EXISTS (SELECT 1 FROM survey_results sr WHERE sr.session_id = s.session_id) THEN 1 ELSE 0 END) AS complete_count,
          SUM(CASE WHEN s.status = 'pending' OR (s.status = 'completed' AND NOT EXISTS (SELECT 1 FROM survey_results sr WHERE sr.session_id = s.session_id)) THEN 1 ELSE 0 END) AS incomplete_count
        FROM sessions s
        WHERE s.food_id = ? AND s.invalidated_at IS NULL
      `,
        [foodId]
      );
      const [[sessionCountRow]] = await pool.query(
        `
        SELECT COUNT(*) AS session_count
        FROM sessions s
        WHERE s.food_id = ?${completionSql}
      `,
        [foodId]
      );

      const [[confidenceRow]] = await pool.query(
        `
        SELECT AVG(fl.confidence_score) AS mean_confidence
        FROM frame_logs fl
        INNER JOIN sessions s ON s.session_id = fl.session_id
        WHERE s.food_id = ? AND fl.confidence_score IS NOT NULL${completionSql}
      `,
        [foodId]
      );

      const [[hedonicRow]] = await pool.query(
        `
        SELECT AVG(fl.hedonic_score) AS mean_hedonic
        FROM frame_logs fl
        INNER JOIN sessions s ON s.session_id = fl.session_id
        WHERE s.food_id = ? AND fl.hedonic_score IS NOT NULL${completionSql}
      `,
        [foodId]
      );

      const [[distRow]] = await pool.query(
        `
        SELECT
          SUM(CASE WHEN (fl.hedonic_score * 8 + 1) >= 7 THEN 1 ELSE 0 END) AS positive_count,
          SUM(CASE WHEN (fl.hedonic_score * 8 + 1) >= 5 AND (fl.hedonic_score * 8 + 1) < 7 THEN 1 ELSE 0 END) AS neutral_count,
          SUM(CASE WHEN (fl.hedonic_score * 8 + 1) < 5 THEN 1 ELSE 0 END) AS negative_count,
          COUNT(fl.frame_log_id) AS total_count
        FROM frame_logs fl
        INNER JOIN sessions s ON s.session_id = fl.session_id
        WHERE s.food_id = ? AND fl.hedonic_score IS NOT NULL${completionSql}
      `,
        [foodId]
      );

      const totalCount = Number(distRow?.total_count ?? 0);
      const pct = (n) => (totalCount === 0 ? 0 : Math.round((Number(n ?? 0) / totalCount) * 100));
      const distribution = [
        { label: "Positive (7-9)", value: pct(distRow?.positive_count), color: "#22c55e" },
        { label: "Neutral (5-6)", value: pct(distRow?.neutral_count), color: "#eab308" },
        { label: "Negative (1-4)", value: pct(distRow?.negative_count), color: "#ef4444" },
      ];
      // Fix rounding drift to keep a stable 100% in the UI.
      const drift = 100 - distribution.reduce((a, b) => a + b.value, 0);
      if (totalCount > 0 && drift !== 0) distribution[0].value = Math.max(0, distribution[0].value + drift);

      const [[radarRow]] = await pool.query(
        `
        SELECT
          AVG(sr.color_rating) AS color_rating,
          AVG(sr.flavor_aroma_rating) AS flavor_aroma_rating,
          AVG(sr.salt_sweet_rating) AS salt_sweet_rating,
          AVG(sr.texture_rating) AS texture_rating,
          AVG(sr.final_overall_rating) AS final_overall_rating
        FROM survey_results sr
        INNER JOIN sessions s ON s.session_id = sr.session_id
        WHERE s.food_id = ?${completionSql}
      `,
        [foodId]
      );

      const to9FromNormalized = (n) => (n == null ? null : Number(n) * 8 + 1);
      const radar = [
        { label: "Color", score: radarRow?.color_rating == null ? 0 : Number(radarRow.color_rating) },
        {
          label: "Flavor/Aroma",
          score: radarRow?.flavor_aroma_rating == null ? 0 : Number(radarRow.flavor_aroma_rating),
        },
        { label: "Salt/Sweet", score: radarRow?.salt_sweet_rating == null ? 0 : Number(radarRow.salt_sweet_rating) },
        { label: "Texture", score: radarRow?.texture_rating == null ? 0 : Number(radarRow.texture_rating) },
        {
          label: "Overall",
          score: radarRow?.final_overall_rating == null ? 0 : Number(radarRow.final_overall_rating),
        },
      ];

      let timeline = [
        { label: "First taste", score: 0, sub: "Early" },
        { label: "Mid", score: 0, sub: "Middle" },
        { label: "Aftertaste", score: 0, sub: "Late" },
      ];
      try {
        const [timelineRows] = await pool.query(
          `
          WITH fl AS (
            SELECT fl.hedonic_score, fl.timestamp
            FROM frame_logs fl
            INNER JOIN sessions s ON s.session_id = fl.session_id
            WHERE s.food_id = ? AND fl.hedonic_score IS NOT NULL${completionSql}
          ),
          bucketed AS (
            SELECT hedonic_score, NTILE(3) OVER (ORDER BY timestamp) AS bucket
            FROM fl
          )
          SELECT bucket, AVG(hedonic_score) AS avg_score
          FROM bucketed
          GROUP BY bucket
          ORDER BY bucket
        `,
          [foodId]
        );

        const byBucket = new Map(timelineRows.map((r) => [Number(r.bucket), Number(r.avg_score)]));
        timeline = [
          { label: "First taste", score: to9FromNormalized(byBucket.get(1)) ?? 0, sub: "Early" },
          { label: "Mid", score: to9FromNormalized(byBucket.get(2)) ?? 0, sub: "Middle" },
          { label: "Aftertaste", score: to9FromNormalized(byBucket.get(3)) ?? 0, sub: "Late" },
        ];
      } catch (err) {
        // If NTILE/WITH isn't supported, keep timeline as zeros.
        console.warn("Timeline query not supported, using zeros:", err?.message ?? err);
      }

      const [ageRows] = await pool.query(
        `
        SELECT
          CASE
            WHEN p.age BETWEEN 18 AND 25 THEN '18–25'
            WHEN p.age BETWEEN 26 AND 40 THEN '26–40'
            WHEN p.age BETWEEN 41 AND 60 THEN '41–60'
            WHEN p.age >= 61 THEN '61+'
            ELSE 'Unknown'
          END AS age_group,
          AVG(sr.final_overall_rating) AS avg_rating
        FROM survey_results sr
        INNER JOIN sessions s ON s.session_id = sr.session_id
        LEFT JOIN participants p ON p.participant_id = s.participant_id
        WHERE s.food_id = ?${completionSql}
        GROUP BY age_group
      `,
        [foodId]
      );

      const [genderRows] = await pool.query(
        `
        SELECT
          COALESCE(p.gender, 'other') AS gender,
          AVG(sr.final_overall_rating) AS avg_rating
        FROM survey_results sr
        INNER JOIN sessions s ON s.session_id = sr.session_id
        LEFT JOIN participants p ON p.participant_id = s.participant_id
        WHERE s.food_id = ?${completionSql}
        GROUP BY gender
      `,
        [foodId]
      );

      const byAge = ageRows
        .filter((r) => r.age_group !== "Unknown")
        .map((r) => ({ label: r.age_group, score: r.avg_rating == null ? 0 : Number(r.avg_rating) }));

      const byGender = genderRows.map((r) => ({
        label: String(r.gender).charAt(0).toUpperCase() + String(r.gender).slice(1),
        score: r.avg_rating == null ? 0 : Number(r.avg_rating),
      }));

      const [[surveyCountRow]] = await pool.query(
        `
        SELECT COUNT(*) AS survey_count
        FROM survey_results sr
        INNER JOIN sessions s ON s.session_id = sr.session_id
        WHERE s.food_id = ?${completionSql}
      `,
        [foodId]
      );
      const sessionCount = Number(sessionCountRow?.session_count ?? 0);
      const surveyCount = Number(surveyCountRow?.survey_count ?? 0);
      const [[aspects]] = await pool.query(
        `SELECT AVG(color_rating) AS color_mean, STDDEV_SAMP(color_rating) AS color_std, COUNT(color_rating) AS color_n,
                AVG(flavor_aroma_rating) AS flavor_mean, STDDEV_SAMP(flavor_aroma_rating) AS flavor_std, COUNT(flavor_aroma_rating) AS flavor_n,
                AVG(salt_sweet_rating) AS salt_mean, STDDEV_SAMP(salt_sweet_rating) AS salt_std, COUNT(salt_sweet_rating) AS salt_n,
                AVG(texture_rating) AS texture_mean, STDDEV_SAMP(texture_rating) AS texture_std, COUNT(texture_rating) AS texture_n,
                AVG(final_overall_rating) AS overall_mean, STDDEV_SAMP(final_overall_rating) AS overall_std, COUNT(final_overall_rating) AS overall_n
         FROM survey_results sr JOIN sessions s ON s.session_id = sr.session_id WHERE s.food_id = ?${completionSql}`, [foodId]);
      const aspect = (mean, stdDev, n) => ({ mean: mean == null ? 0 : Number(mean), stdDev: stdDev == null ? 0 : Number(stdDev), n: Number(n ?? 0) });
      const aspectStats = {
        color: aspect(aspects.color_mean, aspects.color_std, aspects.color_n),
        flavorAroma: aspect(aspects.flavor_mean, aspects.flavor_std, aspects.flavor_n),
        saltSweet: aspect(aspects.salt_mean, aspects.salt_std, aspects.salt_n),
        texture: aspect(aspects.texture_mean, aspects.texture_std, aspects.texture_n),
        overall: aspect(aspects.overall_mean, aspects.overall_std, aspects.overall_n),
      };
      const [trendRows] = await pool.query(
        `SELECT s.session_id, s.start_time, sr.color_rating, sr.flavor_aroma_rating, sr.salt_sweet_rating,
                sr.texture_rating, sr.final_overall_rating, AVG(fl.hedonic_score) AS mean_fer_hedonic
         FROM sessions s LEFT JOIN survey_results sr ON sr.session_id = s.session_id
         LEFT JOIN frame_logs fl ON fl.session_id = s.session_id AND fl.hedonic_score IS NOT NULL
         WHERE s.food_id = ?${completionSql}
         GROUP BY s.session_id, s.start_time, sr.color_rating, sr.flavor_aroma_rating, sr.salt_sweet_rating, sr.texture_rating, sr.final_overall_rating
         ORDER BY s.start_time ASC, s.session_id ASC`, [foodId]);
      const sessionTrends = trendRows.map((row) => ({
        sessionId: Number(row.session_id), sessionDate: toIsoOrNull(row.start_time),
        overallRating: row.final_overall_rating == null ? null : Number(row.final_overall_rating),
        color: row.color_rating == null ? null : Number(row.color_rating),
        flavorAroma: row.flavor_aroma_rating == null ? null : Number(row.flavor_aroma_rating),
        saltSweet: row.salt_sweet_rating == null ? null : Number(row.salt_sweet_rating),
        texture: row.texture_rating == null ? null : Number(row.texture_rating),
        meanFerHedonic: row.mean_fer_hedonic == null ? null : Number(row.mean_fer_hedonic) * 8 + 1,
      }));

      return res.json({
        ok: true,
        analytics: {
          meanConfidence: confidenceRow?.mean_confidence == null ? 0 : Number(confidenceRow.mean_confidence),
          // hedonic_score is normalized 0..1 in frame_logs; map to 1..9 for UI consistency.
          meanHedonic: hedonicRow?.mean_hedonic == null ? 0 : Number(hedonicRow.mean_hedonic) * 8 + 1,
          distribution: distribution.map((bucket, index) => ({
            ...bucket,
            count: Number([distRow?.positive_count, distRow?.neutral_count, distRow?.negative_count][index] ?? 0),
          })),
          reactionCounts: { positive: Number(distRow?.positive_count ?? 0), neutral: Number(distRow?.neutral_count ?? 0), negative: Number(distRow?.negative_count ?? 0) },
          radar,
          timeline,
          byAge,
          byGender,
          sampleSize: surveyCount,
          sessionCount,
          frameLogCount: totalCount,
          surveyCount,
          completeSessionCount: Number(completionCountsRow?.complete_count ?? 0),
          incompleteSessionCount: Number(completionCountsRow?.incomplete_count ?? 0),
          aspectStats,
          sessionTrends,
        },
      });
    } catch (err) {
      console.error("GET /api/foods/:foodId/analytics error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    }
  });

  function serializeTestingRoom(row, includeCode = true) {
    return {
      id: Number(row.testing_room_id),
      ...(includeCode ? { roomCode: String(row.room_code) } : {}),
      foodId: Number(row.food_id),
      foodName: String(row.food_name),
      foodCategory: String(row.food_category ?? ""),
      foodImageUrl: row.food_image_url == null ? null : String(row.food_image_url),
      status: String(row.status), interruptionReason: row.admin_end_reason,
      createdBy: Number(row.created_by),
      createdAt: toIsoOrNull(row.created_at),
      endedAt: toIsoOrNull(row.ended_at),
      sessionsTotal: Number(row.sessions_total ?? 0),
      sessionsActive: Number(row.sessions_active ?? 0),
    };
  }

  async function listTestingRooms(status = null) {
    const params = [];
    const statusClause = status ? "WHERE tr.status = ?" : "";
    if (status) params.push(status);
    const [rows] = await pool.query(
      `
      SELECT
        tr.testing_room_id,
        tr.room_code,
        tr.food_id,
        tr.created_by,
        tr.status,
        tr.created_at,
        tr.ended_at,
        fp.name AS food_name,
        fp.category AS food_category,
        fp.image_url AS food_image_url,
        COUNT(s.session_id) AS sessions_total,
        SUM(CASE WHEN s.status = 'active' THEN 1 ELSE 0 END) AS sessions_active
      FROM testing_rooms tr
      JOIN food_products fp ON fp.food_id = tr.food_id
      LEFT JOIN sessions s ON s.testing_room_id = tr.testing_room_id
      ${statusClause}
      GROUP BY
        tr.testing_room_id,
        tr.room_code,
        tr.food_id,
        tr.created_by,
        tr.status,
        tr.created_at,
        tr.ended_at,
        fp.name,
        fp.category,
        fp.image_url
      ORDER BY tr.created_at DESC, tr.testing_room_id DESC
      `,
      params,
    );
    return rows;
  }

  app.get("/api/testing-rooms", async (req, res) => {
    const requestedStatus =
      typeof req.query?.status === "string" ? req.query.status : null;
    const status = ["active", "completed", "cancelled"].includes(requestedStatus)
      ? requestedStatus
      : null;
    try {
      const rows = await listTestingRooms(status);
      return res.json({
        ok: true,
        rooms: rows.map((row) => serializeTestingRoom(row, true)),
      });
    } catch (err) {
      console.error("GET /api/testing-rooms error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    }
  });

  app.get("/api/testing-rooms/active", async (_req, res) => {
    try {
      const rows = await listTestingRooms("active");
      return res.json({
        ok: true,
        rooms: rows.map((row) => serializeTestingRoom(row, false)),
      });
    } catch (err) {
      console.error("GET /api/testing-rooms/active error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    }
  });

  app.post("/api/testing-rooms/validate", async (req, res) => {
    const foodId = Number.parseInt(String(req.body?.foodId ?? ""), 10);
    const roomCode = String(req.body?.roomCode ?? "").trim();
    if (!Number.isFinite(foodId) || !/^\d{6}$/.test(roomCode)) {
      return res.status(400).json({
        ok: false,
        error: "Select an active food test and enter its six-digit room code.",
      });
    }
    if (req.auth.role === "tester" && req.access?.kioskNumber == null) return res.status(403).json({ ok: false, code: "KIOSK_UNASSIGNED", error: "Ask an administrator or operator to assign your account to a kiosk." });
    if (req.auth.role === "tester" && !req.access?.kioskEnabled) {
      return res.status(403).json({ ok: false, code: "KIOSK_DISABLED", error: "This kiosk was disabled by an administrator." });
    }

    try {
      const [rows] = await pool.query(
        `
        SELECT
          tr.testing_room_id,
          tr.room_code,
          tr.food_id,
          tr.created_by,
          tr.status,
          tr.created_at,
          tr.ended_at,
          fp.name AS food_name,
          fp.category AS food_category,
          fp.image_url AS food_image_url,
          0 AS sessions_total,
          0 AS sessions_active
        FROM testing_rooms tr
        JOIN food_products fp ON fp.food_id = tr.food_id
        WHERE tr.food_id = ?
          AND tr.room_code = ?
          AND tr.status = 'active'
        LIMIT 1
        `,
        [foodId, roomCode],
      );
      if (rows.length === 0) {
        return res.status(404).json({
          ok: false,
          error: "The room code does not match the selected active food test.",
        });
      }
      return res.json({
        ok: true,
        room: serializeTestingRoom(rows[0], true),
      });
    } catch (err) {
      console.error("POST /api/testing-rooms/validate error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    }
  });

  app.post("/api/testing-rooms", async (req, res) => {
    const foodId = Number.parseInt(String(req.body?.foodId ?? ""), 10);
    const createdBy = Number(req.auth.id);
    if (!Number.isFinite(foodId)) {
      return res.status(400).json({
        ok: false,
        error: "foodId is required.",
      });
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [foods] = await connection.query(
        "SELECT food_id FROM food_products WHERE food_id = ? FOR UPDATE",
        [foodId],
      );
      if (foods.length === 0) {
        await connection.rollback();
        return res.status(404).json({ ok: false, error: "Food not found." });
      }

      const [existing] = await connection.query(
        `
        SELECT testing_room_id
        FROM testing_rooms
        WHERE food_id = ? AND status = 'active'
        ORDER BY created_at DESC
        LIMIT 1
        `,
        [foodId],
      );
      let roomId;
      let created = false;
      if (existing.length > 0) {
        roomId = Number(existing[0].testing_room_id);
      } else {
        let roomCode = "";
        for (let attempt = 0; attempt < 20; attempt += 1) {
          const candidate = String(
            Math.floor(100000 + Math.random() * 900000),
          );
          const [matches] = await connection.query(
            "SELECT testing_room_id FROM testing_rooms WHERE room_code = ? LIMIT 1",
            [candidate],
          );
          if (matches.length === 0) {
            roomCode = candidate;
            break;
          }
        }
        if (!roomCode) {
          throw new Error("Could not generate a unique room code.");
        }
        const [result] = await connection.query(
          `
          INSERT INTO testing_rooms (room_code, food_id, created_by, status)
          VALUES (?, ?, ?, 'active')
          `,
          [roomCode, foodId, createdBy],
        );
        roomId = Number(result.insertId);
        created = true;
      }
      await connection.commit();

      const rows = await listTestingRooms("active");
      const room = rows.find(
        (row) => Number(row.testing_room_id) === roomId,
      );
      return res.status(created ? 201 : 200).json({
        ok: true,
        created,
        room: room ? serializeTestingRoom(room, true) : null,
      });
    } catch (err) {
      await connection.rollback();
      console.error("POST /api/testing-rooms error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    } finally {
      connection.release();
    }
  });

  app.post("/api/testing-rooms/:roomId/complete", async (req, res) => {
    const roomId = Number.parseInt(req.params.roomId, 10);
    if (!Number.isFinite(roomId)) {
      return res.status(400).json({ ok: false, error: "Invalid room ID." });
    }

    try {
      const [[counts]] = await pool.query(
        `
        SELECT COUNT(*) AS active_count
        FROM sessions
        WHERE testing_room_id = ? AND status = 'active'
        `,
        [roomId],
      );
      if (Number(counts?.active_count ?? 0) > 0) {
        return res.status(409).json({
          ok: false,
          error: "Complete all active tester sessions before ending this food test.",
        });
      }

      const [result] = await pool.query(
        `
        UPDATE testing_rooms
        SET status = 'completed', ended_at = NOW()
        WHERE testing_room_id = ? AND status = 'active'
        `,
        [roomId],
      );
      if (result.affectedRows === 0) {
        return res.status(404).json({
          ok: false,
          error: "Active testing room not found.",
        });
      }
      return res.json({ ok: true });
    } catch (err) {
      console.error("POST /api/testing-rooms/:roomId/complete error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    }
  });

  // Start a new session for a given food/user (used by Camera Setup / Video Monitoring)
  app.post("/api/sessions/start", async (req, res) => {
    const {
      userId,
      foodId,
      participantId,
      kioskId,
      browserKioskId,
      agentKioskId,
      roomCode,
    } = req.body ?? {};
    const requestedUserId = Number.parseInt(String(userId ?? ""), 10);
    const uId =
      req.auth.role === "tester" ? Number(req.auth.id) : requestedUserId;
    const fId = Number.parseInt(String(foodId ?? ""), 10);
    let pId =
      participantId == null || participantId === ""
        ? null
        : Number.parseInt(String(participantId), 10);
    const kId = kioskId == null || kioskId === "" ? null : Number.parseInt(String(kioskId), 10);
    const browserKiosk =
      typeof browserKioskId === "string" && browserKioskId.trim()
        ? browserKioskId.trim()
        : typeof agentKioskId === "string" && agentKioskId.trim()
          ? agentKioskId.trim()
          : null;
    let normalizedRoomCode =
      typeof roomCode === "string" ? roomCode.trim() : "";
    let testerConsentPreferences = null;

    if (!Number.isFinite(uId) || !Number.isFinite(fId) || (pId != null && !Number.isFinite(pId)) || (kId != null && !Number.isFinite(kId))) {
      return res.status(400).json({ ok: false, error: "userId, foodId, and optional participantId/kioskId are required." });
    }
    if (req.auth.role === "tester") {
      if (req.access?.kioskNumber == null) return res.status(403).json({ ok: false, code: "KIOSK_UNASSIGNED", error: "Your account is not assigned to a kiosk." });
      if (!req.access?.kioskEnabled) return res.status(403).json({ ok: false, code: "KIOSK_DISABLED", error: "This kiosk was disabled by an administrator." });
      if (!req.access?.cameraEnabled) return res.status(403).json({ ok: false, code: "CAMERA_DISABLED", error: "Recording is disabled for this kiosk by an administrator." });
    }

    try {
      const targetAccess = await getAccessRow(uId);
      if (targetAccess?.role === "tester" && (targetAccess.kiosk_number == null || !targetAccess.kiosk_enabled)) {
        return res.status(403).json({ ok: false, code: targetAccess.kiosk_number == null ? "KIOSK_UNASSIGNED" : "KIOSK_DISABLED", error: "The taster must be assigned to an enabled kiosk before starting." });
      }
      if (req.auth.role === "tester") {
        const [[participant]] = await pool.query(
          "SELECT participant_id FROM participants WHERE LOWER(email) = LOWER(?) LIMIT 1",
          [req.auth.email],
        );
        pId = participant ? Number(participant.participant_id) : null;
      }

      let testingRoomId = null;
      if (!normalizedRoomCode && req.auth.role !== "tester") {
        const [active] = await pool.query("SELECT room_code FROM testing_rooms WHERE food_id = ? AND status = 'active' ORDER BY testing_room_id DESC LIMIT 1", [fId]);
        if (active.length) normalizedRoomCode = String(active[0].room_code);
      }
      if (normalizedRoomCode) {
        const [roomRows] = await pool.query(
          `
          SELECT testing_room_id, food_id
          FROM testing_rooms
          WHERE room_code = ? AND status = 'active'
          LIMIT 1
          `,
          [normalizedRoomCode],
        );
        if (roomRows.length === 0) {
          return res.status(409).json({
            ok: false,
            error: "This food testing room is no longer active.",
          });
        }
        if (Number(roomRows[0].food_id) !== fId) {
          return res.status(409).json({
            ok: false,
            error: "The room code does not match the selected food.",
          });
        }
        testingRoomId = Number(roomRows[0].testing_room_id);
      } else if (browserKiosk) {
        return res.status(400).json({
          ok: false,
          error: "A valid active testing room is required.",
        });
      }

      if (req.auth.role === "tester" && normalizedRoomCode) {
        const answers = req.body?.consentAnswers;
        const version = String(req.body?.consentVersion || "");
        testerConsentPreferences = await readPreferences();
        const expectedVersion = makeConsentVersion(testerConsentPreferences);
        const expectedKeys = Object.keys(testerConsentPreferences.consent).sort();
        const answerKeys = answers && typeof answers === "object" ? Object.keys(answers).sort() : [];
        if (version !== expectedVersion || expectedKeys.join("|") !== answerKeys.join("|") || Object.entries(answers || {}).some(([key, answer]) => typeof answer !== "boolean" || (testerConsentPreferences.consent[key]?.required !== false && answer !== true))) {
          return res.status(409).json({ ok: false, error: "Please review and accept the current consent form before starting your session." });
        }
      }

      // A reconnect, refresh, or repeated Start click must resume the same
      // active room session instead of splitting one tasting into duplicates.
      const [existingSessions] = await pool.query(
        `SELECT s.session_id, s.start_time, fp.name AS food_name
         FROM sessions s
         JOIN food_products fp ON fp.food_id = s.food_id
         WHERE s.user_id = ?
           AND s.food_id = ?
           AND s.testing_room_id <=> ?
           AND s.status = 'active'
           AND s.invalidated_at IS NULL
         ORDER BY s.session_id DESC
         LIMIT 1`,
        [uId, fId, testingRoomId],
      );
      if (existingSessions.length) {
        const existing = existingSessions[0];
        return res.json({
          ok: true,
          resumed: true,
          session: {
            id: Number(existing.session_id),
            userId: uId,
            kioskId: kId,
            participantId: pId,
            foodId: fId,
            testingRoomId,
            roomCode: normalizedRoomCode || null,
            browserKioskId: browserKiosk,
            status: "active",
            startTime: toIsoOrNull(existing.start_time),
          },
          food: { id: fId, name: String(existing.food_name) },
        });
      }

      const [result] = await pool.query(
        `
        INSERT INTO sessions
          (user_id, kiosk_id, participant_id, food_id, testing_room_id, kiosk_number_snapshot, start_time, status)
        VALUES (?, ?, ?, ?, ?, (SELECT kiosk_number FROM users WHERE user_id = ?), NOW(), 'active')
      `,
        [uId, kId, pId, fId, testingRoomId, uId]
      );
      const sessionId = Number(result.insertId);

      if (req.auth.role === "tester" && normalizedRoomCode && testerConsentPreferences) {
        const consentVersion = makeConsentVersion(testerConsentPreferences);
        try {
          await pool.query(
            `INSERT INTO session_consents
              (session_id, user_id, participant_id, device_id, consent_version, consent_copy, consent_answers, health_screening, dietary_restrictions)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
            [sessionId, uId, pId, String(browserKiosk || `tester-${uId}`).slice(0, 128), consentVersion,
              JSON.stringify({ page: testerConsentPreferences.consentPage, checklist: testerConsentPreferences.consent }), JSON.stringify(req.body.consentAnswers), JSON.stringify({ legacyRoomConsent: true })],
          );
        } catch (consentError) {
          await pool.query("DELETE FROM sessions WHERE session_id = ?", [sessionId]);
          throw consentError;
        }
      }

      if (browserKiosk) {
        try {
          await pool.query(
            `INSERT INTO system_logs (session_id, log_type, message) VALUES (?, 'info', ?)`,
            [sessionId, `Session started by browser kiosk ${browserKiosk}.`],
          );
        } catch (logErr) {
          console.warn("Failed to write browser kiosk start log:", logErr?.message || logErr);
        }
      }

      return res.json({
        ok: true,
        resumed: false,
        session: {
          id: sessionId,
          userId: uId,
          kioskId: kId,
          participantId: pId,
          foodId: fId,
          testingRoomId,
          roomCode: normalizedRoomCode || null,
          browserKioskId: browserKiosk,
          status: "active",
          startTime: new Date().toISOString(),
        },
        food: testerConsentPreferences
          ? { id: fId, name: String((await pool.query("SELECT name FROM food_products WHERE food_id = ? LIMIT 1", [fId]))[0][0]?.name || "") }
          : undefined,
      });
    } catch (err) {
      console.error("POST /api/sessions/start error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    }
  });

  // Let a tester device discover a session assigned by an operator from the
  // kiosk monitor. Consent.tsx uses this when no session was handed off in
  // the same browser's localStorage.
  app.get("/api/sessions/booth/active", async (req, res) => {
    if (req.auth.role !== "tester") {
      return res.status(403).json({ ok: false, error: "This endpoint is for tester accounts." });
    }
    try {
      const [[row]] = await pool.query(
        `SELECT s.session_id, s.user_id, s.participant_id, s.food_id, s.status, s.start_time,
                tr.room_code, fp.name AS food_name
         FROM sessions s
         JOIN food_products fp ON fp.food_id = s.food_id
         LEFT JOIN testing_rooms tr ON tr.testing_room_id = s.testing_room_id
         WHERE s.user_id = ? AND s.status = 'active'
         ORDER BY s.start_time DESC, s.session_id DESC
         LIMIT 1`,
        [Number(req.auth.id)],
      );
      if (!row) return res.json({ ok: true, session: null, food: null });
      return res.json({
        ok: true,
        session: {
          id: Number(row.session_id),
          userId: Number(row.user_id),
          participantId: row.participant_id == null ? null : Number(row.participant_id),
          foodId: Number(row.food_id),
          roomCode: row.room_code == null ? null : String(row.room_code),
          status: String(row.status), interruptionReason: row.admin_end_reason,
          startTime: toIsoOrNull(row.start_time),
        },
        food: { name: String(row.food_name) },
      });
    } catch (err) {
      console.error("GET /api/sessions/booth/active error:", err);
      return res.status(500).json({ ok: false, error: "Could not find an active session." });
    }
  });

  app.post("/api/consent", async (req, res) => {
    const sessionId = Number.parseInt(String(req.body?.sessionId ?? ""), 10);
    const deviceId = String(req.body?.deviceId ?? "").trim();
    const consentVersion = String(req.body?.consentVersion ?? "").trim();
    const consentAnswers = req.body?.consent;
    const screening = req.body?.ethics;
    const dietaryRestrictions = String(req.body?.dietaryRestrictions ?? "").trim() || null;
    const requiredConsent = consentAnswers && typeof consentAnswers === "object" ? Object.entries(consentAnswers) : [];
    const requiredScreening = ["foodAllergies", "intolerances", "medicalDietary", "religiousCultural", "healthToday", "recentFoodMedication"];
    let consentPreferences;
    try { consentPreferences = await readPreferences(); }
    catch { return res.status(500).json({ ok: false, error: "Could not verify the current consent form." }); }

    if (!Number.isFinite(sessionId) || !deviceId || !consentVersion || req.body?.facialRecording !== true ||
        !consentAnswers || requiredConsent.length !== Object.keys(consentPreferences.consent).length || requiredConsent.some(([key, answer]) => typeof answer !== "boolean" || (consentPreferences.consent[key]?.required !== false && answer !== true)) ||
        !screening || requiredScreening.some((key) => typeof screening[key] !== "boolean")) {
      return res.status(400).json({ ok: false, error: "Complete all consent and health screening questions before continuing." });
    }
    if (req.auth.role !== "tester") {
      return res.status(403).json({ ok: false, error: "Consent must be recorded by the taster assigned to the session." });
    }

    try {
      const currentPreferences = consentPreferences;
      const currentConsentVersion = makeConsentVersion(currentPreferences);
      if (consentVersion !== currentConsentVersion) return res.status(409).json({ ok: false, error: "The consent form changed. Refresh and review the updated form before continuing." });
      const [[session]] = await pool.query(
        `SELECT session_id, user_id, participant_id, status, start_time
         FROM sessions WHERE session_id = ? LIMIT 1`,
        [sessionId],
      );
      if (!session) return res.status(404).json({ ok: false, error: "Session not found." });
      if (Number(session.user_id) !== Number(req.auth.id)) {
        return res.status(403).json({ ok: false, error: "This session belongs to another taster." });
      }
      if (session.status !== "active") {
        return res.status(409).json({ ok: false, error: "This session is no longer active." });
      }
      if (req.body?.participantId != null && Number(req.body.participantId) !== Number(session.participant_id)) {
        return res.status(409).json({ ok: false, error: "The taster profile does not match this session." });
      }

      await pool.query(
        `INSERT INTO session_consents
          (session_id, user_id, participant_id, device_id, consent_version, consent_copy, consent_answers, health_screening, dietary_restrictions)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
          participant_id = VALUES(participant_id), device_id = VALUES(device_id),
          consent_version = VALUES(consent_version), consent_copy = VALUES(consent_copy), consent_answers = VALUES(consent_answers),
          health_screening = VALUES(health_screening), dietary_restrictions = VALUES(dietary_restrictions),
          recorded_at = CURRENT_TIMESTAMP`,
        [
          sessionId,
          Number(req.auth.id),
          session.participant_id == null ? null : Number(session.participant_id),
          deviceId.slice(0, 128),
          consentVersion.slice(0, 32),
          JSON.stringify({ page: currentPreferences.consentPage, checklist: currentPreferences.consent }),
          JSON.stringify(consentAnswers),
          JSON.stringify({ answers: screening, details: req.body?.ethicsDetails ?? null }),
          dietaryRestrictions,
        ],
      );

      if (session.participant_id != null && dietaryRestrictions) {
        await pool.query("UPDATE participants SET dietary_restrictions = ? WHERE participant_id = ?", [dietaryRestrictions, Number(session.participant_id)]);
      }
      return res.json({ ok: true, sessionStartTime: toIsoOrNull(session.start_time) });
    } catch (err) {
      console.error("POST /api/consent error:", err);
      return res.status(500).json({ ok: false, error: "Failed to save consent. Please try again." });
    }
  });

  // Get a session + its food (used by Camera Session UI)
  app.get("/api/sessions/:sessionId", async (req, res) => {
    const sessionId = Number.parseInt(req.params.sessionId, 10);
    if (!Number.isFinite(sessionId)) {
      return res.status(400).json({ ok: false, error: "Invalid sessionId." });
    }

    try {
      const [rows] = await pool.query(
        `
        SELECT
          s.session_id,
          (SELECT COUNT(*) FROM sessions numbered WHERE numbered.food_id = s.food_id AND numbered.session_id <= s.session_id) AS display_number,
          s.user_id,
          s.participant_id,
          s.food_id,
          s.status,
          s.invalidated_at,
          s.start_time,
          s.end_time,
          tr.room_code,
          sc.consent_id,
          fp.name AS food_name,
          fp.category AS food_category,
          fp.image_url AS food_image_url
        FROM sessions s
        LEFT JOIN testing_rooms tr ON tr.testing_room_id = s.testing_room_id
        LEFT JOIN session_consents sc ON sc.session_id = s.session_id
        LEFT JOIN food_products fp ON fp.food_id = s.food_id
        WHERE s.session_id = ?
        LIMIT 1
      `,
        [sessionId]
      );

      if (rows.length === 0) {
        return res.status(404).json({ ok: false, error: "Session not found." });
      }

      const r = rows[0];

      return res.json({
        ok: true,
        session: {
          id: Number(r.session_id),
          userId: Number(r.user_id),
          participantId: r.participant_id == null ? null : Number(r.participant_id),
          foodId: Number(r.food_id),
          status: r.status,
          invalidatedAt: toIsoOrNull(r.invalidated_at),
          startTime: toIsoOrNull(r.start_time),
          endTime: toIsoOrNull(r.end_time),
          roomCode: r.room_code == null ? null : String(r.room_code),
          hasConsent: r.consent_id != null,
        },
        food: r.food_name
          ? {
              id: Number(r.food_id),
              name: String(r.food_name),
              category: String(r.food_category ?? ""),
              imageUrl: r.food_image_url == null ? null : String(r.food_image_url),
            }
          : null,
      });
    } catch (err) {
      console.error("GET /api/sessions/:sessionId error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    }
  });

  // Processing health used by the recording screens.

  // Validate the session, then queue the frame for Kubernetes FER processing.
  app.post(
    "/api/sessions/:sessionId/frames",
    prepareSessionFrameUpload,
    (req, res, next) => {
      uploadSessionFrame(req, res, (err) => {
        if (err) {
          return res.status(400).json({ ok: false, error: err.message || "Upload failed." });
        }
        next();
      });
    },
    async (req, res) => {
      const sessionId = req._frameSessionId;
      if (!req.file?.buffer) {
        return res.status(400).json({ ok: false, error: "Missing frame (multipart field name: frame)." });
      }

      try {
        const [[sess]] = await pool.query(`SELECT status, invalidated_at FROM sessions WHERE session_id = ? LIMIT 1`, [sessionId]);
        if (!sess) {
          return res.status(404).json({ ok: false, error: "Session not found." });
        }
        if (sess.status !== "active") {
          return res.status(409).json({ ok: false, error: "Session is not active; cannot record frames." });
        }
        if (sess.invalidated_at) return res.status(409).json({ ok: false, error: "Session was invalidated; recording is disabled." });
        if (req.auth.role === "tester" && (!req.access?.kioskEnabled || !req.access?.cameraEnabled)) {
          return res.status(403).json({ ok: false, code: !req.access?.kioskEnabled ? "KIOSK_DISABLED" : "CAMERA_DISABLED", error: "Recording is disabled for this kiosk by an administrator." });
        }
        // Frame traffic also renews the shared deadline, including legacy recording pages.
        const serverNow = Date.now();
        sessionLastFrameActivity.set(Number(sessionId), serverNow);
        if (req.auth.role === "tester") testerLastFrameAt.set(Number(req.auth.id), serverNow);
        for (const room of rooms.values()) {
          for (const [peerId, entry] of room) {
            if (entry.status?.status === "recording" && Number(entry.status.sessionId) === Number(sessionId)) {
              io.to(peerId).emit("session-reconnect-lease", {
                sessionId: Number(sessionId), serverNow, deadline: serverNow + TESTER_RECONNECT_TIMEOUT_MS,
              });
            }
          }
        }


        const kioskId =
          String(req.body?.kiosk_id || req.body?.kioskId || `session-${sessionId}`).trim();
        const centralResponse = await fetch(`${CENTRAL_SERVER_URL}/api/ingest/frame`, {
          method: "POST",
          signal: AbortSignal.timeout(6000),
          headers: {
            "Content-Type": "application/json",
            ...(INTERNAL_API_TOKEN
              ? { "X-Internal-Token": INTERNAL_API_TOKEN }
              : {}),
          },
          body: JSON.stringify({
            kiosk_id: kioskId,
            session_id: String(sessionId),
            frame: req.file.buffer.toString("base64"),
            timestamp: new Date().toISOString(),
          }),
        });
        const queued = await centralResponse.json().catch(() => null);
        if (!centralResponse.ok) {
          const error =
            queued?.detail || queued?.error || `Central API HTTP ${centralResponse.status}`;
          return res.status(centralResponse.status).json({ ok: false, error });
        }

        return res.status(202).json({
          ok: true,
          queued: true,
          frameId: queued?.frame_id ?? null,
          processing: "kubernetes-fer-workers",
        });
      } catch (err) {
        console.error("POST /api/sessions/:sessionId/frames error:", err);
        return res.status(500).json({ ok: false, error: "Server error." });
      }
    }
  );

  // Full session detail for the results page (frame logs, system logs, survey results)
  app.post("/api/sessions/:sessionId/invalidate", async (req, res) => {
    const id = Number.parseInt(req.params.sessionId, 10);
    if (!Number.isFinite(id)) return res.status(400).json({ ok: false, error: "Invalid session id." });
    try {
      const [result] = await pool.query("UPDATE sessions SET invalidated_at = COALESCE(invalidated_at, CURRENT_TIMESTAMP) WHERE session_id = ?", [id]);
      if (!result.affectedRows) return res.status(404).json({ ok: false, error: "Session not found." });
      const [[row]] = await pool.query("SELECT invalidated_at FROM sessions WHERE session_id = ?", [id]);
      return res.json({ ok: true, session: { invalidatedAt: toIsoOrNull(row.invalidated_at) } });
    } catch (err) { console.error("Session invalidation failed:", err); return res.status(500).json({ ok: false, error: "Could not invalidate session." }); }
  });

  app.post("/api/sessions/:sessionId/revalidate", async (req, res) => {
    const id = Number.parseInt(req.params.sessionId, 10);
    if (!Number.isFinite(id)) return res.status(400).json({ ok: false, error: "Invalid session id." });
    try {
      const [result] = await pool.query("UPDATE sessions SET invalidated_at = NULL WHERE session_id = ?", [id]);
      if (!result.affectedRows) return res.status(404).json({ ok: false, error: "Session not found." });
      return res.json({ ok: true, session: { invalidatedAt: null } });
    } catch (err) { console.error("Session revalidation failed:", err); return res.status(500).json({ ok: false, error: "Could not revalidate session." }); }
  });

  app.get("/api/sessions/:sessionId/export", async (req, res) => {
    const id = Number.parseInt(req.params.sessionId, 10);
    if (!Number.isFinite(id)) return res.status(400).json({ ok: false, error: "Invalid session id." });
    try {
      const [[s]] = await pool.query(`SELECT s.session_id,s.status,s.start_time,s.end_time,s.invalidated_at,fp.name food_name,fp.category food_category,p.name participant_label,p.age participant_age,p.gender participant_gender FROM sessions s LEFT JOIN food_products fp ON fp.food_id=s.food_id LEFT JOIN participants p ON p.participant_id=s.participant_id WHERE s.session_id=?`, [id]);
      if (!s) return res.status(404).json({ ok: false, error: "Session not found." });
      const [[survey]] = await pool.query("SELECT color_rating,flavor_aroma_rating,salt_sweet_rating,texture_rating,final_overall_rating,remarks FROM survey_results WHERE session_id=? LIMIT 1", [id]);
      const [[stats]] = await pool.query(`SELECT COUNT(*) total_frames,AVG(confidence_score) mean_confidence,AVG(hedonic_score) mean_hedonic,SUM(face_detected=1) face_count,SUM(hedonic_score>=0.75) positive_count,SUM(hedonic_score>=0.5 AND hedonic_score<0.75) neutral_count,SUM(hedonic_score<0.5) negative_count FROM frame_logs WHERE session_id=?`, [id]);
      return res.json({ ok:true, session:{id:Number(s.session_id),status:s.status,invalidatedAt:toIsoOrNull(s.invalidated_at),startTime:toIsoOrNull(s.start_time),endTime:toIsoOrNull(s.end_time),foodName:s.food_name,foodCategory:s.food_category,participantLabel:s.participant_label,participantAge:s.participant_age==null?null:Number(s.participant_age),participantGender:s.participant_gender}, survey:survey?.final_overall_rating==null?null:survey, frameSummary:{totalFrames:Number(stats.total_frames||0),meanConfidence:stats.mean_confidence==null?null:Number(stats.mean_confidence),meanHedonicOutOf9:stats.mean_hedonic==null?null:Number(stats.mean_hedonic)*8+1,faceDetectedCount:Number(stats.face_count||0),positiveCount:Number(stats.positive_count||0),neutralCount:Number(stats.neutral_count||0),negativeCount:Number(stats.negative_count||0)} });
    } catch(err) { console.error("Session export failed:",err); return res.status(500).json({ok:false,error:"Could not export session."}); }
  });

  app.get("/api/foods/:foodId/export", async (req, res) => {
    const id = Number.parseInt(req.params.foodId, 10);
    if (!Number.isFinite(id)) return res.status(400).json({ ok:false,error:"Invalid food id." });
    try {
      const [[food]] = await pool.query("SELECT food_id,name,category FROM food_products WHERE food_id=?",[id]);
      if (!food) return res.status(404).json({ok:false,error:"Food not found."});
      const [rows] = await pool.query(`SELECT s.session_id,s.status,s.start_time,s.end_time,s.invalidated_at,p.name participant_label,p.age participant_age,p.gender participant_gender,COUNT(DISTINCT fl.frame_log_id) frame_count,MAX(sr.final_overall_rating) survey_overall,AVG(fl.hedonic_score) mean_fer_hedonic,AVG(fl.confidence_score) mean_fer_confidence FROM sessions s LEFT JOIN participants p ON p.participant_id=s.participant_id LEFT JOIN frame_logs fl ON fl.session_id=s.session_id LEFT JOIN survey_results sr ON sr.session_id=s.session_id WHERE s.food_id=? GROUP BY s.session_id,p.name,p.age,p.gender ORDER BY s.session_id DESC`,[id]);
      const [surveys] = await pool.query(`SELECT s.session_id,p.name participant_label,p.age,p.gender,sr.color_rating,sr.flavor_aroma_rating,sr.salt_sweet_rating,sr.texture_rating,sr.final_overall_rating,sr.remarks FROM survey_results sr JOIN sessions s ON s.session_id=sr.session_id LEFT JOIN participants p ON p.participant_id=s.participant_id WHERE s.food_id=? AND s.invalidated_at IS NULL`,[id]);
      const valid = rows.filter(r=>!r.invalidated_at);
      const score=valid.flatMap(r=>r.mean_fer_hedonic==null?[]:[Number(r.mean_fer_hedonic)]);
      const conf=valid.flatMap(r=>r.mean_fer_confidence==null?[]:[Number(r.mean_fer_confidence)]);
      return res.json({ok:true,food:{id:Number(food.food_id),name:food.name,category:food.category},sessions:rows.map(r=>({sessionId:Number(r.session_id),status:r.status,startTime:toIsoOrNull(r.start_time),endTime:toIsoOrNull(r.end_time),invalidatedAt:toIsoOrNull(r.invalidated_at),validity:r.invalidated_at?"Invalidated":"Valid",participantLabel:r.participant_label,participantAge:r.participant_age==null?null:Number(r.participant_age),participantGender:r.participant_gender,frameCount:Number(r.frame_count||0),hasSurvey:r.survey_overall!=null,surveyOverall:r.survey_overall==null?null:Number(r.survey_overall),meanFerHedonic:r.mean_fer_hedonic==null?null:Number(r.mean_fer_hedonic),meanFerConfidence:r.mean_fer_confidence==null?null:Number(r.mean_fer_confidence)})),surveys:surveys.map(r=>({sessionId:Number(r.session_id),participantLabel:r.participant_label,age:r.age==null?null:Number(r.age),gender:r.gender,colorRating:r.color_rating==null?null:Number(r.color_rating),flavorAromaRating:r.flavor_aroma_rating==null?null:Number(r.flavor_aroma_rating),saltSweetRating:r.salt_sweet_rating==null?null:Number(r.salt_sweet_rating),textureRating:r.texture_rating==null?null:Number(r.texture_rating),finalOverallRating:Number(r.final_overall_rating),remarks:r.remarks})),ferSummary:{validSessionCount:valid.length,frameCount:valid.reduce((n,r)=>n+Number(r.frame_count||0),0),meanHedonic:score.length?score.reduce((a,b)=>a+b,0)/score.length:null,meanConfidence:conf.length?conf.reduce((a,b)=>a+b,0)/conf.length:null,positiveCount:0,neutralCount:0,negativeCount:0}});
    } catch(err) { console.error("Food export failed:",err); return res.status(500).json({ok:false,error:"Could not export food report."}); }
  });

  app.get("/api/sessions/:sessionId/details", async (req, res) => {
    const sessionId = Number.parseInt(req.params.sessionId, 10);
    if (!Number.isFinite(sessionId)) {
      return res.status(400).json({ ok: false, error: "Invalid sessionId." });
    }

    try {
      const [[sessionRow]] = await pool.query(
        `
        SELECT
          s.session_id,
          (SELECT COUNT(*) FROM sessions numbered WHERE numbered.food_id = s.food_id AND numbered.session_id <= s.session_id) AS display_number,
          s.user_id,
          s.participant_id,
          s.food_id,
          s.status,
          s.invalidated_at,
          s.start_time,
          s.end_time,
          fp.name AS food_name,
          fp.category AS food_category,
          fp.image_url AS food_image_url,
          COALESCE(p.tester_label, p.name, u.username) AS tester_label,
          p.dietary_restrictions AS participant_dietary_restrictions
        FROM sessions s
        LEFT JOIN food_products fp ON fp.food_id = s.food_id
        LEFT JOIN users u ON u.user_id = s.user_id
        LEFT JOIN participants p ON p.participant_id = s.participant_id
        WHERE s.session_id = ?
        LIMIT 1
        `,
        [sessionId]
      );

      if (!sessionRow) {
        return res.status(404).json({ ok: false, error: "Session not found." });
      }

      const [[frameStatsRow]] = await pool.query(
        `
        SELECT
          COUNT(*) AS total_frames,
          AVG(confidence_score) AS mean_confidence,
          AVG(hedonic_score) AS mean_hedonic
        FROM frame_logs
        WHERE session_id = ?
        `,
        [sessionId]
      );

      const [frameRows] = await pool.query(
        `
        SELECT
          frame_log_id,
          timestamp,
          face_detected,
          confidence_score,
          hedonic_score,
          frame_image_url
        FROM frame_logs
        WHERE session_id = ?
        ORDER BY timestamp ASC
        `,
        [sessionId]
      );

      const [systemRows] = await pool.query(
        `
        SELECT
          log_type,
          message,
          created_at
        FROM system_logs
        WHERE session_id = ?
        ORDER BY created_at ASC
        `,
        [sessionId]
      );

      const [[surveyRow]] = await pool.query(
        `
        SELECT
          p.age AS participant_age,
          p.gender AS participant_gender,
          color_rating,
          flavor_aroma_rating,
          salt_sweet_rating,
          texture_rating,
          final_overall_rating,
          remarks
        FROM sessions s
        LEFT JOIN survey_results sr ON sr.session_id = s.session_id
        LEFT JOIN participants p ON p.participant_id = s.participant_id
        WHERE s.session_id = ?
        LIMIT 1
        `,
        [sessionId]
      );

      return res.json({
        ok: true,
        session: {
          id: Number(sessionRow.session_id),
          displayNumber: Number(sessionRow.display_number),
          userId: Number(sessionRow.user_id),
          participantId: sessionRow.participant_id == null ? null : Number(sessionRow.participant_id),
          foodId: Number(sessionRow.food_id),
          status: sessionRow.status,
          invalidatedAt: toIsoOrNull(sessionRow.invalidated_at),
          retentionStatus: "active",
          startTime: toIsoOrNull(sessionRow.start_time),
          endTime: toIsoOrNull(sessionRow.end_time),
        },
        food: sessionRow.food_name
          ? {
              id: Number(sessionRow.food_id),
              name: String(sessionRow.food_name),
              category: String(sessionRow.food_category ?? ""),
              imageUrl: sessionRow.food_image_url == null ? null : String(sessionRow.food_image_url),
            }
          : null,
        participant: {
          id: sessionRow.participant_id == null ? null : Number(sessionRow.participant_id),
          testerLabel: sessionRow.tester_label == null ? `Tester ${sessionRow.user_id}` : String(sessionRow.tester_label),
          dietaryRestrictions: sessionRow.participant_dietary_restrictions == null
            ? null
            : String(sessionRow.participant_dietary_restrictions),
        },
        metrics: {
          totalFrames: Number(frameStatsRow?.total_frames ?? 0),
          meanConfidence:
            frameStatsRow?.mean_confidence == null ? null : Number(frameStatsRow.mean_confidence),
          // hedonic_score is stored 0..1 in frame_logs; convert to 0..1, then the frontend scales to /10.
          meanHedonic: frameStatsRow?.mean_hedonic == null ? null : Number(frameStatsRow.mean_hedonic),
        },
        frameLogs: (frameRows ?? []).map((r) => ({
          frameLogId: Number(r.frame_log_id),
          timestamp: toIsoOrNull(r.timestamp),
          faceDetected: r.face_detected == null ? null : Boolean(r.face_detected),
          confidenceScore: r.confidence_score == null ? null : Number(r.confidence_score),
          hedonicScore: r.hedonic_score == null ? null : Number(r.hedonic_score),
          frameImageUrl: r.frame_image_url == null ? null : String(r.frame_image_url),
        })),
        systemLogs: (systemRows ?? []).map((r) => ({
          logType: r.log_type,
          message: String(r.message ?? ""),
          createdAt: toIsoOrNull(r.created_at),
        })),
        surveyResults: surveyRow
          ? {
              age: surveyRow.participant_age == null ? null : Number(surveyRow.participant_age),
              gender: surveyRow.participant_gender == null ? null : String(surveyRow.participant_gender),
              colorRating: surveyRow.color_rating == null ? null : Number(surveyRow.color_rating),
              flavorAromaRating:
                surveyRow.flavor_aroma_rating == null ? null : Number(surveyRow.flavor_aroma_rating),
              saltSweetRating:
                surveyRow.salt_sweet_rating == null ? null : Number(surveyRow.salt_sweet_rating),
              textureRating:
                surveyRow.texture_rating == null ? null : Number(surveyRow.texture_rating),
              finalOverallRating:
                surveyRow.final_overall_rating == null ? null : Number(surveyRow.final_overall_rating),
              remarks: surveyRow.remarks == null ? null : String(surveyRow.remarks),
            }
          : null,
      });
    } catch (err) {
      console.error("GET /api/sessions/:sessionId/details error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    }
  });

  // A low-bandwidth monitoring fallback for networks that block direct WebRTC.
  // Frame files require statistics or monitoring access.
  app.get("/api/sessions/:sessionId/latest-frame", async (req, res) => {
    const sessionId = Number.parseInt(req.params.sessionId, 10);
    if (!Number.isFinite(sessionId)) {
      return res.status(400).json({ ok: false, error: "Invalid sessionId." });
    }
    try {
      const [[frame]] = await pool.query(
        `SELECT frame_log_id, timestamp, frame_image_url
         FROM frame_logs
         WHERE session_id = ? AND frame_image_url IS NOT NULL
         ORDER BY timestamp DESC, frame_log_id DESC
         LIMIT 1`,
        [sessionId],
      );
      res.setHeader("Cache-Control", "no-store");
      if (!frame) return res.json({ ok: true, frame: null });
      return res.json({
        ok: true,
        frame: {
          id: Number(frame.frame_log_id),
          timestamp: toIsoOrNull(frame.timestamp),
          imageUrl: String(frame.frame_image_url),
        },
      });
    } catch (err) {
      console.error("Latest monitoring frame failed:", err);
      return res.status(500).json({ ok: false, error: "Could not load the latest monitoring frame." });
    }
  });

  app.delete("/api/sessions/:sessionId/frames/:frameLogId", async (req, res) => {
    const sessionId = Number.parseInt(req.params.sessionId, 10);
    const frameLogId = Number.parseInt(req.params.frameLogId, 10);
    if (!Number.isFinite(sessionId) || !Number.isFinite(frameLogId)) {
      return res.status(400).json({ ok: false, error: "Invalid session or frame ID." });
    }

    let connection;
    let frameImageUrl = null;
    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();
      const [[frame]] = await connection.query(
        `SELECT frame_image_url FROM frame_logs WHERE session_id = ? AND frame_log_id = ? FOR UPDATE`,
        [sessionId, frameLogId],
      );
      if (!frame) {
        await connection.rollback();
        return res.status(404).json({ ok: false, error: "Frame not found in this session." });
      }

      frameImageUrl = frame.frame_image_url == null ? null : String(frame.frame_image_url);
      const frameFileId = frameImageUrl
        ? path.basename(frameImageUrl, path.extname(frameImageUrl))
        : "";
      if (/^[A-Za-z0-9_-]+$/.test(frameFileId)) {
        await connection.query(
          "DELETE FROM emotion_results WHERE session_id = ? AND frame_id = ?",
          [String(sessionId), frameFileId],
        );
      }
      await connection.query(
        "DELETE FROM frame_logs WHERE session_id = ? AND frame_log_id = ?",
        [sessionId, frameLogId],
      );

      const [[metrics]] = await connection.query(
        `SELECT COUNT(*) AS total_frames, AVG(confidence_score) AS mean_confidence,
                AVG(hedonic_score) AS mean_hedonic
         FROM frame_logs WHERE session_id = ?`,
        [sessionId],
      );
      await connection.commit();
      if (frameImageUrl) await removeUploadedFiles([frameImageUrl]);

      return res.json({
        ok: true,
        metrics: {
          totalFrames: Number(metrics?.total_frames ?? 0),
          meanConfidence: metrics?.mean_confidence == null ? null : Number(metrics.mean_confidence),
          meanHedonic: metrics?.mean_hedonic == null ? null : Number(metrics.mean_hedonic),
        },
      });
    } catch (err) {
      if (connection) await connection.rollback();
      console.error("DELETE /api/sessions/:sessionId/frames/:frameLogId error:", err);
      return res.status(500).json({ ok: false, error: "Failed to delete frame." });
    } finally {
      connection?.release();
    }
  });

  // Stop an active session (used by Stop Recording -> Survey)
  app.post("/api/sessions/:sessionId/stop", async (req, res) => {
    const sessionId = Number.parseInt(req.params.sessionId, 10);
    if (!Number.isFinite(sessionId)) {
      return res.status(400).json({ ok: false, error: "Invalid sessionId." });
    }

    try {
      const [result] = await pool.query(
        `
        UPDATE sessions
        SET end_time = COALESCE(end_time, NOW()),
            status = 'pending'
        WHERE session_id = ?
      `,
        [sessionId]
      );

      if (result.affectedRows === 0) {
        return res.status(404).json({ ok: false, error: "Session not found." });
      }

      // Fetch the updated row to return to the client
      const [[row]] = await pool.query(
        `
        SELECT
          session_id,
          user_id,
          participant_id,
          food_id,
          status,
          start_time,
          end_time
        FROM sessions
        WHERE session_id = ?
        LIMIT 1
      `,
        [sessionId]
      );

      return res.json({
        ok: true,
        session: {
          id: Number(row.session_id),
          userId: Number(row.user_id),
          participantId: row.participant_id == null ? null : Number(row.participant_id),
          foodId: Number(row.food_id),
          status: row.status,
          startTime: toIsoOrNull(row.start_time),
          endTime: toIsoOrNull(row.end_time),
        },
      });
    } catch (err) {
      console.error("POST /api/sessions/:sessionId/stop error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    }
  });

  // Update session status from session detail header control
  app.patch("/api/sessions/:sessionId/status", async (req, res) => {
    const sessionId = Number.parseInt(req.params.sessionId, 10);
    if (!Number.isFinite(sessionId)) {
      return res.status(400).json({ ok: false, error: "Invalid sessionId." });
    }
    const statusRaw = req.body?.status;
    const status = typeof statusRaw === "string" ? statusRaw.trim().toLowerCase() : "";
    if (!allowedSessionStatuses.has(status)) {
      return res.status(400).json({
        ok: false,
        error: "status must be one of pending, active, completed, cancelled.",
      });
    }

    try {
      const [result] = await pool.query(
        `
        UPDATE sessions
        SET status = ?,
            end_time = CASE
              WHEN ? = 'completed' AND end_time IS NULL THEN NOW()
              ELSE end_time
            END
        WHERE session_id = ?
      `,
        [status, status, sessionId]
      );
      if (result.affectedRows === 0) {
        return res.status(404).json({ ok: false, error: "Session not found." });
      }

      const [[row]] = await pool.query(
        `
        SELECT session_id, user_id, participant_id, food_id, status, start_time, end_time
        FROM sessions
        WHERE session_id = ?
        LIMIT 1
      `,
        [sessionId]
      );
      return res.json({
        ok: true,
        session: {
          id: Number(row.session_id),
          userId: Number(row.user_id),
          participantId: row.participant_id == null ? null : Number(row.participant_id),
          foodId: Number(row.food_id),
          status: row.status,
          startTime: toIsoOrNull(row.start_time),
          endTime: toIsoOrNull(row.end_time),
        },
      });
    } catch (err) {
      console.error("PATCH /api/sessions/:sessionId/status error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    }
  });

  app.delete("/api/sessions/:sessionId", async (req, res) => {
    const sessionId = Number.parseInt(req.params.sessionId, 10);
    if (!Number.isFinite(sessionId)) {
      return res.status(400).json({ ok: false, error: "Invalid sessionId." });
    }
    try {
      const [frames] = await pool.query(
        "SELECT frame_image_url FROM frame_logs WHERE session_id = ?",
        [sessionId],
      );
      const [result] = await pool.query(`DELETE FROM sessions WHERE session_id = ?`, [sessionId]);
      if (result.affectedRows === 0) {
        return res.status(404).json({ ok: false, error: "Session not found." });
      }
      await removeUploadedFiles(frames.map((frame) => frame.frame_image_url));
      return res.json({ ok: true });
    } catch (err) {
      console.error("DELETE /api/sessions/:sessionId error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    }
  });

  // Submit survey results for a session (one row per session via UNIQUE(session_id))
  app.post("/api/sessions/:sessionId/survey", async (req, res) => {
    const sessionId = Number.parseInt(req.params.sessionId, 10);
    if (!Number.isFinite(sessionId)) {
      return res.status(400).json({ ok: false, error: "Invalid sessionId." });
    }

    const {
      colorRating,
      flavorAromaRating,
      saltSweetRating,
      textureRating,
      finalOverallRating,
      remarks,
    } = req.body ?? {};

    const toIntOrNull = (v) => {
      if (v == null || v === "") return null;
      const n = Number(v);
      if (!Number.isFinite(n)) return null;
      return Math.round(n);
    };

    const toTrimmedOrNull = (v) => {
      if (typeof v !== "string") return null;
      const t = v.trim();
      return t.length ? t : null;
    };

    const colorInt = toIntOrNull(colorRating);
    const flavorInt = toIntOrNull(flavorAromaRating);
    const saltInt = toIntOrNull(saltSweetRating);
    const textureInt = toIntOrNull(textureRating);
    const finalInt = toIntOrNull(finalOverallRating);

    // Require all five ratings from the UI (matches the form design).
    if (
      colorInt == null ||
      flavorInt == null ||
      saltInt == null ||
      textureInt == null ||
      finalInt == null
    ) {
      return res.status(400).json({
        ok: false,
        error: "All ratings (Color, Flavor/Aroma, Salt/Sweet, Texture, Overall) are required.",
      });
    }

    // Basic range check (DB also enforces 1..9).
    for (const [k, n] of [
      ["colorRating", colorInt],
      ["flavorAromaRating", flavorInt],
      ["saltSweetRating", saltInt],
      ["textureRating", textureInt],
      ["finalOverallRating", finalInt],
    ]) {
      if (n < 1 || n > 9) {
        return res.status(400).json({ ok: false, error: `${k} must be between 1 and 9.` });
      }
    }

    const remarksVal = toTrimmedOrNull(remarks);

    let connection;
    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();
      const [[sessionRow]] = await connection.query(
        `SELECT session_id FROM sessions WHERE session_id = ? LIMIT 1 FOR UPDATE`,
        [sessionId]
      );

      if (!sessionRow) {
        await connection.rollback();
        return res.status(404).json({ ok: false, error: "Session not found." });
      }

      await connection.query(
        `
        INSERT INTO survey_results (
          session_id,
          color_rating, flavor_aroma_rating, salt_sweet_rating,
          texture_rating, final_overall_rating,
          remarks
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          color_rating = VALUES(color_rating),
          flavor_aroma_rating = VALUES(flavor_aroma_rating),
          salt_sweet_rating = VALUES(salt_sweet_rating),
          texture_rating = VALUES(texture_rating),
          final_overall_rating = VALUES(final_overall_rating),
          remarks = VALUES(remarks)
      `,
        [
          sessionId,
          colorInt,
          flavorInt,
          saltInt,
          textureInt,
          finalInt,
          remarksVal,
        ]
      );

      // Completion and the required survey commit together. A failed survey
      // can never leave the session marked complete. A session an administrator
      // ended (camera/kiosk disabled or "End live session") keeps its survey
      // answers but stays incomplete.
      await connection.query(
        `UPDATE sessions
         SET status = IF(admin_end_reason IS NULL, 'completed', status),
             end_time = COALESCE(end_time, NOW())
         WHERE session_id = ?`,
        [sessionId],
      );
      await connection.commit();

      return res.json({ ok: true, sessionId });
    } catch (err) {
      if (connection) await connection.rollback();
      console.error("POST /api/sessions/:sessionId/survey error:", err);
      return res.status(500).json({ ok: false, error: "Server error." });
    } finally {
      connection?.release();
    }
  });

  app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, '../index.html'));
  });

  http.listen(port, '0.0.0.0', () => {
    const networks = os.networkInterfaces();
    console.log('\n=== Network Interfaces ===');
    let validIPs = [];
    Object.keys(networks).forEach(name => {
      networks[name].forEach(net => {
        if (net.family === 'IPv4' && !net.internal) {
          validIPs.push({ interface: name, ip: net.address });
          console.log(`\n${name}:`);
          console.log(`  IP: ${net.address}`);
        }
      });
    });
    const protocol = (http.constructor.name === 'Server' && http._events && http._tlsOptions) || http.constructor.name === 'Server' ? 'https' : 'http';
    console.log('\n=== Connection URLs ===');
    if (validIPs.length > 0) {
      console.log('\n📱 For mobile devices:');
      validIPs.forEach(({ ip }) => console.log(`  https://${ip}:${port}`));
    }
    console.log('\n💻 Local: https://localhost:' + port);
    if (validIPs.length > 0) console.log('\n✅ Recommended: https://' + validIPs[0].ip + ':' + port);
    console.log('\n=== Server is running ===\n');
  });

}

start().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
