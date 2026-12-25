<div align="center">

# ∅ OUTLIER

### *Don't just be right. Be an **outlier**.*

A thinking-first math game where simple prompts have dozens of right answers —  
obvious ones barely move you, **creative ones** send you deep toward the **Outlier Core**.

[![Play Live](https://img.shields.io/badge/Play%20Live-outlier--math--game.onrender.com-e11d48?style=for-the-badge)](https://outlier-math-game.onrender.com)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A518-339933?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org/)
[![MongoDB Atlas](https://img.shields.io/badge/MongoDB-Atlas-47A248?style=for-the-badge&logo=mongodb&logoColor=white)](https://www.mongodb.com/atlas)
[![Deployed on Render](https://img.shields.io/badge/Render-Auto--Deploy-46E3B7?style=for-the-badge&logo=render&logoColor=12161f)](https://render.com)

</div>

---

## ✨ What Is OUTLIER?

Most math games reward being *fast* at one fixed answer. **OUTLIER** rewards thinking *differently* about simple numbers.

Every prompt accepts many valid mathematical answers — from textbook reflexes to wild lateral gems. Your answer is checked by a **safe custom math parser** (zero `eval`), scored for originality and mathematical flair, and placed into one of six rarity tiers:

| Tier | Score Range | Feel |
| :--- | :---: | :--- |
| ⬜ **TEXTBOOK** | `0 – 250` | The first reflex most players reach for |
| 🟩 **CLEVER** | `251 – 450` | A small step off the beaten path |
| 🟦 **UNCOMMON** | `451 – 650` | Thoughtful structure or less-picked numbers |
| 🟪 **RARE** | `651 – 820` | Strong detour from round, predictable answers |
| 🟠 **LATERAL** | `821 – 930` | Unexpected angle, multi-step logic, or prime flair |
| 🟣 **OUTLIER** | `931 – 995` | Peak creative math — almost nobody thinks of this! |

> **Depth Zones:** `WARM-UP SURFACE` → `PATTERN REEF` → `LOGIC TRENCH` → `LATERAL ABYSS` → `OUTLIER CORE`

---

## 🎮 Game Modes

| Mode | Players | Description |
| :--- | :---: | :--- |
| ↓ **Solo Dive** | `1` | 7 seeded rounds to sink as deep as possible toward the Outlier Core. Shareable challenge seeds! |
| 📡 **Online Room** | `2 – 8` | Real-time mobile-vs-mobile rooms with a 4-letter code, SSE live updates, custom rounds/timers/topics, and **answer collisions** when players pick the same answer. |
| ⚡ **Blitz** | `1` | One prompt, 60 seconds. Stack unique valid answers rapidly to build your combo multiplier. |
| ⚔ **Pass & Play** | `2 – 4` | Take secret turns on a single device with friends beside you — offline friendly. |

### 🌱 Extra Touches
- **Growing Tree Battle:** Zero-dependency SVG garden (`js/trees.js`) where each player's tree grows continuously from `Seed` → `Sprout` → `Plant` → `Sapling` → `Tree` → `Outlier Tree` as scores climb.
- **Live Online Counter:** Real-time presence pill tracking active players and rooms.
- **Global Leaderboard:** Ranked across *Best Depth*, *Total Points*, *Best Blitz*, and *Online Wins*.
- **Google Sign-In + Guest Mode:** Play instantly as a guest, or sign in with Google to sync stats across devices.
- **Built-in Admin Dashboard:** Protected `🛡 Admin` view for the configured `ADMIN_EMAIL` showing live online users, active rooms, saved players, and storage status.
- **Procedural Sound Effects:** Lightweight Web Audio API sound design (`js/audio.js`) with a one-click mute toggle.

---

## 🧠 27 Prompt Templates Across 12 Categories

Every run mixes deterministic, seeded prompts with tailored validation errors, hints, mathematical *insights*, and tiered example reveals (`Textbook` / `Rare` / `Outlier`).

| Category | Prompt Types |
| :--- | :--- |
| **EXPRESSION** | Target with Banned Digit · **No Evens Allowed** (odd numbers only) · **Power Play** (real exponents `^`, no `^0`/`^1`/`1^n` shortcuts) |
| **DIGIT SENSE** | Digit Sum in Range · Digit Product · **Mirror Flip** (3-digit reverse difference `99 × (c − a)`) |
| **PATTERNS** | Palindrome in Range · Strictly Increasing Digits · **Mountain / Valley** 3-digit peaks & valleys · **Zig-Zag Parity** (alternating odd/even) |
| **MENTAL MATH** | Three-Number Partition (no 10s) · Difference Pair · **Balance Point** (exact midpoint pair) · **Triple Average** |
| **MODULAR MATH** | Remainder Challenge · **Clock Math** (12-hour clock jumps) |
| **FACTORS** | Non-Obvious Factor Pair · **No Shared Factors** (coprime challenge — bonus for *composites*!) |
| **PRIMES** | Prime Hunter (range & ending digit) · **Goldbach Split** (two primes summing to an even target) |
| **NUMBER SENSE** | All Odd Digits (unique or ÷3) · **Self-Divider** (Harshad numbers) |
| **SQUARES** | Near a Perfect Square · **Cube Hunter** (near a perfect cube, `27…1000`) |
| **PROPORTIONS** | Equivalent Fraction (scaled by quirky primes!) |
| **PUZZLE** | Four-Fours-Style Expression (single digit only) |
| **LOGIC** | Multi-Rule Divisibility Filter (`÷a` and `÷b`, not `÷c`) |

---

## 🛠️ Tech Stack

- **Frontend:** Vanilla HTML5, CSS3, and modular ES6 JavaScript (`Space Grotesk` + `JetBrains Mono`) — zero frontend build step, zero framework bloat.
- **Backend:** Pure Node.js HTTP server (`server.js`) with Server-Sent Events (SSE) for live rooms & presence.
- **Persistence:** **MongoDB Atlas** (`mongodb` v6 driver) with fast in-memory caching, batched dirty-record upserts, startup hydration, and automatic local atomic JSON fallback (`data/store.json`) when `MONGODB_URI` is unset.
- **Auth:** Google Identity Services + HMAC-signed `HttpOnly` sessions.
- **Hosting:** Deployed on [Render](https://render.com) with blueprint config in `render.yaml` and auto-deploy from `main`.

---

## 🚀 Quick Start (Local Development)

**Prerequisites:** Node.js `>= 18`

```bash
git clone https://github.com/Dewri-Dev/outlier-math-game.git
cd outlier-math-game
npm install
npm start
```

Open **http://127.0.0.1:3000** in your browser.  
The terminal also prints your LAN IP URL so you can test **Online Room** across phones on the same Wi-Fi!

> No database or API keys are required locally — when `MONGODB_URI` is omitted, the server automatically stores data in `data/store.json`.

---

## ⚙️ Environment Variables

| Variable | Required | Description |
| :--- | :---: | :--- |
| `PORT` | No | Server port (defaults to `3000`; set automatically by Render). |
| `MONGODB_URI` | Recommended | MongoDB Atlas connection string (`mongodb+srv://...`). Without it, falls back to local JSON (`data/store.json`). |
| `MONGODB_DB` | No | Overrides database name (defaults to URI path or `outlier`). |
| `GOOGLE_CLIENT_ID` | Optional | Google OAuth Web Client ID to enable Google Sign-In & Admin Dashboard login. |
| `ADMIN_EMAIL` | Optional | Verified Google email allowed to access `/api/admin/overview`. |
| `SESSION_SECRET` | Recommended | Secret used to sign session cookies (auto-generated on Render via `render.yaml`). |
| `DATA_DIR` | No | Directory for local JSON persistence (e.g. `/var/data` when using a Render Persistent Disk instead of MongoDB). |

---

## 🌐 Deploying on Render

1. Push to GitHub — [render.yaml](render.yaml) is preconfigured with:
   - `buildCommand: npm install`
   - `startCommand: npm start`
   - `healthCheckPath: /api/server-info`
   - `autoDeploy: true`
2. In the Render Dashboard → **Environment**, set:
   - `MONGODB_URI` *(keeps leaderboard & player data persistent across redeploys on Render's free tier!)*
   - `GOOGLE_CLIENT_ID` *(add your Render URL to Authorized JavaScript Origins in Google Cloud Console)*
   - `ADMIN_EMAIL`
   - `SESSION_SECRET`
3. Make sure your MongoDB Atlas **Network Access** list allows `0.0.0.0/0` so Render can connect.

---

## 🔌 API Overview

<details>
<summary><strong>Click to view endpoints</strong></summary>

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/config` | Public auth & storage mode status |
| `GET` | `/api/server-info` | Health check, port, and LAN URLs |
| `GET` | `/api/stats` | Live online count, peak, visits, active rooms & totals |
| `GET` | `/api/presence` | SSE stream for live player presence |
| `POST` | `/api/presence/update` | Updates current player display name / active mode |
| `POST` | `/api/auth/google` | Verifies Google ID token, upserts user, sets session cookie |
| `POST` | `/api/auth/logout` | Clears session cookie |
| `GET` | `/api/account/me` | Returns authenticated user profile & synced stats |
| `POST` | `/api/account/save` | Merges local browser stats into authenticated account |
| `GET` | `/api/leaderboard` | Ranked leaderboard (`?category=depth\|points\|blitz\|wins`) |
| `POST` | `/api/leaderboard/submit` | Records completed Solo / Blitz game results |
| `GET` | `/api/admin/overview` | Admin-only live users, active rooms & full player roster |
| `POST` | `/api/rooms` | Creates a new multiplayer room |
| `GET` | `/api/rooms/:code` | Fetches room snapshot |
| `GET` | `/api/rooms/:code/events` | SSE stream for real-time room updates |
| `POST` | `/api/rooms/:code/:action` | `join` · `settings` · `start` · `submit` · `skip` · `next` · `leave` |

</details>

---

## 📁 Project Structure

```text
outlier-math-game/
├── index.html          # App shell, views, modals & Google Sign-In script
├── styles.css          # Paper-and-ink design system & responsive mobile layout
├── server.js           # Node.js HTTP + SSE server, auth, rooms & API routes
├── store.js            # MongoDB Atlas persistence + atomic local JSON fallback
├── render.yaml         # Render deployment blueprint
├── package.json        # Dependencies (mongodb v6) & scripts
├── privacy.html        # Privacy Policy page (/privacy)
├── terms.html          # Terms of Service page (/terms)
└── js/
    ├── app.js          # Core game loop, modes, multiplayer UI, leaderboard & admin
    ├── prompts.js      # 27 open-ended math prompt templates & rarity scoring
    ├── math-parser.js  # Safe recursive-descent math parser & number helpers
    ├── trees.js        # Growing Tree Battle SVG renderer
    └── audio.js        # Web Audio API sound effects
```

---

## 📄 Legal & Links

- **Live Game:** [outlier-math-game.onrender.com](https://outlier-math-game.onrender.com)
- **Privacy Policy:** [privacy.html](privacy.html) · `/privacy`
- **Terms of Service:** [terms.html](terms.html) · `/terms`

---

<div align="center">

Built with curiosity by **[@Dewri-Dev](https://github.com/Dewri-Dev)**

</div>
