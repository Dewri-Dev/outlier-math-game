/* OUTLIER — Zero-dependency Real-Time Multiplayer + Static Server (SSE + POST) */
"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");

// Load shared math & prompt logic (single source of truth with the browser)
const MathUtils = require("./js/math-parser.js");
globalThis.MathUtils = MathUtils;
const PromptBank = require("./js/prompts.js");
const Store = require("./store.js");

const PORT = Number(process.env.PORT) || 8123;
const HOST = process.env.HOST || "0.0.0.0";
const PUBLIC_DIR = __dirname;
const GOOGLE_CLIENT_ID = (process.env.GOOGLE_CLIENT_ID || "").trim();
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || "nayandewri2004@gmail.com").trim().toLowerCase();
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");
const SESSION_COOKIE = "outlier_session";
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days
const PLAYER_COLORS = ["#e11d48", "#2563eb", "#0d9488", "#d97706", "#7c3aed", "#059669", "#db2777", "#0284c7"];
const MAX_PLAYERS = 8;
const ROOM_TTL_MS = 1000 * 60 * 60 * 2; // 2 hours idle cleanup
const REVEAL_AUTO_ADVANCE_MS = 4000; // Auto-advance 4s after reveal so host never has to tap Next
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no ambiguous 0/O/1/I

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

const rooms = new Map();
const presenceClients = new Map(); // connId -> { res, vid, name, email, isGuest, mode, connectedAt }
const seenVisitors = new Set(); // vid strings since process start
let peakOnline = 0;

/* ── Signed Session Helpers (HMAC-SHA256, zero dependencies) ── */
function signSessionToken(payload) {
  const data = Object.assign({}, payload, { exp: Date.now() + SESSION_TTL_MS });
  const encoded = Buffer.from(JSON.stringify(data), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", SESSION_SECRET).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

function verifySessionToken(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expected = crypto.createHmac("sha256", SESSION_SECRET).update(encoded).digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    if (!parsed || !parsed.sub || !parsed.exp || parsed.exp < Date.now()) return null;
    return parsed;
  } catch (_) {
    return null;
  }
}

function parseCookies(req) {
  const raw = req.headers.cookie || "";
  const out = {};
  raw.split(";").forEach((part) => {
    const idx = part.indexOf("=");
    if (idx === -1) return;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    out[k] = decodeURIComponent(v);
  });
  return out;
}

function getSessionFromReq(req) {
  const auth = req.headers.authorization || "";
  if (auth.startsWith("Bearer ")) {
    const t = auth.slice(7).trim();
    const s = verifySessionToken(t);
    if (s) return s;
  }
  const cookies = parseCookies(req);
  if (cookies[SESSION_COOKIE]) {
    return verifySessionToken(cookies[SESSION_COOKIE]);
  }
  return null;
}

function isAdminSession(session) {
  return Boolean(session && session.email && String(session.email).toLowerCase() === ADMIN_EMAIL);
}

function buildSessionCookie(token, req) {
  const isHttps = req.headers["x-forwarded-proto"] === "https" || process.env.NODE_ENV === "production";
  const maxAge = Math.floor(SESSION_TTL_MS / 1000);
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isHttps ? "; Secure" : ""}`;
}

function clearSessionCookie() {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

async function verifyGoogleIdToken(idToken) {
  if (!GOOGLE_CLIENT_ID) {
    throw new Error("Google Sign-In is not configured on this server yet (missing GOOGLE_CLIENT_ID).");
  }
  if (!idToken || typeof idToken !== "string") {
    throw new Error("Missing Google credential token.");
  }
  const url = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`;
  const res = await fetch(url);
  const info = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(info.error_description || "Invalid Google token.");
  }
  if (info.aud !== GOOGLE_CLIENT_ID) {
    throw new Error("Google token audience mismatch.");
  }
  if (info.email_verified !== "true" && info.email_verified !== true) {
    throw new Error("Google account email is not verified.");
  }
  const iss = String(info.iss || "");
  if (iss !== "accounts.google.com" && iss !== "https://accounts.google.com") {
    throw new Error("Invalid Google token issuer.");
  }
  return {
    sub: String(info.sub),
    email: String(info.email).toLowerCase(),
    name: sanitizeName(info.name || info.email.split("@")[0], "Player"),
    picture: info.picture || null,
  };
}

function getPresenceStats() {
  const online = presenceClients.size;
  if (online > peakOnline) peakOnline = online;
  const lb = Store.getLeaderboard("depth", 1);
  return {
    online,
    visits: seenVisitors.size,
    peak: peakOnline,
    activeRooms: rooms.size,
    totalPlayers: lb.totalPlayers,
    totalGames: lb.totalGames,
  };
}

function broadcastPresence() {
  const payload = `data: ${JSON.stringify(getPresenceStats())}\n\n`;
  for (const [id, entry] of presenceClients.entries()) {
    try {
      entry.res.write(payload);
    } catch (_) {
      presenceClients.delete(id);
    }
  }
}

/* ── Helpers ── */
function getLanAddresses() {
  const nets = os.networkInterfaces();
  const urls = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      const isV4 = net.family === "IPv4" || net.family === 4;
      if (isV4 && !net.internal) {
        urls.push(`http://${net.address}:${PORT}`);
      }
    }
  }
  return urls;
}

function generateRoomCode() {
  for (let tries = 0; tries < 50; tries++) {
    let code = "";
    for (let i = 0; i < 4; i++) {
      code += CODE_CHARS[crypto.randomInt(0, CODE_CHARS.length)];
    }
    if (!rooms.has(code)) return code;
  }
  return crypto.randomBytes(3).toString("hex").toUpperCase();
}

function generatePlayerId() {
  return crypto.randomBytes(8).toString("hex");
}

function sanitizeName(raw, fallback) {
  const cleaned = String(raw || "").trim().replace(/\s+/g, " ").slice(0, 16);
  return cleaned || fallback;
}

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(
    status,
    Object.assign(
      {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      },
      extraHeaders
    )
  );
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 16384) {
        reject(new Error("Body too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!body.trim()) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch (_) {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function clearRoomTimer(room) {
  if (room.timer) {
    clearTimeout(room.timer);
    room.timer = null;
  }
}

function safeExamplesForMissed(prompt) {
  try {
    if (Array.isArray(prompt.fallbackExamples) && prompt.fallbackExamples.length) {
      return prompt.fallbackExamples;
    }
    if (prompt.id.startsWith("eq-")) {
      return [{ tier: "Tip", val: "Mix +, −, ×, ÷" }, { tier: "Tip", val: "Use parentheses ( )" }];
    }
    if (prompt.id.startsWith("mul-") || prompt.id.startsWith("diff-")) {
      return prompt.score({ parsed: [2, 10], normalized: "—", collisionKey: "—" }).examples || [];
    }
    if (prompt.id.startsWith("3sum-")) {
      return prompt.score({ parsed: [1, 2, 3], normalized: "—", collisionKey: "—" }).examples || [];
    }
    if (prompt.id.startsWith("frac-")) {
      return prompt.score({ parsed: { num: 2, den: 4, k: 2 }, normalized: "—", collisionKey: "—" }).examples || [];
    }
    if (prompt.id.startsWith("sq-")) {
      return prompt.score({ parsed: { n: 37, root: 6 }, normalized: "—", collisionKey: "—" }).examples || [];
    }
    return prompt.score({ parsed: 123, normalized: "—", collisionKey: "—" }).examples || [];
  } catch (_) {
    return [];
  }
}

/* ── Room Snapshot (never leaks other players' secret answers before reveal!) ── */
function parseCustomRounds(val, fallback = 5) {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n) || n < 1) return fallback;
  return MathUtils.clamp(n, 1, 30);
}

function parseCustomRoundTime(val, fallback = 30) {
  if (val === 0 || val === "0") return 0;
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return fallback;
  if (n <= 0) return 0;
  return MathUtils.clamp(n, 5, 300);
}

function parseCategories(val) {
  if (!Array.isArray(val)) return [];
  const valid = new Set(PromptBank.ALL_CATEGORIES || []);
  return Array.from(new Set(val.filter((c) => typeof c === "string" && valid.has(c))));
}

function buildRoomSnapshot(room, viewerId) {
  const prompt = room.prompts[room.roundIdx] || null;
  const players = room.players.map((p) => {
    const sub = room.submissions.get(p.id);
    return {
      id: p.id,
      name: p.name,
      color: p.color,
      score: p.score,
      collisions: p.collisions,
      outliers: p.outliers,
      isHost: p.id === room.hostId,
      connected: p.connected,
      locked: Boolean(sub),
      myAnswer: p.id === viewerId && sub ? sub.answer : undefined,
    };
  });

  const snap = {
    code: room.code,
    phase: room.phase, // 'lobby' | 'round' | 'reveal' | 'summary'
    hostId: room.hostId,
    seed: room.seed,
    totalRounds: room.totalRounds,
    roundTime: room.roundTime, // 0 = zen / no timer
    categories: room.categories || [],
    roundIdx: room.roundIdx,
    endsAt: room.endsAt,
    advanceAt: room.advanceAt || null,
    serverTime: Date.now(),
    players,
    lockedCount: room.submissions.size,
    prompt:
      room.phase === "round" || room.phase === "reveal"
        ? prompt
          ? {
              id: prompt.id,
              category: prompt.category,
              eyebrow: prompt.eyebrow,
              text: prompt.text,
              constraint: prompt.constraint || "",
              placeholder: prompt.placeholder || "Type your answer…",
              formatTip: prompt.formatTip || "Press Enter to lock in",
              hint: prompt.hint || "",
            }
          : null
        : null,
    reveal: room.phase === "reveal" ? room.lastReveal : null,
  };
  return snap;
}

function broadcastRoom(room) {
  room.updatedAt = Date.now();
  for (const [playerId, res] of room.clients.entries()) {
    try {
      const payload = JSON.stringify(buildRoomSnapshot(room, playerId));
      res.write(`data: ${payload}\n\n`);
    } catch (_) {
      room.clients.delete(playerId);
    }
  }
}

/* ── Room Lifecycle ── */
function startRound(room) {
  clearRoomTimer(room);
  room.phase = "round";
  room.advanceAt = null;
  room.submissions = new Map();
  room.lastReveal = null;
  if (room.roundTime > 0) {
    room.endsAt = Date.now() + room.roundTime * 1000;
    room.timer = setTimeout(() => {
      if (room.phase === "round") resolveRound(room);
    }, room.roundTime * 1000 + 250);
  } else {
    room.endsAt = null;
  }
  broadcastRoom(room);
}

function advanceRound(room) {
  clearRoomTimer(room);
  room.advanceAt = null;
  if (room.phase !== "reveal") return;
  if (room.roundIdx >= room.totalRounds - 1) {
    room.phase = "summary";
    // Record finished Online Room results into the persistent leaderboard
    if (!room.resultsRecorded) {
      room.resultsRecorded = true;
      const topScore = Math.max(0, ...room.players.map((p) => p.score || 0));
      for (const p of room.players) {
        const key = p.accountKey || `guest:room-${p.id}`;
        Store.recordGameResult({
          playerKey: key,
          name: p.name,
          isGuest: !p.accountKey,
          mode: "online",
          points: p.score || 0,
          outliers: p.outliers || 0,
          won: topScore > 0 && (p.score || 0) === topScore,
        });
      }
      broadcastPresence();
    }
    broadcastRoom(room);
  } else {
    room.roundIdx += 1;
    startRound(room);
  }
}

function resolveRound(room) {
  clearRoomTimer(room);
  room.endsAt = null;
  const prompt = room.prompts[room.roundIdx];
  const entries = [];
  const counts = {};

  for (const p of room.players) {
    const sub = room.submissions.get(p.id);
    if (!sub || !sub.ok) {
      entries.push({
        playerId: p.id,
        name: p.name,
        color: p.color,
        answer: sub ? sub.answer : "Time's up",
        collisionKey: null,
        baseScore: 0,
        finalScore: 0,
        collided: false,
        tier: { id: "missed", label: sub && sub.skipped ? "SKIPPED" : "TIME UP", color: "#475569", emoji: "⬛" },
        insight: "",
      });
    } else {
      if (sub.collisionKey) {
        counts[sub.collisionKey] = (counts[sub.collisionKey] || 0) + 1;
      }
      entries.push({
        playerId: p.id,
        name: p.name,
        color: p.color,
        answer: sub.answer,
        collisionKey: sub.collisionKey,
        baseScore: sub.score,
        finalScore: sub.score,
        collided: false,
        tier: sub.tier,
        insight: sub.insight,
      });
    }
  }

  let hadCollision = false;
  for (const e of entries) {
    if (e.collisionKey && counts[e.collisionKey] > 1) {
      e.collided = true;
      hadCollision = true;
      e.finalScore = Math.round(e.baseScore * 0.5);
      const pl = room.players.find((p) => p.id === e.playerId);
      if (pl) pl.collisions += 1;
    }
    const pl = room.players.find((p) => p.id === e.playerId);
    if (pl) {
      pl.score += e.finalScore;
      if (e.tier.id === "outlier" && !e.collided) pl.outliers += 1;
    }
  }

  entries.sort((a, b) => b.finalScore - a.finalScore);
  const firstWithEx = [...room.submissions.values()].find((s) => s.examples && s.examples.length);
  room.lastReveal = {
    hadCollision,
    roundIdx: room.roundIdx,
    totalRounds: room.totalRounds,
    results: entries,
    examples: firstWithEx ? firstWithEx.examples : safeExamplesForMissed(prompt),
  };
  room.phase = "reveal";
  room.advanceAt = Date.now() + REVEAL_AUTO_ADVANCE_MS;
  room.timer = setTimeout(() => {
    if (room.phase === "reveal") advanceRound(room);
  }, REVEAL_AUTO_ADVANCE_MS);
  broadcastRoom(room);
}

function maybeAutoResolve(room) {
  if (room.phase !== "round" || room.players.length === 0) return;
  const activePlayers = room.players.filter((p) => p.connected);
  const targetList = activePlayers.length > 0 ? activePlayers : room.players;
  const allLocked = targetList.every((p) => room.submissions.has(p.id));
  if (allLocked) {
    resolveRound(room);
  }
}

function removePlayerFromRoom(room, playerId) {
  const clientRes = room.clients.get(playerId);
  if (clientRes) {
    try {
      clientRes.end();
    } catch (_) {}
    room.clients.delete(playerId);
  }
  const idx = room.players.findIndex((p) => p.id === playerId);
  if (idx === -1) return;
  room.players.splice(idx, 1);
  room.submissions.delete(playerId);

  if (room.players.length === 0) {
    clearRoomTimer(room);
    rooms.delete(room.code);
    return;
  }

  if (room.hostId === playerId) {
    room.hostId = room.players[0].id;
  }
  if (room.phase === "round") {
    maybeAutoResolve(room);
  }
  broadcastRoom(room);
}

/* ── Periodic Cleanup of Idle Rooms ── */
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms.entries()) {
    if (now - room.updatedAt > ROOM_TTL_MS && room.clients.size === 0) {
      clearRoomTimer(room);
      rooms.delete(code);
    }
  }
}, 1000 * 60 * 10).unref();

/* ── Keepalive Ping for SSE ── */
setInterval(() => {
  for (const room of rooms.values()) {
    for (const [playerId, res] of room.clients.entries()) {
      try {
        res.write(": ping\n\n");
      } catch (_) {
        room.clients.delete(playerId);
      }
    }
  }
  for (const [connId, entry] of presenceClients.entries()) {
    try {
      entry.res.write(": ping\n\n");
    } catch (_) {
      presenceClients.delete(connId);
    }
  }
}, 18000).unref();

/* ── API Router ── */
async function handleApi(req, res, url) {
  const pathname = url.pathname;

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    });
    return res.end();
  }

  // Public app config (Google Sign-In Client ID & storage mode)
  if (pathname === "/api/config" && req.method === "GET") {
    return sendJson(res, 200, {
      googleClientId: GOOGLE_CLIENT_ID || null,
      hasGoogleAuth: Boolean(GOOGLE_CLIENT_ID),
      storage: Store.storageInfo(),
    });
  }

  // Server LAN URLs
  if (pathname === "/api/server-info" && req.method === "GET") {
    return sendJson(res, 200, {
      port: PORT,
      lanUrls: getLanAddresses(),
    });
  }

  // Live site stats snapshot
  if (pathname === "/api/stats" && req.method === "GET") {
    return sendJson(res, 200, getPresenceStats());
  }

  // Google Sign-In verification
  if (pathname === "/api/auth/google" && req.method === "POST") {
    const body = await readJsonBody(req);
    try {
      const profile = await verifyGoogleIdToken(body.credential);
      let user = Store.upsertGoogleUser(profile);
      if (body.localStats && typeof body.localStats === "object") {
        user = Store.mergeStatsIntoUser(user.key, body.localStats) || user;
      }
      const token = signSessionToken({ sub: profile.sub, email: profile.email, key: user.key });
      return sendJson(
        res,
        200,
        {
          ok: true,
          token,
          user: Object.assign({}, Store.publicUserView(user), { email: user.email }),
          isAdmin: profile.email === ADMIN_EMAIL,
        },
        { "Set-Cookie": buildSessionCookie(token, req) }
      );
    } catch (err) {
      return sendJson(res, 401, { error: err.message || "Google sign-in failed." });
    }
  }

  // Logout
  if (pathname === "/api/auth/logout" && req.method === "POST") {
    return sendJson(res, 200, { ok: true }, { "Set-Cookie": clearSessionCookie() });
  }

  // Current account profile & cloud save
  if (pathname === "/api/account/me" && req.method === "GET") {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(res, 200, { user: null, isAdmin: false });
    let user = Store.getUser(session.key || `g:${session.sub}`);
    if (!user) {
      user = Store.upsertGoogleUser({ sub: session.sub, email: session.email, name: session.email.split("@")[0] });
    }
    return sendJson(res, 200, {
      user: Object.assign({}, Store.publicUserView(user), { email: user.email }),
      isAdmin: isAdminSession(session),
    });
  }

  // Cloud save sync for signed-in Google accounts
  if (pathname === "/api/account/save" && req.method === "POST") {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(res, 401, { error: "Sign in with Google to save to the cloud." });
    const body = await readJsonBody(req);
    const key = session.key || `g:${session.sub}`;
    const updated = Store.mergeStatsIntoUser(key, body.stats || {});
    if (!updated) return sendJson(res, 404, { error: "Account not found." });
    return sendJson(res, 200, {
      ok: true,
      user: Object.assign({}, Store.publicUserView(updated), { email: updated.email }),
    });
  }

  // Public leaderboard (no emails leaked)
  if (pathname === "/api/leaderboard" && req.method === "GET") {
    const cat = String(url.searchParams.get("category") || "depth").toLowerCase();
    const allowed = ["depth", "points", "blitz", "wins"];
    const category = allowed.includes(cat) ? cat : "depth";
    const session = getSessionFromReq(req);
    const viewerKey = session ? session.key || `g:${session.sub}` : url.searchParams.get("viewerKey") || null;
    const lb = Store.getLeaderboard(category, 50, viewerKey);
    return sendJson(res, 200, Object.assign({}, lb, { online: presenceClients.size }));
  }

  // Record Solo Dive / Blitz result on leaderboard
  if (pathname === "/api/leaderboard/submit" && req.method === "POST") {
    const body = await readJsonBody(req);
    const session = getSessionFromReq(req);
    const mode = body.mode === "blitz" ? "blitz" : "solo";
    const cleanGuest = String(body.guestId || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40);
    const playerKey = session ? session.key || `g:${session.sub}` : cleanGuest ? `guest:${cleanGuest}` : null;
    if (!playerKey) return sendJson(res, 400, { error: "Missing player identity." });

    const u = Store.recordGameResult({
      playerKey,
      name: sanitizeName(body.name, session ? "Player" : "Guest"),
      isGuest: !session,
      mode,
      depth: Math.min(Math.max(0, Number(body.depth) || 0), 30000),
      blitzScore: Math.min(Math.max(0, Number(body.blitzScore) || 0), 200000),
      outliers: Math.min(Math.max(0, Number(body.outliers) || 0), 100),
    });
    broadcastPresence();
    return sendJson(res, 200, { ok: true, user: Store.publicUserView(u) });
  }

  // Live "Online Now" SSE stream (works across Home, Solo, Blitz, & Online Rooms)
  if (pathname === "/api/presence" && req.method === "GET") {
    const vid = String(url.searchParams.get("vid") || "").slice(0, 48) || generatePlayerId();
    const session = getSessionFromReq(req);
    const connId = generatePlayerId();
    const name = sanitizeName(url.searchParams.get("name"), session ? session.email.split("@")[0] : "Guest");
    const mode = String(url.searchParams.get("mode") || "Home").slice(0, 32);
    seenVisitors.add(vid);
    if (seenVisitors.size > 50000) seenVisitors.clear();

    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });

    presenceClients.set(connId, {
      res,
      vid,
      name,
      email: session ? session.email : null,
      isGuest: !session,
      mode,
      connectedAt: Date.now(),
    });
    broadcastPresence();

    req.on("close", () => {
      const existing = presenceClients.get(connId);
      if (existing && existing.res === res) {
        presenceClients.delete(connId);
        broadcastPresence();
      }
    });
    return;
  }

  // Update live presence metadata (current screen/mode or display name)
  if (pathname === "/api/presence/update" && req.method === "POST") {
    const body = await readJsonBody(req);
    const vid = String(body.vid || "").slice(0, 48);
    const session = getSessionFromReq(req);
    let updated = false;
    for (const entry of presenceClients.values()) {
      if (vid && entry.vid === vid) {
        if (body.name) entry.name = sanitizeName(body.name, entry.name);
        if (body.mode) entry.mode = String(body.mode).slice(0, 32);
        if (session) {
          entry.email = session.email;
          entry.isGuest = false;
        }
        updated = true;
      }
    }
    return sendJson(res, 200, { ok: true, updated });
  }

  // ADMIN OVERVIEW (strictly restricted to verified Google session matching ADMIN_EMAIL)
  if (pathname === "/api/admin/overview" && req.method === "GET") {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(res, 401, { error: "Admin sign-in required." });
    if (!isAdminSession(session)) return sendJson(res, 403, { error: "Forbidden: admin access only." });

    const onlineUsers = [];
    for (const [connId, entry] of presenceClients.entries()) {
      onlineUsers.push({
        connId,
        name: entry.name,
        email: entry.email,
        isGuest: entry.isGuest,
        mode: entry.mode,
        connectedAt: entry.connectedAt,
      });
    }
    const activeRooms = [];
    for (const r of rooms.values()) {
      activeRooms.push({
        code: r.code,
        phase: r.phase,
        roundIdx: r.roundIdx,
        totalRounds: r.totalRounds,
        roundTime: r.roundTime,
        players: r.players.map((p) => ({ name: p.name, score: p.score, connected: p.connected, isHost: p.id === r.hostId })),
      });
    }
    return sendJson(res, 200, {
      adminEmail: ADMIN_EMAIL,
      storage: Store.storageInfo(),
      stats: getPresenceStats(),
      onlineUsers,
      activeRooms,
      users: Store.getAllUsersForAdmin(),
      serverTime: Date.now(),
    });
  }

  // Create room
  if (pathname === "/api/rooms" && req.method === "POST") {
    const body = await readJsonBody(req);
    const code = generateRoomCode();
    const playerId = generatePlayerId();
    const totalRounds = parseCustomRounds(body.rounds, 5);
    const roundTime = parseCustomRoundTime(body.roundTime, 30);
    const categories = parseCategories(body.categories);
    const seed = 1000 + crypto.randomInt(0, 9000);

    const session = getSessionFromReq(req);
    const cleanGuest = String(body.guestId || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40);
    const accountKey = session ? session.key || `g:${session.sub}` : cleanGuest ? `guest:${cleanGuest}` : null;
    const player = {
      id: playerId,
      accountKey,
      name: sanitizeName(body.name, "Host"),
      color: PLAYER_COLORS[0],
      score: 0,
      collisions: 0,
      outliers: 0,
      connected: true,
    };

    const room = {
      code,
      hostId: playerId,
      phase: "lobby",
      seed,
      totalRounds,
      roundTime,
      categories,
      prompts: [],
      roundIdx: 0,
      endsAt: null,
      advanceAt: null,
      resultsRecorded: false,
      timer: null,
      players: [player],
      submissions: new Map(),
      lastReveal: null,
      clients: new Map(),
      updatedAt: Date.now(),
    };
    rooms.set(code, room);
    return sendJson(res, 201, {
      code,
      playerId,
      state: buildRoomSnapshot(room, playerId),
      lanUrls: getLanAddresses(),
    });
  }

  // Match /api/rooms/:code/...
  const m = pathname.match(/^\/api\/rooms\/([A-Za-z0-9]{4,8})(?:\/([a-z-]+))?$/);
  if (!m) return sendJson(res, 404, { error: "Not found" });

  const code = m[1].toUpperCase();
  const action = m[2] || "";
  const room = rooms.get(code);
  if (!room) {
    return sendJson(res, 404, { error: `Room "${code}" not found. Check the code and try again.` });
  }

  // GET /api/rooms/:code/events?playerId=...
  if (action === "events" && req.method === "GET") {
    const playerId = url.searchParams.get("playerId") || "";
    const player = room.players.find((p) => p.id === playerId);
    if (!player) return sendJson(res, 404, { error: "Player not in room." });

    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });

    player.connected = true;
    room.clients.set(playerId, res);
    res.write(`data: ${JSON.stringify(buildRoomSnapshot(room, playerId))}\n\n`);
    broadcastRoom(room);

    req.on("close", () => {
      if (room.clients.get(playerId) === res) {
        room.clients.delete(playerId);
      }
      const p = room.players.find((x) => x.id === playerId);
      if (p) {
        p.connected = false;
        broadcastRoom(room);
      }
    });
    return;
  }

  // GET /api/rooms/:code
  if (!action && req.method === "GET") {
    const playerId = url.searchParams.get("playerId") || "";
    return sendJson(res, 200, { state: buildRoomSnapshot(room, playerId) });
  }

  if (req.method !== "POST") return sendJson(res, 405, { error: "Method not allowed" });
  const body = await readJsonBody(req);

  // Join room
  if (action === "join") {
    if (room.players.length >= MAX_PLAYERS) {
      return sendJson(res, 400, { error: `Room is full (max ${MAX_PLAYERS} players).` });
    }
    const playerId = generatePlayerId();
    const color = PLAYER_COLORS[room.players.length % PLAYER_COLORS.length];
    const session = getSessionFromReq(req);
    const cleanGuest = String(body.guestId || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40);
    const accountKey = session ? session.key || `g:${session.sub}` : cleanGuest ? `guest:${cleanGuest}` : null;
    const player = {
      id: playerId,
      accountKey,
      name: sanitizeName(body.name, `Player ${room.players.length + 1}`),
      color,
      score: 0,
      collisions: 0,
      outliers: 0,
      connected: true,
    };
    room.players.push(player);
    broadcastRoom(room);
    return sendJson(res, 200, {
      code,
      playerId,
      state: buildRoomSnapshot(room, playerId),
    });
  }

  // Update lobby settings (host only)
  if (action === "settings") {
    if (body.playerId !== room.hostId) return sendJson(res, 403, { error: "Only the host can change settings." });
    if (room.phase !== "lobby") return sendJson(res, 400, { error: "Cannot change settings mid-game." });
    if (body.rounds !== undefined) room.totalRounds = parseCustomRounds(body.rounds, room.totalRounds);
    if (body.roundTime !== undefined) room.roundTime = parseCustomRoundTime(body.roundTime, room.roundTime);
    if (body.categories !== undefined) room.categories = parseCategories(body.categories);
    broadcastRoom(room);
    return sendJson(res, 200, { ok: true, state: buildRoomSnapshot(room, body.playerId) });
  }

  // Start / Rematch (host only)
  if (action === "start") {
    if (body.playerId !== room.hostId) return sendJson(res, 403, { error: "Only the host can start the game." });
    room.seed = 1000 + crypto.randomInt(0, 9000);
    room.prompts = PromptBank.generateRun(room.seed, room.totalRounds, room.categories);
    room.roundIdx = 0;
    room.resultsRecorded = false;
    for (const p of room.players) {
      p.score = 0;
      p.collisions = 0;
      p.outliers = 0;
    }
    startRound(room);
    return sendJson(res, 200, { ok: true, state: buildRoomSnapshot(room, body.playerId) });
  }

  // Submit answer
  if (action === "submit") {
    const player = room.players.find((p) => p.id === body.playerId);
    if (!player) return sendJson(res, 404, { error: "Player not found." });
    if (room.phase !== "round") return sendJson(res, 400, { error: "Round is not active." });
    if (room.submissions.has(player.id)) return sendJson(res, 400, { error: "You already locked in!" });

    const prompt = room.prompts[room.roundIdx];
    const check = prompt.validate(body.answer);
    if (!check.ok) {
      return sendJson(res, 400, { error: check.error });
    }
    const graded = prompt.score(check);
    const tier = MathUtils.tierForScore(graded.score);
    room.submissions.set(player.id, {
      ok: true,
      skipped: false,
      answer: check.normalized,
      collisionKey: check.collisionKey,
      score: graded.score,
      tier,
      insight: graded.insight,
      examples: graded.examples,
    });
    broadcastRoom(room);
    maybeAutoResolve(room);
    return sendJson(res, 200, { ok: true, state: buildRoomSnapshot(room, player.id) });
  }

  // Skip round
  if (action === "skip") {
    const player = room.players.find((p) => p.id === body.playerId);
    if (!player) return sendJson(res, 404, { error: "Player not found." });
    if (room.phase !== "round") return sendJson(res, 400, { error: "Round is not active." });
    if (!room.submissions.has(player.id)) {
      room.submissions.set(player.id, { ok: false, skipped: true, answer: "Skipped" });
      broadcastRoom(room);
      maybeAutoResolve(room);
    }
    return sendJson(res, 200, { ok: true, state: buildRoomSnapshot(room, player.id) });
  }

  // Next round (host manual skip-wait)
  if (action === "next") {
    if (body.playerId !== room.hostId) return sendJson(res, 403, { error: "Only the host can advance." });
    if (room.phase !== "reveal") return sendJson(res, 400, { error: "Not on reveal screen." });
    advanceRound(room);
    return sendJson(res, 200, { ok: true, state: buildRoomSnapshot(room, body.playerId) });
  }

  // Leave room
  if (action === "leave") {
    removePlayerFromRoom(room, body.playerId);
    return sendJson(res, 200, { ok: true });
  }

  return sendJson(res, 404, { error: "Unknown action" });
}

/* ── Static File Server ── */
function serveStatic(req, res, url) {
  let reqPath = decodeURIComponent(url.pathname);
  if (reqPath === "/") reqPath = "/index.html";
  else if (reqPath === "/privacy" || reqPath === "/privacy/") reqPath = "/privacy.html";
  else if (reqPath === "/terms" || reqPath === "/terms/") reqPath = "/terms.html";
  const resolved = path.normalize(path.join(PUBLIC_DIR, reqPath));
  if (!resolved.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }
  fs.readFile(resolved, (err, data) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("Not found");
    }
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "Cache-Control": "no-cache",
    });
    res.end(data);
  });
}

/* ── Boot ── */
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
    } else {
      serveStatic(req, res, url);
    }
  } catch (err) {
    console.error("Server error:", err);
    if (!res.headersSent) sendJson(res, 500, { error: err.message || "Internal server error" });
  }
});

async function startServer() {
  await Store.init();
  server.listen(PORT, HOST, () => {
    console.log(`OUTLIER server running:`);
    console.log(`  Local:  http://127.0.0.1:${PORT}`);
    for (const u of getLanAddresses()) {
      console.log(`  Mobile: ${u}  (same Wi-Fi)`);
    }
  });
}

let shuttingDown = false;
async function gracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}, flushing store...`);
  try {
    await Store.close();
  } catch (err) {
    console.error("Error during shutdown flush:", err.message);
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 4000).unref();
}

process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("SIGINT", () => gracefulShutdown("SIGINT"));

startServer();
