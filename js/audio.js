/* Subtle procedural Web Audio sounds — no external files */
(function (global) {
  "use strict";

  let ctx = null;
  let muted = false;

  try {
    muted = localStorage.getItem("outlier_muted") === "1";
  } catch (_) {}

  function ensureCtx() {
    if (muted) return null;
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function playTone(freq, duration, type = "sine", gainVal = 0.08, delay = 0) {
    const c = ensureCtx();
    if (!c) return;
    const now = c.currentTime + delay;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainVal, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(c.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  function isMuted() {
    return muted;
  }

  function toggleMute() {
    muted = !muted;
    try {
      localStorage.setItem("outlier_muted", muted ? "1" : "0");
    } catch (_) {}
    if (!muted) playTone(523.25, 0.09, "triangle", 0.06);
    return muted;
  }

  function click() {
    playTone(420, 0.05, "triangle", 0.045);
  }

  function tick(urgent = false) {
    playTone(urgent ? 880 : 620, 0.04, "sine", urgent ? 0.05 : 0.025);
  }

  function invalid() {
    playTone(170, 0.14, "sawtooth", 0.05, 0);
    playTone(140, 0.16, "sawtooth", 0.04, 0.08);
  }

  function collision() {
    playTone(220, 0.18, "square", 0.045, 0);
    playTone(165, 0.25, "square", 0.04, 0.11);
  }

  function tierReveal(tierId) {
    const chords = {
      textbook: [330, 392],
      clever: [392, 493.88],
      uncommon: [440, 554.37, 659.25],
      rare: [493.88, 622.25, 739.99],
      lateral: [523.25, 659.25, 783.99, 987.77],
      outlier: [523.25, 659.25, 783.99, 1046.5, 1318.5],
    };
    const notes = chords[tierId] || chords.clever;
    notes.forEach((f, idx) => {
      playTone(f, 0.28 + idx * 0.04, tierId === "outlier" ? "triangle" : "sine", 0.065, idx * 0.065);
    });
  }

  function blitzAdd(combo) {
    const base = 440 * Math.pow(1.06, Math.min(combo, 12));
    playTone(base, 0.11, "triangle", 0.06);
  }

  function finish() {
    [392, 493.88, 587.33, 783.99].forEach((f, i) => {
      playTone(f, 0.35, "triangle", 0.065, i * 0.09);
    });
  }

  global.OutlierAudio = {
    isMuted,
    toggleMute,
    click,
    tick,
    invalid,
    collision,
    tierReveal,
    blitzAdd,
    finish,
  };
})(window);
