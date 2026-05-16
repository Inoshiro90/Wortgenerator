/**
 * FullLiangInterpreter.js
 *
 * Correct implementation of the Knuth–Liang hyphenation algorithm.
 *
 * ── Algorithm summary ──────────────────────────────────────────────────────
 *
 *  Given a word W and a set of patterns P:
 *
 *  1.  Pad the word:  padded = '.' + W.toLowerCase() + '.'
 *
 *  2.  Initialise a weight array:  pts[0..len(padded)] = 0
 *
 *  3.  For every pattern p ∈ P:
 *        Find every occurrence of p.needle in padded.
 *        At each match starting at index idx:
 *          offset = idx - (1 if p.wb.start else 0)
 *          For k = 0..len(p.values)-1:
 *            pts[offset + k] = max(pts[offset + k], p.values[k])
 *
 *  4.  Syllable boundaries are at positions i (1-indexed into W) where
 *        pts[i + 1] is ODD   ← CRITICAL: odd/even semantics
 *      and the position satisfies the hyphenmin guard:
 *        i >= hyphenMinLeft   AND   i <= len(W) - hyphenMinRight
 *
 *  5.  Split W at those positions.  If no split, return [W].
 *
 * ── Odd/Even semantics ─────────────────────────────────────────────────────
 *
 *  Odd  weight (1, 3, 5, 7, 9) → hyphenation ALLOWED  at this position
 *  Even weight (2, 4, 6, 8)    → hyphenation INHIBITED at this position
 *
 *  The higher weight always wins (max accumulation), so an even inhibitor
 *  can override an odd permitter when the pattern designer intended it.
 *
 * ── Performance ────────────────────────────────────────────────────────────
 *
 *  Naïve: for each word, iterate all 36 K patterns → O(words × patterns).
 *
 *  Optimisation: build an index Map<firstChar, LiangPattern[]>.
 *  At each position i in padded, only try patterns whose needle starts
 *  with padded[i].  This reduces the inner loop to ~100–400 patterns
 *  per position instead of 36 K, giving a ~20–30× speedup.
 *
 *  hyphenMinLeft  = 2   (from de-1996.tex header comment)
 *  hyphenMinRight = 2
 */

'use strict';

/* ─────────────────────────────────────────────────────────────────────────────
   FullLiangInterpreter
   ───────────────────────────────────────────────────────────────────────────── */

class FullLiangInterpreter {
  /**
   * @param {import('./LiangPatternLoader').LiangPattern[]} patterns
   * @param {{ left?: number, right?: number }} [hyphenMin]
   */
  constructor(patterns, hyphenMin = {}) {
    this._hyphenMinLeft  = hyphenMin.left  ?? 2;
    this._hyphenMinRight = hyphenMin.right ?? 2;

    // Build the first-character index for fast lookup.
    this._index = this._buildIndex(patterns);
    this._totalPatterns = patterns.length;
  }

  /* ── Public API ──────────────────────────────────────────────────────────── */

  /**
   * Applies Liang patterns to a single word and returns its syllables.
   *
   * @param {string} word   - Raw word (any case; will be lowercased internally)
   * @returns {string[]}    - Array of syllable strings; [word] if no split found
   */
  applyToWord(word) {
    if (!word || word.length === 0) return [word];

    const lw     = word.toLowerCase();
    const padded = '.' + lw + '.';
    const plen   = padded.length;

    // pts[k] = accumulated weight at inter-character position k in `padded`.
    // Position k sits BETWEEN padded[k-1] and padded[k].
    // We allocate plen+1 slots (positions 0 … plen).
    const pts = new Uint8Array(plen + 1);

    // ── Step 3: overlay pattern weights ─────────────────────────────────────
    for (let i = 0; i < plen; i++) {
      const ch       = padded[i];
      const patterns = this._index.get(ch);
      if (!patterns) continue;

      for (const pat of patterns) {
        const needle = pat.needle;
        const nlen   = needle.length;

        // Quick length check before indexOf.
        if (i + nlen > plen) continue;

        // Check if needle matches at position i.
        // Using manual comparison is faster than indexOf for small needles.
        if (!this._matchAt(padded, i, needle, nlen)) continue;

        // The values[] array is indexed over inter-LETTER gaps, not over
        // the needle characters.  When a pattern has wb.start=true, its
        // needle begins with '.' (matching padded[i]='.'), so the first
        // letter starts at padded[i+1].  We must therefore offset the
        // weight placement by +1 for word-start patterns.
        //
        // For all other patterns the needle begins with a letter, so
        // the first letter is at padded[i] and no extra offset is needed.
        //
        // Rule:  loff = i + (wb.start ? 1 : 0)
        //        pts[loff + j]  ←  max(pts[loff + j], values[j])
        //
        // This mirrors the reference Python implementation:
        //   ls = idx + (1 if wb['start'] else 0)
        //   for k, v in enumerate(values): pts[ls + k] = max(pts[ls+k], v)

        const loff = i + (pat.wb.start ? 1 : 0);
        const vals = pat.values;
        const vlen = vals.length;

        for (let j = 0; j < vlen; j++) {
          const v = vals[j];
          if (v === 0) continue;          // skip zero weights (majority)
          const p = loff + j;
          if (p <= plen && v > pts[p]) {
            pts[p] = v;
          }
        }
      }
    }

    // ── Step 4 & 5: split at odd-weight positions ────────────────────────────
    // Positions in pts[] correspond to positions in padded[].
    // We want to split within the original word (indices 0..wlen-1).
    // padded[1..wlen] = lw[0..wlen-1]
    // A split before lw[i] means pts[i+1] is odd,
    //   subject to:  i >= hyphenMinLeft  AND  i <= wlen - hyphenMinRight

    const wlen = lw.length;
    const syllables = [];
    let   cur       = '';

    for (let i = 0; i < wlen; i++) {
      // Can we split BEFORE lw[i]?
      if (
        i >= this._hyphenMinLeft &&
        i <= wlen - this._hyphenMinRight &&
        cur.length > 0 &&
        (pts[i + 1] & 1) === 1    // odd weight → split allowed
      ) {
        syllables.push(cur);
        cur = '';
      }
      cur += lw[i];
    }
    if (cur.length > 0) syllables.push(cur);

    return syllables.length >= 2 ? syllables : [lw];
  }

  /**
   * Returns the number of loaded patterns.
   * @returns {number}
   */
  get patternCount() {
    return this._totalPatterns;
  }

  /* ── Private ─────────────────────────────────────────────────────────────── */

  /**
   * Builds a Map from first needle character → patterns starting with that char.
   *
   * This groups:
   *  - Patterns with wb.start = true  under the key '.'
   *  - All other patterns             under the key of their first letter
   *
   * @param {import('./LiangPatternLoader').LiangPattern[]} patterns
   * @returns {Map<string, import('./LiangPatternLoader').LiangPattern[]>}
   */
  _buildIndex(patterns) {
    const idx = new Map();

    for (const pat of patterns) {
      if (!pat.needle || pat.needle.length === 0) continue;
      const key = pat.needle[0];   // '.' for word-start patterns, else first letter
      if (!idx.has(key)) idx.set(key, []);
      idx.get(key).push(pat);
    }

    return idx;
  }

  /**
   * Checks whether `needle` matches `str` starting at position `pos`.
   * Manual character-by-character comparison avoids String.prototype.indexOf
   * overhead for short patterns and allows early-exit on mismatch.
   *
   * @param {string} str
   * @param {number} pos
   * @param {string} needle
   * @param {number} nlen   - needle.length (pre-computed for speed)
   * @returns {boolean}
   */
  _matchAt(str, pos, needle, nlen) {
    // Bounds check.
    if (pos + nlen > str.length) return false;

    for (let k = 0; k < nlen; k++) {
      if (str.charCodeAt(pos + k) !== needle.charCodeAt(k)) return false;
    }
    return true;
  }
}

/* ─────────────────────────────────────────────────────────────────────────────
   Exports
   ───────────────────────────────────────────────────────────────────────────── */

module.exports = { FullLiangInterpreter };
