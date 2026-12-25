/* OUTLIER — Persistent Store (MongoDB Atlas with local atomic JSON fallback) */
"use strict";

const fs = require("fs");
const path = require("path");

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const STORE_FILE = path.join(DATA_DIR, "store.json");
const MONGODB_URI = (process.env.MONGODB_URI || "").trim();
const MONGODB_DB = (process.env.MONGODB_DB || "").trim();

const DEFAULT_STORE = {
  version: 1,
  meta: {
    createdAt: Date.now(),
    totalGames: 0,
  },
  users: {}, // key: "g:<subId>" or "guest:<guestId>"
};

let store = loadLocalStore();
let saveTimer = null;

// MongoDB Atlas runtime state
let mongoClient = null;
let usersCol = null;
let metaCol = null;
let mongoConnected = false;
let mongoDbName = null;
let mongoError = null;
let dirtyUsers = new Set();
let metaDirty = false;
let flushInFlight = null;

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function loadLocalStore() {
  try {
    ensureDataDir();
    if (fs.existsSync(STORE_FILE)) {
      const raw = fs.readFileSync(STORE_FILE, "utf8");
      const parsed = JSON.parse(raw);
      return {
        version: 1,
        meta: Object.assign({ createdAt: Date.now(), totalGames: 0 }, parsed.meta || {}),
        users: parsed.users && typeof parsed.users === "object" ? parsed.users : {},
      };
    }
  } catch (err) {
    console.error("Failed to load store.json, starting fresh:", err.message);
  }
  return JSON.parse(JSON.stringify(DEFAULT_STORE));
}

function flushLocalStore() {
  try {
    ensureDataDir();
    const tmp = STORE_FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), "utf8");
    fs.renameSync(tmp, STORE_FILE);
  } catch (err) {
    console.error("Failed to persist store.json:", err.message);
  }
}

function resolveMongoDbName(client) {
  if (MONGODB_DB) return MONGODB_DB;
  const fromUri = client && client.options && client.options.dbName;
  if (fromUri && fromUri !== "test") return fromUri;
  return "outlier";
}

async function init() {
  if (!MONGODB_URI) {
    console.log("Store mode: local JSON file (set MONGODB_URI to enable MongoDB Atlas).");
    return storageInfo();
  }

  let MongoClient;
  try {
    ({ MongoClient } = require("mongodb"));
  } catch (err) {
    mongoError = "mongodb package not installed";
    console.error("MONGODB_URI is set, but 'mongodb' package is missing:", err.message);
    return storageInfo();
  }

  try {
    const client = new MongoClient(MONGODB_URI, {
      serverSelectionTimeoutMS: 8000,
      maxPoolSize: 5,
    });
    await client.connect();
    mongoClient = client;
    mongoDbName = resolveMongoDbName(client);
    const db = client.db(mongoDbName);
    usersCol = db.collection("users");
    metaCol = db.collection("meta");

    const [metaDoc, userDocs] = await Promise.all([
      metaCol.findOne({ _id: "global" }),
      usersCol.find({}).toArray(),
    ]);

    if (metaDoc || userDocs.length > 0) {
      const hydratedUsers = {};
      for (const doc of userDocs) {
        const key = doc.key || doc._id;
        if (!key) continue;
        const copy = Object.assign({}, doc);
        delete copy._id;
        copy.key = key;
        hydratedUsers[key] = copy;
      }
      store = {
        version: 1,
        meta: Object.assign(
          { createdAt: Date.now(), totalGames: 0 },
          metaDoc ? { createdAt: metaDoc.createdAt, totalGames: metaDoc.totalGames } : {}
        ),
        users: hydratedUsers,
      };
      console.log(
        `Store mode: MongoDB Atlas connected (db="${mongoDbName}", users=${userDocs.length}, games=${store.meta.totalGames}).`
      );
    } else {
      // Fresh database — seed with any existing local users/meta
      const localKeys = Object.keys(store.users || {});
      for (const k of localKeys) dirtyUsers.add(k);
      metaDirty = true;
      console.log(
        `Store mode: MongoDB Atlas connected (db="${mongoDbName}", initialized fresh${localKeys.length ? `, seeding ${localKeys.length} local users` : ""}).`
      );
    }

    mongoConnected = true;
    mongoError = null;
    if (dirtyUsers.size > 0 || metaDirty) {
      await flushStore();
    }
  } catch (err) {
    mongoConnected = false;
    mongoError = err.message || "Connection failed";
    console.error("Failed to connect to MongoDB Atlas (falling back to local JSON):", mongoError);
  }
  return storageInfo();
}

async function flushMongo() {
  if (!mongoConnected || !usersCol || !metaCol) return;
  if (dirtyUsers.size === 0 && !metaDirty) return;

  const keys = Array.from(dirtyUsers);
  const saveMeta = metaDirty;
  dirtyUsers.clear();
  metaDirty = false;

  try {
    const ops = [];
    for (const key of keys) {
      const u = store.users[key];
      if (!u) continue;
      ops.push({
        updateOne: {
          filter: { _id: key },
          update: { $set: Object.assign({ _id: key }, u) },
          upsert: true,
        },
      });
    }
    const tasks = [];
    if (ops.length > 0) tasks.push(usersCol.bulkWrite(ops, { ordered: false }));
    if (saveMeta) {
      tasks.push(
        metaCol.updateOne(
          { _id: "global" },
          { $set: { _id: "global", createdAt: store.meta.createdAt, totalGames: store.meta.totalGames } },
          { upsert: true }
        )
      );
    }
    await Promise.all(tasks);
  } catch (err) {
    // Re-queue failed writes so nothing is silently dropped
    for (const k of keys) dirtyUsers.add(k);
    if (saveMeta) metaDirty = true;
    console.error("MongoDB flush failed (will retry):", err.message);
  }
}

async function flushStore() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (mongoConnected) {
    if (flushInFlight) {
      await flushInFlight;
    }
    if (dirtyUsers.size > 0 || metaDirty) {
      flushInFlight = flushMongo().finally(() => {
        flushInFlight = null;
      });
      await flushInFlight;
    }
    return;
  }
  flushLocalStore();
}

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    flushStore().catch(() => {});
  }, 350);
  if (saveTimer.unref) saveTimer.unref();
}

async function close() {
  await flushStore();
  if (mongoClient) {
    try {
      await mongoClient.close();
    } catch (_) {}
    mongoClient = null;
    mongoConnected = false;
  }
}

function sanitizeName(raw, fallback = "Player") {
  const cleaned = String(raw || "").trim().replace(/\s+/g, " ").slice(0, 20);
  return cleaned || fallback;
}

function makeUserRecord(key, init = {}) {
  const now = Date.now();
  return {
    key,
    name: sanitizeName(init.name, init.isGuest ? "Guest" : "Player"),
    isGuest: Boolean(init.isGuest),
    email: init.email ? String(init.email).toLowerCase() : null,
    picture: init.picture || null,
    dives: 0,
    gamesPlayed: 0,
    bestDepth: 0,
    totalPoints: 0,
    outliers: 0,
    bestBlitz: 0,
    wins: 0,
    createdAt: now,
    lastPlayedAt: now,
    lastSeenAt: now,
  };
}

function upsertGoogleUser({ sub, email, name, picture }) {
  const key = `g:${sub}`;
  let u = store.users[key];
  if (!u) {
    u = makeUserRecord(key, { name, isGuest: false, email, picture });
    store.users[key] = u;
  } else {
    if (name) u.name = sanitizeName(name, u.name);
    if (email) u.email = String(email).toLowerCase();
    if (picture) u.picture = picture;
    u.isGuest = false;
    u.lastSeenAt = Date.now();
  }
  dirtyUsers.add(key);
  scheduleSave();
  return u;
}

function getUser(key) {
  return key ? store.users[key] || null : null;
}

function touchUser(key, name) {
  const u = store.users[key];
  if (!u) return null;
  if (name) u.name = sanitizeName(name, u.name);
  u.lastSeenAt = Date.now();
  dirtyUsers.add(key);
  scheduleSave();
  return u;
}

function mergeStatsIntoUser(key, incoming = {}) {
  const u = store.users[key];
  if (!u) return null;
  const num = (v) => Math.max(0, Math.round(Number(v) || 0));
  u.dives = Math.max(u.dives || 0, num(incoming.dives));
  u.bestDepth = Math.max(u.bestDepth || 0, num(incoming.bestDepth));
  u.outliers = Math.max(u.outliers || 0, num(incoming.outliers));
  u.bestBlitz = Math.max(u.bestBlitz || 0, num(incoming.bestBlitz));
  u.totalPoints = Math.max(u.totalPoints || 0, num(incoming.totalPoints));
  u.wins = Math.max(u.wins || 0, num(incoming.wins));
  u.gamesPlayed = Math.max(u.gamesPlayed || 0, num(incoming.gamesPlayed), u.dives);
  if (incoming.name) u.name = sanitizeName(incoming.name, u.name);
  u.lastSeenAt = Date.now();
  dirtyUsers.add(key);
  scheduleSave();
  return u;
}

function recordGameResult({ playerKey, name, isGuest = true, mode = "solo", depth = 0, points = 0, outliers = 0, won = false, blitzScore = 0 }) {
  if (!playerKey) return null;
  let u = store.users[playerKey];
  if (!u) {
    u = makeUserRecord(playerKey, { name, isGuest });
    store.users[playerKey] = u;
  } else if (name && isGuest) {
    u.name = sanitizeName(name, u.name);
  }
  const now = Date.now();
  u.gamesPlayed = (u.gamesPlayed || 0) + 1;
  u.lastPlayedAt = now;
  u.lastSeenAt = now;

  if (mode === "solo") {
    const d = Math.max(0, Math.round(Number(depth) || 0));
    u.dives = (u.dives || 0) + 1;
    if (d > (u.bestDepth || 0)) u.bestDepth = d;
    u.totalPoints = (u.totalPoints || 0) + d;
  } else if (mode === "blitz") {
    const bs = Math.max(0, Math.round(Number(blitzScore) || 0));
    if (bs > (u.bestBlitz || 0)) u.bestBlitz = bs;
    u.totalPoints = (u.totalPoints || 0) + bs;
  } else if (mode === "online") {
    const pts = Math.max(0, Math.round(Number(points) || 0));
    u.totalPoints = (u.totalPoints || 0) + pts;
    if (won) u.wins = (u.wins || 0) + 1;
  }

  const outCount = Math.max(0, Math.round(Number(outliers) || 0));
  u.outliers = (u.outliers || 0) + outCount;

  store.meta.totalGames = (store.meta.totalGames || 0) + 1;
  dirtyUsers.add(playerKey);
  metaDirty = true;
  scheduleSave();
  return u;
}

function publicUserView(u) {
  return {
    key: u.key,
    name: u.name,
    isGuest: u.isGuest,
    picture: u.picture || null,
    dives: u.dives || 0,
    gamesPlayed: u.gamesPlayed || 0,
    bestDepth: u.bestDepth || 0,
    totalPoints: u.totalPoints || 0,
    outliers: u.outliers || 0,
    bestBlitz: u.bestBlitz || 0,
    wins: u.wins || 0,
    lastPlayedAt: u.lastPlayedAt || u.createdAt,
  };
}

function getLeaderboard(category = "depth", limit = 50, viewerKey = null) {
  const allUsers = Object.values(store.users).filter((u) => (u.gamesPlayed || 0) > 0);
  const sortKey = {
    depth: (u) => u.bestDepth || 0,
    points: (u) => u.totalPoints || 0,
    blitz: (u) => u.bestBlitz || 0,
    wins: (u) => u.wins || 0,
  }[category] || ((u) => u.bestDepth || 0);

  const ranked = allUsers
    .slice()
    .sort((a, b) => sortKey(b) - sortKey(a) || (b.totalPoints || 0) - (a.totalPoints || 0) || (a.lastPlayedAt || 0) - (b.lastPlayedAt || 0));

  const topDepth = allUsers.reduce((m, u) => Math.max(m, u.bestDepth || 0), 0);
  let viewerRank = null;
  if (viewerKey) {
    const idx = ranked.findIndex((u) => u.key === viewerKey);
    if (idx !== -1) viewerRank = idx + 1;
  }

  return {
    category,
    totalPlayers: allUsers.length,
    registeredUsers: Object.values(store.users).filter((u) => !u.isGuest).length,
    totalGames: store.meta.totalGames || 0,
    topDepth,
    viewerRank,
    entries: ranked.slice(0, limit).map((u, idx) => Object.assign({ rank: idx + 1 }, publicUserView(u))),
  };
}

function getAllUsersForAdmin() {
  return Object.values(store.users)
    .slice()
    .sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0))
    .map((u) => ({
      key: u.key,
      name: u.name,
      email: u.email || null,
      isGuest: u.isGuest,
      picture: u.picture || null,
      gamesPlayed: u.gamesPlayed || 0,
      bestDepth: u.bestDepth || 0,
      totalPoints: u.totalPoints || 0,
      bestBlitz: u.bestBlitz || 0,
      wins: u.wins || 0,
      outliers: u.outliers || 0,
      lastPlayedAt: u.lastPlayedAt || u.createdAt,
      lastSeenAt: u.lastSeenAt || u.createdAt,
    }));
}

function storageInfo() {
  if (mongoConnected) {
    return {
      mode: "mongodb-atlas",
      connected: true,
      db: mongoDbName,
    };
  }
  if (MONGODB_URI && mongoError) {
    return {
      mode: "local-json",
      connected: false,
      file: path.basename(STORE_FILE),
      mongoError: "MongoDB connection failed (using local fallback)",
    };
  }
  return {
    mode: process.env.DATA_DIR ? "persistent-disk" : "local-json",
    file: path.basename(STORE_FILE),
  };
}

module.exports = {
  init,
  close,
  upsertGoogleUser,
  getUser,
  touchUser,
  mergeStatsIntoUser,
  recordGameResult,
  publicUserView,
  getLeaderboard,
  getAllUsersForAdmin,
  storageInfo,
  flushStore,
};
