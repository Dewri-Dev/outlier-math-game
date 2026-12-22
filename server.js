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

const PORT = Number(process.env.PORT) || 8123;
const HOST = process.env.HOST || "0.0.0.0";
const PUBLIC_DIR = __dirname;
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
const presenceClients = new Map(); // connId -> res
const seenVisitors = new Set(); // vid strings since process start
let peakOnline = 0;

function getPresenceStats() {
  const online = presenceClients.size;
  if (online > peakOnline) peakOnline = online;
  return {
    online,
    visits: seenVisitors.size,
    peak: peakOnline,
    activeRooms: rooms.size,
  };
}

function broadcastPresence() {
  const payload = `data: ${JSON.stringify(getPresenceStats())}\n\n`;
  for (const [id, res] of presenceClients.entries()) {
    try {
      res.write(payload);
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

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
  });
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
  for (const [connId, res] of presenceClients.entries()) {
    try {
      res.write(": ping\n\n");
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

  // Live "Online Now" SSE stream (works across Home, Solo, Blitz, & Online Rooms)
  if (pathname === "/api/presence" && req.method === "GET") {
    const vid = String(url.searchParams.get("vid") || "").slice(0, 48) || generatePlayerId();
    const connId = generatePlayerId();
    seenVisitors.add(vid);
    // Cap memory just in case
    if (seenVisitors.size > 50000) seenVisitors.clear();

    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });

    presenceClients.set(connId, res);
    broadcastPresence();

    req.on("close", () => {
      if (presenceClients.get(connId) === res) {
        presenceClients.delete(connId);
        broadcastPresence();
      }
    });
    return;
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

    const player = {
      id: playerId,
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
    const player = {
      id: playerId,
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

server.listen(PORT, HOST, () => {
  console.log(`OUTLIER server running:`);
  console.log(`  Local:  http://127.0.0.1:${PORT}`);
  for (const u of getLanAddresses()) {
    console.log(`  Mobile: ${u}  (same Wi-Fi)`);
  }
});
