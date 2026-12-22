/* Safe math parser + number-sense helpers (no eval / Function) */
(function (global) {
  "use strict";

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hashString(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function clamp(n, min, max) {
    return Math.max(min, Math.min(max, n));
  }

  function gcd(a, b) {
    a = Math.abs(Math.round(a));
    b = Math.abs(Math.round(b));
    while (b !== 0) {
      const t = b;
      b = a % b;
      a = t;
    }
    return a || 1;
  }

  function isPrime(n) {
    if (!Number.isInteger(n) || n < 2) return false;
    if (n === 2) return true;
    if (n % 2 === 0) return false;
    const lim = Math.floor(Math.sqrt(n));
    for (let i = 3; i <= lim; i += 2) {
      if (n % i === 0) return false;
    }
    return true;
  }

  function isPerfectSquare(n) {
    if (!Number.isInteger(n) || n < 0) return false;
    const r = Math.round(Math.sqrt(n));
    return r * r === n;
  }

  function isPerfectCube(n) {
    if (!Number.isInteger(n)) return false;
    const r = Math.round(Math.cbrt(n));
    return r * r * r === n;
  }

  function digitsOf(n) {
    return String(Math.abs(Math.trunc(n)))
      .split("")
      .map(Number);
  }

  function digitSum(n) {
    return digitsOf(n).reduce((a, b) => a + b, 0);
  }

  function digitProduct(n) {
    return digitsOf(n).reduce((a, b) => a * b, 1);
  }

  function isPalindrome(n) {
    const s = String(Math.abs(Math.trunc(n)));
    return s === s.split("").reverse().join("");
  }

  function isStrictlyIncreasingDigits(n) {
    const d = digitsOf(n);
    for (let i = 1; i < d.length; i++) {
      if (d[i] <= d[i - 1]) return false;
    }
    return d.length >= 2;
  }

  function isStrictlyDecreasingDigits(n) {
    const d = digitsOf(n);
    for (let i = 1; i < d.length; i++) {
      if (d[i] >= d[i - 1]) return false;
    }
    return d.length >= 2;
  }

  function hasAllUniqueDigits(n) {
    const d = digitsOf(n);
    return new Set(d).size === d.length;
  }

  function normalizeMathText(raw) {
    return String(raw || "")
      .trim()
      .replace(/[×·•]/g, "*")
      .replace(/[÷]/g, "/")
      .replace(/[−–—]/g, "-")
      .replace(/\s+/g, "")
      .replace(/(\d|\))x(?=\d|\()/gi, "$1*");
  }

  function tokenize(expr) {
    const tokens = [];
    let i = 0;
    while (i < expr.length) {
      const ch = expr[i];
      if (/\s/.test(ch)) {
        i++;
        continue;
      }
      if (/\d|\./.test(ch)) {
        let num = "";
        let dots = 0;
        while (i < expr.length && /[\d.]/.test(expr[i])) {
          if (expr[i] === ".") dots++;
          if (dots > 1) return { error: "Invalid decimal number." };
          num += expr[i++];
        }
        if (num === ".") return { error: "Invalid number." };
        tokens.push({ type: "num", value: parseFloat(num), raw: num });
        continue;
      }
      if ("+-*/^()".includes(ch)) {
        tokens.push({ type: "op", value: ch });
        i++;
        continue;
      }
      return { error: `Unexpected symbol "${ch}".` };
    }
    return { tokens };
  }

  function evaluateExpression(rawInput) {
    const cleaned = normalizeMathText(rawInput).replace(/=.*/, "");
    if (!cleaned) return { ok: false, error: "Type a math expression first." };
    if (cleaned.length > 60) return { ok: false, error: "Expression is too long." };

    const tok = tokenize(cleaned);
    if (tok.error) return { ok: false, error: tok.error };
    const tokens = tok.tokens;
    if (!tokens.length) return { ok: false, error: "Type a math expression first." };

    const numbers = [];
    const operators = [];
    let hasParens = false;
    let pos = 0;

    function peek() {
      return tokens[pos];
    }
    function consume() {
      return tokens[pos++];
    }

    function parseExpr() {
      let left = parseTerm();
      while (peek() && peek().type === "op" && (peek().value === "+" || peek().value === "-")) {
        const op = consume().value;
        operators.push(op);
        const right = parseTerm();
        left = op === "+" ? left + right : left - right;
      }
      return left;
    }

    function parseTerm() {
      let left = parsePower();
      while (peek() && peek().type === "op" && (peek().value === "*" || peek().value === "/")) {
        const op = consume().value;
        operators.push(op);
        const right = parsePower();
        if (op === "/") {
          if (Math.abs(right) < 1e-12) throw new Error("Cannot divide by zero.");
          left = left / right;
        } else {
          left = left * right;
        }
      }
      return left;
    }

    function parsePower() {
      let base = parseUnary();
      if (peek() && peek().type === "op" && peek().value === "^") {
        const op = consume().value;
        operators.push(op);
        const exp = parsePower();
        if (Math.abs(exp) > 12) throw new Error("Exponent too large.");
        base = Math.pow(base, exp);
      }
      return base;
    }

    function parseUnary() {
      if (peek() && peek().type === "op" && (peek().value === "+" || peek().value === "-")) {
        const op = consume().value;
        const val = parseUnary();
        return op === "-" ? -val : val;
      }
      return parsePrimary();
    }

    function parsePrimary() {
      const t = peek();
      if (!t) throw new Error("Incomplete expression.");
      if (t.type === "num") {
        consume();
        numbers.push(t.value);
        return t.value;
      }
      if (t.type === "op" && t.value === "(") {
        hasParens = true;
        consume();
        const val = parseExpr();
        const close = peek();
        if (!close || close.type !== "op" || close.value !== ")") {
          throw new Error("Missing closing parenthesis.");
        }
        consume();
        return val;
      }
      throw new Error(`Unexpected "${t.value}".`);
    }

    try {
      const value = parseExpr();
      if (pos < tokens.length) {
        return { ok: false, error: "Check your operators (for example: 6*7)." };
      }
      if (!Number.isFinite(value)) {
        return { ok: false, error: "Expression doesn't produce a finite number." };
      }
      const digitsUsed = new Set(cleaned.replace(/\D/g, "").split(""));
      return {
        ok: true,
        value,
        numbers,
        operators,
        digitsUsed,
        hasParens,
        normalized: cleaned.replace(/\*/g, "×").replace(/\//g, "÷"),
        collisionKey: cleaned.replace(/\s+/g, ""),
      };
    } catch (err) {
      return { ok: false, error: err.message || "Invalid expression." };
    }
  }

  function parseSingleInteger(raw) {
    const cleaned = String(raw || "").trim().replace(/,/g, "");
    if (!/^-?\d+$/.test(cleaned)) {
      return { ok: false, error: "Enter a single whole number (e.g. 42)." };
    }
    const value = parseInt(cleaned, 10);
    if (!Number.isSafeInteger(value)) {
      return { ok: false, error: "That number is too large." };
    }
    return { ok: true, value, normalized: String(value) };
  }

  function parseNumberList(raw, expectedCount) {
    const cleaned = String(raw || "")
      .trim()
      .replace(/[×·•*+÷/xX,;&]|and/gi, " ")
      .replace(/\s+/g, " ");
    if (!cleaned) {
      return { ok: false, error: `Enter ${expectedCount} numbers separated by spaces or commas.` };
    }
    const parts = cleaned.split(" ").filter(Boolean);
    const nums = [];
    for (const p of parts) {
      if (!/^-?\d+$/.test(p)) {
        return { ok: false, error: `“${p}” isn't a whole number.` };
      }
      nums.push(parseInt(p, 10));
    }
    if (expectedCount && nums.length !== expectedCount) {
      return {
        ok: false,
        error: `Please enter exactly ${expectedCount} numbers (you gave ${nums.length}).`,
      };
    }
    return { ok: true, values: nums };
  }

  function parseFraction(raw) {
    const cleaned = String(raw || "").trim().replace(/÷/g, "/").replace(/\s+/g, "");
    const m = cleaned.match(/^(-?\d+)\/(-?\d+)$/);
    if (!m) {
      return { ok: false, error: "Enter a fraction like 7/14." };
    }
    const num = parseInt(m[1], 10);
    const den = parseInt(m[2], 10);
    if (den === 0) {
      return { ok: false, error: "Denominator cannot be zero." };
    }
    return { ok: true, num, den, normalized: `${num}/${den}` };
  }

  function tierForScore(score) {
    if (score >= 931) {
      return { id: "outlier", label: "OUTLIER", emoji: "🟣", color: "#e11d48", bg: "#fff1f2" };
    }
    if (score >= 821) {
      return { id: "lateral", label: "LATERAL", emoji: "🟠", color: "#d97706", bg: "#fffbeb" };
    }
    if (score >= 651) {
      return { id: "rare", label: "RARE", emoji: "🟪", color: "#7c3aed", bg: "#f5f3ff" };
    }
    if (score >= 451) {
      return { id: "uncommon", label: "UNCOMMON", emoji: "🟦", color: "#2563eb", bg: "#eff6ff" };
    }
    if (score >= 251) {
      return { id: "clever", label: "CLEVER", emoji: "🟩", color: "#0d9488", bg: "#f0fdfa" };
    }
    return { id: "textbook", label: "TEXTBOOK", emoji: "⬜", color: "#64748b", bg: "#f1f5f9" };
  }

  function zoneForDepth(depth, maxDepth) {
    const pct = maxDepth > 0 ? depth / maxDepth : 0;
    if (pct >= 0.85) return "OUTLIER CORE";
    if (pct >= 0.65) return "LATERAL ABYSS";
    if (pct >= 0.45) return "LOGIC TRENCH";
    if (pct >= 0.22) return "PATTERN REEF";
    return "WARM-UP SURFACE";
  }

  global.MathUtils = {
    mulberry32,
    hashString,
    clamp,
    gcd,
    isPrime,
    isPerfectSquare,
    isPerfectCube,
    digitsOf,
    digitSum,
    digitProduct,
    isPalindrome,
    isStrictlyIncreasingDigits,
    isStrictlyDecreasingDigits,
    hasAllUniqueDigits,
    evaluateExpression,
    parseSingleInteger,
    parseNumberList,
    parseFraction,
    tierForScore,
    zoneForDepth,
  };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = global.MathUtils;
  }
})(typeof window !== "undefined" ? window : globalThis);
