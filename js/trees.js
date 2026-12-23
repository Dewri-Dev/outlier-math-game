/* OUTLIER — Growing Tree Battle SVG Renderer (Zero dependencies) */
(function (global) {
  "use strict";

  const INK = "#12161f";

  function clamp(n, min, max) {
    return Math.max(min, Math.min(max, n));
  }

  /* Map raw score & totalRounds to 0..1 growth progress.
   * Uses 800 pts/round as full-bloom benchmark so strong matches reach Outlier Tree! */
  function progressForScore(score, totalRounds) {
    const benchmark = Math.max(1, Number(totalRounds) || 5) * 800;
    return clamp((Number(score) || 0) / benchmark, 0, 1);
  }

  function stageForProgress(pct) {
    const p = clamp(Number(pct) || 0, 0, 1);
    if (p <= 0.001) return { id: "seed", label: "Seed", idx: 0 };
    if (p < 0.15) return { id: "sprout", label: "Sprout", idx: 1 };
    if (p < 0.35) return { id: "plant", label: "Plant", idx: 2 };
    if (p < 0.60) return { id: "sapling", label: "Sapling", idx: 3 };
    if (p < 0.85) return { id: "tree", label: "Tree", idx: 4 };
    return { id: "outlier-tree", label: "Outlier Tree", idx: 5 };
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  /* Generates a charming paper-and-ink SVG tree scaled continuously by progress (0..1). */
  function renderTreeSvg(progress, accentColor = "#e11d48", opts = {}) {
    const p = clamp(Number(progress) || 0, 0, 1);
    const stage = stageForProgress(p);
    const isWinner = Boolean(opts.isWinner);
    const accent = accentColor || "#e11d48";
    const uid = Math.random().toString(36).slice(2, 8);

    // Subtle ground + soil mound
    const groundY = 132;
    let body = "";

    // Sun halo behind winner's tree
    if (isWinner) {
      body += `
        <g class="tree-halo" opacity="0.9">
          <circle cx="60" cy="64" r="44" fill="#fef3c7" stroke="#f59e0b" stroke-width="1.5" stroke-dasharray="4 4"/>
        </g>`;
    }

    // Soft sky shadow / grass tufts
    body += `
      <ellipse cx="60" cy="${groundY + 3}" rx="42" ry="7" fill="rgba(18,22,31,0.09)"/>
      <path d="M12 ${groundY} L108 ${groundY}" stroke="${INK}" stroke-width="2.2" stroke-linecap="round"/>
      <path d="M22 ${groundY} q-3 -6 -1 -10 M24 ${groundY} q3 -5 5 -8" stroke="#16a34a" stroke-width="2" fill="none" stroke-linecap="round"/>
      <path d="M96 ${groundY} q-2 -6 -5 -9 M98 ${groundY} q3 -5 1 -10" stroke="#16a34a" stroke-width="2" fill="none" stroke-linecap="round"/>
    `;

    // Stage 0: Seed
    if (stage.idx === 0) {
      body += `
        <g class="tree-sway">
          <ellipse cx="60" cy="${groundY - 5}" rx="10" ry="7" fill="#92400e" stroke="${INK}" stroke-width="2"/>
          <path d="M55 ${groundY - 6} q4 -4 10 -1" stroke="#d97706" stroke-width="1.5" fill="none" stroke-linecap="round"/>
          <circle cx="72" cy="${groundY - 14}" r="2" fill="${accent}" opacity="0.7"/>
        </g>`;
    }

    // Stage 1: Sprout (0.001 .. 0.15)
    else if (stage.idx === 1) {
      const t = p / 0.15;
      const h = 14 + t * 18;
      const topY = groundY - 4 - h;
      body += `
        <g class="tree-sway">
          <path d="M60 ${groundY - 4} Q58 ${groundY - 4 - h * 0.5} 60 ${topY}" stroke="#15803d" stroke-width="3.2" fill="none" stroke-linecap="round"/>
          <path d="M60 ${topY + 3} C50 ${topY - 2}, 42 ${topY - 12}, 46 ${topY - 16} C54 ${topY - 15}, 59 ${topY - 6}, 60 ${topY + 3} Z" fill="#4ade80" stroke="${INK}" stroke-width="1.8" stroke-linejoin="round"/>
          <path d="M60 ${topY + 2} C70 ${topY - 3}, 78 ${topY - 11}, 74 ${topY - 16} C66 ${topY - 15}, 61 ${topY - 6}, 60 ${topY + 2} Z" fill="#22c55e" stroke="${INK}" stroke-width="1.8" stroke-linejoin="round"/>
        </g>`;
    }

    // Stage 2: Young Plant (0.15 .. 0.35)
    else if (stage.idx === 2) {
      const t = (p - 0.15) / 0.2;
      const h = 34 + t * 20;
      const topY = groundY - 4 - h;
      body += `
        <g class="tree-sway">
          <path d="M60 ${groundY - 4} Q57 ${groundY - h * 0.55} 60 ${topY}" stroke="#15803d" stroke-width="4" fill="none" stroke-linecap="round"/>
          <path d="M59 ${groundY - 20} C46 ${groundY - 20}, 34 ${groundY - 28}, 38 ${groundY - 36} C48 ${groundY - 36}, 56 ${groundY - 26}, 59 ${groundY - 20} Z" fill="#22c55e" stroke="${INK}" stroke-width="1.8"/>
          <path d="M61 ${groundY - 24} C74 ${groundY - 24}, 86 ${groundY - 32}, 82 ${groundY - 40} C72 ${groundY - 40}, 64 ${groundY - 30}, 61 ${groundY - 24} Z" fill="#4ade80" stroke="${INK}" stroke-width="1.8"/>
          <path d="M60 ${topY + 8} C48 ${topY + 3}, 38 ${topY - 7}, 43 ${topY - 14} C52 ${topY - 12}, 58 ${topY - 1}, 60 ${topY + 8} Z" fill="#16a34a" stroke="${INK}" stroke-width="1.8"/>
          <path d="M60 ${topY + 6} C72 ${topY + 1}, 82 ${topY - 9}, 77 ${topY - 16} C68 ${topY - 14}, 62 ${topY - 3}, 60 ${topY + 6} Z" fill="#22c55e" stroke="${INK}" stroke-width="1.8"/>
          <circle cx="60" cy="${topY - 6}" r="5.5" fill="#86efac" stroke="${INK}" stroke-width="1.8"/>
        </g>`;
    }

    // Stage 3: Sapling (0.35 .. 0.60)
    else if (stage.idx === 3) {
      const t = (p - 0.35) / 0.25;
      const trunkH = 42 + t * 14;
      const canopyY = groundY - 4 - trunkH;
      const cr = 18 + t * 6;
      body += `
        <g class="tree-sway">
          <path d="M55 ${groundY - 2} L57 ${canopyY + 8} L63 ${canopyY + 8} L65 ${groundY - 2} Z" fill="#92400e" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>
          <path d="M58 ${canopyY + 20} L44 ${canopyY + 8}" stroke="#92400e" stroke-width="3.2" stroke-linecap="round"/>
          <path d="M62 ${canopyY + 16} L76 ${canopyY + 6}" stroke="#92400e" stroke-width="3.2" stroke-linecap="round"/>
          <circle cx="44" cy="${canopyY + 6}" r="${cr * 0.65}" fill="#16a34a" stroke="${INK}" stroke-width="2"/>
          <circle cx="76" cy="${canopyY + 4}" r="${cr * 0.62}" fill="#22c55e" stroke="${INK}" stroke-width="2"/>
          <circle cx="60" cy="${canopyY - 2}" r="${cr}" fill="#22c55e" stroke="${INK}" stroke-width="2"/>
          <circle cx="53" cy="${canopyY - 8}" r="${cr * 0.48}" fill="#4ade80"/>
        </g>`;
    }

    // Stage 4: Full Tree (0.60 .. 0.85)
    else if (stage.idx === 4) {
      const t = (p - 0.6) / 0.25;
      const trunkH = 54 + t * 10;
      const canopyY = groundY - 4 - trunkH;
      const cr = 25 + t * 4;
      body += `
        <g class="tree-sway">
          <path d="M50 ${groundY - 1} Q55 ${groundY - 10} 54 ${canopyY + 16} L66 ${canopyY + 16} Q65 ${groundY - 10} 70 ${groundY - 1} Z" fill="#78350f" stroke="${INK}" stroke-width="2.2" stroke-linejoin="round"/>
          <path d="M58 ${groundY - 12} L58 ${groundY - 28}" stroke="#451a03" stroke-width="1.5" stroke-linecap="round"/>
          <path d="M55 ${canopyY + 26} L36 ${canopyY + 12}" stroke="#78350f" stroke-width="4" stroke-linecap="round"/>
          <path d="M65 ${canopyY + 24} L84 ${canopyY + 10}" stroke="#78350f" stroke-width="4" stroke-linecap="round"/>
          <circle cx="36" cy="${canopyY + 10}" r="${cr * 0.72}" fill="#15803d" stroke="${INK}" stroke-width="2.1"/>
          <circle cx="84" cy="${canopyY + 8}" r="${cr * 0.7}" fill="#15803d" stroke="${INK}" stroke-width="2.1"/>
          <circle cx="48" cy="${canopyY - 4}" r="${cr * 0.82}" fill="#16a34a" stroke="${INK}" stroke-width="2.1"/>
          <circle cx="72" cy="${canopyY - 2}" r="${cr * 0.82}" fill="#16a34a" stroke="${INK}" stroke-width="2.1"/>
          <circle cx="60" cy="${canopyY - 14}" r="${cr * 0.88}" fill="#22c55e" stroke="${INK}" stroke-width="2.1"/>
          <circle cx="52" cy="${canopyY - 20}" r="${cr * 0.42}" fill="#86efac" opacity="0.85"/>
          <circle cx="44" cy="${canopyY + 8}" r="3.6" fill="${accent}" stroke="${INK}" stroke-width="1.4"/>
          <circle cx="74" cy="${canopyY - 2}" r="3.6" fill="${accent}" stroke="${INK}" stroke-width="1.4"/>
        </g>`;
    }

    // Stage 5: Blooming Outlier Tree (0.85 .. 1.0)
    else {
      const canopyY = 58;
      body += `
        <g class="tree-sway">
          <path d="M47 ${groundY - 1} Q54 ${groundY - 12} 52 ${canopyY + 20} L68 ${canopyY + 20} Q66 ${groundY - 12} 73 ${groundY - 1} Z" fill="#78350f" stroke="${INK}" stroke-width="2.3" stroke-linejoin="round"/>
          <path d="M58 ${groundY - 12} L58 ${groundY - 38} M63 ${groundY - 8} L63 ${groundY - 24}" stroke="#451a03" stroke-width="1.5" stroke-linecap="round"/>
          <path d="M54 ${canopyY + 28} L30 ${canopyY + 14}" stroke="#78350f" stroke-width="4.5" stroke-linecap="round"/>
          <path d="M66 ${canopyY + 26} L90 ${canopyY + 12}" stroke="#78350f" stroke-width="4.5" stroke-linecap="round"/>
          <circle cx="30" cy="${canopyY + 8}" r="20" fill="#15803d" stroke="${INK}" stroke-width="2.2"/>
          <circle cx="90" cy="${canopyY + 6}" r="20" fill="#15803d" stroke="${INK}" stroke-width="2.2"/>
          <circle cx="44" cy="${canopyY - 8}" r="23" fill="#16a34a" stroke="${INK}" stroke-width="2.2"/>
          <circle cx="76" cy="${canopyY - 8}" r="23" fill="#16a34a" stroke="${INK}" stroke-width="2.2"/>
          <circle cx="60" cy="${canopyY - 22}" r="25" fill="#22c55e" stroke="${INK}" stroke-width="2.2"/>
          <circle cx="52" cy="${canopyY - 28}" r="11" fill="#86efac" opacity="0.9"/>
          <!-- Blossoms / Outlier Fruits tinted in player's accent color -->
          <circle cx="31" cy="${canopyY + 4}" r="4.8" fill="${accent}" stroke="${INK}" stroke-width="1.5"/>
          <circle cx="47" cy="${canopyY - 10}" r="5" fill="#fbbf24" stroke="${INK}" stroke-width="1.5"/>
          <circle cx="62" cy="${canopyY - 26}" r="5.2" fill="${accent}" stroke="${INK}" stroke-width="1.5"/>
          <circle cx="78" cy="${canopyY - 12}" r="4.8" fill="${accent}" stroke="${INK}" stroke-width="1.5"/>
          <circle cx="88" cy="${canopyY + 4}" r="4.5" fill="#fbbf24" stroke="${INK}" stroke-width="1.5"/>
          <circle cx="58" cy="${canopyY - 2}" r="4.5" fill="#ffffff" stroke="${INK}" stroke-width="1.5"/>
          <path d="M22 24 l2 5 5 2 -5 2 -2 5 -2 -5 -5 -2 5 -2 z" fill="#fbbf24" stroke="${INK}" stroke-width="1.1"/>
          <path d="M97 22 l1.6 4 4 1.6 -4 1.6 -1.6 4 -1.6 -4 -4 -1.6 4 -1.6 z" fill="${accent}" stroke="${INK}" stroke-width="1.1"/>
        </g>`;
    }

    // Soil mound sitting cleanly on top of base stem/seed
    body += `
      <path d="M40 ${groundY + 1} Q60 ${groundY - 11} 80 ${groundY + 1} Z" fill="#92400e" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>
      <ellipse cx="52" cy="${groundY - 2}" rx="2" ry="1.2" fill="#b45309"/>
      <ellipse cx="67" cy="${groundY - 3}" rx="2.4" ry="1.3" fill="#b45309"/>
    `;

    return `<svg class="tree-svg tree-stage-${stage.id}" id="tree-${uid}" viewBox="0 0 120 144" aria-label="${stage.label}" role="img">${body}</svg>`;
  }

  /* Renders a side-by-side garden of player tree plots into a container element.
   * items: [{ name, color, score, delta, collided, isWinner, isMe }] */
  function renderGarden(container, items, totalRounds, opts = {}) {
    if (!container) return;
    container.innerHTML = "";
    const maxScore = Math.max(0, ...items.map((x) => x.score || 0));
    const compact = Boolean(opts.compact);
    container.classList.toggle("garden-compact", compact);

    items.forEach((item) => {
      const pct = progressForScore(item.score, totalRounds);
      const stage = stageForProgress(pct);
      const isLeader = maxScore > 0 && item.score === maxScore;
      const plot = document.createElement("div");
      plot.className = "tree-plot";
      if (opts.animatePop && item.delta > 0) plot.classList.add("tree-pop");
      if (item.collided) plot.classList.add("tree-shake");
      if (item.isWinner || (opts.crownLeader && isLeader)) plot.classList.add("tree-leader");

      const pctInt = Math.round(pct * 100);
      const deltaHtml =
        item.delta !== undefined && item.delta !== null
          ? `<span class="tree-delta ${item.collided ? "clash" : item.delta > 0 ? "up" : ""}">${
              item.collided ? `+${item.delta} ÷2` : item.delta > 0 ? `+${item.delta}` : "+0"
            }</span>`
          : "";

      plot.innerHTML = `
        <div class="tree-stage-wrap">
          ${deltaHtml}
          ${renderTreeSvg(pct, item.color, { isWinner: opts.crownLeader && isLeader })}
        </div>
        <div class="tree-meter" title="${pctInt}% grown">
          <div class="tree-meter-fill" style="width:${pctInt}%; background:${item.color}"></div>
        </div>
        <div class="tree-meta">
          <span class="tree-name">
            <span class="p-swatch" style="background:${item.color}"></span>
            ${(item.isWinner || (opts.crownLeader && isLeader)) ? "👑 " : ""}${escapeHtml(item.name)}
          </span>
          <span class="tree-sub">${stage.label} · <strong>${(item.score || 0).toLocaleString()}</strong></span>
        </div>
      `;
      container.appendChild(plot);
    });
  }

  global.TreeGarden = {
    progressForScore,
    stageForProgress,
    renderTreeSvg,
    renderGarden,
  };
})(typeof window !== "undefined" ? window : globalThis);
