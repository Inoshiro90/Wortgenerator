/**
 * parser.js — LaTeX Hyphenation Parser
 *
 * Supports two input formats:
 *
 * 1. Explicit LaTeX hyphenation (\-)
 *    Example:  "ver\-ar\-bei\-tung"  →  ["ver","ar","bei","tung"]
 *
 * 2. Frank-Liang Hyphenation Patterns
 *    Example:  ".ab3a"  →  ["ab","a"]  (split at digit positions)
 *
 * Use parseInput() for auto-detection of mixed inputs.
 *
 * ── LIANG SIMPLIFICATION (documented) ─────────────────────────
 * The full Knuth-Liang algorithm applies pattern tables to each
 * individual word and derives break points via layered weight
 * summation. We do NOT have a word corpus to apply patterns to.
 *
 * Simplified approach used here:
 *  1. Parse patterns into letter-sequences + digit-positions
 *  2. Any digit (regardless of odd/even) marks a potential split
 *  3. Split the letter-string at those positions → syllable segments
 *  4. Collect all unique segments of length ≥ 2 as syllable candidates
 *
 * What this loses:   weight semantics (odd=break, even=suppress)
 * What this retains: the letter-cluster inventory of the language
 *
 * Architecture: the LiangInterpreter class is structured so that
 * a full word-level implementation can later be plugged in by
 * overriding applyToWord() without touching the parser interface.
 */

/* ─────────────────────────────────────────────────────────
   LaTeX Cleaner
   ───────────────────────────────────────────────────────── */

/**
 * Removes LaTeX-specific syntax from raw text while
 * carefully preserving \- hyphenation markers.
 *
 * @param {string} raw - Raw input (may contain full LaTeX)
 * @returns {string} Cleaned text with \- markers intact
 */
export function cleanLatexText(raw) {
  let t = raw;

  // 1. Remove line comments  (% … EOL), but not escaped \%
  t = t.replace(/(?<!\\)%[^\n]*/g, '');

  // 2. Unwrap \hyphenation{…} — keep inner content
  t = t.replace(/\\hyphenation\s*\{([^}]*)\}/gs, '$1');

  // 3. Remove \begin{…} / \end{…}
  t = t.replace(/\\(?:begin|end)\s*\{[^}]*\}/g, ' ');

  // 4. Remove LaTeX commands (NOT \-)
  //    Pattern: \cmdName[optional][optional]{optional} …
  t = t.replace(/\\(?![-\s\n])([a-zA-Z@]+)\*?(?:\s*\[[^\]]*\])*(?:\s*\{[^}]*\})*/g, ' ');

  // 5. Remove remaining braces and special TeX chars
  t = t.replace(/[{}$&#^_~|]/g, ' ');

  // 6. Remove lone backslashes that are NOT \-
  t = t.replace(/\\(?!-)/g, ' ');

  return t;
}

/* ─────────────────────────────────────────────────────────
   Core Parser
   ───────────────────────────────────────────────────────── */

/**
 * Parses text with explicit LaTeX hyphenation (\-) and
 * returns an array of syllable arrays for each word found.
 *
 * Only words with at least 2 syllables are included.
 *
 * @param {string} text - Raw or pre-cleaned input
 * @returns {string[][]} e.g. [["ver","ar","bei","tung"], …]
 */
export function parseExplicitHyphenation(text) {
  const cleaned = cleanLatexText(text);
  const words   = [];

  // Split on whitespace / punctuation (but not the \- we care about)
  const tokens = cleaned.split(/[\s\n\r,;:!?()\[\]"'`]+/);

  for (const token of tokens) {
    if (!token.includes('\\-')) continue;

    // Split the token on \- boundaries
    const rawParts = token.split('\\-');

    // Sanitize each part: keep only Unicode letters, lowercase
    const syllables = rawParts
      .map(p => p.replace(/[^\p{L}]/gu, '').toLowerCase())
      .filter(s => s.length >= 1);

    // Require at least 2 syllables (otherwise it's not a hyphenation)
    if (syllables.length >= 2) {
      words.push(syllables);
    }
  }

  return words;
}

/* ─────────────────────────────────────────────────────────
   Statistics Helper
   ───────────────────────────────────────────────────────── */

/**
 * Computes basic statistics for a list of parsed words.
 *
 * @param {string[][]} wordList
 * @returns {{ words: number, totalSyllables: number, uniqueSyllables: number }}
 */
export function computeStats(wordList) {
  const unique = new Set();
  let   total  = 0;

  for (const word of wordList) {
    for (const syl of word) {
      unique.add(syl);
      total++;
    }
  }

  return {
    words:           wordList.length,
    totalSyllables:  total,
    uniqueSyllables: unique.size,
  };
}

/* ─────────────────────────────────────────────────────────
   Liang Pattern Interpreter
   ───────────────────────────────────────────────────────── */

/**
 * LiangInterpreter — parses Frank-Liang hyphenation patterns
 * and extracts syllable segment candidates.
 *
 * A Liang pattern is a string like:  .ab3a  4m5no  hy3ph
 *
 * Format:
 *   • Leading/trailing dots = word-boundary markers (stripped)
 *   • Letters and digits interleaved; digit at position k means
 *     the hyphenation weight between letter[k-1] and letter[k]
 *   • Weights: odd = break allowed, even = break suppressed
 *     (full algorithm; we simplify — see module header)
 *
 * Architecture note:
 *   Override `applyToWord(word, patterns)` in a subclass for
 *   a full Knuth-Liang word-level implementation later.
 */
export class LiangInterpreter {
  /**
   * @param {{ minSegmentLength?: number }} [opts]
   */
  constructor(opts = {}) {
    this._minLen = opts.minSegmentLength ?? 2;
  }

  /* ── Parsing a single pattern token ─────────── */

  /**
   * Parses one pattern string into a structured object.
   *
   * @param {string} pattern  e.g. ".ab3a" or "4m5no"
   * @returns {{
   *   letters:  string,       // only letters, e.g. "aba"
   *   weights:  number[],     // weight[i] = weight between letter[i-1] and letter[i], length = letters.length+1
   *   segments: string[],     // syllable segments derived from split points
   *   wordBoundary: { start: boolean, end: boolean }
   * }}
   */
  parsePattern(pattern) {
    const wordBoundary = {
      start: pattern.startsWith('.'),
      end:   pattern.endsWith('.'),
    };

    // Remove boundary dots
    let p = pattern.replace(/^\.|\.$/g, '');

    // Build weights array and letter string by scanning char-by-char
    const letters = [];
    const weights = [0]; // weight[0] = before first letter
    let   i       = 0;

    while (i < p.length) {
      const ch = p[i];
      if (/\d/.test(ch)) {
        // Replace the implicit 0 for the current inter-letter position
        weights[weights.length - 1] = parseInt(ch, 10);
        i++;
      } else if (/[\p{L}]/u.test(ch)) {
        letters.push(ch.toLowerCase());
        weights.push(0); // implicit weight after this letter
        i++;
      } else {
        i++; // skip unexpected chars (e.g. remaining dots)
      }
    }

    const letterStr = letters.join('');
    const segments  = this._segmentsFromWeights(letterStr, weights);

    return { letters: letterStr, weights, segments, wordBoundary };
  }

  /* ── Segment extraction (simplified algorithm) ── */

  /**
   * Derives syllable segments from letter string + weight array.
   *
   * Full Liang rule: split ONLY at positions where weight is ODD.
   * Odd  weights (1,3,5,7,9) → hyphenation ALLOWED at this position.
   * Even weights (2,4,6,8)   → hyphenation INHIBITED (suppress break).
   *
   * Root-cause fix (v4.2):
   *   Previously split at weights[i] > 0 (any weight), which incorrectly
   *   split at even-weight positions (break-inhibit markers). This produced
   *   wrong syllable segments from patterns with even-only weights.
   *
   * Additional constraint: segments > MAX_SEG_LEN characters are discarded.
   * Patterns whose digits appear only at word-boundary positions (first/last)
   * produce the full letter sequence as a single segment. These long sequences
   * are not valid syllable candidates (e.g. "yunnan" from pattern "2yunnan1").
   *
   * @param {string}   letters
   * @param {number[]} weights  length = letters.length + 1
   * @returns {string[]}
   */
  _segmentsFromWeights(letters, weights) {
    if (!letters) return [];

    const MAX_SEG_LEN = 6; // syllables longer than 6 chars are almost never valid
    const parts  = [];
    let   current = '';

    for (let i = 0; i < letters.length; i++) {
      // Weight at position i means: weight BEFORE letter[i].
      // Split only when weight is ODD (hyphenation allowed), not even (inhibited).
      if (i > 0 && (weights[i] & 1) === 1) {
        if (current.length >= this._minLen && current.length <= MAX_SEG_LEN) {
          parts.push(current);
        }
        current = '';
      }
      current += letters[i];
    }
    // Push final segment if valid
    if (current.length >= this._minLen && current.length <= MAX_SEG_LEN) {
      parts.push(current);
    }

    return parts;
  }

  /* ── Corpus-level extraction ─────────────────── */

  /**
   * Parses a text block containing Liang patterns.
   *
   * Returns BOTH:
   *  • `words`      — string[][] for backward-compat with addWords()
   *  • `positioned` — {syl, pos}[] for position-aware ingestion via addPositionedSyllables()
   *
   * Position classification (corrected in v3):
   *   Pattern starts with '.'  → all segments are "start context"
   *   Pattern ends   with '.'  → all segments are "end context"
   *   Pattern has both dots    → first = start, last = end, rest = middle
   *   Pattern has no dots      → all segments are "middle context"
   *
   * Only segments with ≥ 2 characters and at least one split in the
   * parent pattern are used. Single no-split segments with ≥ 3 chars
   * are included as syllable-inventory contributions.
   *
   * @param {string} text
   * @returns {{
   *   words:      string[][],
   *   positioned: Array<{syl: string, pos: 'start'|'middle'|'end'}>
   * }}
   */
  extractFromText(text) {
    const tokens    = _tokenizeLiangText(text);
    const words     = [];
    const positioned = [];

    for (const token of tokens) {
      if (!_isLiangPattern(token)) continue;

      const { segments, wordBoundary } = this.parsePattern(token);
      const { start: isStart, end: isEnd } = wordBoundary;

      if (segments.length === 0) continue;

      // Include multi-segment entries as "words" for Markov table building
      if (segments.length >= 2) {
        words.push(segments);
      } else if (segments.length === 1 && segments[0].length >= 3) {
        words.push(segments);
      }

      // ── Position-aware pool assignment ──────────────────────
      // Correct rule: boundary dots describe the pattern's context,
      // NOT the position of individual syllables within a word.
      //
      //   .abc → "abc" occurs at word-START context
      //   abc. → "abc" occurs at word-END   context
      //   abc  → "abc" occurs in MIDDLE     context
      //   .abc. → START-only (rare; whole-word patterns)
      //
      for (let i = 0; i < segments.length; i++) {
        const syl = segments[i];
        let   pos;

        if (isStart && isEnd) {
          // Whole-word pattern — assign by index
          pos = i === 0 ? 'start' : i === segments.length - 1 ? 'end' : 'middle';
        } else if (isStart) {
          // All segments are in start context;
          // only the very first segment is truly a "start" syllable,
          // subsequent ones are middle
          pos = i === 0 ? 'start' : 'middle';
        } else if (isEnd) {
          // Symmetric: last segment is end, preceding are middle
          pos = i === segments.length - 1 ? 'end' : 'middle';
        } else {
          pos = 'middle';
        }

        positioned.push({ syl, pos });
      }
    }

    return { words, positioned };
  }

  /**
   * [Extension point] Apply pattern table to an actual word.
   * Override in subclass for the full Knuth-Liang algorithm.
   *
   * @param {string}   _word
   * @param {object[]} _patterns
   * @returns {string[]}  syllables
   */
  applyToWord(_word, _patterns) {
    throw new Error('applyToWord() is not implemented — override in subclass for full Liang support.');
  }
}

/* ─────────────────────────────────────────────────────────
   Liang Internal Helpers
   ───────────────────────────────────────────────────────── */

/**
 * Flexible tokenizer: splits on whitespace AND newlines, handles mixed lines.
 * @param {string} text
 * @returns {string[]}
 */
function _tokenizeLiangText(text) {
  // Unwrap \patterns{…} blocks if present
  const unwrapped = text.replace(/\\patterns\s*\{([^}]*)\}/gs, '$1');

  return unwrapped
    .split(/[\s\n\r]+/)
    .map(t => t.trim())
    .filter(t => t.length > 0);
}

/**
 * Returns true when a token looks like a Liang pattern
 * (contains at least one digit, no backslash, only letters/digits/dots).
 *
 * @param {string} token
 * @returns {boolean}
 */
function _isLiangPattern(token) {
  if (token.includes('\\')) return false;             // explicit hyphen token
  if (!/\d/.test(token))    return false;             // must contain a digit
  if (!/[a-zA-Z\u00C0-\u024F]/.test(token)) return false; // must contain letters
  return /^[.a-zA-Z\u00C0-\u024F\d]+$/.test(token);
}

/* ─────────────────────────────────────────────────────────
   Public Parsing API — Liang
   ───────────────────────────────────────────────────────── */

/** Shared interpreter instance (no state after construction). */
const _liangInterpreter = new LiangInterpreter({ minSegmentLength: 1 });

/**
 * Parses Frank-Liang hyphenation patterns from text.
 *
 * Returns `{words, positioned}` instead of the former plain `string[][]`.
 * `words`      → backward-compat for model.addWords()
 * `positioned` → position-aware syllable list for model.addPositionedSyllables()
 *
 * @param {string} text
 * @returns {{ words: string[][], positioned: Array<{syl: string, pos: 'start'|'middle'|'end'}> }}
 */
export function parseHyphenationPatterns(text) {
  return _liangInterpreter.extractFromText(text);
}

/* ─────────────────────────────────────────────────────────
   Input Type Detection
   ───────────────────────────────────────────────────────── */

/**
 * Heuristically detects the format of an input text.
 *
 * Strategy:
 *  - Count tokens that look like explicit \- items
 *  - Count tokens that look like Liang patterns (contain digits)
 *  - If both ≥ threshold → 'mixed'
 *  - Threshold: ≥ 3 tokens of a type constitutes a detected format
 *
 * @param {string} text
 * @returns {'explicit' | 'liang' | 'mixed' | 'unknown'}
 */
export function detectInputType(text) {
  const tokens       = text.split(/[\s\n\r]+/).filter(t => t.trim());
  let   explicitCount = 0;
  let   liangCount    = 0;

  for (const t of tokens) {
    if (t.includes('\\-'))          explicitCount++;
    else if (_isLiangPattern(t))    liangCount++;
  }

  const hasExplicit = explicitCount >= 3;
  const hasLiang    = liangCount    >= 3;

  if (hasExplicit && hasLiang) return 'mixed';
  if (hasExplicit)             return 'explicit';
  if (hasLiang)                return 'liang';
  return 'unknown';
}

/* ─────────────────────────────────────────────────────────
   Unified Entry Point
   ───────────────────────────────────────────────────────── */

/**
 * Unified parser: auto-detects input format or respects an explicit hint.
 *
 * Handles all tokenization variants:
 *  - newline-separated entries
 *  - space-separated entries
 *  - mixed on same line
 *
 * @param {string}                                        text
 * @param {'auto'|'explicit'|'liang'|'mixed'} [hint='auto']
 * @returns {{
 *   words:    string[][],
 *   format:   'explicit' | 'liang' | 'mixed' | 'unknown',
 *   explicit: number,
 *   liang:    number,
 * }}
 */
export function parseInput(text, hint = 'auto') {
  const format = hint === 'auto' ? detectInputType(text) : hint;

  let explicit   = [];
  let liangWords = [];
  let positioned = [];

  if (format === 'explicit' || format === 'mixed' || format === 'unknown') {
    explicit = parseExplicitHyphenation(text);
  }
  if (format === 'liang' || format === 'mixed') {
    const r   = parseHyphenationPatterns(text);
    liangWords = r.words;
    positioned = r.positioned;
  }
  // 'unknown' fallback: try liang if explicit found nothing
  if (format === 'unknown' && explicit.length === 0) {
    const r   = parseHyphenationPatterns(text);
    liangWords = r.words;
    positioned = r.positioned;
  }

  return {
    words:      [...explicit, ...liangWords],
    format:     format === 'unknown' && liangWords.length > 0 ? 'liang' : format,
    explicit:   explicit.length,
    liang:      liangWords.length,
    positioned,               // {syl, pos}[] — use with model.addPositionedSyllables
  };
}
