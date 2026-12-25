/* Open-ended thinking-math prompt library with rarity scoring & insights */
(function (global) {
  "use strict";

  const M = global.MathUtils;

  function pick(rng, arr) {
    return arr[Math.floor(rng() * arr.length)];
  }

  function shuffle(rng, arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  /* Helper: subtle deterministic jitter so nearby choices don't feel identical */
  function microJitter(key, spread = 18) {
    const h = M.hashString(String(key));
    return (h % (spread * 2 + 1)) - spread;
  }

  /* Helper: how "human-obvious" an integer feels */
  function obviousnessPenalty(n) {
    const abs = Math.abs(n);
    let pen = 0;
    if (abs % 10 === 0) pen += 160;
    else if (abs % 5 === 0) pen += 85;
    if (abs % 11 === 0 && abs < 100) pen += 60;
    if (abs < 20) pen += 70;
    const s = String(abs);
    if (new Set(s).size < s.length && s.length >= 2) pen += 35; // repeated digits feel easy
    return pen;
  }

  /* Helper: score an arithmetic expression for creativity */
  function scoreExpression(res, target, bannedDigits = []) {
    let score = 380;
    const ops = new Set(res.operators);
    const nums = res.numbers;

    // Reward diverse operations
    if (ops.size >= 2) score += 170;
    if (ops.size >= 3) score += 140;
    if (ops.has("/")) score += 120;
    if (ops.has("-")) score += 65;
    if (ops.has("^")) score += 110;
    if (res.hasParens) score += 85;

    // Penalize single trivial operation like 6*8 or 50+50
    if (nums.length <= 2) score -= 180;
    else if (nums.length === 3) score += 70;
    else if (nums.length >= 4) score += 140;

    // Penalize target appearing literally (e.g., 24+0 or 24*1)
    if (nums.some((x) => Math.abs(x) === Math.abs(target))) {
      score -= 320;
    }
    if (nums.includes(0)) score -= 190;
    if (nums.includes(1) && nums.length <= 2) score -= 180;

    // Penalize overly round numbers (10, 20, 50, etc.)
    const roundCount = nums.filter((x) => x !== 0 && x % 10 === 0).length;
    score -= roundCount * 55;

    // Reward primes / odd / quirky numbers
    const quirkyCount = nums.filter((x) => Number.isInteger(x) && x > 2 && x % 2 === 1 && x % 5 !== 0).length;
    score += Math.min(quirkyCount * 55, 165);

    // Reward decimals or non-obvious fractions
    if (nums.some((x) => !Number.isInteger(x))) score += 110;

    // Slight bonus for avoiding banned digits effortlessly
    if (bannedDigits.length) score += 45;

    score += microJitter(res.normalized, 22);
    score = M.clamp(Math.round(score), 110, 995);

    let insight = "";
    if (nums.some((x) => Math.abs(x) === Math.abs(target))) {
      insight = `Using ${target} directly (with +0 or ×1) is the most obvious shortcut!`;
    } else if (nums.length <= 2) {
      insight = "Clean one-step answer! Combine 2+ steps or different operators to jump deeper.";
    } else if (score >= 930) {
      insight = "Pure lateral thinking — creative multi-step structure with unexpected numbers!";
    } else if (score >= 820) {
      insight = "Impressive angle! Mixing operations and quirky numbers separates you from the crowd.";
    } else if (score >= 650) {
      insight = "Nice detour off the beaten path — using non-round numbers paid off.";
    } else {
      insight = "Solid expression! Avoiding round numbers or adding a clever subtraction/division boosts rarity.";
    }

    return { score, insight };
  }

  /* ──────────────────────────────────────────────────────────
   * PROMPT TEMPLATES (each returns a prompt object)
   * ────────────────────────────────────────────────────────── */
  const TEMPLATES = [
    // 1. Target Equation with Banned Digit
    function makeTargetBanned(rng) {
      const target = pick(rng, [24, 36, 42, 48, 54, 60, 72, 84, 96, 100]);
      const banned = pick(rng, [0, 1, 2, 4, 5].filter((d) => String(target).indexOf(String(d)) === -1 || d === 0 || d === 5));
      const bannedStr = String(banned);
      return {
        id: `eq-ban-${target}-${banned}`,
        category: "EXPRESSION",
        eyebrow: "BUILD AN EQUATION",
        text: `Make ${target} without using the digit ${banned}.`,
        constraint: `Use +, −, ×, ÷, or ( ) — no digit ${banned} anywhere.`,
        placeholder: `e.g. an expression equal to ${target}`,
        formatTip: "Operators: + - * / ( ) ^",
        hint: `Think about breaking ${target} into two parts, like (a × b) + c or (a × b) − c.`,
        blitzOk: true,
        validate(raw) {
          const r = M.evaluateExpression(raw);
          if (!r.ok) return r;
          if (r.digitsUsed.has(bannedStr)) {
            return { ok: false, error: `You used the banned digit ${banned}!` };
          }
          if (Math.abs(r.value - target) > 1e-6) {
            const shown = Number.isInteger(r.value) ? r.value : r.value.toFixed(2);
            return { ok: false, error: `That equals ${shown}, not ${target}.` };
          }
          return { ok: true, normalized: `${r.normalized} = ${target}`, collisionKey: r.collisionKey, parsed: r };
        },
        score(v) {
          const s = scoreExpression(v.parsed, target, [bannedStr]);
          const ex = target === 100
            ? [
                { tier: "Textbook", val: "4×25" },
                { tier: "Rare", val: "9×9+19" },
                { tier: "Outlier", val: "(13×7)+9" },
              ]
            : [
                { tier: "Textbook", val: `${target - 3}+3` },
                { tier: "Rare", val: `(${target + 7}-7)` },
                { tier: "Outlier", val: "Try 3+ quirky numbers & ÷" },
              ];
          return {
            score: s.score,
            insight: s.insight,
            examples: buildTargetExamples(target, bannedStr) || ex,
          };
        },
      };
    },

    // 2. Digit Sum Range
    function digitSumRange(rng) {
      const targetSum = pick(rng, [7, 8, 9, 11, 12, 13, 14]);
      const min = 10;
      const max = pick(rng, [250, 300, 400, 500]);
      return {
        id: `dsum-${targetSum}-${max}`,
        category: "DIGIT SENSE",
        eyebrow: "NUMBER PROPERTY",
        text: `Name a whole number between ${min} and ${max} whose digits add up to ${targetSum}.`,
        constraint: `Example rule check: 2 + 5 = 7 for the number 25.`,
        placeholder: `e.g. a number from ${min} to ${max}`,
        formatTip: "Enter one whole number",
        hint: `Most people jump straight to 2-digit numbers! Try a 3-digit number with a 0 or odd digits.`,
        blitzOk: true,
        validate(raw) {
          const r = M.parseSingleInteger(raw);
          if (!r.ok) return r;
          if (r.value < min || r.value > max) {
            return { ok: false, error: `Must be between ${min} and ${max} (you entered ${r.value}).` };
          }
          const ds = M.digitSum(r.value);
          if (ds !== targetSum) {
            const expr = M.digitsOf(r.value).join("+");
            return { ok: false, error: `Digits of ${r.value} add to ${ds} (${expr}), not ${targetSum}.` };
          }
          return { ok: true, normalized: r.normalized, collisionKey: String(r.value), parsed: r.value };
        },
        score(v) {
          const n = v.parsed;
          const d = M.digitsOf(n);
          let score = 340;
          if (d.length === 3) score += 260;
          if (n > max * 0.55) score += 90;
          if (d.includes(0)) score += 65; // e.g., 107 -> sneaky!
          if (M.hasAllUniqueDigits(n)) score += 110;
          if (M.isPrime(n)) score += 120;
          score -= obviousnessPenalty(n) * 0.7;
          if (d.length === 2 && Math.abs(d[0] - d[1]) <= 2) score -= 90; // e.g., 45, 56, 67
          if (d.length === 2 && d[0] < d[1] && n < 50) score -= 60;
          score += microJitter(`dsum-${n}`, 25);
          score = M.clamp(Math.round(score), 115, 995);

          let insight = "";
          if (d.length === 2) {
            insight = "2-digit answers are the first place most minds look. Stretching to 3 digits opens way more rare spots!";
          } else if (M.isPrime(n) && M.hasAllUniqueDigits(n)) {
            insight = `3-digit, all-unique digits, AND prime (${n})! Brilliant lateral pick.`;
          } else if (d.includes(0)) {
            insight = `Clever use of a zero inside a 3-digit number — most players forget 0 doesn't change the digit sum!`;
          } else {
            insight = `Nice 3-digit choice! Avoiding repeated digits and common pairs pushes you even deeper.`;
          }

          return {
            score,
            insight,
            examples: pickDigitSumExamples(targetSum, min, max),
          };
        },
      };
    },

    // 3. Equivalent Fraction (Not the simplest!)
    function equivalentFraction(rng) {
      const base = pick(rng, [
        { num: 1, den: 2, label: "1/2" },
        { num: 1, den: 3, label: "1/3" },
        { num: 2, den: 3, label: "2/3" },
        { num: 1, den: 4, label: "1/4" },
        { num: 3, den: 4, label: "3/4" },
        { num: 2, den: 5, label: "2/5" },
      ]);
      return {
        id: `frac-${base.num}-${base.den}`,
        category: "PROPORTIONS",
        eyebrow: "EQUIVALENT FRACTION",
        text: `Write a fraction equal to ${base.label} — without using ${base.label} itself.`,
        constraint: "Positive whole numbers only, up to 999.",
        placeholder: `e.g. a/b equal to ${base.label}`,
        formatTip: "Format: top/bottom (e.g. 7/14)",
        hint: `Multiply top and bottom by a weird number like 7, 13, 19, or 37 instead of 2, 5, or 10!`,
        blitzOk: true,
        validate(raw) {
          const r = M.parseFraction(raw);
          if (!r.ok) return r;
          if (r.num <= 0 || r.den <= 0) {
            return { ok: false, error: "Use positive whole numbers." };
          }
          if (r.num > 999 || r.den > 999) {
            return { ok: false, error: "Keep both numbers at 999 or less." };
          }
          if (r.num === base.num && r.den === base.den) {
            return { ok: false, error: `You can't use ${base.label} itself — think bigger!` };
          }
          if (r.num * base.den !== r.den * base.num) {
            return { ok: false, error: `${r.num}/${r.den} is not equal to ${base.label}.` };
          }
          return {
            ok: true,
            normalized: r.normalized,
            collisionKey: r.normalized,
            parsed: { num: r.num, den: r.den, k: r.num / base.num },
          };
        },
        score(v) {
          const k = v.parsed.k;
          let score = 260;
          if (k <= 4) score -= 90;
          else if (k === 5 || k === 10 || k === 20 || k === 25 || k === 50 || k === 100) score -= 110;
          else if (k >= 12) score += 260;

          if (k > 6 && k % 2 !== 0) score += 160;
          if (M.isPrime(k)) score += 230;
          if (k % 10 === 0 || k % 5 === 0) score -= 140;
          if (k > 30 && !M.isPrime(k) && k % 10 !== 0) score += 130;

          score += microJitter(`frac-${v.parsed.num}-${v.parsed.den}`, 24);
          score = M.clamp(Math.round(score), 110, 995);

          let insight = "";
          if (k <= 4) {
            insight = `Multiplying by ${k} is the very first instinct. Try scaling by an awkward prime!`;
          } else if (k % 10 === 0 || k % 5 === 0) {
            insight = `Scaling by ${k} feels super natural to humans, which makes it surprisingly common.`;
          } else if (M.isPrime(k) && k >= 13) {
            insight = `Scaled by the prime number ${k}! Almost nobody does ×${k} mentally — pure outlier move.`;
          } else {
            insight = `Nice scale factor (×${k})! Primes like 17, 29, or 37 reach the deepest tier.`;
          }

          const exKs = [2, 11, 29].filter((x) => x * base.den <= 999);
          const examples = [
            { tier: "Textbook", val: `${base.num * 2}/${base.den * 2}` },
            { tier: "Rare", val: `${base.num * (exKs[1] || 7)}/${base.den * (exKs[1] || 7)}` },
            {
              tier: "Outlier",
              val: `${base.num * (exKs[2] || 19)}/${base.den * (exKs[2] || 19)}`,
            },
          ];
          return { score, insight, examples };
        },
      };
    },

    // 4. Two numbers multiplying to N
    function factorPair(rng) {
      const target = pick(rng, [72, 84, 96, 120, 144, 150, 180, 210, 240, 360]);
      return {
        id: `mul-${target}`,
        category: "FACTORS",
        eyebrow: "FACTOR THINKING",
        text: `Name two whole numbers (both greater than 1) that multiply to ${target}.`,
        constraint: `Don't use 1 × ${target}.`,
        placeholder: `e.g. 6 * 20`,
        formatTip: "Enter two numbers separated by space, comma, or ×",
        hint: `Skip the times-table pair you memorized! Try dividing ${target} by 3, 4, 6, 8, or 15 first.`,
        blitzOk: true,
        validate(raw) {
          const r = M.parseNumberList(raw, 2);
          if (!r.ok) return r;
          const [a, b] = r.values;
          if (a <= 1 || b <= 1) {
            return { ok: false, error: "Both numbers must be greater than 1." };
          }
          if (a * b !== target) {
            return { ok: false, error: `${a} × ${b} = ${a * b}, not ${target}.` };
          }
          const lo = Math.min(a, b);
          const hi = Math.max(a, b);
          return { ok: true, normalized: `${lo} × ${hi}`, collisionKey: `${lo}x${hi}`, parsed: [lo, hi] };
        },
        score(v) {
          const [lo, hi] = v.parsed;
          let score = 380;
          const ratio = lo / hi; // closer to 1 is more "obvious" (e.g., 12*12 or 10*12)
          if (lo === 2) score -= 240; // obvious halving
          else if (lo === 10 || hi === 10 || (hi % 10 === 0 && lo <= 12)) score -= 180;
          if (ratio > 0.65 && lo <= 15) score -= 110; // memorized square-ish pair

          // Sweet spot: unexpected middle divisors like 3*40, 8*15, 4*45, 7*30
          if (lo >= 3 && lo <= 9 && hi > 12) score += 260;
          if (lo >= 11 && hi >= 11 && lo !== hi) score += 240;
          if (M.isPrime(lo) && lo >= 3) score += 200;
          if (hi % 10 !== 0) score += 120;
          if (lo % 10 !== 0 && lo % 5 !== 0) score += 85;
          score += microJitter(`mul-${target}-${lo}`, 25);
          score = M.clamp(Math.round(score), 120, 990);

          let insight = "";
          if (lo === 2) {
            insight = `Cutting ${target} in half (2 × ${hi}) is the #1 reflex answer!`;
          } else if (score >= 820) {
            insight = `Awesome non-obvious split (${lo} × ${hi})! Most brains skip right past that divisor.`;
          } else if (lo === 10 || hi % 10 === 0) {
            insight = "Round multiples of 10 feel super comfortable — aim for odd or quirky factors!";
          } else {
            insight = `Solid factor pair! Weird pairings away from the 10× and 12× tables score highest.`;
          }

          const allPairs = [];
          for (let d = 2; d * d <= target; d++) {
            if (target % d === 0) allPairs.push([d, target / d]);
          }
          const byRarity = allPairs
            .map((p) => {
              let sc = 380;
              if (p[0] === 2) sc -= 180;
              if (p[0] === 10 || (p[1] % 10 === 0 && p[0] <= 12)) sc -= 130;
              if (p[0] >= 3 && p[0] <= 9 && p[1] > 12) sc += 230;
              if (p[0] >= 11 && p[1] >= 11 && p[0] !== p[1]) sc += 210;
              if (M.isPrime(p[0]) && p[0] >= 3) sc += 160;
              if (p[1] % 10 !== 0) sc += 110;
              return { p, sc };
            })
            .sort((a, b) => a.sc - b.sc);

          const examples = [
            { tier: "Textbook", val: `${byRarity[0].p[0]}×${byRarity[0].p[1]}` },
            {
              tier: "Rare",
              val: `${byRarity[Math.floor(byRarity.length * 0.65)].p[0]}×${byRarity[Math.floor(byRarity.length * 0.65)].p[1]}`,
            },
            {
              tier: "Outlier",
              val: `${byRarity[byRarity.length - 1].p[0]}×${byRarity[byRarity.length - 1].p[1]}`,
            },
          ];
          return { score, insight, examples };
        },
      };
    },

    // 5. Palindrome in Range
    function palindromeRange(rng) {
      const lo = pick(rng, [100, 120, 200]);
      const hi = pick(rng, [999, 1500, 2000]);
      const oddOnly = rng() > 0.45;
      return {
        id: `pal-${lo}-${hi}-${oddOnly}`,
        category: "PATTERNS",
        eyebrow: "SYMMETRY",
        text: `Name an ${oddOnly ? "ODD " : ""}number between ${lo} and ${hi} that reads the same forwards and backwards.`,
        constraint: `Example of a palindrome: 121 reads as 121 reversed.`,
        placeholder: `e.g. between ${lo} and ${hi}`,
        formatTip: "Enter one whole number",
        hint: `Skip textbook ones like 121 or 555! Try mixing different digits or going into 4 digits if allowed.`,
        blitzOk: true,
        validate(raw) {
          const r = M.parseSingleInteger(raw);
          if (!r.ok) return r;
          if (r.value < lo || r.value > hi) {
            return { ok: false, error: `Must be between ${lo} and ${hi}.` };
          }
          if (!M.isPalindrome(r.value)) {
            return { ok: false, error: `${r.value} reads differently backwards!` };
          }
          if (oddOnly && r.value % 2 === 0) {
            return { ok: false, error: `${r.value} is even — this prompt needs an odd palindrome.` };
          }
          return { ok: true, normalized: r.normalized, collisionKey: String(r.value), parsed: r.value };
        },
        score(v) {
          const n = v.parsed;
          const d = M.digitsOf(n);
          let score = 400;
          const uniqueCount = new Set(d).size;
          if (uniqueCount === 1) score -= 240; // 111, 555, 777
          else if (uniqueCount >= 2) score += 160;
          if (d.length >= 4) score += 140;
          if (M.isPrime(n)) score += 230;
          if (d.includes(0)) score += 60;
          if (n === 121 || n === 131 || n === 101 || n === 1001) score -= 180;
          if (d[0] === 7 || d[0] === 9 || d[0] === 8 || d[0] === 6) score += 85;
          score += microJitter(`pal-${n}`, 26);
          score = M.clamp(Math.round(score), 115, 995);

          let insight = "";
          if (uniqueCount === 1) {
            insight = `Repeating one digit (${n}) is the classic reflex palindrome. Mix digits to stand out!`;
          } else if (M.isPrime(n)) {
            insight = `Whoa — ${n} is a palindromic PRIME! Deep mathematical intuition right there.`;
          } else if (d.length >= 4) {
            insight = `Smart jump into 4-digit symmetry — most players stay stuck under 999!`;
          } else {
            insight = `Good symmetry! Non-repeating digits near the top of the range score deepest.`;
          }

          return {
            score,
            insight,
            examples: [
              { tier: "Textbook", val: oddOnly ? "111" : "121" },
              { tier: "Rare", val: oddOnly ? "747" : "686" },
              { tier: "Outlier", val: hi >= 1500 ? "1331" : oddOnly ? "929" : "787" },
            ],
          };
        },
      };
    },

    // 6. Strictly Increasing Digits
    function increasingDigits(rng) {
      const length = pick(rng, [3, 3, 4]);
      return {
        id: `inc-${length}`,
        category: "PATTERNS",
        eyebrow: "DIGIT ORDER",
        text: `Name a ${length}-digit number whose digits go strictly UP from left to right.`,
        constraint: `Each digit must be bigger than the one before it (no ties).`,
        placeholder: length === 3 ? "e.g. a 3-digit number" : "e.g. a 4-digit number",
        formatTip: `${length} digits, strictly ascending`,
        hint: `Avoid consecutive runs like 123 or 456 — space your digits out unevenly!`,
        blitzOk: true,
        validate(raw) {
          const r = M.parseSingleInteger(raw);
          if (!r.ok) return r;
          if (r.value <= 0 || String(r.value).length !== length) {
            return { ok: false, error: `Must be a positive ${length}-digit number.` };
          }
          if (!M.isStrictlyIncreasingDigits(r.value)) {
            return { ok: false, error: `Digits of ${r.value} don't strictly go up from left to right.` };
          }
          return { ok: true, normalized: r.normalized, collisionKey: String(r.value), parsed: r.value };
        },
        score(v) {
          const n = v.parsed;
          const d = M.digitsOf(n);
          const gaps = [];
          for (let i = 1; i < d.length; i++) gaps.push(d[i] - d[i - 1]);
          const allOnes = gaps.every((g) => g === 1);
          const allEqual = gaps.every((g) => g === gaps[0]);
          let score = 380;
          if (allOnes) score -= 240; // 123, 234, 345, 6789
          else if (allEqual) score -= 120; // 135, 246, 369
          else score += 190; // uneven gaps!

          if (d[0] >= 2) score += 90;
          if (d[0] >= 3) score += 60;
          if (M.isPrime(n)) score += 200;
          if (d[d.length - 1] - d[0] >= 6) score += 85;
          score += microJitter(`inc-${n}`, 25);
          score = M.clamp(Math.round(score), 110, 995);

          let insight = "";
          if (allOnes) {
            insight = `Consecutive runs (${n}) are the first thing anyone types. Uneven gaps win big!`;
          } else if (allEqual) {
            insight = `Nice even step pattern, though uneven jumps like 149 or 258 feel much less predictable.`;
          } else if (M.isPrime(n)) {
            insight = `Uneven jump pattern AND prime (${n}) — peak outlier thinking!`;
          } else {
            insight = `Great irregular gap spacing (${gaps.join(", ")}) — broke away from predictable sequences!`;
          }

          const examples =
            length === 3
              ? [
                  { tier: "Textbook", val: "123" },
                  { tier: "Rare", val: "259" },
                  { tier: "Outlier", val: "379" },
                ]
              : [
                  { tier: "Textbook", val: "1234" },
                  { tier: "Rare", val: "1478" },
                  { tier: "Outlier", val: "2569" },
                ];
          return { score, insight, examples };
        },
      };
    },

    // 7. Remainder Challenge
    function remainderPrompt(rng) {
      const div = pick(rng, [4, 5, 6, 7, 8, 9]);
      const rem = 1 + Math.floor(rng() * (div - 1));
      const lo = 20;
      const hi = pick(rng, [120, 150, 200]);
      return {
        id: `rem-${div}-${rem}-${hi}`,
        category: "MODULAR MATH",
        eyebrow: "REMAINDER",
        text: `Name a number between ${lo} and ${hi} that leaves a remainder of ${rem} when divided by ${div}.`,
        constraint: `That means: (multiple of ${div}) + ${rem}.`,
        placeholder: `between ${lo} and ${hi}`,
        formatTip: "Enter one whole number",
        hint: `Pick a larger multiple of ${div} that people ignore, then add ${rem}!`,
        blitzOk: true,
        validate(raw) {
          const r = M.parseSingleInteger(raw);
          if (!r.ok) return r;
          if (r.value < lo || r.value > hi) {
            return { ok: false, error: `Must be between ${lo} and ${hi}.` };
          }
          const actual = r.value % div;
          if (actual !== rem) {
            return { ok: false, error: `${r.value} ÷ ${div} leaves remainder ${actual}, not ${rem}.` };
          }
          return { ok: true, normalized: r.normalized, collisionKey: String(r.value), parsed: r.value };
        },
        score(v) {
          const n = v.parsed;
          const q = Math.floor(n / div);
          let score = 360;
          if (n < 35) score -= 120;
          if (q % 10 === 0) score -= 140; // e.g., 10*div + rem
          else if (q % 5 === 0) score -= 70;
          if (n > hi * 0.55) score += 220;
          if (n > hi * 0.8) score += 120;
          if (M.isPrime(n)) score += 200;
          if (M.hasAllUniqueDigits(n)) score += 130;
          score -= obviousnessPenalty(n) * 0.55;
          score += microJitter(`rem-${n}`, 25);
          score = M.clamp(Math.round(score), 115, 995);

          const insight =
            n < 35
              ? `Starting with ${div}×${q}+${rem} is super easy to spot — jumping past 100 unlocks rarer numbers!`
              : q % 10 === 0
              ? `Starting from ${q * div} (a neat multiple) is super common! Try an odd multiple of ${div}.`
              : M.isPrime(n)
              ? `Bonus brilliance: ${n} hits remainder ${rem} mod ${div} AND is prime!`
              : `Built from ${div}×${q}+${rem} — nice jump past the easy low multiples!`;

          const e1 = Math.ceil(lo / div) * div + rem;
          const e2 = Math.floor((hi * 0.52) / div) * div + rem;
          const e3 = Math.floor((hi * 0.87) / div) * div + rem;
          return {
            score,
            insight,
            examples: [
              { tier: "Textbook", val: String(e1 <= hi ? e1 : e1 - div) },
              { tier: "Rare", val: String(e2 <= hi ? e2 : e2 - div) },
              { tier: "Outlier", val: String(e3 <= hi ? e3 : e3 - div) },
            ],
          };
        },
      };
    },

    // 8. Three Distinct Numbers Adding to Target (No banned multiples)
    function threeSum(rng) {
      const target = pick(rng, [30, 40, 50, 60, 75, 100]);
      const noTens = target >= 40;
      return {
        id: `3sum-${target}-${noTens}`,
        category: "MENTAL MATH",
        eyebrow: "PARTITIONING",
        text: noTens
          ? `Name 3 different positive numbers that add up to ${target} — with NO multiples of 10.`
          : `Name 3 different positive numbers that add up to ${target}.`,
        constraint: "All 3 must be different whole numbers greater than 0.",
        placeholder: `e.g. a + b + c`,
        formatTip: "Separate 3 numbers with spaces, commas, or +",
        hint: `Avoid neat pairs like 5s or consecutive numbers (like 1, 2, ...). Try prime or asymmetric splits!`,
        blitzOk: true,
        validate(raw) {
          const r = M.parseNumberList(raw, 3);
          if (!r.ok) return r;
          const nums = r.values;
          if (nums.some((x) => x <= 0)) {
            return { ok: false, error: "All three numbers must be positive (greater than 0)." };
          }
          if (new Set(nums).size < 3) {
            return { ok: false, error: "All three numbers must be different!" };
          }
          if (noTens && nums.some((x) => x % 10 === 0)) {
            const bad = nums.find((x) => x % 10 === 0);
            return { ok: false, error: `${bad} is a multiple of 10 — try breaking it differently!` };
          }
          const sum = nums.reduce((a, b) => a + b, 0);
          if (sum !== target) {
            return { ok: false, error: `They add up to ${sum}, not ${target}.` };
          }
          const sorted = nums.slice().sort((a, b) => a - b);
          return {
            ok: true,
            normalized: sorted.join(" + "),
            collisionKey: sorted.join(","),
            parsed: sorted,
          };
        },
        score(v) {
          const [a, b, c] = v.parsed;
          let score = 400;
          if (a === 1 && b === 2) score -= 240; // 1 + 2 + rest
          else if (a <= 2) score -= 110;
          const fives = v.parsed.filter((x) => x % 5 === 0).length;
          score -= fives * 85;
          const primes = v.parsed.filter((x) => M.isPrime(x)).length;
          score += primes * 80;
          // Penalize arithmetic progressions (e.g., 15, 20, 25 or 9, 10, 11)
          if (b - a === c - b) score -= 130;
          // Reward balanced-but-asymmetric numbers (all >= 5)
          if (a >= 5 && b - a >= 3 && c - b >= 3) score += 140;
          // Reward all odd (if sum odd) or mixed quirky parity
          if (a % 2 === 1 && b % 2 === 1 && c % 2 === 1) score += 60;
          score += microJitter(`3sum-${a}-${b}-${c}`, 24);
          score = M.clamp(Math.round(score), 115, 995);

          let insight = "";
          if (a === 1 && b === 2) {
            insight = "Starting with 1 + 2 + (the rest) is the classic shortcut! Try balancing all 3 numbers.";
          } else if (b - a === c - b) {
            insight = "Clean evenly spaced pattern — humans love symmetry, so irregular spacing scores higher!";
          } else if (primes === 3) {
            insight = "All THREE numbers are prime! That's serious creative number sense.";
          } else if (fives >= 2) {
            insight = "Multiples of 5 feel comfy and common. Stepping onto odd non-5 numbers climbs deeper!";
          } else {
            insight = "Great asymmetric split! Dodging 1s, 5s, and evenly spaced triples earns top marks.";
          }

          return {
            score,
            insight,
            examples: buildThreeSumExamples(target, noTens),
          };
        },
      };
    },

    // 9. Digit Product Challenge
    function digitProductPrompt(rng) {
      const targetProd = pick(rng, [12, 16, 18, 24, 32, 36]);
      return {
        id: `dprod-${targetProd}`,
        category: "DIGIT SENSE",
        eyebrow: "DIGIT PRODUCT",
        text: `Name a whole number whose digits multiply to ${targetProd}.`,
        constraint: `Example rule check: for 23, 2 × 3 = 6.`,
        placeholder: `e.g. a number with digit product ${targetProd}`,
        formatTip: "Enter one whole number (no zeros!)",
        hint: `Don't stop at 2 digits! Slip in 1s or split a factor into 3+ digits (like 2×2 instead of 4).`,
        blitzOk: true,
        validate(raw) {
          const r = M.parseSingleInteger(raw);
          if (!r.ok) return r;
          if (r.value <= 0) return { ok: false, error: "Use a positive whole number." };
          if (r.value > 999999) return { ok: false, error: "Keep it at 6 digits or fewer." };
          const prod = M.digitProduct(r.value);
          if (prod !== targetProd) {
            const expr = M.digitsOf(r.value).join("×");
            return { ok: false, error: `Digits of ${r.value} multiply to ${prod} (${expr}), not ${targetProd}.` };
          }
          return { ok: true, normalized: r.normalized, collisionKey: String(r.value), parsed: r.value };
        },
        score(v) {
          const n = v.parsed;
          const d = M.digitsOf(n);
          let score = 310;
          if (d.length === 2) score -= 150;
          else if (d.length === 3) score += 280;
          else if (d.length === 4) score += 420;
          else if (d.length >= 5) score += 480;

          if (d.includes(1)) score += 135; // sneaky identity!
          const sortedAsc = d.every((x, i) => i === 0 || x >= d[i - 1]);
          if (sortedAsc && d.length >= 2) score -= 75; // people default to smallest-first like 38 or 234
          if (M.isPrime(n)) score += 200;
          if (d.length >= 3 && !d.includes(1) && new Set(d).size >= 2) score += 150;
          score += microJitter(`dprod-${n}`, 25);
          score = M.clamp(Math.round(score), 115, 995);

          let insight = "";
          if (d.length === 2) {
            insight = "2-digit factor pairs are the reflex move! Splitting digits into 3 or 4 digits unlocks way rarer answers.";
          } else if (d.includes(1)) {
            insight = "Clever trick slipping a 1 in there — multiplying by 1 changes the number without changing the product!";
          } else if (M.isPrime(n)) {
            insight = `Prime number AND digit product ${targetProd}! Outstanding lateral math.`;
          } else {
            insight = `Creative ${d.length}-digit factorization! Shuffling the digits away from ascending order helps too.`;
          }

          return {
            score,
            insight,
            examples: buildDigitProductExamples(targetProd),
          };
        },
      };
    },

    // 10. Prime Hunting
    function primeRange(rng) {
      const lo = pick(rng, [30, 50, 70, 100]);
      const hi = lo + pick(rng, [90, 120, 150]);
      const endDigit = rng() > 0.45 ? pick(rng, [3, 7, 9]) : null;
      return {
        id: `prime-${lo}-${hi}-${endDigit || "any"}`,
        category: "PRIMES",
        eyebrow: "PRIME THINKING",
        text: endDigit
          ? `Name a prime number between ${lo} and ${hi} that ends in ${endDigit}.`
          : `Name a prime number between ${lo} and ${hi}.`,
        constraint: "Only divisible by 1 and itself.",
        placeholder: `between ${lo} and ${hi}`,
        formatTip: "Enter one prime number",
        hint: `Quick check: rule out multiples of 2, 3 (digit sum!), 5, and 7 (subtract close multiples like 70, 140).`,
        blitzOk: true,
        validate(raw) {
          const r = M.parseSingleInteger(raw);
          if (!r.ok) return r;
          if (r.value < lo || r.value > hi) {
            return { ok: false, error: `Must be between ${lo} and ${hi}.` };
          }
          if (endDigit && r.value % 10 !== endDigit) {
            return { ok: false, error: `${r.value} doesn't end in ${endDigit}.` };
          }
          if (!M.isPrime(r.value)) {
            let factor = 2;
            for (let d = 2; d * d <= r.value; d++) {
              if (r.value % d === 0) {
                factor = d;
                break;
              }
            }
            return { ok: false, error: `${r.value} isn't prime (${factor} × ${r.value / factor} = ${r.value}).` };
          }
          return { ok: true, normalized: r.normalized, collisionKey: String(r.value), parsed: r.value };
        },
        score(v) {
          const n = v.parsed;
          let score = 430;
          if (n < lo + 25) score -= 140; // everyone grabs the very first prime after lo
          if (n > lo + (hi - lo) * 0.5) score += 190;
          if (n > lo + (hi - lo) * 0.78) score += 120;
          if (n % 10 === 7 || n % 10 === 3) score += 60;
          if (M.isPrime(n + 2) || M.isPrime(n - 2)) score += 95; // twin prime bonus!
          if (M.hasAllUniqueDigits(n)) score += 70;
          score += microJitter(`prime-${n}`, 26);
          score = M.clamp(Math.round(score), 130, 995);

          const isTwin = M.isPrime(n + 2) || M.isPrime(n - 2);
          const insight = isTwin
            ? `Nice! ${n} is even part of a twin-prime pair (2 apart from another prime).`
            : n < lo + 25
            ? `Picking one of the first primes past ${lo} is very common. Venturing higher yields rarer finds!`
            : `Great mental primality check! Deeper numbers near ${hi} are much less picked.`;

          const primes = [];
          for (let x = lo; x <= hi; x++) {
            if (M.isPrime(x) && (!endDigit || x % 10 === endDigit)) primes.push(x);
          }
          const examples = [
            { tier: "Textbook", val: String(primes[0]) },
            { tier: "Rare", val: String(primes[Math.floor(primes.length * 0.6)]) },
            { tier: "Outlier", val: String(primes[primes.length - 1]) },
          ];
          return { score, insight, examples };
        },
      };
    },

    // 11. Difference Pair
    function differencePair(rng) {
      const diff = pick(rng, [13, 17, 19, 23, 27, 29, 34]);
      const min = 20;
      const max = 150;
      return {
        id: `diff-${diff}`,
        category: "MENTAL MATH",
        eyebrow: "NUMBER GAP",
        text: `Name two whole numbers between ${min} and ${max} that are exactly ${diff} apart.`,
        constraint: `Avoid obvious round anchors (like multiples of 10 or 5).`,
        placeholder: `e.g. 41, ${41 + diff}`,
        formatTip: "Enter two numbers separated by space or comma",
        hint: `Most players anchor one number at 20, 50, or 100. Start from an awkward number like 68 or 93!`,
        blitzOk: true,
        validate(raw) {
          const r = M.parseNumberList(raw, 2);
          if (!r.ok) return r;
          const [a, b] = r.values;
          if (a < min || a > max || b < min || b > max) {
            return { ok: false, error: `Both numbers must be between ${min} and ${max}.` };
          }
          if (Math.abs(a - b) !== diff) {
            return { ok: false, error: `The gap between ${a} and ${b} is ${Math.abs(a - b)}, not ${diff}.` };
          }
          const lo = Math.min(a, b);
          const hi = Math.max(a, b);
          return { ok: true, normalized: `${lo} & ${hi}`, collisionKey: `${lo}-${hi}`, parsed: [lo, hi] };
        },
        score(v) {
          const [lo, hi] = v.parsed;
          let score = 460;
          if (lo === min || hi === max) score -= 240;
          if (lo % 10 === 0 || hi % 10 === 0) score -= 200;
          else if (lo % 5 === 0 || hi % 5 === 0) score -= 110;
          if (M.isPrime(lo)) score += 150;
          if (M.isPrime(hi)) score += 150;
          if (lo > 55 && hi < 145) score += 160;
          if (M.hasAllUniqueDigits(lo) && M.hasAllUniqueDigits(hi)) score += 110;
          score += microJitter(`diff-${lo}-${hi}`, 25);
          score = M.clamp(Math.round(score), 120, 995);

          const insight =
            lo % 10 === 0 || hi % 10 === 0
              ? "Anchoring on a multiple of 10 makes subtraction easy — which means almost everyone does it!"
              : M.isPrime(lo) && M.isPrime(hi)
              ? `Double prime gap (${lo} & ${hi})! That's an awesome mathematical outlier.`
              : `No round anchors! Shifting off 5s and 10s puts you far ahead of typical picks.`;

          return {
            score,
            insight,
            examples: [
              { tier: "Textbook", val: `${min}, ${min + diff}` },
              { tier: "Rare", val: `64, ${64 + diff}` },
              { tier: "Outlier", val: `89, ${89 + diff}` },
            ],
          };
        },
      };
    },

    // 12. All Odd Digits
    function allOddDigits(rng) {
      const min = pick(rng, [100, 200, 300]);
      const max = min + 600;
      const mult3 = rng() > 0.4;
      return {
        id: `odd-${min}-${mult3}`,
        category: "NUMBER SENSE",
        eyebrow: "DIGIT CONSTRAINT",
        text: mult3
          ? `Name a number between ${min} and ${max} whose digits are ALL odd — and divisible by 3.`
          : `Name a number between ${min} and ${max} whose digits are ALL odd and ALL different.`,
        constraint: "Allowed digits: 1, 3, 5, 7, 9 only.",
        placeholder: `between ${min} and ${max}`,
        formatTip: "Enter one whole number",
        hint: mult3
          ? "Divisible by 3 means the digits add up to a multiple of 3 (like 9, 15, 21)!"
          : "Pick any 3 distinct digits from {1, 3, 5, 7, 9} and avoid obvious runs like 135!",
        blitzOk: true,
        validate(raw) {
          const r = M.parseSingleInteger(raw);
          if (!r.ok) return r;
          if (r.value < min || r.value > max) {
            return { ok: false, error: `Must be between ${min} and ${max}.` };
          }
          const d = M.digitsOf(r.value);
          if (d.some((x) => x % 2 === 0)) {
            return { ok: false, error: `${r.value} contains an even digit — only 1, 3, 5, 7, 9 allowed.` };
          }
          if (mult3 && r.value % 3 !== 0) {
            return { ok: false, error: `${r.value} isn't divisible by 3 (digits add to ${M.digitSum(r.value)}).` };
          }
          if (!mult3 && !M.hasAllUniqueDigits(r.value)) {
            return { ok: false, error: `All digits of ${r.value} must be different.` };
          }
          return { ok: true, normalized: r.normalized, collisionKey: String(r.value), parsed: r.value };
        },
        score(v) {
          const n = v.parsed;
          const d = M.digitsOf(n);
          let score = 460;
          if (new Set(d).size === 1) score -= 240; // 111, 333, 555, 777
          else if (M.hasAllUniqueDigits(n)) score += 170;
          if (M.isStrictlyIncreasingDigits(n)) score -= 170; // 135, 357, 579
          if (M.isStrictlyDecreasingDigits(n)) score -= 90;
          if (d.includes(9) && d.includes(7)) score += 90;
          if (!mult3 && M.isPrime(n)) score += 200;
          if (mult3 && n % 9 === 0) score += 110;
          score += microJitter(`odd-${n}`, 26);
          score = M.clamp(Math.round(score), 120, 995);

          let insight = "";
          if (new Set(d).size === 1) {
            insight = "All-same-digit answers are the first instinct! Mixing digits sends you much deeper.";
          } else if (M.isStrictlyIncreasingDigits(n)) {
            insight = "Tidy ascending odd digits (like 135 or 357) are super popular — scramble the order!";
          } else if (!mult3 && M.isPrime(n)) {
            insight = `All odd, all unique, AND prime (${n})! Brilliant find.`;
          } else if (mult3 && n % 9 === 0) {
            insight = `Bonus: ${n} isn't just divisible by 3, it's divisible by 9 too!`;
          } else {
            insight = "Nicely scrambled odd digits — well off the textbook path!";
          }

          return {
            score,
            insight,
            examples: mult3
              ? [
                  { tier: "Textbook", val: String(Math.max(111, Math.ceil(min / 111) * 111)) },
                  { tier: "Rare", val: "375" },
                  { tier: "Outlier", val: "591" },
                ]
              : [
                  { tier: "Textbook", val: "135" },
                  { tier: "Rare", val: "593" },
                  { tier: "Outlier", val: "739" },
                ],
          };
        },
      };
    },

    // 13. Make Target with Exact Count of Same Digit (e.g., Four 4s style!)
    function fourFoursLite(rng) {
      const digit = pick(rng, [3, 4, 5, 6]);
      const targets = {
        3: [10, 12, 18, 24],
        4: [12, 15, 20, 28, 32],
        5: [10, 15, 24, 26, 30],
        6: [12, 18, 24, 30, 36],
      };
      const target = pick(rng, targets[digit]);
      return {
        id: `eq-only-${digit}-${target}`,
        category: "PUZZLE",
        eyebrow: "EXPRESSION PUZZLE",
        text: `Make ${target} using ONLY the digit ${digit} (use it at least 3 times).`,
        constraint: `You can combine ${digit} with +, −, ×, ÷, ( ), or multi-digit numbers like ${digit}${digit}.`,
        placeholder: `e.g. using only ${digit}s to make ${target}`,
        formatTip: `Only the digit ${digit} is allowed!`,
        hint: `Try ${digit}${digit} (concatenation), or combine (${digit}×${digit}) with ${digit}÷${digit} = 1!`,
        blitzOk: false,
        validate(raw) {
          const r = M.evaluateExpression(raw);
          if (!r.ok) return r;
          const allDigits = r.collisionKey.replace(/\D/g, "");
          if (allDigits.length === 0) return { ok: false, error: "Include at least one digit." };
          for (const ch of allDigits) {
            if (ch !== String(digit)) {
              return { ok: false, error: `Only the digit ${digit} is allowed (you used ${ch}).` };
            }
          }
          if (allDigits.length < 3) {
            return { ok: false, error: `Use the digit ${digit} at least 3 times.` };
          }
          if (Math.abs(r.value - target) > 1e-6) {
            const shown = Number.isInteger(r.value) ? r.value : r.value.toFixed(2);
            return { ok: false, error: `That equals ${shown}, not ${target}.` };
          }
          return { ok: true, normalized: `${r.normalized} = ${target}`, collisionKey: r.collisionKey, parsed: r };
        },
        score(v) {
          const r = v.parsed;
          const ops = new Set(r.operators);
          let score = 460;
          if (ops.size >= 2) score += 160;
          if (ops.size >= 3) score += 130;
          if (ops.has("/")) score += 120;
          if (r.hasParens) score += 85;
          if (r.numbers.some((x) => x >= 10)) score += 90; // clever concatenation like 44!
          if (ops.size === 1 && ops.has("+")) score -= 240; // pure 4+4+4+...
          const digitCount = r.collisionKey.replace(/\D/g, "").length;
          if (digitCount === 3 || digitCount === 4) score += 70; // elegant!
          score += microJitter(r.normalized, 22);
          score = M.clamp(Math.round(score), 150, 995);

          const insight =
            ops.size === 1 && ops.has("+")
              ? `Repeated addition works, but mixing ×, ÷, or ${digit}${digit} makes it WAY cleverer!`
              : score >= 860
              ? `Masterful ${digit}-only puzzle solution — elegant and unexpected!`
              : `Nice twist using only ${digit}s! Mixing division or concatenation pushes it into Outlier territory.`;

          const ex = buildSameDigitExamples(digit, target);
          return { score, insight, examples: ex };
        },
      };
    },

    // 14. Near a Perfect Square
    function nearSquare(rng) {
      const offset = pick(rng, [-1, 1, 2]);
      const dir = offset < 0 ? "1 less than" : offset === 1 ? "1 more than" : "2 more than";
      return {
        id: `sq-off-${offset}`,
        category: "SQUARES",
        eyebrow: "SQUARE THINKING",
        text: `Name a number between 30 and 300 that is ${dir} a perfect square.`,
        constraint: `A perfect square is n × n (like 36 = 6×6 or 144 = 12×12).`,
        placeholder: "between 30 and 300",
        formatTip: "Enter one whole number",
        hint: `Squares above 12×12 = 144 (like 13²=169, 14²=196, 15²=225, 16²=256, 17²=289) are way less picked!`,
        blitzOk: true,
        validate(raw) {
          const r = M.parseSingleInteger(raw);
          if (!r.ok) return r;
          if (r.value < 30 || r.value > 300) {
            return { ok: false, error: "Must be between 30 and 300." };
          }
          const baseSq = r.value - offset;
          if (!M.isPerfectSquare(baseSq)) {
            return {
              ok: false,
              error: `${r.value} minus (${offset}) is ${baseSq}, which isn't a perfect square.`,
            };
          }
          const root = Math.round(Math.sqrt(baseSq));
          return { ok: true, normalized: `${r.value} (${root}²${offset > 0 ? "+" + offset : offset})`, collisionKey: String(r.value), parsed: { n: r.value, root } };
        },
        score(v) {
          const { n, root } = v.parsed;
          let score = 360;
          if (root <= 10) score -= 180; // memorized small squares
          else if (root >= 13) score += 340;
          else score += 110;
          if (M.isPrime(n)) score += 200;
          if (root === 15 || root === 10) score -= 130; // round bases
          if (root === 11 || root === 13 || root === 17) score += 160;
          score += microJitter(`sq-${n}`, 22);
          score = M.clamp(Math.round(score), 130, 995);

          const insight =
            root <= 10
              ? `Small squares (${root}² = ${root * root}) come to mind fast. Pushing past 12² jumps way deeper!`
              : M.isPrime(n)
              ? `Built from ${root}² AND ${n} is prime! Serious brainpower.`
              : `Nice leap up to ${root}² = ${root * root}! Most players stop at 10² or 12².`;

          return {
            score,
            insight,
            examples: [
              { tier: "Textbook", val: String(36 + offset) },
              { tier: "Rare", val: String(169 + offset) },
              { tier: "Outlier", val: String(289 + offset) },
            ],
          };
        },
      };
    },

    // 15. Divisible by Both A and B, NOT by C
    function divisibleFilter(rng) {
      const combos = [
        { a: 3, b: 4, not: 5, min: 20, max: 300 },
        { a: 2, b: 5, not: 4, min: 20, max: 300 },
        { a: 3, b: 5, not: 2, min: 20, max: 300 },
        { a: 4, b: 3, not: 8, min: 20, max: 300 },
      ];
      const c = pick(rng, combos);
      const lcm = (c.a * c.b) / M.gcd(c.a, c.b);
      return {
        id: `div-${c.a}-${c.b}-not-${c.not}`,
        category: "LOGIC",
        eyebrow: "MULTI-RULE",
        text: `Name a number between ${c.min} and ${c.max} divisible by ${c.a} and ${c.b}, but NOT by ${c.not}.`,
        constraint: `Hint: numbers divisible by both ${c.a} and ${c.b} are multiples of ${lcm}.`,
        placeholder: `between ${c.min} and ${c.max}`,
        formatTip: "Enter one whole number",
        hint: `Walk up the multiples of ${lcm} (${lcm * 2}, ${lcm * 3}, ...) and skip any that divide evenly by ${c.not}!`,
        blitzOk: true,
        validate(raw) {
          const r = M.parseSingleInteger(raw);
          if (!r.ok) return r;
          if (r.value < c.min || r.value > c.max) {
            return { ok: false, error: `Must be between ${c.min} and ${c.max}.` };
          }
          if (r.value % c.a !== 0) return { ok: false, error: `${r.value} is not divisible by ${c.a}.` };
          if (r.value % c.b !== 0) return { ok: false, error: `${r.value} is not divisible by ${c.b}.` };
          if (r.value % c.not === 0) {
            return { ok: false, error: `${r.value} is divisible by ${c.not} — that's excluded!` };
          }
          return { ok: true, normalized: r.normalized, collisionKey: String(r.value), parsed: r.value };
        },
        score(v) {
          const n = v.parsed;
          const k = n / lcm;
          let score = 380;
          if (k <= 3) score -= 140;
          if (n > 150) score += 180;
          if (k % 10 === 0 || k % 5 === 0) score -= 90;
          if (M.isPrime(k) && k >= 7) score += 180;
          if (M.hasAllUniqueDigits(n)) score += 90;
          score -= obviousnessPenalty(n) * 0.45;
          score += microJitter(`div-${n}`, 25);
          score = M.clamp(Math.round(score), 120, 995);

          const insight =
            k <= 3
              ? `Very early multiple (${lcm}×${k}). Multiplying ${lcm} by a quirkier factor reaches deeper!`
              : M.isPrime(k)
              ? `Smart pick: ${lcm} × ${k} (a prime factor) keeps it clean and off the crowd's radar.`
              : `Great rule juggling! Finding ${lcm}×${k} cleanly beat the trap of ${c.not}.`;

          const valid = [];
          for (let x = c.min; x <= c.max; x++) {
            if (x % c.a === 0 && x % c.b === 0 && x % c.not !== 0) valid.push(x);
          }
          return {
            score,
            insight,
            examples: [
              { tier: "Textbook", val: String(valid[0]) },
              { tier: "Rare", val: String(valid[Math.floor(valid.length * 0.55)]) },
              { tier: "Outlier", val: String(valid[valid.length - 1]) },
            ],
          };
        },
      };
    },

    // 16. Odd-Only Expression
    function oddOnlyExpression(rng) {
      const target = pick(rng, [24, 30, 36, 40, 48, 50, 60, 64, 72, 100]);
      const ex = buildOddExpressionExamples(target);
      return {
        id: `odd-eq-${target}`,
        category: "EXPRESSION",
        eyebrow: "NO EVENS ALLOWED",
        text: `Make ${target} using an expression with ONLY odd numbers.`,
        constraint: `Every number you type must be odd (1, 3, 5, 7, 9, 11…). No ${target} directly!`,
        placeholder: `e.g. odd numbers making ${target}`,
        formatTip: "Operators: + - * / ( ) ^",
        hint: `Even targets love pairs of odd numbers! Try (odd × odd) + odd, (odd × odd) − odd, or an odd power like 3^3 or 7^2.`,
        blitzOk: false,
        fallbackExamples: ex,
        validate(raw) {
          const r = M.evaluateExpression(raw);
          if (!r.ok) return r;
          for (const num of r.numbers) {
            if (!Number.isInteger(num) || num < 0) {
              return { ok: false, error: `Use odd whole numbers only (found ${num}).` };
            }
            if (num % 2 === 0) {
              return { ok: false, error: `${num} is even! Only odd numbers are allowed.` };
            }
          }
          if (Math.abs(r.value - target) > 1e-6) {
            const shown = Number.isInteger(r.value) ? r.value : r.value.toFixed(2);
            return { ok: false, error: `That equals ${shown}, not ${target}.` };
          }
          return { ok: true, normalized: `${r.normalized} = ${target}`, collisionKey: r.collisionKey, parsed: r };
        },
        score(v) {
          const s = scoreExpression(v.parsed, target);
          let score = s.score + 35;
          if (v.parsed.numbers.some((x) => x >= 11 && M.isPrime(x))) score += 60;
          if (v.parsed.operators.includes("^")) score += 45;
          score = M.clamp(Math.round(score), 130, 995);
          const insight =
            score >= 910
              ? "Wild odd-only craftsmanship! Turning odd numbers into an even target with flair."
              : s.insight;
          return { score, insight, examples: ex };
        },
      };
    },

    // 17. Power-Up Expression (Must use ^ meaningfully)
    function powerEquation(rng) {
      const target = pick(rng, [25, 32, 36, 45, 50, 64, 72, 81, 90, 100, 128]);
      const ex = buildPowerExpressionExamples(target);
      return {
        id: `pow-eq-${target}`,
        category: "EXPRESSION",
        eyebrow: "POWER PLAY",
        text: `Make ${target} using at least one real exponent (^).`,
        constraint: `Include a^b with base and exponent both ≥ 2 (no 1^n, n^1, or n^0 shortcuts).`,
        placeholder: `e.g. using ^ to make ${target}`,
        formatTip: "Use ^ for powers (like 3^2 = 9)",
        hint: `Anchor near ${target} with a square or cube (like 5^2=25, 3^3=27, 7^2=49, 4^3=64, 9^2=81), then adjust!`,
        blitzOk: false,
        fallbackExamples: ex,
        validate(raw) {
          const r = M.evaluateExpression(raw);
          if (!r.ok) return r;
          if (!r.operators.includes("^")) {
            return { ok: false, error: "Include at least one exponent using ^ (like 3^2)." };
          }
          if (/(?:^|[^\d.)])([01])\^/.test(r.collisionKey) || /\^\(?([01])\)?(?:$|[^\d.])/.test(r.collisionKey)) {
            return { ok: false, error: "Skip trivial 0 or 1 powers (like n^1, n^0, or 1^n)!" };
          }
          if (Math.abs(r.value - target) > 1e-6) {
            const shown = Number.isInteger(r.value) ? r.value : r.value.toFixed(2);
            return { ok: false, error: `That equals ${shown}, not ${target}.` };
          }
          return { ok: true, normalized: `${r.normalized} = ${target}`, collisionKey: r.collisionKey, parsed: r };
        },
        score(v) {
          const r = v.parsed;
          const powCount = r.operators.filter((op) => op === "^").length;
          let score = 400;
          if (powCount >= 2) score += 230;
          if (r.operators.includes("-")) score += 85;
          if (r.operators.includes("/")) score += 130;
          if (r.hasParens) score += 90;
          if (r.numbers.length >= 4) score += 110;
          else if (r.numbers.length <= 2) score -= 210; // single power like 6^2 or 2^5
          if (r.numbers.some((x) => x >= 3 && x % 2 === 1)) score += 60;
          score += microJitter(`pow-${r.normalized}`, 22);
          score = M.clamp(Math.round(score), 130, 995);

          const insight =
            r.numbers.length <= 2
              ? `Direct power (${r.normalized}) is the first instinct! Combine two powers or overshoot and subtract.`
              : powCount >= 2
              ? `Stacking ${powCount} exponents to hit ${target} — pure mathematical flex!`
              : `Nice power anchor! Mixing two exponents or a subtraction lands you in Outlier territory.`;

          return { score, insight, examples: ex };
        },
      };
    },

    // 18. Near a Perfect Cube
    function nearCube(rng) {
      const maxDiff = pick(rng, [3, 4, 5]);
      const lo = 20;
      const hi = 1000;
      const ex = [
        { tier: "Textbook", val: "28 (3³+1)" },
        { tier: "Rare", val: "217 (6³+1)" },
        { tier: "Outlier", val: "731 (9³+2)" },
      ];
      return {
        id: `cube-off-${maxDiff}`,
        category: "SQUARES",
        eyebrow: "CUBE HUNTER",
        text: `Name a number between ${lo} and ${hi} within ${maxDiff} of a perfect cube (not a cube itself).`,
        constraint: `Cubes are n³: 27, 64, 125, 216, 343, 512, 729, 1000.`,
        placeholder: `between ${lo} and ${hi}`,
        formatTip: "Enter one whole number",
        hint: `Most players hug 27 or 64. Remember 5³=125, 6³=216, 7³=343, 8³=512, 9³=729!`,
        blitzOk: true,
        fallbackExamples: ex,
        validate(raw) {
          const r = M.parseSingleInteger(raw);
          if (!r.ok) return r;
          if (r.value < lo || r.value > hi) {
            return { ok: false, error: `Must be between ${lo} and ${hi}.` };
          }
          if (M.isPerfectCube(r.value)) {
            const root = Math.round(Math.cbrt(r.value));
            return { ok: false, error: `${r.value} IS ${root}³ — pick one 1 to ${maxDiff} away from it!` };
          }
          let bestRoot = 1;
          let bestDiff = Infinity;
          for (let k = 2; k <= 11; k++) {
            const d = Math.abs(r.value - k * k * k);
            if (d < bestDiff) {
              bestDiff = d;
              bestRoot = k;
            }
          }
          if (bestDiff > maxDiff) {
            return {
              ok: false,
              error: `Nearest cube to ${r.value} is ${bestRoot}³ = ${bestRoot ** 3} (${bestDiff} away, max is ${maxDiff}).`,
            };
          }
          const offset = r.value - bestRoot ** 3;
          const sign = offset > 0 ? `+${offset}` : String(offset);
          return {
            ok: true,
            normalized: `${r.value} (${bestRoot}³${sign})`,
            collisionKey: String(r.value),
            parsed: { n: r.value, root: bestRoot, offset },
          };
        },
        score(v) {
          const { n, root, offset } = v.parsed;
          let score = 360;
          if (root <= 4) score -= 180; // 27, 64
          else if (root === 5) score += 80;
          else if (root === 6) score += 190;
          else if (root >= 7) score += 310;
          if (root === 10) score -= 140; // 1000 is obvious
          if (Math.abs(offset) >= 2) score += 90;
          if (offset < 0) score += 65; // undershooting is rarer than overshooting
          if (M.isPrime(n)) score += 190;
          score += microJitter(`cube-${n}`, 22);
          score = M.clamp(Math.round(score), 120, 995);

          const insight =
            root <= 4
              ? `Small cubes (${root}³ = ${root ** 3}) are everyone's first stop. Climbing to 7³–9³ goes deep!`
              : M.isPrime(n)
              ? `${n} is within ${Math.abs(offset)} of ${root}³ AND it's prime! Huge insight.`
              : `Great cube recall (${root}³ = ${root ** 3})! Undershooting a big cube is extra rare.`;

          return { score, insight, examples: ex };
        },
      };
    },

    // 19. Secret Midpoint Pair
    function midpointPair(rng) {
      const mid = pick(rng, [25, 30, 35, 40, 45, 50, 60, 75]);
      const hi = mid * 2 - 1;
      const ex = buildMidpointExamples(mid);
      return {
        id: `mid-${mid}`,
        category: "MENTAL MATH",
        eyebrow: "BALANCE POINT",
        text: `Name two different positive numbers whose exact average is ${mid}.`,
        constraint: `Both must be between 1 and ${hi}, and neither can be ${mid}.`,
        placeholder: `e.g. a, b with average ${mid}`,
        formatTip: "Enter two numbers separated by space or comma",
        hint: `They just need to add up to ${mid * 2}! Skip ${mid - 1} & ${mid + 1} — go wide or hunt for TWO primes!`,
        blitzOk: true,
        fallbackExamples: ex,
        validate(raw) {
          const r = M.parseNumberList(raw, 2);
          if (!r.ok) return r;
          const [a, b] = r.values;
          if (a < 1 || b < 1 || a > hi || b > hi) {
            return { ok: false, error: `Both numbers must be between 1 and ${hi}.` };
          }
          if (a === b) {
            return { ok: false, error: `Both numbers must be different (not both ${mid}).` };
          }
          if (a + b !== mid * 2) {
            return { ok: false, error: `The average of ${a} and ${b} is ${(a + b) / 2}, not ${mid}.` };
          }
          const lo = Math.min(a, b);
          const right = Math.max(a, b);
          return { ok: true, normalized: `${lo} & ${right}`, collisionKey: `${lo}-${right}`, parsed: [lo, right] };
        },
        score(v) {
          const [lo, right] = v.parsed;
          const dist = mid - lo;
          let score = 380;
          if (dist <= 2) score -= 210; // mid-1, mid+1
          else if (dist <= 5) score -= 90;
          else if (dist >= 11 && dist <= mid - 7) score += 170;
          if (lo % 10 === 0 || right % 10 === 0) score -= 180;
          else if (lo % 5 === 0 || right % 5 === 0) score -= 95;
          if (M.isPrime(lo)) score += 140;
          if (M.isPrime(right)) score += 140;
          if (M.hasAllUniqueDigits(lo) && M.hasAllUniqueDigits(right)) score += 75;
          score += microJitter(`mid-${mid}-${lo}`, 24);
          score = M.clamp(Math.round(score), 115, 995);

          const insight =
            dist <= 2
              ? `Hugging right beside ${mid} (${lo} & ${right}) is the #1 reflex answer!`
              : M.isPrime(lo) && M.isPrime(right)
              ? `Both ${lo} and ${right} are PRIME — a balanced Goldbach-style pair!`
              : lo % 10 === 0 || right % 10 === 0
              ? `Round tens make averaging effortless, so lots of players grab them.`
              : `Wide, un-round symmetry (${mid} − ${dist} and ${mid} + ${dist}) pays off big!`;

          return { score, insight, examples: ex };
        },
      };
    },

    // 20. 12-Hour Clock Jump
    function clockMath(rng) {
      const start = 1 + Math.floor(rng() * 12);
      const shift = 1 + Math.floor(rng() * 11);
      const end = ((start - 1 + shift) % 12) + 1;
      const lo = 15;
      const hi = 200;
      const ex = buildClockExamples(shift, lo, hi);
      return {
        id: `clock-${start}-${end}`,
        category: "MODULAR MATH",
        eyebrow: "CLOCK MATH",
        text: `It's ${start}:00. Name a number of hours (${lo}–${hi}) that lands you back on ${end}:00.`,
        constraint: `On a 12-hour clock, every full +12 hours returns to the same time.`,
        placeholder: `between ${lo} and ${hi}`,
        formatTip: "Enter one whole number of hours",
        hint: `The first jump is ${shift} hours. Keep adding full days (+24) or half-days (+12) — past 100 is way rarer!`,
        blitzOk: true,
        fallbackExamples: ex,
        validate(raw) {
          const r = M.parseSingleInteger(raw);
          if (!r.ok) return r;
          if (r.value < lo || r.value > hi) {
            return { ok: false, error: `Must be between ${lo} and ${hi} hours.` };
          }
          const landed = ((start - 1 + r.value) % 12) + 1;
          if (landed !== end) {
            return { ok: false, error: `${r.value} hours after ${start}:00 is ${landed}:00, not ${end}:00.` };
          }
          return {
            ok: true,
            normalized: `${r.value} hrs`,
            collisionKey: String(r.value),
            parsed: r.value,
          };
        },
        score(v) {
          const h = v.parsed;
          const cycles = Math.floor(h / 12);
          let score = 360;
          if (h < 36) score -= 180; // 12 + shift or 24 + shift
          if (h % 24 === shift % 24) score -= 60;
          if (h > 90) score += 200;
          if (h > 145) score += 130;
          if (M.isPrime(h)) score += 220;
          if (M.hasAllUniqueDigits(h)) score += 100;
          if (cycles % 2 === 1 && cycles >= 5) score += 90; // odd number of 12-hr flips!
          score -= obviousnessPenalty(h) * 0.45;
          score += microJitter(`clk-${h}`, 24);
          score = M.clamp(Math.round(score), 115, 995);

          const insight =
            h < 36
              ? `Just one or two spins around the clock! Adding bigger chunks like 72, 120, or 168 goes way deeper.`
              : M.isPrime(h)
              ? `${cycles} full loops + ${shift} hrs = ${h} — and it's a PRIME number of hours!`
              : `Nice leap across ${cycles} half-days (${cycles * 12} + ${shift})! Odd spins beat round days.`;

          return { score, insight, examples: ex };
        },
      };
    },

    // 21. Mountain / Valley 3-Digit Number
    function hillNumber(rng) {
      const mode = rng() > 0.5 ? "mountain" : "valley";
      const isMountain = mode === "mountain";
      const ex = isMountain
        ? [
            { tier: "Textbook", val: "121" },
            { tier: "Rare", val: "294" },
            { tier: "Outlier", val: "491" },
          ]
        : [
            { tier: "Textbook", val: "212" },
            { tier: "Rare", val: "739" },
            { tier: "Outlier", val: "907" },
          ];
      return {
        id: `hill-${mode}`,
        category: "PATTERNS",
        eyebrow: isMountain ? "PEAK SHAPE" : "VALLEY SHAPE",
        text: isMountain
          ? `Name a 3-digit MOUNTAIN number (middle digit strictly bigger than both sides).`
          : `Name a 3-digit VALLEY number (middle digit strictly smaller than both sides).`,
        constraint: isMountain
          ? `Shape: low → HIGH → low (like 152, NOT 122 or 321).`
          : `Shape: HIGH → low → HIGH (like 514, NOT 511 or 123).`,
        placeholder: isMountain ? "e.g. a 3-digit peak" : "e.g. a 3-digit valley",
        formatTip: "Enter one 3-digit number (100–999)",
        hint: isMountain
          ? `Skip symmetric ones like 121 or 131! Make the peak tall and the two sides different (and try for a prime!).`
          : `Don't pick a palindrome like 212! A sneaky 0 in the middle or a prime valley jumps way deeper.`,
        blitzOk: true,
        fallbackExamples: ex,
        validate(raw) {
          const r = M.parseSingleInteger(raw);
          if (!r.ok) return r;
          if (r.value < 100 || r.value > 999) {
            return { ok: false, error: "Must be a 3-digit number (100 to 999)." };
          }
          const [a, b, c] = M.digitsOf(r.value);
          if (isMountain && !(b > a && b > c)) {
            return { ok: false, error: `In ${r.value}, middle digit ${b} isn't strictly bigger than both ${a} and ${c}.` };
          }
          if (!isMountain && !(b < a && b < c)) {
            return { ok: false, error: `In ${r.value}, middle digit ${b} isn't strictly smaller than both ${a} and ${c}.` };
          }
          return { ok: true, normalized: r.normalized, collisionKey: String(r.value), parsed: r.value };
        },
        score(v) {
          const n = v.parsed;
          const [a, b, c] = M.digitsOf(n);
          const height = isMountain ? b - Math.min(a, c) : Math.max(a, c) - b;
          let score = 390;
          if (a === c) score -= 210; // palindrome like 121, 515
          else score += 130;
          if (height <= 2) score -= 90;
          else if (height >= 6) score += 160;
          if (a >= 4) score += 80;
          if (b === 0 || c === 0) score += 85; // sneaky zero!
          if (M.isPrime(n)) score += 230;
          if (a === 1 && c === 0) score -= 95;
          score += microJitter(`hill-${n}`, 25);
          score = M.clamp(Math.round(score), 115, 995);

          const insight =
            a === c
              ? `Matching outer digits (${a}_${c}) makes a textbook palindrome! Asymmetric slopes are way rarer.`
              : M.isPrime(n)
              ? `An asymmetric ${mode} AND a PRIME number (${n})! Total outlier energy.`
              : b === 0
              ? `Sinking all the way to 0 in the middle is super slick!`
              : `Great dramatic ${mode} shape (drop of ${height}) with unbalanced sides!`;

          return { score, insight, examples: ex };
        },
      };
    },

    // 22. Alternating Odd/Even 4-Digit Number
    function alternatingParity(rng) {
      const noZero = rng() > 0.35;
      const ex = noZero
        ? [
            { tier: "Textbook", val: "1234" },
            { tier: "Rare", val: "6385" },
            { tier: "Outlier", val: "8369" },
          ]
        : [
            { tier: "Textbook", val: "1212" },
            { tier: "Rare", val: "5038" },
            { tier: "Outlier", val: "8307" },
          ];
      return {
        id: `alt-par-${noZero}`,
        category: "PATTERNS",
        eyebrow: "ZIG-ZAG PARITY",
        text: noZero
          ? `Name a 4-digit number whose digits ALTERNATE odd and even — with NO zeros.`
          : `Name a 4-digit number whose digits ALTERNATE between odd and even.`,
        constraint: `Either odd-even-odd-even OR even-odd-even-odd.`,
        placeholder: `e.g. a 4-digit zig-zag`,
        formatTip: "Enter one 4-digit number (1000–9999)",
        hint: `Skip textbook runs like 1234 or repeating pairs like 1212! Use all-different digits (and high ones like 7, 8, 9).`,
        blitzOk: true,
        fallbackExamples: ex,
        validate(raw) {
          const r = M.parseSingleInteger(raw);
          if (!r.ok) return r;
          if (r.value < 1000 || r.value > 9999) {
            return { ok: false, error: "Must be a 4-digit number (1000 to 9999)." };
          }
          const d = M.digitsOf(r.value);
          if (noZero && d.includes(0)) {
            return { ok: false, error: `${r.value} contains a 0 — no zeros allowed on this one!` };
          }
          for (let i = 1; i < d.length; i++) {
            if (d[i] % 2 === d[i - 1] % 2) {
              return { ok: false, error: `Digits ${d[i - 1]} and ${d[i]} in ${r.value} are both ${d[i] % 2 === 0 ? "even" : "odd"}!` };
            }
          }
          return { ok: true, normalized: r.normalized, collisionKey: String(r.value), parsed: r.value };
        },
        score(v) {
          const n = v.parsed;
          const d = M.digitsOf(n);
          let score = 400;
          if (d[0] === d[2] && d[1] === d[3]) score -= 230; // 1212, 4343
          if (M.isStrictlyIncreasingDigits(n)) score -= 220; // 1234, 2345, 5678
          if (M.isStrictlyDecreasingDigits(n)) score -= 140; // 4321, 9876
          if (M.hasAllUniqueDigits(n)) score += 180;
          if (d[0] >= 6) score += 110;
          if (!noZero && d.includes(0)) score += 90;
          if (M.isPrime(n)) score += 230;
          score += microJitter(`alt-${n}`, 25);
          score = M.clamp(Math.round(score), 115, 995);

          const insight =
            M.isStrictlyIncreasingDigits(n)
              ? `Consecutive run (${n}) is the very first thing anyone types!`
              : d[0] === d[2] && d[1] === d[3]
              ? `Repeating a 2-digit chunk (${n}) feels neat — using 4 different digits scores way higher!`
              : M.isPrime(n)
              ? `Alternating parity, all-around wild digits, AND prime (${n})! Brilliant.`
              : `Nice scrambled zig-zag! Starting with 6–9 or landing on a prime sends you deep.`;

          return { score, insight, examples: ex };
        },
      };
    },

    // 23. Coprime Pair (No Shared Factor!)
    function coprimePair(rng) {
      const base = pick(rng, [12, 15, 18, 20, 24, 30, 36, 42]);
      const lo = 20;
      const hi = 150;
      const ex = buildCoprimeExamples(base, lo, hi);
      return {
        id: `coprime-${base}`,
        category: "FACTORS",
        eyebrow: "NO SHARED FACTORS",
        text: `Name a whole number between ${lo} and ${hi} that shares NO common factor (> 1) with ${base}.`,
        constraint: `GCD with ${base} must be 1.`,
        placeholder: `between ${lo} and ${hi}`,
        formatTip: "Enter one whole number",
        hint: `Primes always work — but the REAL outlier move is a COMPOSITE number built from primes that aren't in ${base}!`,
        blitzOk: true,
        fallbackExamples: ex,
        validate(raw) {
          const r = M.parseSingleInteger(raw);
          if (!r.ok) return r;
          if (r.value < lo || r.value > hi) {
            return { ok: false, error: `Must be between ${lo} and ${hi}.` };
          }
          const g = M.gcd(r.value, base);
          if (g > 1) {
            return { ok: false, error: `${r.value} and ${base} both divide evenly by ${g}!` };
          }
          return { ok: true, normalized: r.normalized, collisionKey: String(r.value), parsed: r.value };
        },
        score(v) {
          const n = v.parsed;
          let score = 400;
          if (n < 35) score -= 120;
          if (n > 80) score += 140;
          if (!M.isPrime(n)) {
            score += 290; // Composite coprime is a galaxy-brain move!
          } else {
            score += 60;
          }
          if (M.hasAllUniqueDigits(n)) score += 90;
          if (n % 5 === 0) score -= 70;
          score += microJitter(`cop-${base}-${n}`, 24);
          score = M.clamp(Math.round(score), 130, 995);

          const isComp = !M.isPrime(n);
          let smallFactor = null;
          if (isComp) {
            for (let d = 2; d * d <= n; d++) {
              if (n % d === 0) {
                smallFactor = d;
                break;
              }
            }
          }
          const insight = isComp
            ? `GENIUS move! Instead of playing it safe with a prime, you picked composite ${n} (${smallFactor} × ${n / smallFactor}), which still shares ZERO factors with ${base}!`
            : `Solid prime coprime! Want Outlier depth? Try a composite like p × q using leftover primes.`;

          return { score, insight, examples: ex };
        },
      };
    },

    // 24. Reverse Difference (3-digit flip!)
    function reverseDiff(rng) {
      const gap = pick(rng, [200, 300, 400, 500]);
      const ex = [
        { tier: "Textbook", val: "109" },
        { tier: "Rare", val: gap >= 500 ? "248" : "267" },
        { tier: "Outlier", val: gap >= 500 ? "379" : gap >= 400 ? "257" : "359" },
      ];
      return {
        id: `rev-diff-${gap}`,
        category: "DIGIT SENSE",
        eyebrow: "MIRROR FLIP",
        text: `Name a 3-digit number whose REVERSED version is at least ${gap} BIGGER than itself.`,
        constraint: `Example: 145 reversed is 541 — that's 396 bigger!`,
        placeholder: `e.g. a 3-digit number`,
        formatTip: "Enter one 3-digit number (100–999)",
        hint: `Only the FIRST and LAST digits change the jump (each step adds 99!). The middle digit can be anything sneaky.`,
        blitzOk: true,
        fallbackExamples: ex,
        validate(raw) {
          const r = M.parseSingleInteger(raw);
          if (!r.ok) return r;
          if (r.value < 100 || r.value > 999) {
            return { ok: false, error: "Must be a 3-digit number (100 to 999)." };
          }
          const rev = Number(String(r.value).split("").reverse().join(""));
          const diff = rev - r.value;
          if (diff < gap) {
            return {
              ok: false,
              error: `${r.value} reversed is ${rev} (difference is ${diff}, need at least ${gap}).`,
            };
          }
          return {
            ok: true,
            normalized: `${r.value} → ${rev} (+${diff})`,
            collisionKey: String(r.value),
            parsed: { n: r.value, rev, diff },
          };
        },
        score(v) {
          const { n, diff } = v.parsed;
          const [a, b, c] = M.digitsOf(n);
          let score = 390;
          if (a === 1 && c === 9) score -= 210; // extreme 1_9 reflex!
          if (b === 0 || b === 5) score -= 90; // 109, 159
          if (a >= 2 && a <= 4) score += 170; // starting higher than 1
          if (M.hasAllUniqueDigits(n)) score += 110;
          if (M.isPrime(n)) score += 230;
          if (diff === Math.ceil(gap / 99) * 99) score += 85; // tightest clever jump!
          if (b >= 3 && b <= 8 && b !== 5) score += 90;
          score += microJitter(`rev-${n}`, 25);
          score = M.clamp(Math.round(score), 115, 995);

          const insight =
            a === 1 && c === 9
              ? `Grabbing 1_9 (jump of +792) is the #1 reflex! Tighter gaps like +${Math.ceil(gap / 99) * 99} score way deeper.`
              : M.isPrime(n)
              ? `Prime ${n} with a clean +${diff} mirror flip! Fun fact: every 3-digit flip jump is a multiple of 99.`
              : `Fun fact: the jump (+${diff}) is always 99 × (${c} − ${a}) — the middle digit ${b} gives you a free disguise!`;

          return {
            score,
            insight,
            examples: ex,
          };
        },
      };
    },

    // 25. Harshad / Self-Divider Number
    function harshadNumber(rng) {
      const min = pick(rng, [100, 120, 200]);
      const max = min + 600;
      const ex = [
        { tier: "Textbook", val: String(Math.ceil(min / 100) * 100) },
        { tier: "Rare", val: min <= 150 ? "171 (÷9)" : "243 (÷9)" },
        { tier: "Outlier", val: min <= 150 ? "516 (÷12)" : "735 (÷15)" },
      ];
      return {
        id: `harshad-${min}-${max}`,
        category: "NUMBER SENSE",
        eyebrow: "SELF-DIVIDER",
        text: `Name a number between ${min} and ${max} that is divisible by the SUM of its own digits.`,
        constraint: `Known as a Harshad number. Example: 18 ÷ (1+8) = 18 ÷ 9 = 2.`,
        placeholder: `between ${min} and ${max}`,
        formatTip: "Enter one whole number",
        hint: `Skip boring multiples of 10 like 200 or 300! Every multiple of 9 with digit sum 9 (like 153, 243, 378) works — or try digit sum 12!`,
        blitzOk: true,
        fallbackExamples: ex,
        validate(raw) {
          const r = M.parseSingleInteger(raw);
          if (!r.ok) return r;
          if (r.value < min || r.value > max) {
            return { ok: false, error: `Must be between ${min} and ${max}.` };
          }
          const ds = M.digitSum(r.value);
          if (r.value % ds !== 0) {
            const digitsStr = M.digitsOf(r.value).join("+");
            return { ok: false, error: `Digits sum to ${ds} (${digitsStr}), and ${r.value} ÷ ${ds} isn't a whole number.` };
          }
          return {
            ok: true,
            normalized: `${r.value} (÷${ds}=${r.value / ds})`,
            collisionKey: String(r.value),
            parsed: { n: r.value, ds },
          };
        },
        score(v) {
          const { n, ds } = v.parsed;
          let score = 390;
          if (n % 100 === 0) score -= 240; // 200, 300, 400
          else if (n % 10 === 0) score -= 150;
          else score += 140;
          if (ds >= 10) score += 170;
          if (ds >= 12) score += 90;
          if (M.hasAllUniqueDigits(n)) score += 140;
          if (n % 9 === 0 && n % 10 !== 0) score += 60;
          score += microJitter(`har-${n}`, 24);
          score = M.clamp(Math.round(score), 115, 995);

          const insight =
            n % 100 === 0
              ? `Clean hundreds (${n}) work automatically — try ditching trailing zeros for huge rarity!`
              : ds >= 12
              ? `Whoa! ${n} divides cleanly by its big digit sum (${ds}) — serious Harshad mastery.`
              : `Nice self-divider! ${n} ÷ ${ds} = ${n / ds}, dodging the obvious multiples of 10.`;

          return { score, insight, examples: ex };
        },
      };
    },

    // 26. Three-Way Average
    function averageOfThree(rng) {
      const avg = pick(rng, [18, 20, 24, 25, 30, 36, 40, 50]);
      const targetSum = avg * 3;
      const ex = buildThreeAvgExamples(avg);
      return {
        id: `avg3-${avg}`,
        category: "MENTAL MATH",
        eyebrow: "TRIPLE AVERAGE",
        text: `Name 3 different positive whole numbers whose AVERAGE is exactly ${avg}.`,
        constraint: `That means all 3 must add up to ${targetSum}.`,
        placeholder: `e.g. a, b, c averaging ${avg}`,
        formatTip: "Enter 3 numbers separated by spaces or commas",
        hint: `Skip symmetric triples like ${avg - 1}, ${avg}, ${avg + 1}! Push one low and two higher (or vice versa) with primes.`,
        blitzOk: true,
        fallbackExamples: ex,
        validate(raw) {
          const r = M.parseNumberList(raw, 3);
          if (!r.ok) return r;
          const nums = r.values;
          if (nums.some((x) => x <= 0)) {
            return { ok: false, error: "All three numbers must be greater than 0." };
          }
          if (new Set(nums).size < 3) {
            return { ok: false, error: "All three numbers must be different!" };
          }
          const sum = nums.reduce((a, b) => a + b, 0);
          if (sum !== targetSum) {
            return {
              ok: false,
              error: `Their average is ${(sum / 3).toFixed(2).replace(/\.00$/, "")} (sum ${sum}, need ${targetSum}).`,
            };
          }
          const sorted = nums.slice().sort((a, b) => a - b);
          return {
            ok: true,
            normalized: `${sorted.join(", ")} (avg ${avg})`,
            collisionKey: sorted.join(","),
            parsed: sorted,
          };
        },
        score(v) {
          const [a, b, c] = v.parsed;
          let score = 420;
          if (b === avg) score -= 180; // lazy centered triple like (avg-d, avg, avg+d)
          if (b - a === c - b) score -= 140; // evenly spaced
          const tens = v.parsed.filter((x) => x % 10 === 0).length;
          score -= tens * 110;
          const fives = v.parsed.filter((x) => x % 5 === 0 && x % 10 !== 0).length;
          score -= fives * 55;
          const primes = v.parsed.filter((x) => M.isPrime(x)).length;
          score += primes * 105;
          if (a >= 3 && b !== avg && c - b !== b - a) score += 130;
          score += microJitter(`avg3-${a}-${b}-${c}`, 24);
          score = M.clamp(Math.round(score), 115, 995);

          const insight =
            b === avg
              ? `Centering one number right on ${avg} makes the math easy — and super common!`
              : b - a === c - b
              ? "Evenly spaced triples are a human favorite. Lopsided splits go much deeper!"
              : primes === 3
              ? `All THREE numbers are prime and average exactly ${avg}! Peak thinking.`
              : `Awesome off-center balance — no tidy symmetry and no round tens!`;

          return { score, insight, examples: ex };
        },
      };
    },

    // 27. Goldbach Split (Two Primes Summing to Even Target)
    function goldbachSplit(rng) {
      const even = pick(rng, [50, 60, 70, 80, 90, 100, 120, 150]);
      const ex = buildGoldbachExamples(even);
      return {
        id: `gold-${even}`,
        category: "PRIMES",
        eyebrow: "GOLDBACH SPLIT",
        text: `Split ${even} into TWO different prime numbers that add up to ${even}.`,
        constraint: `Both numbers must be prime (only divisible by 1 and themselves).`,
        placeholder: `e.g. p + q = ${even}`,
        formatTip: "Enter two primes separated by space, comma, or +",
        hint: `Remember 2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47… Skip tiny ones like 3 or 7 — go deeper into the middle!`,
        blitzOk: true,
        fallbackExamples: ex,
        validate(raw) {
          const r = M.parseNumberList(raw, 2);
          if (!r.ok) return r;
          const [a, b] = r.values;
          if (a === b) {
            return { ok: false, error: "Pick two DIFFERENT prime numbers!" };
          }
          if (!M.isPrime(a)) {
            return { ok: false, error: `${a} is not a prime number.` };
          }
          if (!M.isPrime(b)) {
            return { ok: false, error: `${b} is not a prime number.` };
          }
          if (a + b !== even) {
            return { ok: false, error: `${a} + ${b} = ${a + b}, not ${even}.` };
          }
          const lo = Math.min(a, b);
          const hi = Math.max(a, b);
          return {
            ok: true,
            normalized: `${lo} + ${hi}`,
            collisionKey: `${lo}+${hi}`,
            parsed: [lo, hi],
          };
        },
        score(v) {
          const [lo, hi] = v.parsed;
          let score = 460;
          if (lo <= 7) score -= 180; // people try 3, 5, 7 first
          else if (lo <= 13) score -= 30;
          else if (lo >= 17 && lo <= even / 2 - 4) score += 230;
          if (hi - lo <= 14) score += 160; // tight middle pair!
          if (M.hasAllUniqueDigits(lo) && M.hasAllUniqueDigits(hi)) score += 90;
          score += microJitter(`gold-${even}-${lo}`, 26);
          score = M.clamp(Math.round(score), 160, 995);

          const insight =
            lo <= 7
              ? `Starting with ${lo} + ${hi} is the first check most players try! Hunting closer to ${even / 2} finds way rarer splits.`
              : hi - lo <= 14
              ? `Tight twin-ish Goldbach pair (${lo} + ${hi}) right near the center of ${even}!`
              : `Brilliant prime pairing! Goldbach's 1742 conjecture says every even number > 2 splits like this — still unproven today!`;

          return { score, insight, examples: ex };
        },
      };
    },
  ];

  /* ── Example Helpers ── */
  function buildTargetExamples(target, bannedStr) {
    const sets = {
      24: [
        { tier: "Textbook", val: "3×8" },
        { tier: "Rare", val: "36-12" },
        { tier: "Outlier", val: "(7×3)+3" },
      ],
      36: [
        { tier: "Textbook", val: "6×6" },
        { tier: "Rare", val: "(7×6)-6" },
        { tier: "Outlier", val: "3×(19-7)" },
      ],
      48: [
        { tier: "Textbook", val: "6×8" },
        { tier: "Rare", val: "9×6-6" },
        { tier: "Outlier", val: "3×(23-7)" },
      ],
      60: [
        { tier: "Textbook", val: "6×10" },
        { tier: "Rare", val: "7×9-3" },
        { tier: "Outlier", val: "(17×3)+9" },
      ],
      100: [
        { tier: "Textbook", val: "25×4" },
        { tier: "Rare", val: "9×9+19" },
        { tier: "Outlier", val: "(13×7)+9" },
      ],
    };
    const arr = sets[target];
    if (!arr) return null;
    return arr.filter((item) => !item.val.includes(bannedStr)).length === arr.length ? arr : null;
  }

  function pickDigitSumExamples(targetSum, min, max) {
    const list = [];
    for (let n = min; n <= max; n++) {
      if (M.digitSum(n) === targetSum) list.push(n);
    }
    const two = list.find((n) => n < 100 && n % 10 !== 0) || list[0];
    const three = list.find((n) => n > 120 && M.hasAllUniqueDigits(n)) || list[Math.floor(list.length / 2)];
    const prime = list.slice().reverse().find((n) => M.isPrime(n) && M.hasAllUniqueDigits(n)) || list[list.length - 1];
    return [
      { tier: "Textbook", val: String(two) },
      { tier: "Rare", val: String(three) },
      { tier: "Outlier", val: String(prime) },
    ];
  }

  function buildThreeSumExamples(target, noTens) {
    const ok = (a, b, c) =>
      a > 0 && b > 0 && c > 0 && new Set([a, b, c]).size === 3 && (!noTens || (a % 10 !== 0 && b % 10 !== 0 && c % 10 !== 0));
    const t1 = noTens ? [1, 2, target - 3] : [1, 2, target - 3];
    const rare = [Math.floor(target * 0.22), Math.floor(target * 0.31), target - Math.floor(target * 0.22) - Math.floor(target * 0.31)];
    if (!ok(...rare)) {
      rare[0] += 1;
      rare[1] += 2;
      rare[2] -= 3;
    }
    const out = [7, 13, target - 20];
    if (!ok(...out)) {
      out[0] = 3;
      out[1] = 11;
      out[2] = target - 14;
    }
    return [
      { tier: "Textbook", val: t1.join("+") },
      { tier: "Rare", val: rare.join("+") },
      { tier: "Outlier", val: out.join("+") },
    ];
  }

  function buildDigitProductExamples(prod) {
    const table = {
      12: ["26", "223", "1314"],
      16: ["44", "224", "128"],
      18: ["36", "233", "912"],
      24: ["38", "234", "146"],
      32: ["48", "244", "184"],
      36: ["49", "236", "343"],
    };
    const [a, b, c] = table[prod] || ["38", "234", "146"];
    return [
      { tier: "Textbook", val: a },
      { tier: "Rare", val: b },
      { tier: "Outlier", val: c },
    ];
  }

  function buildSameDigitExamples(d, target) {
    const s = String(d);
    const rep = Array(Math.round(target / d)).fill(s).join("+");
    if (d === 4 && target === 20) {
      return [
        { tier: "Textbook", val: "4+4+4+4+4" },
        { tier: "Rare", val: "4×4+4" },
        { tier: "Outlier", val: "4×(4+4÷4)" },
      ];
    }
    if (d === 4 && target === 12) {
      return [
        { tier: "Textbook", val: "4+4+4" },
        { tier: "Rare", val: "(4×4)-4" },
        { tier: "Outlier", val: "(44+4)÷4" },
      ];
    }
    return [
      { tier: "Textbook", val: Number.isInteger(target / d) && target / d <= 6 ? rep : `${s}×${s}…` },
      { tier: "Rare", val: `Mix × and − using ${s}s` },
      { tier: "Outlier", val: `Try ${s}${s} or ${s}÷${s}=1` },
    ];
  }

  function buildOddExpressionExamples(target) {
    const table = {
      24: ["3×7+3", "5×5-1", "(9×3)-3"],
      30: ["3×9+3", "5×7-5", "3^3+3"],
      36: ["3×11+3", "7×5+1", "(7×7)-13"],
      40: ["5×7+5", "3×13+1", "(7×7)-9"],
      48: ["5×9+3", "7×7-1", "(11×5)-7"],
      50: ["7×7+1", "5×9+5", "(13×3)+11"],
      60: ["7×9-3", "5×11+5", "(13×5)-5"],
      64: ["7×9+1", "5×13-1", "(11×7)-13"],
      72: ["7×9+9", "5×15-3", "(11×7)-5"],
      100: ["9×11+1", "7×13+9", "(17×5)+15"],
    };
    const [a, b, c] = table[target] || [`${target - 1}+1`, `(3×${Math.round(target / 3)})`, "Mix 3+ odd numbers"];
    return [
      { tier: "Textbook", val: a },
      { tier: "Rare", val: b },
      { tier: "Outlier", val: c },
    ];
  }

  function buildPowerExpressionExamples(target) {
    const table = {
      25: ["5^2", "3^3-2", "2^4+3^2"],
      32: ["2^5", "5^2+7", "3^3+5"],
      36: ["6^2", "3^3+3^2", "2^5+2^2"],
      45: ["7^2-4", "3^2×5", "2^6-19"],
      50: ["7^2+1", "5^2×2", "2^5+3^2×2"],
      64: ["8^2", "2^6", "(3^2-1)^2"],
      72: ["8^2+8", "9^2-9", "2^3×3^2"],
      81: ["9^2", "3^4", "5^2×3+6"],
      90: ["9^2+9", "3^2×10", "7^2+41"],
      100: ["10^2", "8^2+6^2", "2^6+6^2"],
      128: ["2^7", "11^2+7", "5^3+3"],
    };
    const [a, b, c] = table[target] || ["Use a^2", "Try a^2+b", "Combine two powers"];
    return [
      { tier: "Textbook", val: a },
      { tier: "Rare", val: b },
      { tier: "Outlier", val: c },
    ];
  }

  function buildMidpointExamples(mid) {
    const primePairs = [];
    for (let a = 3; a < mid; a += 2) {
      const b = mid * 2 - a;
      if (M.isPrime(a) && M.isPrime(b)) primePairs.push([a, b]);
    }
    const p = primePairs[Math.floor(primePairs.length * 0.65)] || primePairs[0] || [mid - 11, mid + 11];
    return [
      { tier: "Textbook", val: `${mid - 1}, ${mid + 1}` },
      { tier: "Rare", val: `${mid - 13}, ${mid + 13}` },
      { tier: "Outlier", val: `${p[0]}, ${p[1]}` },
    ];
  }

  function buildClockExamples(shift, lo, hi) {
    const valid = [];
    for (let h = lo; h <= hi; h++) {
      if (h % 12 === shift % 12) valid.push(h);
    }
    const primeHigh = valid.slice().reverse().find((h) => M.isPrime(h)) || valid[valid.length - 1];
    return [
      { tier: "Textbook", val: String(valid[0]) },
      { tier: "Rare", val: String(valid[Math.floor(valid.length * 0.55)]) },
      { tier: "Outlier", val: String(primeHigh) },
    ];
  }

  function buildCoprimeExamples(base, lo, hi) {
    const primes = [];
    const composites = [];
    for (let n = lo; n <= hi; n++) {
      if (M.gcd(n, base) === 1) {
        if (M.isPrime(n)) primes.push(n);
        else composites.push(n);
      }
    }
    return [
      { tier: "Textbook", val: String(primes[0] || 23) },
      { tier: "Rare", val: String(primes[Math.floor(primes.length * 0.7)] || 97) },
      { tier: "Outlier", val: String(composites[Math.floor(composites.length * 0.4)] || composites[0] || 49) },
    ];
  }

  function buildThreeAvgExamples(avg) {
    const sum = avg * 3;
    let best = [3, 11, sum - 14];
    for (let a = 3; a < avg; a += 2) {
      if (!M.isPrime(a)) continue;
      for (let b = a + 4; b < avg + 10; b += 2) {
        if (b === avg || !M.isPrime(b)) continue;
        const c = sum - a - b;
        if (c > b && b - a !== c - b && M.isPrime(c)) {
          best = [a, b, c];
          break;
        }
      }
      if (best.every((x) => M.isPrime(x))) break;
    }
    const d = Math.max(4, Math.floor(avg * 0.35));
    return [
      { tier: "Textbook", val: `${avg - 1}, ${avg}, ${avg + 1}` },
      { tier: "Rare", val: `${avg - d}, ${avg - 1}, ${avg + d + 1}` },
      { tier: "Outlier", val: best.join(", ") },
    ];
  }

  function buildGoldbachExamples(even) {
    const pairs = [];
    for (let p = 3; p < even / 2; p += 2) {
      const q = even - p;
      if (M.isPrime(p) && M.isPrime(q)) pairs.push([p, q]);
    }
    const first = pairs[0];
    const mid = pairs[Math.floor(pairs.length * 0.5)];
    const last = pairs[pairs.length - 1];
    return [
      { tier: "Textbook", val: `${first[0]} + ${first[1]}` },
      { tier: "Rare", val: `${mid[0]} + ${mid[1]}` },
      { tier: "Outlier", val: `${last[0]} + ${last[1]}` },
    ];
  }

  /* Map each template index to its category (cached lazily) */
  const TEMPLATE_META = TEMPLATES.map((fn) => {
    const sample = fn(M.mulberry32(9001));
    return { fn, category: sample.category };
  });
  const ALL_CATEGORIES = Array.from(new Set(TEMPLATE_META.map((m) => m.category))).sort();

  function generateRun(seed, count = 7, categories = null) {
    const rng = M.mulberry32(seed);
    const desired = M.clamp(Math.round(Number(count) || 7), 1, 30);
    let pool = TEMPLATE_META;
    if (Array.isArray(categories) && categories.length > 0) {
      const allowed = new Set(categories);
      const filtered = TEMPLATE_META.filter((m) => allowed.has(m.category));
      if (filtered.length > 0) pool = filtered;
    }

    const result = [];
    let lastFn = null;
    while (result.length < desired) {
      let batch = shuffle(rng, pool);
      // Avoid repeating the exact same template back-to-back across loops
      if (batch.length > 1 && lastFn && batch[0].fn === lastFn) {
        [batch[0], batch[1]] = [batch[1], batch[0]];
      }
      for (const item of batch) {
        if (result.length >= desired) break;
        result.push(item.fn(rng));
        lastFn = item.fn;
      }
    }
    return result;
  }

  function generateBlitzPrompt(seed) {
    const rng = M.mulberry32(seed);
    const blitzTemplates = TEMPLATES.filter((fn) => {
      const sample = fn(M.mulberry32(seed + 17));
      return sample.blitzOk;
    });
    const fn = pick(rng, blitzTemplates);
    return fn(rng);
  }

  global.PromptBank = {
    ALL_CATEGORIES,
    generateRun,
    generateBlitzPrompt,
  };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = global.PromptBank;
  }
})(typeof window !== "undefined" ? window : globalThis);
