/* OUTLIER — Main Game Controller (Solo Dive, Blitz, Pass & Play, & Live Online Rooms) */
(function () {
  "use strict";

  const M = window.MathUtils;
  const A = window.OutlierAudio;
  const P = window.PromptBank;
  const T = window.TreeGarden;

  const SOLO_ROUND_TIME = 25;
  const SOLO_AUTO_ADVANCE_MS = 3500;
  const MULTI_AUTO_ADVANCE_MS = 4000;
  const BLITZ_TIME = 60;
  const PLAYER_COLORS = ["#e11d48", "#2563eb", "#0d9488", "#d97706"];

  const $ = (id) => document.getElementById(id);

  /* ── Persistent Stats & Name ── */
  const DEFAULT_STATS = { dives: 0, bestDepth: 0, outliers: 0, bestBlitz: 0 };
  function loadStats() {
    try {
      return Object.assign({}, DEFAULT_STATS, JSON.parse(localStorage.getItem("outlier_stats") || "{}"));
    } catch (_) {
      return Object.assign({}, DEFAULT_STATS);
    }
  }
  function saveStats(s) {
    try {
      localStorage.setItem("outlier_stats", JSON.stringify(s));
    } catch (_) {}
  }
  function loadSavedName() {
    try {
      return localStorage.getItem("outlier_name") || "";
    } catch (_) {
      return "";
    }
  }
  function saveName(name) {
    try {
      localStorage.setItem("outlier_name", name);
    } catch (_) {}
  }
  function getGuestId() {
    try {
      let id = localStorage.getItem("outlier_guest_id");
      if (!id) {
        id = "g" + Math.random().toString(36).slice(2) + Date.now().toString(36);
        localStorage.setItem("outlier_guest_id", id);
      }
      return id;
    } catch (_) {
      return "anon";
    }
  }
  function getVisitorId() {
    try {
      let vid = sessionStorage.getItem("outlier_vid") || "";
      if (!vid) {
        vid = Math.random().toString(36).slice(2) + Date.now().toString(36);
        sessionStorage.setItem("outlier_vid", vid);
      }
      return vid;
    } catch (_) {
      return String(Math.random()).slice(2);
    }
  }
  function getDisplayName() {
    if (state.auth.user && state.auth.user.name) return state.auth.user.name;
    return loadSavedName() || "Guest";
  }

  /* ── App State ── */
  const state = {
    mode: "home", // 'solo' | 'blitz' | 'multi' | 'online'
    seed: 0,
    isDaily: false,
    zen: false,
    prompts: [],
    roundIdx: 0,
    timerId: null,
    advanceTimerId: null,
    advanceIntervalId: null,
    timeLeft: SOLO_ROUND_TIME,
    roundDuration: SOLO_ROUND_TIME,
    // Solo
    soloHistory: [],
    totalDepth: 0,
    // Blitz
    blitzPrompt: null,
    blitzFound: [],
    blitzScore: 0,
    blitzBestScore: 0,
    blitzTimeLeft: BLITZ_TIME,
    // Pass & Play
    multiConfig: {
      count: 2,
      rounds: 5,
      roundTime: 25,
      categories: [], // empty = all topics
      names: ["Player 1", "Player 2", "Player 3", "Player 4"],
    },
    players: [],
    turnIdx: 0,
    turnAnswers: [],
    // Online Room
    online: {
      code: null,
      playerId: null,
      es: null,
      room: null,
      clockOffset: 0,
      lanUrls: [],
      lastPhase: null,
      lastRoundIdx: -1,
    },
    // Account, Config, Leaderboard & Admin
    auth: {
      user: null,
      isAdmin: false,
      googleClientId: null,
      storage: null,
      gsiReady: false,
    },
    lbCategory: "depth",
    adminRefreshId: null,
  };

  /* ── View Management ── */
  function showView(name) {
    document.querySelectorAll(".view").forEach((el) => el.classList.remove("active"));
    $(`view-${name}`).classList.add("active");
    resetQuitButtons();

    const seedPill = $("seed-pill");
    if (name === "play" || name === "summary") {
      if (state.mode === "online" && state.online.code) {
        seedPill.textContent = `ROOM ${state.online.code}`;
      } else {
        seedPill.textContent = `#${state.seed}`;
      }
      seedPill.classList.remove("hidden");
    } else if (name === "blitz") {
      seedPill.textContent = `BLITZ #${state.seed}`;
      seedPill.classList.remove("hidden");
    } else if (name === "online-lobby" && state.online.code) {
      seedPill.textContent = `ROOM ${state.online.code}`;
      seedPill.classList.remove("hidden");
    } else {
      seedPill.classList.add("hidden");
    }
    if (name !== "admin" && state.adminRefreshId) {
      clearInterval(state.adminRefreshId);
      state.adminRefreshId = null;
    }
    const modeLabel =
      name === "play"
        ? state.mode === "online" && state.online.code
          ? `Online Room ${state.online.code}`
          : state.mode === "multi"
          ? "Pass & Play"
          : "Solo Dive"
        : name === "blitz"
        ? "Blitz"
        : name === "online-lobby" && state.online.code
        ? `Lobby ${state.online.code}`
        : name === "leaderboard"
        ? "Leaderboard"
        : name === "admin"
        ? "Admin"
        : "Home";
    reportPresenceUpdate(modeLabel);
  }

  function clearTimer() {
    if (state.timerId !== null) {
      clearInterval(state.timerId);
      state.timerId = null;
    }
    clearAutoAdvance();
  }

  function clearAutoAdvance() {
    if (state.advanceTimerId !== null) {
      clearTimeout(state.advanceTimerId);
      state.advanceTimerId = null;
    }
    if (state.advanceIntervalId !== null) {
      clearInterval(state.advanceIntervalId);
      state.advanceIntervalId = null;
    }
  }

  function startLocalAutoAdvance(btnEl, baseLabel, delayMs, onAdvance) {
    clearAutoAdvance();
    const endAt = Date.now() + delayMs;
    const render = () => {
      const left = Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
      btnEl.textContent = left > 0 ? `${baseLabel} (${left}s) →` : `${baseLabel} →`;
    };
    render();
    state.advanceIntervalId = setInterval(render, 200);
    state.advanceTimerId = setTimeout(() => {
      clearAutoAdvance();
      onAdvance();
    }, delayMs);
  }

  function startOnlineAdvanceCountdown(advanceAt, isLast, isHost) {
    clearAutoAdvance();
    if (!advanceAt) return;
    const baseLabel = isLast ? "Final Standings" : "Next Round";
    const render = () => {
      const serverNow = Date.now() + state.online.clockOffset;
      const left = Math.max(0, Math.ceil((advanceAt - serverNow) / 1000));
      if (isHost) {
        $("btn-multi-next").textContent = left > 0 ? `${baseLabel} (${left}s) →` : `${baseLabel} →`;
      } else {
        $("multi-wait-host").textContent = left > 0 ? `Next question in ${left}s…` : "Loading next question…";
      }
    };
    render();
    state.advanceIntervalId = setInterval(render, 200);
  }

  function toast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.add("hidden"), 2300);
  }

  function burstConfetti(colorList, count = 26) {
    const layer = $("confetti-layer");
    const cx = window.innerWidth / 2;
    const cy = Math.min(window.innerHeight * 0.42, 340);
    for (let i = 0; i < count; i++) {
      const piece = document.createElement("span");
      piece.className = "confetti-piece";
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const dist = 90 + Math.random() * 190;
      piece.style.left = `${cx}px`;
      piece.style.top = `${cy}px`;
      piece.style.background = colorList[i % colorList.length];
      piece.style.setProperty("--dx", `${Math.cos(angle) * dist}px`);
      piece.style.setProperty("--dy", `${Math.sin(angle) * dist + 110}px`);
      piece.style.setProperty("--rot", `${(Math.random() - 0.5) * 720}deg`);
      layer.appendChild(piece);
      setTimeout(() => piece.remove(), 1000);
    }
  }

  function renderStats() {
    const s = loadStats();
    $("stat-played").textContent = s.dives;
    $("stat-best").textContent = `${s.bestDepth.toLocaleString()}m`;
    $("stat-outliers").textContent = s.outliers;
    $("stat-blitz").textContent = s.bestBlitz.toLocaleString();
  }

  function randomSeed() {
    return 1000 + Math.floor(Math.random() * 9000);
  }

  function dailySeed() {
    const d = new Date();
    const key = `${d.getUTCFullYear()}-${d.getUTCMonth() + 1}-${d.getUTCDate()}`;
    return 1000 + (M.hashString("outlier-daily-" + key) % 9000);
  }

  function updateSoundUI() {
    $("sound-icon").textContent = A.isMuted() ? "🔇" : "🔊";
  }

  function shakeInput(el) {
    el.classList.remove("shake");
    void el.offsetWidth;
    el.classList.add("shake");
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  /* ── 2-Tap Quit Button (No Browser Confirm Popup) ── */
  let quitResetTimer = null;
  function resetQuitButtons() {
    clearTimeout(quitResetTimer);
    ["btn-quit-play", "btn-quit-blitz"].forEach((id) => {
      const b = $(id);
      if (b) {
        b.classList.remove("confirm");
        b.textContent = "Quit";
      }
    });
  }

  function handleQuitClick(btn) {
    if (!btn.classList.contains("confirm")) {
      A.click();
      btn.classList.add("confirm");
      btn.textContent = "Sure?";
      clearTimeout(quitResetTimer);
      quitResetTimer = setTimeout(resetQuitButtons, 3200);
      return;
    }
    resetQuitButtons();
    quitToHome();
  }

  function quitToHome() {
    A.click();
    clearTimer();
    if (state.mode === "online") {
      leaveOnlineRoom(false);
    }
    state.mode = "home";
    showView("home");
    renderStats();
  }

  /* ── Timer Helpers ── */
  function startRoundTimer(duration, onTimeout) {
    clearTimer();
    if ((state.zen && state.mode === "solo") || duration <= 0) {
      $("timer-value").textContent = "∞";
      $("timer-wrap").classList.remove("urgent");
      $("timer-bar-fill").style.width = "100%";
      $("timer-bar-fill").classList.remove("urgent");
      return;
    }
    state.roundDuration = duration;
    state.timeLeft = duration;
    updateTimerUI();
    state.timerId = setInterval(() => {
      state.timeLeft -= 1;
      updateTimerUI();
      if (state.timeLeft > 0 && state.timeLeft <= 5) A.tick(state.timeLeft <= 3);
      if (state.timeLeft <= 0) {
        clearTimer();
        onTimeout();
      }
    }, 1000);
  }

  function startSyncedTimer(endsAt, totalSec) {
    clearTimer();
    if (!endsAt || !totalSec) {
      $("timer-value").textContent = "∞";
      $("timer-wrap").classList.remove("urgent");
      $("timer-bar-fill").style.width = "100%";
      $("timer-bar-fill").classList.remove("urgent");
      return;
    }
    state.roundDuration = totalSec;
    const tickFn = () => {
      const serverNow = Date.now() + state.online.clockOffset;
      const left = Math.max(0, Math.ceil((endsAt - serverNow) / 1000));
      const prev = state.timeLeft;
      state.timeLeft = left;
      updateTimerUI();
      if (left !== prev && left > 0 && left <= 5) A.tick(left <= 3);
      if (left <= 0) clearTimer();
    };
    tickFn();
    state.timerId = setInterval(tickFn, 250);
  }

  function updateTimerUI() {
    const val = Math.max(0, state.timeLeft);
    $("timer-value").textContent = val;
    const pct = state.roundDuration > 0 ? (val / state.roundDuration) * 100 : 0;
    $("timer-bar-fill").style.width = `${M.clamp(pct, 0, 100)}%`;
    const urgent = val <= 6 && state.roundDuration > 0;
    $("timer-wrap").classList.toggle("urgent", urgent);
    $("timer-bar-fill").classList.toggle("urgent", urgent);
  }

  /* ── Shared Reveal Helper ── */
  function getExamplesForMissed(prompt) {
    try {
      if (Array.isArray(prompt.fallbackExamples) && prompt.fallbackExamples.length) {
        return { examples: prompt.fallbackExamples };
      }
      if (prompt.id.startsWith("eq-")) {
        return { examples: [{ tier: "Tip", val: "Mix +, −, ×, ÷" }, { tier: "Tip", val: "Use parentheses ( )" }] };
      }
      if (prompt.id.startsWith("mul-") || prompt.id.startsWith("diff-")) {
        return prompt.score({ parsed: [2, 10], normalized: "—", collisionKey: "—" });
      }
      if (prompt.id.startsWith("3sum-")) {
        return prompt.score({ parsed: [1, 2, 3], normalized: "—", collisionKey: "—" });
      }
      if (prompt.id.startsWith("frac-")) {
        return prompt.score({ parsed: { num: 2, den: 4, k: 2 }, normalized: "—", collisionKey: "—" });
      }
      if (prompt.id.startsWith("sq-")) {
        return prompt.score({ parsed: { n: 37, root: 6 }, normalized: "—", collisionKey: "—" });
      }
      return prompt.score({ parsed: 123, normalized: "—", collisionKey: "—" });
    } catch (_) {
      return { examples: [] };
    }
  }

  function renderExamples(container, examples) {
    container.innerHTML = "";
    (examples || []).forEach((ex) => {
      const chip = document.createElement("span");
      chip.className = "example-chip";
      const label = document.createElement("small");
      label.textContent = ex.tier;
      const val = document.createElement("code");
      val.textContent = ex.val;
      chip.append(label, val);
      container.appendChild(chip);
    });
  }

  /* ── SOLO DIVE ── */
  function startSolo(seed = randomSeed(), isDaily = false) {
    A.click();
    clearTimer();
    leaveOnlineRoom(false);
    state.mode = "solo";
    state.seed = Number(seed) || randomSeed();
    state.isDaily = isDaily;
    state.zen = $("toggle-zen").checked;
    state.prompts = P.generateRun(state.seed, 7);
    state.roundIdx = 0;
    state.soloHistory = [];
    state.totalDepth = 0;

    $("depth-sidebar").classList.remove("hidden");
    $("standings-sidebar").classList.add("hidden");
    $("turn-banner").classList.add("hidden");
    $("curtain-card").classList.add("hidden");
    $("waiting-card").classList.add("hidden");
    $("multi-reveal-card").classList.add("hidden");

    renderRoundDots();
    updateDepthGauge();
    showView("play");
    loadSoloRound();
  }

  function renderRoundDots() {
    const wrap = $("round-dots");
    wrap.innerHTML = "";
    for (let i = 0; i < state.prompts.length; i++) {
      const dot = document.createElement("span");
      dot.className = "round-dot";
      const h = state.soloHistory[i];
      if (h) {
        dot.style.background = h.score > 0 ? h.tier.color : "#cbd5e1";
        dot.title = `R${i + 1}: ${h.score} pts`;
      }
      wrap.appendChild(dot);
    }
  }

  function updateDepthGauge(lastDelta = null) {
    const maxDepth = state.prompts.length * 1000;
    const pct = M.clamp((state.totalDepth / maxDepth) * 100, 0, 100);
    $("depth-number").textContent = `${state.totalDepth.toLocaleString()}m`;
    $("depth-fill").style.height = `${pct}%`;
    $("depth-bob").style.top = `${pct}%`;
    if (T && $("solo-tree-box")) {
      T.renderGarden(
        $("solo-tree-box"),
        [{ name: "Your Tree", color: "#e11d48", score: state.totalDepth, delta: lastDelta }],
        state.prompts.length,
        { compact: true, animatePop: lastDelta > 0 }
      );
    }
  }

  function loadSoloRound() {
    const prompt = state.prompts[state.roundIdx];
    $("round-badge").textContent = `ROUND ${state.roundIdx + 1} / ${state.prompts.length}`;
    $("category-badge").textContent = prompt.category;
    $("prompt-eyebrow").textContent = prompt.eyebrow;
    $("prompt-text").textContent = prompt.text;
    $("prompt-constraint").textContent = prompt.constraint || "";
    $("prompt-constraint").classList.toggle("hidden", !prompt.constraint);
    $("hint-text").textContent = prompt.hint || "";
    $("hint-text").classList.add("hidden");
    $("btn-hint").classList.remove("hidden");
    $("format-tip").textContent = prompt.formatTip || "Press Enter to lock in";
    $("answer-input").placeholder = prompt.placeholder || "Type your answer…";
    $("answer-input").value = "";
    $("feedback-line").textContent = "";
    $("feedback-line").className = "feedback-line";

    $("prompt-card").classList.remove("hidden");
    $("answer-form").classList.remove("hidden");
    $("reveal-card").classList.add("hidden");
    $("multi-reveal-card").classList.add("hidden");
    $("curtain-card").classList.add("hidden");
    $("waiting-card").classList.add("hidden");

    setTimeout(() => $("answer-input").focus(), 40);
    startRoundTimer(SOLO_ROUND_TIME, () => finishSoloRound(null, true));
  }

  function handleSoloSubmit(raw) {
    const prompt = state.prompts[state.roundIdx];
    const check = prompt.validate(raw);
    if (!check.ok) {
      A.invalid();
      $("feedback-line").textContent = check.error;
      $("feedback-line").className = "feedback-line";
      shakeInput($("answer-input"));
      return;
    }
    clearTimer();
    finishSoloRound(check, false);
  }

  function finishSoloRound(validated, timedOut) {
    clearTimer();
    const prompt = state.prompts[state.roundIdx];
    let entry;

    if (!validated) {
      A.invalid();
      const fallback = getExamplesForMissed(prompt);
      entry = {
        prompt,
        answer: timedOut ? "Time's up" : "Skipped",
        score: 0,
        tier: { id: "missed", label: timedOut ? "TIME UP" : "SKIPPED", emoji: "⬛", color: "#475569" },
        insight: timedOut
          ? "Clock ran out! Try scanning the examples below to spot faster mental shortcuts."
          : "No worries — check how others might approach this prompt.",
        examples: fallback.examples,
      };
    } else {
      const graded = prompt.score(validated);
      const tier = M.tierForScore(graded.score);
      entry = {
        prompt,
        answer: validated.normalized,
        score: graded.score,
        tier,
        insight: graded.insight,
        examples: graded.examples,
      };
      state.totalDepth += graded.score;
      A.tierReveal(tier.id);
      if (tier.id === "outlier") {
        burstConfetti(["#e11d48", "#fbbf24", "#7c3aed", "#0d9488", "#ffffff"], 34);
      } else if (tier.id === "lateral" || tier.id === "rare") {
        burstConfetti([tier.color, "#fbbf24", "#12161f"], 16);
      }
    }

    state.soloHistory.push(entry);
    renderRoundDots();
    updateDepthGauge(entry.score);

    $("reveal-tier-badge").textContent = entry.tier.label;
    $("reveal-tier-badge").style.background = entry.tier.color;
    $("reveal-points").textContent = `+${entry.score} pts`;
    $("reveal-answer").textContent = entry.answer;
    $("reveal-depth").textContent = `↓ ${entry.score}m`;
    $("reveal-insight").textContent = entry.insight;
    $("spectrum-marker").style.left = `${M.clamp(entry.score / 10, 2, 98)}%`;
    renderExamples($("examples-list"), entry.examples);

    const isLast = state.roundIdx >= state.prompts.length - 1;
    $("answer-form").classList.add("hidden");
    $("reveal-card").classList.remove("hidden");
    $("btn-next-round").focus();
    startLocalAutoAdvance(
      $("btn-next-round"),
      isLast ? "See Dive Summary" : "Next Round",
      SOLO_AUTO_ADVANCE_MS,
      () => {
        if (state.mode !== "solo") return;
        if (state.roundIdx >= state.prompts.length - 1) finishSoloDive();
        else {
          state.roundIdx += 1;
          loadSoloRound();
        }
      }
    );
  }

  function finishSoloDive() {
    clearTimer();
    A.finish();
    const maxDepth = state.prompts.length * 1000;
    const zone = M.zoneForDepth(state.totalDepth, maxDepth);
    const outlierCount = state.soloHistory.filter((h) => h.tier.id === "outlier").length;

    const stats = loadStats();
    stats.dives += 1;
    if (state.totalDepth > stats.bestDepth) stats.bestDepth = state.totalDepth;
    stats.outliers += outlierCount;
    saveStats(stats);
    renderStats();
    submitLeaderboardResult({ mode: "solo", depth: state.totalDepth, outliers: outlierCount });

    $("summary-zone").textContent = zone;
    $("summary-title").textContent = `${state.totalDepth.toLocaleString()}m Deep`;
    $("summary-sub").textContent = `${state.prompts.length} rounds • ${state.isDaily ? "Daily Dive" : "Solo Dive"} #${state.seed}`;
    if (T && $("summary-garden")) {
      $("summary-garden").classList.remove("hidden");
      T.renderGarden(
        $("summary-garden"),
        [{ name: "Your Tree", color: "#e11d48", score: state.totalDepth, isWinner: true }],
        state.prompts.length,
        { crownLeader: true, animatePop: true }
      );
    }
    $("summary-emoji-grid").textContent = state.soloHistory.map((h) => h.tier.emoji).join("");

    const list = $("summary-list");
    list.innerHTML = "";
    state.soloHistory.forEach((h, i) => {
      const row = document.createElement("div");
      row.className = "summary-row";
      row.innerHTML = `
        <span class="summary-row-prompt"><strong>R${i + 1}</strong> · ${escapeHtml(h.answer)}</span>
        <span class="summary-row-tier" style="background:${h.tier.color}">${h.tier.label}</span>
        <span class="summary-row-pts">${h.score}</span>
      `;
      list.appendChild(row);
    });

    $("btn-play-again").classList.remove("hidden");
    $("btn-play-again").textContent = "Play Again";
    $("btn-copy-share").classList.remove("hidden");
    $("btn-copy-challenge").classList.remove("hidden");
    showView("summary");
    if (outlierCount > 0 || state.totalDepth >= maxDepth * 0.72) {
      burstConfetti(["#e11d48", "#fbbf24", "#7c3aed", "#0d9488", "#2563eb"], 42);
    }
  }

  /* ── BLITZ MODE ── */
  function startBlitz() {
    A.click();
    clearTimer();
    leaveOnlineRoom(false);
    state.mode = "blitz";
    state.seed = randomSeed();
    state.blitzPrompt = P.generateBlitzPrompt(state.seed);
    state.blitzFound = [];
    state.blitzScore = 0;
    state.blitzBestScore = 0;
    state.blitzTimeLeft = BLITZ_TIME;

    $("blitz-prompt-text").textContent = state.blitzPrompt.text;
    $("blitz-constraint").textContent = state.blitzPrompt.constraint || "";
    $("blitz-constraint").classList.toggle("hidden", !state.blitzPrompt.constraint);
    $("blitz-input").placeholder = state.blitzPrompt.placeholder || "Type & press Enter…";
    $("blitz-input").value = "";
    $("blitz-feedback").textContent = "";
    $("blitz-score").textContent = "0";
    $("blitz-count").textContent = "0";
    $("blitz-best-tier").textContent = "—";
    $("blitz-combo").textContent = "COMBO ×1.0";
    $("blitz-found-list").innerHTML = "";
    $("blitz-timer-value").textContent = BLITZ_TIME;
    $("blitz-timer-fill").style.width = "100%";
    $("blitz-timer-wrap").classList.remove("urgent");
    $("blitz-timer-fill").classList.remove("urgent");

    showView("blitz");
    setTimeout(() => $("blitz-input").focus(), 40);

    state.timerId = setInterval(() => {
      state.blitzTimeLeft -= 1;
      $("blitz-timer-value").textContent = Math.max(0, state.blitzTimeLeft);
      $("blitz-timer-fill").style.width = `${(Math.max(0, state.blitzTimeLeft) / BLITZ_TIME) * 100}%`;
      const urgent = state.blitzTimeLeft <= 10;
      $("blitz-timer-wrap").classList.toggle("urgent", urgent);
      $("blitz-timer-fill").classList.toggle("urgent", urgent);
      if (state.blitzTimeLeft > 0 && state.blitzTimeLeft <= 5) A.tick(true);
      if (state.blitzTimeLeft <= 0) finishBlitz();
    }, 1000);
  }

  function handleBlitzSubmit(raw) {
    const prompt = state.blitzPrompt;
    const check = prompt.validate(raw);
    if (!check.ok) {
      A.invalid();
      $("blitz-feedback").textContent = check.error;
      $("blitz-feedback").className = "feedback-line";
      shakeInput($("blitz-input"));
      return;
    }
    if (state.blitzFound.some((item) => item.key === check.collisionKey)) {
      A.collision();
      $("blitz-feedback").textContent = `Already used "${check.normalized}" — find a different one!`;
      $("blitz-feedback").className = "feedback-line";
      shakeInput($("blitz-input"));
      return;
    }

    const graded = prompt.score(check);
    const tier = M.tierForScore(graded.score);
    const combo = 1 + Math.floor(state.blitzFound.length / 2) * 0.2;
    const pts = Math.round(graded.score * combo);

    state.blitzFound.push({ key: check.collisionKey, label: check.normalized, score: pts, rawScore: graded.score, tier });
    state.blitzScore += pts;
    if (graded.score > state.blitzBestScore) {
      state.blitzBestScore = graded.score;
      $("blitz-best-tier").textContent = tier.label;
      $("blitz-best-tier").style.color = tier.color;
    }

    $("blitz-score").textContent = state.blitzScore.toLocaleString();
    $("blitz-count").textContent = state.blitzFound.length;
    $("blitz-combo").textContent = `COMBO ×${combo.toFixed(1)}`;
    $("blitz-feedback").textContent = `+${pts} pts (${tier.label})`;
    $("blitz-feedback").className = "feedback-line ok";
    $("blitz-input").value = "";

    const chip = document.createElement("span");
    chip.className = "blitz-chip";
    chip.style.borderColor = tier.color;
    chip.innerHTML = `<span>${escapeHtml(check.normalized)}</span><small style="color:${tier.color}">+${pts}</small>`;
    $("blitz-found-list").prepend(chip);

    A.blitzAdd(state.blitzFound.length);
  }

  function finishBlitz() {
    clearTimer();
    A.finish();

    const stats = loadStats();
    if (state.blitzScore > stats.bestBlitz) {
      stats.bestBlitz = state.blitzScore;
      saveStats(stats);
    }
    renderStats();
    submitLeaderboardResult({ mode: "blitz", blitzScore: state.blitzScore });

    $("summary-zone").textContent = "BLITZ RESULT";
    $("summary-title").textContent = `${state.blitzScore.toLocaleString()} pts`;
    $("summary-sub").textContent = `${state.blitzFound.length} unique answers • Seed #${state.seed}`;
    if ($("summary-garden")) $("summary-garden").classList.add("hidden");
    $("summary-emoji-grid").textContent = state.blitzFound.slice(0, 14).map((f) => f.tier.emoji).join("") || "⬛";

    const list = $("summary-list");
    list.innerHTML = "";
    const top = state.blitzFound.slice().sort((a, b) => b.rawScore - a.rawScore).slice(0, 8);
    if (!top.length) {
      list.innerHTML = `<div class="summary-row"><span class="muted">No answers submitted — try another 60s sprint!</span></div>`;
    } else {
      top.forEach((f) => {
        const row = document.createElement("div");
        row.className = "summary-row";
        row.innerHTML = `
          <span class="summary-row-prompt">${escapeHtml(f.label)}</span>
          <span class="summary-row-tier" style="background:${f.tier.color}">${f.tier.label}</span>
          <span class="summary-row-pts">${f.score}</span>
        `;
        list.appendChild(row);
      });
    }

    $("btn-play-again").classList.remove("hidden");
    $("btn-play-again").textContent = "Play Again";
    $("btn-copy-share").classList.remove("hidden");
    $("btn-copy-challenge").classList.add("hidden");
    showView("summary");
  }

  /* ── Shared Topic Chip Helper ── */
  function renderTopicChips(gridId, countId, selectedList, onToggle) {
    const grid = $(gridId);
    const label = $(countId);
    if (!grid) return;
    grid.innerHTML = "";
    const all = P.ALL_CATEGORIES || [];
    const activeSet = new Set(selectedList || []);
    if (label) {
      label.textContent = activeSet.size === 0 ? "(All)" : `(${activeSet.size} selected)`;
    }
    all.forEach((cat) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "topic-chip" + (activeSet.has(cat) ? " active" : "");
      btn.textContent = cat;
      btn.addEventListener("click", () => {
        A.click();
        const next = new Set(activeSet);
        if (next.has(cat)) next.delete(cat);
        else next.add(cat);
        onToggle(Array.from(next));
      });
      grid.appendChild(btn);
    });
  }

  function syncSegmented(groupId, attr, val) {
    const grp = $(groupId);
    if (!grp) return;
    grp.querySelectorAll(".seg-btn").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset[attr]) === Number(val));
    });
  }

  /* ── PASS & PLAY MULTIPLAYER (Local Same-Device) ── */
  function openMultiSetup() {
    A.click();
    renderPlayerNameInputs();
    syncSegmented("round-count-group", "rounds", state.multiConfig.rounds);
    syncSegmented("multi-time-group", "time", state.multiConfig.roundTime);
    $("multi-custom-rounds").value = state.multiConfig.rounds;
    $("multi-custom-time").value = state.multiConfig.roundTime;
    renderTopicChips("multi-topics-grid", "multi-topics-count", state.multiConfig.categories, (cats) => {
      state.multiConfig.categories = cats;
      openMultiSetup();
    });
    showView("multi-setup");
  }

  function renderPlayerNameInputs() {
    const wrap = $("player-names");
    wrap.innerHTML = "";
    for (let i = 0; i < state.multiConfig.count; i++) {
      const box = document.createElement("div");
      box.className = "player-name-field";
      const sw = document.createElement("span");
      sw.className = "p-swatch";
      sw.style.background = PLAYER_COLORS[i];
      const inp = document.createElement("input");
      inp.type = "text";
      inp.maxLength = 14;
      inp.value = state.multiConfig.names[i] || `Player ${i + 1}`;
      inp.addEventListener("input", () => {
        state.multiConfig.names[i] = inp.value.trim() || `Player ${i + 1}`;
      });
      box.append(sw, inp);
      wrap.appendChild(box);
    }
  }

  function startMultiMatch() {
    A.click();
    clearTimer();
    leaveOnlineRoom(false);
    state.mode = "multi";
    state.seed = randomSeed();
    state.multiConfig.rounds = M.clamp(Math.round(Number(state.multiConfig.rounds) || 5), 1, 30);
    const rtRaw = Math.round(Number(state.multiConfig.roundTime));
    state.multiConfig.roundTime = Number.isFinite(rtRaw) && rtRaw > 0 ? M.clamp(rtRaw, 5, 300) : 0;
    state.prompts = P.generateRun(state.seed, state.multiConfig.rounds, state.multiConfig.categories);
    state.roundIdx = 0;
    state.players = [];
    for (let i = 0; i < state.multiConfig.count; i++) {
      state.players.push({
        id: i,
        name: state.multiConfig.names[i] || `Player ${i + 1}`,
        color: PLAYER_COLORS[i],
        score: 0,
        collisions: 0,
        outliers: 0,
      });
    }

    $("depth-sidebar").classList.add("hidden");
    $("standings-sidebar").classList.remove("hidden");
    $("turn-banner").classList.remove("hidden");
    $("reveal-card").classList.add("hidden");
    $("waiting-card").classList.add("hidden");

    renderStandings(state.players);
    showView("play");
    startMultiRound();
  }

  function renderStandings(playersList, showLockState = false, totalRounds = null) {
    const list = $("standings-list");
    list.innerHTML = "";
    const sorted = playersList.slice().sort((a, b) => b.score - a.score);
    if (T && $("sidebar-garden")) {
      const roundsForScale =
        totalRounds || (state.mode === "online" && state.online.room ? state.online.room.totalRounds : state.prompts.length) || 5;
      // Show top 2 trees side-by-side in the sidebar so phones stay clean & readable
      T.renderGarden($("sidebar-garden"), sorted.slice(0, 2), roundsForScale, {
        compact: true,
        crownLeader: true,
      });
    }
    sorted.forEach((p, idx) => {
      const row = document.createElement("div");
      row.className = "standing-row";
      const status = showLockState ? (p.locked ? " ✓" : p.connected === false ? " ·" : "") : "";
      row.innerHTML = `
        <span class="p-swatch" style="background:${p.color}"></span>
        <span class="standing-name">${idx === 0 && p.score > 0 ? "👑 " : ""}${escapeHtml(p.name)}${status}</span>
        <span class="standing-score">${p.score.toLocaleString()}</span>
      `;
      list.appendChild(row);
    });
  }

  function startMultiRound() {
    state.turnIdx = 0;
    state.turnAnswers = [];
    $("multi-reveal-card").classList.add("hidden");
    showMultiTurnCurtain();
  }

  function showMultiTurnCurtain() {
    clearTimer();
    const p = state.players[state.turnIdx];
    const prompt = state.prompts[state.roundIdx];
    $("round-badge").textContent = `ROUND ${state.roundIdx + 1} / ${state.prompts.length}`;
    $("category-badge").textContent = prompt.category;
    $("turn-dot").style.background = p.color;
    $("turn-text").textContent = `${p.name}'s Turn`;
    $("curtain-title").textContent = `Pass to ${p.name}`;
    $("curtain-sub").textContent =
      state.turnIdx === 0
        ? `Round ${state.roundIdx + 1} of ${state.prompts.length} — keep your answer secret!`
        : `Previous answer is locked & hidden. Don't collide!`;

    $("prompt-card").classList.add("hidden");
    $("answer-form").classList.add("hidden");
    $("waiting-card").classList.add("hidden");
    $("curtain-card").classList.remove("hidden");
    $("timer-value").textContent = state.multiConfig.roundTime <= 0 ? "∞" : state.multiConfig.roundTime;
    $("timer-bar-fill").style.width = "100%";
  }

  function revealMultiTurn() {
    A.click();
    const prompt = state.prompts[state.roundIdx];
    $("prompt-eyebrow").textContent = prompt.eyebrow;
    $("prompt-text").textContent = prompt.text;
    $("prompt-constraint").textContent = prompt.constraint || "";
    $("prompt-constraint").classList.toggle("hidden", !prompt.constraint);
    $("hint-text").textContent = prompt.hint || "";
    $("hint-text").classList.add("hidden");
    $("btn-hint").classList.remove("hidden");
    $("format-tip").textContent = prompt.formatTip || "Press Enter to lock in";
    $("answer-input").placeholder = prompt.placeholder || "Secret answer…";
    $("answer-input").value = "";
    $("feedback-line").textContent = "";

    $("curtain-card").classList.add("hidden");
    $("prompt-card").classList.remove("hidden");
    $("answer-form").classList.remove("hidden");
    setTimeout(() => $("answer-input").focus(), 40);

    startRoundTimer(state.multiConfig.roundTime, () => recordMultiTurn(null, true));
  }

  function handleMultiSubmit(raw) {
    const prompt = state.prompts[state.roundIdx];
    const check = prompt.validate(raw);
    if (!check.ok) {
      A.invalid();
      $("feedback-line").textContent = check.error;
      $("feedback-line").className = "feedback-line";
      shakeInput($("answer-input"));
      return;
    }
    clearTimer();
    recordMultiTurn(check, false);
  }

  function recordMultiTurn(validated, timedOut) {
    clearTimer();
    const player = state.players[state.turnIdx];
    const prompt = state.prompts[state.roundIdx];
    if (!validated) {
      state.turnAnswers.push({
        player,
        answer: timedOut ? "Time's up" : "Skipped",
        collisionKey: null,
        baseScore: 0,
        finalScore: 0,
        collided: false,
        tier: { id: "missed", label: timedOut ? "TIME UP" : "SKIPPED", color: "#475569", emoji: "⬛" },
      });
    } else {
      const graded = prompt.score(validated);
      state.turnAnswers.push({
        player,
        answer: validated.normalized,
        collisionKey: validated.collisionKey,
        baseScore: graded.score,
        finalScore: graded.score,
        collided: false,
        tier: M.tierForScore(graded.score),
        examples: graded.examples,
      });
    }

    if (state.turnIdx < state.players.length - 1) {
      state.turnIdx += 1;
      showMultiTurnCurtain();
    } else {
      resolveMultiRound();
    }
  }

  function renderMultiRevealList(results, hadCollision, roundLabel, examples, isLast, showNextBtn, waitText, gardenPlayers = null, totalRounds = 5) {
    $("multi-reveal-badge").textContent = hadCollision ? "💥 COLLISION!" : "ROUND RESULTS";
    $("multi-reveal-badge").style.background = hadCollision ? "#e11d48" : "#0d9488";
    $("multi-reveal-round").textContent = roundLabel;

    if (T && $("multi-reveal-garden")) {
      const deltaMap = {};
      results.forEach((a) => {
        const key = a.player ? a.player.id : a.playerId;
        deltaMap[key] = { delta: a.finalScore, collided: a.collided };
      });
      const gardenItems = (gardenPlayers || results.map((a) => a.player || a)).map((p) => {
        const info = deltaMap[p.id] || deltaMap[p.playerId] || {};
        return {
          name: p.name,
          color: p.color,
          score: p.score || 0,
          delta: info.delta !== undefined ? info.delta : null,
          collided: Boolean(info.collided),
        };
      });
      T.renderGarden($("multi-reveal-garden"), gardenItems, totalRounds, {
        animatePop: true,
        crownLeader: true,
      });
    }

    const list = $("multi-results-list");
    list.innerHTML = "";
    results.forEach((a) => {
      const name = a.player ? a.player.name : a.name;
      const color = a.player ? a.player.color : a.color;
      const row = document.createElement("div");
      row.className = "multi-res-row" + (a.collided ? " collision" : "");
      row.innerHTML = `
        <span class="p-swatch" style="background:${color}"></span>
        <div class="multi-res-main">
          <div class="multi-res-name">
            ${escapeHtml(name)}
            ${a.collided ? '<span class="collision-tag">COLLISION ÷2</span>' : ""}
          </div>
          <div class="multi-res-ans">${escapeHtml(a.answer)} · ${a.tier.label}</div>
        </div>
        <div class="multi-res-pts">+${a.finalScore}</div>
      `;
      list.appendChild(row);
    });

    renderExamples($("multi-examples-list"), examples || []);
    $("btn-multi-next").textContent = isLast ? "Final Standings →" : "Next Round →";
    $("btn-multi-next").classList.toggle("hidden", !showNextBtn);
    $("multi-wait-host").classList.toggle("hidden", !waitText);
    $("answer-form").classList.add("hidden");
    $("waiting-card").classList.add("hidden");
    $("multi-reveal-card").classList.remove("hidden");
    if (showNextBtn) $("btn-multi-next").focus();
  }

  function resolveMultiRound() {
    clearTimer();
    const counts = {};
    state.turnAnswers.forEach((a) => {
      if (a.collisionKey) counts[a.collisionKey] = (counts[a.collisionKey] || 0) + 1;
    });

    let hadCollision = false;
    state.turnAnswers.forEach((a) => {
      if (a.collisionKey && counts[a.collisionKey] > 1) {
        a.collided = true;
        hadCollision = true;
        a.finalScore = Math.round(a.baseScore * 0.5);
        a.player.collisions += 1;
      }
      a.player.score += a.finalScore;
      if (a.tier.id === "outlier" && !a.collided) a.player.outliers += 1;
    });

    if (hadCollision) A.collision();
    else {
      const best = Math.max(...state.turnAnswers.map((a) => a.finalScore));
      A.tierReveal(M.tierForScore(best).id);
      if (best >= 931) burstConfetti(["#e11d48", "#fbbf24", "#7c3aed"], 28);
    }

    renderStandings(state.players, false, state.prompts.length);
    const sorted = state.turnAnswers.slice().sort((a, b) => b.finalScore - a.finalScore);
    const exSource = state.turnAnswers.find((a) => a.examples)?.examples || [];
    const isLast = state.roundIdx >= state.prompts.length - 1;
    renderMultiRevealList(sorted, hadCollision, `Round ${state.roundIdx + 1} / ${state.prompts.length}`, exSource, isLast, true, false, state.players, state.prompts.length);
    startLocalAutoAdvance(
      $("btn-multi-next"),
      isLast ? "Final Standings" : "Next Round",
      MULTI_AUTO_ADVANCE_MS,
      () => {
        if (state.mode !== "multi") return;
        if (state.roundIdx >= state.prompts.length - 1) {
          showMatchSummary(state.players, state.prompts.length, `Seed #${state.seed}`);
        } else {
          state.roundIdx += 1;
          startMultiRound();
        }
      }
    );
  }

  function showMatchSummary(playersList, totalRounds, seedLabel) {
    clearTimer();
    A.finish();
    const sorted = playersList.slice().sort((a, b) => b.score - a.score);
    const winner = sorted[0];

    $("summary-zone").textContent = "MATCH COMPLETE";
    $("summary-title").textContent = `👑 ${winner.name} Wins!`;
    $("summary-sub").textContent = `${totalRounds} rounds • ${seedLabel}`;
    if (T && $("summary-garden")) {
      $("summary-garden").classList.remove("hidden");
      T.renderGarden(
        $("summary-garden"),
        sorted.map((p, idx) => ({
          name: p.name,
          color: p.color,
          score: p.score,
          isWinner: idx === 0 && p.score > 0,
        })),
        totalRounds,
        { crownLeader: true, animatePop: true }
      );
    }
    $("summary-emoji-grid").textContent = "";

    const list = $("summary-list");
    list.innerHTML = "";
    sorted.forEach((p, idx) => {
      const row = document.createElement("div");
      row.className = "summary-row";
      row.innerHTML = `
        <span class="summary-row-prompt"><strong>#${idx + 1}</strong> · <span class="p-swatch" style="display:inline-block;vertical-align:middle;background:${p.color}"></span> ${escapeHtml(p.name)}</span>
        <span class="muted" style="font-size:0.78rem">${p.outliers} outlier · ${p.collisions} clash</span>
        <span class="summary-row-pts">${p.score.toLocaleString()}</span>
      `;
      list.appendChild(row);
    });

    const isOnlineGuest = state.mode === "online" && state.online.room && state.online.room.hostId !== state.online.playerId;
    $("btn-play-again").classList.toggle("hidden", isOnlineGuest);
    $("btn-play-again").textContent = state.mode === "online" ? "Rematch" : "Play Again";
    $("btn-copy-share").classList.add("hidden");
    $("btn-copy-challenge").classList.toggle("hidden", state.mode === "online");
    showView("summary");
    burstConfetti(["#e11d48", "#fbbf24", "#2563eb", "#0d9488"], 40);
  }

  /* ── ONLINE ROOMS (Real-Time Mobile vs Mobile via SSE + POST) ── */
  function openOnlineMenu(prefillCode = "") {
    A.click();
    $("online-name-input").value = loadSavedName() || "";
    if (prefillCode) $("join-code-input").value = prefillCode.toUpperCase();
    $("online-menu-error").textContent = "";
    showView("online-menu");
  }

  async function apiJson(path, method = "GET", body = null) {
    const opts = { method, headers: {} };
    if (body !== null) {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(body);
    }
    const res = await fetch(path, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Connection error");
    return data;
  }

  async function createOnlineRoom() {
    const name = $("online-name-input").value.trim() || "Host";
    saveName(name);
    $("online-menu-error").textContent = "";
    try {
      const data = await apiJson("/api/rooms", "POST", { name, rounds: 5, roundTime: 35, guestId: getGuestId() });
      state.mode = "online";
      state.online.code = data.code;
      state.online.playerId = data.playerId;
      state.online.lanUrls = data.lanUrls || [];
      state.online.lastPhase = null;
      state.online.lastRoundIdx = -1;
      connectRoomEvents(data.code, data.playerId);
      applyRoomState(data.state);
    } catch (err) {
      A.invalid();
      $("online-menu-error").textContent = `${err.message} (Make sure the Node server is running: node server.js)`;
    }
  }

  async function joinOnlineRoom(codeRaw) {
    const code = String(codeRaw || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (code.length < 4) {
      $("online-menu-error").textContent = "Enter a valid 4-letter room code.";
      shakeInput($("join-code-input"));
      return;
    }
    const name = $("online-name-input").value.trim() || "Player";
    saveName(name);
    $("online-menu-error").textContent = "";
    try {
      const info = await apiJson("/api/server-info").catch(() => ({ lanUrls: [] }));
      state.online.lanUrls = info.lanUrls || [];
      const data = await apiJson(`/api/rooms/${code}/join`, "POST", { name, guestId: getGuestId() });
      state.mode = "online";
      state.online.code = data.code;
      state.online.playerId = data.playerId;
      state.online.lastPhase = null;
      state.online.lastRoundIdx = -1;
      connectRoomEvents(data.code, data.playerId);
      applyRoomState(data.state);
    } catch (err) {
      A.invalid();
      $("online-menu-error").textContent = err.message;
      shakeInput($("join-code-input"));
    }
  }

  function connectRoomEvents(code, playerId) {
    if (state.online.es) {
      try {
        state.online.es.close();
      } catch (_) {}
    }
    const es = new EventSource(`/api/rooms/${code}/events?playerId=${encodeURIComponent(playerId)}`);
    es.onmessage = (evt) => {
      try {
        const roomState = JSON.parse(evt.data);
        applyRoomState(roomState);
      } catch (_) {}
    };
    es.onerror = () => {
      // Browser auto-reconnects SSE
    };
    state.online.es = es;
  }

  function leaveOnlineRoom(notifyHome = true) {
    const { code, playerId, es } = state.online;
    if (es) {
      try {
        es.close();
      } catch (_) {}
    }
    if (code && playerId) {
      const payload = JSON.stringify({ playerId });
      if (navigator.sendBeacon) {
        navigator.sendBeacon(`/api/rooms/${code}/leave`, new Blob([payload], { type: "application/json" }));
      } else {
        fetch(`/api/rooms/${code}/leave`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: payload,
          keepalive: true,
        }).catch(() => {});
      }
    }
    state.online.code = null;
    state.online.playerId = null;
    state.online.es = null;
    state.online.room = null;
    state.online.lastPhase = null;
    state.online.lastRoundIdx = -1;
    if (notifyHome) showView("home");
  }

  function getInviteUrl() {
    const isLocalHost = ["127.0.0.1", "localhost"].includes(window.location.hostname);
    const base = isLocalHost && state.online.lanUrls.length ? state.online.lanUrls[0] : window.location.origin;
    return `${base}/?room=${state.online.code}`;
  }

  function applyRoomState(room) {
    if (!room) return;
    state.online.room = room;
    state.online.clockOffset = (room.serverTime || Date.now()) - Date.now();
    const isHost = room.hostId === state.online.playerId;
    const me = room.players.find((p) => p.id === state.online.playerId);
    const phaseChanged = room.phase !== state.online.lastPhase || room.roundIdx !== state.online.lastRoundIdx;

    if (room.phase === "lobby") {
      clearTimer();
      $("lobby-room-code").textContent = room.code;
      $("lobby-player-count").textContent = room.players.length;
      const invite = getInviteUrl();
      const isLocal = ["127.0.0.1", "localhost"].includes(window.location.hostname);
      $("lobby-lan-tip").textContent = isLocal && state.online.lanUrls.length
        ? `On the other mobile (same Wi-Fi), open: ${invite}`
        : `Share this link with your friend: ${invite}`;

      const roster = $("lobby-players");
      roster.innerHTML = "";
      room.players.forEach((p) => {
        const chip = document.createElement("span");
        chip.className = "lobby-player-chip";
        chip.innerHTML = `<span class="p-swatch" style="background:${p.color}"></span>${p.isHost ? "👑 " : ""}${escapeHtml(p.name)}${p.id === state.online.playerId ? " (you)" : ""}`;
        roster.appendChild(chip);
      });

      $("lobby-settings").classList.toggle("hidden", !isHost);
      $("lobby-rules-summary").classList.toggle("hidden", isHost);
      const timeLabel = room.roundTime > 0 ? `${room.roundTime}s each` : "Zen (no timer)";
      const topicLabel =
        room.categories && room.categories.length > 0 ? `${room.categories.length} topic(s)` : "All topics";
      $("lobby-rules-summary").textContent = `${room.totalRounds} question${room.totalRounds === 1 ? "" : "s"} • ${timeLabel} • ${topicLabel}`;

      $("btn-lobby-start").classList.toggle("hidden", !isHost);
      $("lobby-wait-text").classList.toggle("hidden", isHost);
      syncSegmented("lobby-round-group", "rounds", room.totalRounds);
      syncSegmented("lobby-time-group", "time", room.roundTime);
      if (document.activeElement !== $("lobby-custom-rounds")) {
        $("lobby-custom-rounds").value = room.totalRounds;
      }
      if (document.activeElement !== $("lobby-custom-time")) {
        $("lobby-custom-time").value = room.roundTime;
      }
      if (isHost) {
        renderTopicChips("lobby-topics-grid", "lobby-topics-count", room.categories || [], (cats) => {
          sendLobbySettings({ categories: cats });
        });
      }

      showView("online-lobby");
    } else if (room.phase === "round" && room.prompt) {
      $("depth-sidebar").classList.add("hidden");
      $("standings-sidebar").classList.remove("hidden");
      $("turn-banner").classList.add("hidden");
      $("curtain-card").classList.add("hidden");
      $("reveal-card").classList.add("hidden");
      $("multi-reveal-card").classList.add("hidden");
      renderStandings(room.players, true);

      $("round-badge").textContent = `ROUND ${room.roundIdx + 1} / ${room.totalRounds}`;
      $("category-badge").textContent = room.prompt.category;
      $("prompt-eyebrow").textContent = room.prompt.eyebrow;
      $("prompt-text").textContent = room.prompt.text;
      $("prompt-constraint").textContent = room.prompt.constraint || "";
      $("prompt-constraint").classList.toggle("hidden", !room.prompt.constraint);
      $("hint-text").textContent = room.prompt.hint || "";
      $("format-tip").textContent = room.prompt.formatTip || "Press Enter to lock in";
      $("answer-input").placeholder = room.prompt.placeholder || "Type your answer…";

      if (phaseChanged) {
        $("hint-text").classList.add("hidden");
        $("btn-hint").classList.remove("hidden");
        $("answer-input").value = "";
        $("feedback-line").textContent = "";
        showView("play");
        startSyncedTimer(room.endsAt, room.roundTime);
      }

      $("prompt-card").classList.remove("hidden");
      if (me && me.locked) {
        $("answer-form").classList.add("hidden");
        $("waiting-card").classList.remove("hidden");
        $("waiting-my-answer").textContent = me.myAnswer || "Locked";
        $("waiting-status").textContent = `Waiting for others… (${room.lockedCount} / ${room.players.length} locked in)`;
        const chips = $("waiting-chips");
        chips.innerHTML = "";
        room.players.forEach((p) => {
          const c = document.createElement("span");
          c.className = "waiting-chip" + (p.locked ? " done" : "");
          c.innerHTML = `<span class="p-swatch" style="background:${p.color}"></span>${escapeHtml(p.name)} ${p.locked ? "✓" : "…"}`;
          chips.appendChild(c);
        });
      } else {
        $("waiting-card").classList.add("hidden");
        $("answer-form").classList.remove("hidden");
        if (phaseChanged) setTimeout(() => $("answer-input").focus(), 40);
      }
    } else if (room.phase === "reveal" && room.reveal) {
      clearTimer();
      $("depth-sidebar").classList.add("hidden");
      $("standings-sidebar").classList.remove("hidden");
      $("turn-banner").classList.add("hidden");
      $("curtain-card").classList.add("hidden");
      $("reveal-card").classList.add("hidden");
      renderStandings(room.players, false);
      showView("play");

      if (phaseChanged) {
        if (room.reveal.hadCollision) A.collision();
        else {
          const best = Math.max(...room.reveal.results.map((a) => a.finalScore));
          A.tierReveal(M.tierForScore(best).id);
          if (best >= 931) burstConfetti(["#e11d48", "#fbbf24", "#7c3aed"], 28);
        }
      }
      const isLast = room.reveal.roundIdx >= room.reveal.totalRounds - 1;
      renderMultiRevealList(
        room.reveal.results,
        room.reveal.hadCollision,
        `Round ${room.reveal.roundIdx + 1} / ${room.reveal.totalRounds}`,
        room.reveal.examples,
        isLast,
        isHost,
        !isHost,
        room.players,
        room.totalRounds
      );
      startOnlineAdvanceCountdown(room.advanceAt, isLast, isHost);
    } else if (room.phase === "summary") {
      if (phaseChanged) {
        showMatchSummary(room.players, room.totalRounds, `Room ${room.code}`);
      }
    }

    state.online.lastPhase = room.phase;
    state.online.lastRoundIdx = room.roundIdx;
  }

  async function handleOnlineSubmit(raw) {
    const { code, playerId } = state.online;
    if (!code || !playerId) return;
    try {
      const data = await apiJson(`/api/rooms/${code}/submit`, "POST", { playerId, answer: raw });
      A.click();
      applyRoomState(data.state);
    } catch (err) {
      A.invalid();
      $("feedback-line").textContent = err.message;
      $("feedback-line").className = "feedback-line";
      shakeInput($("answer-input"));
    }
  }

  /* ── Share Helpers ── */
  function copyText(txt, okMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(() => toast(okMsg)).catch(() => fallbackCopy(txt, okMsg));
    } else {
      fallbackCopy(txt, okMsg);
    }
  }

  function fallbackCopy(txt, okMsg) {
    const ta = document.createElement("textarea");
    ta.value = txt;
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
      toast(okMsg);
    } catch (_) {
      toast("Copy failed — select manually.");
    }
    ta.remove();
  }

  function challengeUrl() {
    const url = new URL(window.location.href);
    url.searchParams.delete("room");
    url.searchParams.set("seed", String(state.seed));
    return url.toString();
  }

  /* ── Event Wiring ── */
  $("btn-home").addEventListener("click", () => {
    if (state.mode === "online" && state.online.room && state.online.room.phase === "round") {
      handleQuitClick($("btn-quit-play"));
      return;
    }
    quitToHome();
  });
  $("btn-summary-home").addEventListener("click", () => quitToHome());
  $("btn-quit-play").addEventListener("click", (e) => handleQuitClick(e.currentTarget));
  $("btn-quit-blitz").addEventListener("click", (e) => handleQuitClick(e.currentTarget));

  $("btn-start-solo").addEventListener("click", () => startSolo(randomSeed(), false));
  $("btn-daily").addEventListener("click", () => startSolo(dailySeed(), true));
  $("btn-start-blitz").addEventListener("click", () => startBlitz());
  $("btn-open-multi").addEventListener("click", () => openMultiSetup());
  $("btn-open-online").addEventListener("click", () => openOnlineMenu());
  $("btn-online-back").addEventListener("click", () => {
    A.click();
    showView("home");
  });
  $("btn-setup-back").addEventListener("click", () => {
    A.click();
    showView("home");
  });

  $("btn-create-room").addEventListener("click", () => createOnlineRoom());
  $("join-room-form").addEventListener("submit", (e) => {
    e.preventDefault();
    joinOnlineRoom($("join-code-input").value);
  });
  $("btn-lobby-leave").addEventListener("click", () => {
    A.click();
    leaveOnlineRoom(true);
    state.mode = "home";
  });
  $("btn-copy-room-link").addEventListener("click", () => {
    copyText(getInviteUrl(), "Copied room invite link!");
  });
  let lobbySettingsTimer = null;
  function sendLobbySettings(patch) {
    if (!state.online.code) return;
    apiJson(`/api/rooms/${state.online.code}/settings`, "POST", Object.assign({ playerId: state.online.playerId }, patch)).catch(() => {});
  }
  function scheduleLobbySettings(patch) {
    clearTimeout(lobbySettingsTimer);
    lobbySettingsTimer = setTimeout(() => sendLobbySettings(patch), 280);
  }

  $("lobby-round-group").addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-btn");
    if (!btn || !state.online.code) return;
    const rounds = Number(btn.dataset.rounds);
    $("lobby-custom-rounds").value = rounds;
    sendLobbySettings({ rounds });
  });
  $("lobby-custom-rounds").addEventListener("input", (e) => {
    const val = parseInt(e.target.value, 10);
    if (!Number.isFinite(val)) return;
    const clamped = M.clamp(val, 1, 30);
    syncSegmented("lobby-round-group", "rounds", clamped);
    scheduleLobbySettings({ rounds: clamped });
  });
  $("lobby-time-group").addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-btn");
    if (!btn || !state.online.code) return;
    const roundTime = Number(btn.dataset.time);
    $("lobby-custom-time").value = roundTime;
    sendLobbySettings({ roundTime });
  });
  $("lobby-custom-time").addEventListener("input", (e) => {
    const val = parseInt(e.target.value, 10);
    if (!Number.isFinite(val)) return;
    const roundTime = val <= 0 ? 0 : M.clamp(val, 5, 300);
    syncSegmented("lobby-time-group", "time", roundTime);
    scheduleLobbySettings({ roundTime });
  });
  $("btn-lobby-start").addEventListener("click", async () => {
    if (!state.online.code) return;
    A.click();
    await apiJson(`/api/rooms/${state.online.code}/start`, "POST", { playerId: state.online.playerId }).catch((err) =>
      toast(err.message)
    );
  });

  $("btn-sound").addEventListener("click", () => {
    A.toggleMute();
    updateSoundUI();
  });

  $("btn-how").addEventListener("click", () => {
    A.click();
    $("modal-how").classList.remove("hidden");
  });
  $("btn-close-how").addEventListener("click", () => $("modal-how").classList.add("hidden"));
  $("btn-got-it").addEventListener("click", () => $("modal-how").classList.add("hidden"));

  $("btn-join-seed").addEventListener("click", () => {
    A.click();
    $("modal-seed").classList.remove("hidden");
    $("seed-input").value = "";
    setTimeout(() => $("seed-input").focus(), 40);
  });
  $("btn-close-seed").addEventListener("click", () => $("modal-seed").classList.add("hidden"));
  $("seed-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const raw = $("seed-input").value.trim().replace(/[^0-9]/g, "");
    const seed = parseInt(raw, 10);
    if (!seed) {
      shakeInput($("seed-input"));
      return;
    }
    $("modal-seed").classList.add("hidden");
    startSolo(seed, false);
  });

  $("seed-pill").addEventListener("click", () => {
    if (state.mode === "online" && state.online.code) {
      copyText(getInviteUrl(), `Copied invite link for room ${state.online.code}!`);
    } else {
      copyText(challengeUrl(), `Copied challenge link for #${state.seed}!`);
    }
  });

  $("toggle-zen").addEventListener("change", (e) => {
    $("solo-meta").textContent = e.target.checked
      ? "Zen mode (no timer) • Unlimited seeds"
      : "25s per round • Unlimited seeds";
  });

  $("btn-hint").addEventListener("click", () => {
    A.click();
    $("btn-hint").classList.add("hidden");
    $("hint-text").classList.remove("hidden");
  });

  $("answer-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const raw = $("answer-input").value;
    if (state.mode === "solo") handleSoloSubmit(raw);
    else if (state.mode === "multi") handleMultiSubmit(raw);
    else if (state.mode === "online") handleOnlineSubmit(raw);
  });

  $("btn-skip").addEventListener("click", async () => {
    if (state.mode === "solo") {
      finishSoloRound(null, false);
    } else if (state.mode === "multi") {
      recordMultiTurn(null, false);
    } else if (state.mode === "online" && state.online.code) {
      await apiJson(`/api/rooms/${state.online.code}/skip`, "POST", { playerId: state.online.playerId }).catch(() => {});
    }
  });

  $("btn-next-round").addEventListener("click", () => {
    A.click();
    clearAutoAdvance();
    if (state.roundIdx >= state.prompts.length - 1) finishSoloDive();
    else {
      state.roundIdx += 1;
      loadSoloRound();
    }
  });

  $("btn-curtain-ready").addEventListener("click", () => revealMultiTurn());
  $("btn-multi-next").addEventListener("click", async () => {
    A.click();
    clearAutoAdvance();
    if (state.mode === "online" && state.online.code) {
      await apiJson(`/api/rooms/${state.online.code}/next`, "POST", { playerId: state.online.playerId }).catch((err) =>
        toast(err.message)
      );
      return;
    }
    if (state.roundIdx >= state.prompts.length - 1) {
      showMatchSummary(state.players, state.prompts.length, `Seed #${state.seed}`);
    } else {
      state.roundIdx += 1;
      startMultiRound();
    }
  });

  $("player-count-group").addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-btn");
    if (!btn) return;
    $("player-count-group").querySelectorAll(".seg-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    state.multiConfig.count = Number(btn.dataset.count);
    renderPlayerNameInputs();
  });

  $("round-count-group").addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-btn");
    if (!btn) return;
    const rounds = Number(btn.dataset.rounds);
    state.multiConfig.rounds = rounds;
    $("multi-custom-rounds").value = rounds;
    syncSegmented("round-count-group", "rounds", rounds);
  });
  $("multi-custom-rounds").addEventListener("input", (e) => {
    const val = parseInt(e.target.value, 10);
    if (!Number.isFinite(val)) return;
    const clamped = M.clamp(val, 1, 30);
    state.multiConfig.rounds = clamped;
    syncSegmented("round-count-group", "rounds", clamped);
  });
  $("multi-time-group").addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-btn");
    if (!btn) return;
    const roundTime = Number(btn.dataset.time);
    state.multiConfig.roundTime = roundTime;
    $("multi-custom-time").value = roundTime;
    syncSegmented("multi-time-group", "time", roundTime);
  });
  $("multi-custom-time").addEventListener("input", (e) => {
    const val = parseInt(e.target.value, 10);
    if (!Number.isFinite(val)) return;
    const roundTime = val <= 0 ? 0 : M.clamp(val, 5, 300);
    state.multiConfig.roundTime = roundTime;
    syncSegmented("multi-time-group", "time", roundTime);
  });

  $("btn-launch-multi").addEventListener("click", () => startMultiMatch());

  $("blitz-form").addEventListener("submit", (e) => {
    e.preventDefault();
    handleBlitzSubmit($("blitz-input").value);
  });
  $("btn-blitz-end").addEventListener("click", () => finishBlitz());

  $("btn-play-again").addEventListener("click", async () => {
    if (state.mode === "blitz") startBlitz();
    else if (state.mode === "multi") startMultiMatch();
    else if (state.mode === "online" && state.online.code) {
      await apiJson(`/api/rooms/${state.online.code}/start`, "POST", { playerId: state.online.playerId }).catch((err) =>
        toast(err.message)
      );
    } else startSolo(randomSeed(), false);
  });

  $("btn-copy-share").addEventListener("click", () => {
    let txt = "";
    if (state.mode === "solo") {
      const grid = state.soloHistory.map((h) => h.tier.emoji).join("");
      const zone = M.zoneForDepth(state.totalDepth, state.prompts.length * 1000);
      txt = `OUTLIER #${state.seed} — ${state.totalDepth.toLocaleString()}m (${zone})\n${grid}\nCan you beat my depth?`;
    } else if (state.mode === "blitz") {
      txt = `OUTLIER Blitz #${state.seed} — ${state.blitzScore.toLocaleString()} pts (${state.blitzFound.length} answers)`;
    }
    copyText(txt, "Result copied to clipboard!");
  });

  $("btn-copy-challenge").addEventListener("click", () => {
    copyText(challengeUrl(), `Copied challenge link for #${state.seed}!`);
  });

  ["modal-how", "modal-seed"].forEach((id) => {
    $(id).addEventListener("click", (e) => {
      if (e.target.id === id) $(id).classList.add("hidden");
    });
  });

  /* ── Account, Google Login, Leaderboard & Admin ── */
  function isHttpOrigin() {
    return ["http:", "https:"].includes(window.location.protocol);
  }

  function updateAccountUI() {
    const user = state.auth.user;
    const isAdmin = state.auth.isAdmin;
    const dot = $("acct-dot");
    const label = $("acct-label");
    if (user) {
      dot.classList.add("signed-in");
      label.textContent = user.name.split(" ")[0];
      $("btn-admin").classList.toggle("hidden", !isAdmin);
      $("auth-signed-out").classList.add("hidden");
      $("auth-signed-in").classList.remove("hidden");
      $("profile-name").textContent = user.name;
      $("profile-email").textContent = user.email || "";
      $("profile-admin-tag").classList.toggle("hidden", !isAdmin);
      $("btn-open-admin-modal").classList.toggle("hidden", !isAdmin);
      $("prof-best").textContent = `${(user.bestDepth || 0).toLocaleString()}m`;
      $("prof-games").textContent = user.gamesPlayed || 0;
      $("prof-wins").textContent = user.wins || 0;
      const av = $("profile-avatar");
      if (user.picture) {
        av.innerHTML = `<img src="${escapeHtml(user.picture)}" alt="" referrerpolicy="no-referrer" />`;
      } else {
        av.textContent = (user.name || "P").charAt(0).toUpperCase();
      }
      // Merge cloud stats down into localStorage for Home summary
      const local = loadStats();
      const merged = {
        dives: Math.max(local.dives, user.dives || 0),
        bestDepth: Math.max(local.bestDepth, user.bestDepth || 0),
        outliers: Math.max(local.outliers, user.outliers || 0),
        bestBlitz: Math.max(local.bestBlitz, user.bestBlitz || 0),
      };
      saveStats(merged);
      renderStats();
    } else {
      dot.classList.remove("signed-in");
      const saved = loadSavedName();
      label.textContent = saved ? saved.split(" ")[0] : "Sign in";
      $("btn-admin").classList.add("hidden");
      $("auth-signed-in").classList.add("hidden");
      $("auth-signed-out").classList.remove("hidden");
      $("guest-name-input").value = saved || "";
    }
  }

  async function initAccountAndConfig() {
    if (!isHttpOrigin()) return;
    try {
      const cfg = await apiJson("/api/config");
      state.auth.googleClientId = cfg.googleClientId || null;
      state.auth.storage = cfg.storage || null;
    } catch (_) {}
    try {
      const me = await apiJson("/api/account/me");
      state.auth.user = me.user || null;
      state.auth.isAdmin = Boolean(me.isAdmin);
    } catch (_) {}
    updateAccountUI();
  }

  function renderGoogleButton() {
    const slot = $("google-btn-slot");
    const notice = $("google-not-configured");
    if (!slot || !notice) return;
    if (!state.auth.googleClientId) {
      slot.innerHTML = "";
      notice.classList.remove("hidden");
      return;
    }
    notice.classList.add("hidden");
    const tryInit = () => {
      if (window.google && window.google.accounts && window.google.accounts.id) {
        if (!state.auth.gsiReady) {
          window.google.accounts.id.initialize({
            client_id: state.auth.googleClientId,
            callback: handleGoogleCredential,
          });
          state.auth.gsiReady = true;
        }
        slot.innerHTML = "";
        window.google.accounts.id.renderButton(slot, {
          theme: "outline",
          size: "large",
          width: 280,
          text: "continue_with",
          shape: "pill",
        });
        return true;
      }
      return false;
    };
    if (!tryInit()) {
      setTimeout(tryInit, 600);
    }
  }

  async function handleGoogleCredential(response) {
    $("auth-error").textContent = "";
    try {
      const data = await apiJson("/api/auth/google", "POST", {
        credential: response.credential,
        localStats: loadStats(),
      });
      state.auth.user = data.user;
      state.auth.isAdmin = Boolean(data.isAdmin);
      if (data.user && data.user.name) saveName(data.user.name);
      updateAccountUI();
      reportPresenceUpdate(null);
      toast(`Signed in as ${data.user.name}!`);
      $("modal-auth").classList.add("hidden");
    } catch (err) {
      $("auth-error").textContent = err.message || "Google sign-in failed.";
    }
  }

  async function submitLeaderboardResult(payload) {
    if (!isHttpOrigin()) return;
    try {
      const res = await apiJson(
        "/api/leaderboard/submit",
        "POST",
        Object.assign({ name: getDisplayName(), guestId: getGuestId() }, payload)
      );
      if (state.auth.user && res.user) {
        state.auth.user = Object.assign({}, state.auth.user, res.user);
        updateAccountUI();
      }
    } catch (_) {}
  }

  async function openLeaderboard(cat = state.lbCategory) {
    A.click();
    state.lbCategory = cat;
    document.querySelectorAll("#lb-tabs .tab-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.cat === cat);
    });
    showView("leaderboard");
    await loadLeaderboard(cat);
  }

  async function loadLeaderboard(cat = state.lbCategory) {
    const list = $("lb-list");
    if (!isHttpOrigin()) {
      list.innerHTML = `<div class="muted" style="text-align:center;padding:18px">Open via the live server to see the global leaderboard.</div>`;
      return;
    }
    try {
      const viewerKey = state.auth.user ? state.auth.user.key : `guest:${getGuestId()}`;
      const data = await apiJson(`/api/leaderboard?category=${encodeURIComponent(cat)}&viewerKey=${encodeURIComponent(viewerKey)}`);
      $("lb-total-players").textContent = (data.totalPlayers || 0).toLocaleString();
      $("lb-total-games").textContent = (data.totalGames || 0).toLocaleString();
      $("lb-top-depth").textContent = `${(data.topDepth || 0).toLocaleString()}m`;
      $("lb-online-now").textContent = data.online || 0;

      const yr = $("lb-your-rank");
      if (data.viewerRank) {
        yr.textContent = `Your rank: #${data.viewerRank} out of ${data.totalPlayers} player${data.totalPlayers === 1 ? "" : "s"}`;
        yr.classList.remove("hidden");
      } else {
        yr.classList.add("hidden");
      }

      list.innerHTML = "";
      if (!data.entries || !data.entries.length) {
        list.innerHTML = `<div class="muted" style="text-align:center;padding:20px">No games recorded yet — finish a Solo Dive, Blitz, or Online match to claim #1!</div>`;
        return;
      }

      data.entries.forEach((entry) => {
        const isMe = entry.key === viewerKey;
        const medal = entry.rank === 1 ? "🥇" : entry.rank === 2 ? "🥈" : entry.rank === 3 ? "🥉" : `#${entry.rank}`;
        const metricVal =
          cat === "depth"
            ? `${entry.bestDepth.toLocaleString()}m`
            : cat === "points"
            ? `${entry.totalPoints.toLocaleString()}`
            : cat === "blitz"
            ? `${entry.bestBlitz.toLocaleString()}`
            : `${entry.wins} win${entry.wins === 1 ? "" : "s"}`;

        const row = document.createElement("div");
        row.className = "lb-row" + (isMe ? " me" : "");
        const avHtml = entry.picture
          ? `<img src="${escapeHtml(entry.picture)}" alt="" referrerpolicy="no-referrer" />`
          : escapeHtml((entry.name || "P").charAt(0).toUpperCase());
        row.innerHTML = `
          <span class="lb-rank">${medal}</span>
          <span class="lb-avatar">${avHtml}</span>
          <div class="lb-main">
            <div class="lb-name">
              ${escapeHtml(entry.name)}
              <span class="lb-tag ${entry.isGuest ? "" : "google"}">${entry.isGuest ? "Guest" : "Google"}</span>
              ${isMe ? '<span class="lb-tag">YOU</span>' : ""}
            </div>
            <div class="lb-sub">${entry.gamesPlayed} game${entry.gamesPlayed === 1 ? "" : "s"} • ${entry.outliers} outlier${entry.outliers === 1 ? "" : "s"}</div>
          </div>
          <span class="lb-score">${metricVal}</span>
        `;
        list.appendChild(row);
      });
    } catch (err) {
      list.innerHTML = `<div class="feedback-line" style="text-align:center">${escapeHtml(err.message)}</div>`;
    }
  }

  async function openAdminDashboard() {
    A.click();
    showView("admin");
    await loadAdminOverview();
    if (state.adminRefreshId) clearInterval(state.adminRefreshId);
    state.adminRefreshId = setInterval(() => loadAdminOverview(), 5000);
  }

  function formatAgo(ts) {
    const sec = Math.max(0, Math.round((Date.now() - ts) / 1000));
    if (sec < 60) return `${sec}s`;
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}m`;
    return `${Math.floor(min / 60)}h ${min % 60}m`;
  }

  async function loadAdminOverview() {
    try {
      const data = await apiJson("/api/admin/overview");
      $("adm-online").textContent = data.stats.online;
      $("adm-peak").textContent = data.stats.peak;
      $("adm-visits").textContent = data.stats.visits;
      $("adm-players").textContent = data.stats.totalPlayers;
      $("adm-games").textContent = data.stats.totalGames;
      const googleCount = (data.users || []).filter((u) => !u.isGuest).length;
      $("adm-google").textContent = googleCount;

      const onlineList = $("adm-online-list");
      onlineList.innerHTML = "";
      if (!data.onlineUsers.length) {
        onlineList.innerHTML = `<div class="muted">No active connections right now.</div>`;
      } else {
        data.onlineUsers.forEach((u) => {
          const row = document.createElement("div");
          row.className = "lb-row";
          row.innerHTML = `
            <span class="live-dot"></span>
            <div class="lb-main">
              <div class="lb-name">${escapeHtml(u.name)} <span class="lb-tag ${u.isGuest ? "" : "google"}">${u.isGuest ? "Guest" : escapeHtml(u.email)}</span></div>
              <div class="lb-sub">${escapeHtml(u.mode)} • online ${formatAgo(u.connectedAt)}</div>
            </div>
          `;
          onlineList.appendChild(row);
        });
      }

      const roomsList = $("adm-rooms-list");
      roomsList.innerHTML = "";
      if (!data.activeRooms.length) {
        roomsList.innerHTML = `<div class="muted">No active online rooms right now.</div>`;
      } else {
        data.activeRooms.forEach((r) => {
          const row = document.createElement("div");
          row.className = "lb-row";
          row.innerHTML = `
            <span class="lb-rank" style="min-width:52px">${escapeHtml(r.code)}</span>
            <div class="lb-main">
              <div class="lb-name">${r.phase.toUpperCase()} • R${r.roundIdx + 1}/${r.totalRounds}</div>
              <div class="lb-sub">${r.players.map((p) => `${escapeHtml(p.name)} (${p.score})`).join(", ")}</div>
            </div>
          `;
          roomsList.appendChild(row);
        });
      }

      const tbody = $("adm-users-body");
      tbody.innerHTML = "";
      (data.users || []).forEach((u) => {
        const tr = document.createElement("tr");
        tr.innerHTML = `
          <td><strong>${escapeHtml(u.name)}</strong></td>
          <td>${u.isGuest ? "Guest" : escapeHtml(u.email || "Google")}</td>
          <td>${u.gamesPlayed}</td>
          <td>${(u.bestDepth || 0).toLocaleString()}m</td>
          <td>${u.wins || 0}</td>
          <td>${(u.totalPoints || 0).toLocaleString()}</td>
        `;
        tbody.appendChild(tr);
      });

      $("adm-storage-note").textContent =
        data.storage && data.storage.mode === "mongodb-atlas"
          ? `Storage: MongoDB Atlas (${data.storage.db || "outlier"}) — player data persists across redeploys.`
          : data.storage && data.storage.mode === "persistent-disk"
          ? "Storage: Persistent disk attached — leaderboard survives restarts."
          : data.storage && data.storage.mongoError
          ? `Storage: local JSON fallback — ${data.storage.mongoError}.`
          : "Storage: local JSON file (data/store.json). Note: On Render's Free tier, local disk resets on redeploy/spin-down unless you set MONGODB_URI or attach a persistent disk.";
    } catch (err) {
      toast(err.message || "Admin access denied.");
      if (state.adminRefreshId) {
        clearInterval(state.adminRefreshId);
        state.adminRefreshId = null;
      }
      showView("home");
    }
  }

  /* ── Live "Online Now" Presence Counter ── */
  function reportPresenceUpdate(modeLabel) {
    if (!isHttpOrigin()) return;
    fetch("/api/presence/update", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        vid: getVisitorId(),
        name: getDisplayName(),
        mode: modeLabel || undefined,
      }),
    }).catch(() => {});
  }

  function connectPresence() {
    if (!isHttpOrigin() || typeof EventSource === "undefined") return;
    const vid = getVisitorId();
    const pill = $("online-pill");
    const countEl = $("online-count");
    try {
      const url = `/api/presence?vid=${encodeURIComponent(vid)}&name=${encodeURIComponent(getDisplayName())}&mode=Home`;
      const es = new EventSource(url);
      es.onmessage = (evt) => {
        try {
          const data = JSON.parse(evt.data);
          countEl.textContent = data.online;
          pill.title = `${data.online} online now • ${data.totalPlayers || 0} total players • ${data.visits} visits`;
          pill.classList.remove("hidden");
        } catch (_) {}
      };
    } catch (_) {}
  }

  /* ── Event Wiring for Leaderboard, Auth & Admin ── */
  $("btn-leaderboard").addEventListener("click", () => openLeaderboard(state.lbCategory));
  $("btn-lb-back").addEventListener("click", () => {
    A.click();
    showView("home");
  });
  $("btn-lb-refresh").addEventListener("click", () => loadLeaderboard(state.lbCategory));
  $("lb-tabs").addEventListener("click", (e) => {
    const btn = e.target.closest(".tab-btn");
    if (!btn) return;
    openLeaderboard(btn.dataset.cat);
  });

  $("btn-admin").addEventListener("click", () => openAdminDashboard());
  $("btn-admin-back").addEventListener("click", () => {
    A.click();
    showView("home");
  });
  $("btn-open-admin-modal").addEventListener("click", () => {
    $("modal-auth").classList.add("hidden");
    openAdminDashboard();
  });

  $("btn-account").addEventListener("click", () => {
    A.click();
    $("auth-error").textContent = "";
    updateAccountUI();
    $("modal-auth").classList.remove("hidden");
    if (!state.auth.user) renderGoogleButton();
  });
  $("btn-close-auth").addEventListener("click", () => $("modal-auth").classList.add("hidden"));
  $("modal-auth").addEventListener("click", (e) => {
    if (e.target.id === "modal-auth") $("modal-auth").classList.add("hidden");
  });

  $("guest-name-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const n = $("guest-name-input").value.trim() || "Guest";
    saveName(n);
    updateAccountUI();
    reportPresenceUpdate(null);
    $("modal-auth").classList.add("hidden");
    toast(`Playing as Guest: ${n}`);
  });

  $("btn-logout").addEventListener("click", async () => {
    await apiJson("/api/auth/logout", "POST").catch(() => {});
    state.auth.user = null;
    state.auth.isAdmin = false;
    updateAccountUI();
    reportPresenceUpdate("Home");
    $("modal-auth").classList.add("hidden");
    if (document.getElementById("view-admin").classList.contains("active")) showView("home");
    toast("Signed out.");
  });

  /* ── Init ── */
  updateSoundUI();
  renderStats();
  initAccountAndConfig().then(() => connectPresence());

  const params = new URLSearchParams(window.location.search);
  const urlRoom = params.get("room");
  const urlSeed = params.get("seed");
  if (urlRoom && /^[A-Za-z0-9]{4,8}$/.test(urlRoom)) {
    setTimeout(() => openOnlineMenu(urlRoom), 100);
  } else if (urlSeed && /^\d+$/.test(urlSeed)) {
    setTimeout(() => startSolo(parseInt(urlSeed, 10), false), 150);
  }
})();
