/**
 * js/core/liang-interpreter.js
 *
 * Browser-compatible ESM port of:
 *   tools/lib/LiangPatternLoader.js  +  tools/lib/FullLiangInterpreter.js
 *
 * Key differences from the Node.js version:
 *  - No `fs` / `path` — input is always a pre-read text string
 *  - ES module (export) instead of CommonJS (module.exports)
 *  - Identical algorithm including the critical wb.start offset fix
 *
 * Algorithm: correct Knuth–Liang with odd/even semantics.
 *   Odd  weight (1,3,5,7,9) → hyphenation ALLOWED
 *   Even weight (2,4,6,8)   → hyphenation INHIBITED
 *   Higher weight wins (max accumulation).
 */

/* ─────────────────────────────────────────────────────────────────────────────
   Pattern parsing
   ───────────────────────────────────────────────────────────────────────────── */

/**
 * Returns true when a whitespace-split token looks like a Liang pattern.
 * @param {string} t
 * @returns {boolean}
 */
function isLiangToken(t) {
  if (t.includes('\\') || t.includes('{') || t.includes('}') || t.includes('%')) return false;
  let hasDigit = false, hasAlpha = false;
  for (let i = 0; i < t.length; i++) {
    const cp = t.charCodeAt(i);
    if (cp >= 0x30 && cp <= 0x39) { hasDigit = true; continue; }
    if ((cp >= 0x41 && cp <= 0x5a) || (cp >= 0x61 && cp <= 0x7a) || cp > 127) { hasAlpha = true; continue; }
    if (t[i] === '.') continue;
    return false;  // unexpected character
  }
  return hasDigit && hasAlpha;
}

/**
 * Parses one Liang pattern token into a structured object.
 *
 * @param {string} token  e.g. '.ab3a' or '4m5no'
 * @returns {{ letters: string, values: number[], wb: {start:boolean,end:boolean}, needle: string }}
 */
function parsePattern(token) {
  const wb = { start: token.startsWith('.'), end: token.endsWith('.') };
  let inner = token;
  if (wb.start) inner = inner.slice(1);
  if (wb.end)   inner = inner.slice(0, -1);

  const letters = [];
  const values  = [0];  // values[k] = weight BEFORE letters[k]

  for (let i = 0; i < inner.length; i++) {
    const cp = inner.charCodeAt(i);
    if (cp >= 0x30 && cp <= 0x39) {
      values[values.length - 1] = cp - 0x30;  // ASCII digit only
    } else if ((cp >= 0x41 && cp <= 0x5a) || (cp >= 0x61 && cp <= 0x7a) || cp > 127) {
      letters.push(inner[i].toLowerCase());
      values.push(0);
    }
  }

  const needle = (wb.start ? '.' : '') + letters.join('') + (wb.end ? '.' : '');
  return { letters: letters.join(''), values, wb, needle };
}

/**
 * Parses the text content of a .tex hyphenation file and returns all patterns.
 *
 * @param {string} text  - Raw .tex file content (already decoded from latin1/utf8)
 * @returns {Array<{letters:string, values:number[], wb:{start:boolean,end:boolean}, needle:string}>}
 */
export function parseLiangPatterns(text) {
  // Extract \patterns{…} block if present; otherwise process entire text.
  const blockMatch = text.match(/\\patterns\s*\{([^}]*)\}/s);
  const block = blockMatch ? blockMatch[1] : text;

  const patterns = [];
  for (const token of block.split(/[\s\r\n]+/)) {
    const t = token.trim();
    if (t && isLiangToken(t)) {
      const p = parsePattern(t);
      if (p.letters.length > 0) patterns.push(p);
    }
  }
  return patterns;
}

/* ─────────────────────────────────────────────────────────────────────────────
   FullLiangInterpreter
   ───────────────────────────────────────────────────────────────────────────── */

export class FullLiangInterpreter {
  /**
   * @param {ReturnType<parseLiangPatterns>} patterns
   * @param {{ left?: number, right?: number }} [hyphenMin]
   */
  constructor(patterns, hyphenMin = {}) {
    this._left  = hyphenMin.left  ?? 2;
    this._right = hyphenMin.right ?? 2;
    this._index = this._buildIndex(patterns);
    this._count = patterns.length;
  }

  get patternCount() { return this._count; }

  /**
   * Applies patterns to a word and returns its syllables.
   * @param {string} word
   * @returns {string[]}
   */
  applyToWord(word) {
    if (!word) return [word];
    const lw     = word.toLowerCase();
    const padded = '.' + lw + '.';
    const plen   = padded.length;
    const pts    = new Uint8Array(plen + 1);

    for (let i = 0; i < plen; i++) {
      const pats = this._index.get(padded[i]);
      if (!pats) continue;

      for (const pat of pats) {
        const needle = pat.needle;
        const nlen   = needle.length;
        if (i + nlen > plen) continue;

        // Manual match (faster than indexOf for short needles)
        let match = true;
        for (let k = 0; k < nlen; k++) {
          if (padded.charCodeAt(i + k) !== needle.charCodeAt(k)) { match = false; break; }
        }
        if (!match) continue;

        // CRITICAL: for wb.start patterns the needle starts with '.',
        // so the first LETTER is at padded[i+1].  Offset by 1.
        const loff = i + (pat.wb.start ? 1 : 0);
        const vals = pat.values;
        for (let j = 0; j < vals.length; j++) {
          const v = vals[j];
          if (v === 0) continue;
          const p = loff + j;
          if (p < pts.length && v > pts[p]) pts[p] = v;
        }
      }
    }

    // Split at ODD weight positions, respecting hyphenmin
    const wlen = lw.length;
    const syls  = [];
    let   cur   = '';
    for (let i = 0; i < wlen; i++) {
      if (i >= this._left && i <= wlen - this._right && cur && (pts[i + 1] & 1) === 1) {
        syls.push(cur); cur = '';
      }
      cur += lw[i];
    }
    if (cur) syls.push(cur);
    return syls.length >= 2 ? syls : [lw];
  }

  _buildIndex(patterns) {
    const idx = new Map();
    for (const pat of patterns) {
      if (!pat.needle) continue;
      const key = pat.needle[0];
      if (!idx.has(key)) idx.set(key, []);
      idx.get(key).push(pat);
    }
    return idx;
  }
}
