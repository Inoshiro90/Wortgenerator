/**
 * js/core/probability-analyzer.js
 *
 * Computes extended statistical annotations for the v4 model:
 *  - nameLengths: syllable-count distribution
 *  - cvPatterns:  CV-pattern distribution at word level
 *  - syllableStats: per-syllable count, CV pattern, positional counts
 *  - prefixPool / suffixPool: positionally-validated start/end syllables
 *
 * Design: incremental counters, no large intermediate arrays.
 * All computation happens in a single pass over the syllabified corpus.
 */

/* ─────────────────────────────────────────────────────────────────────────────
   CV Analysis
   ───────────────────────────────────────────────────────────────────────────── */

/**
 * Vowel character class — covers all major European scripts.
 * Used for CV-pattern computation.
 */
const VOWEL_RE = /[aeiouyäöüÄÖÜéàèêâîûœæùìòáíóúýÁÉÍÓÚÀÈÌÒÙÂÊÎÔÛãõñçÃÕÑ]/;

/**
 * Converts a string to its CV pattern.
 * Vowels → 'V', consonants → 'C'.
 *
 * @param {string} s
 * @returns {string}  e.g. 'CVC', 'CVCC', 'VC'
 */
export function cvPattern(s) {
  let result = '';
  for (const ch of s) {
    result += VOWEL_RE.test(ch) ? 'V' : 'C';
  }
  return result;
}

/* ─────────────────────────────────────────────────────────────────────────────
   ProbabilityAnalyzer
   ───────────────────────────────────────────────────────────────────────────── */

export class ProbabilityAnalyzer {
  constructor() {
    // Syllable count → count of words with that many syllables
    /** @type {Map<number, number>} */
    this._lengthCounts = new Map();

    // Word-level CV pattern → count
    /** @type {Map<string, number>} */
    this._cvCounts = new Map();

    // Per-syllable stats accumulator
    // key: syllable text
    // value: { count, startCount, middleCount, endCount, cvPattern }
    /** @type {Map<string, {count:number, startCount:number, middleCount:number, endCount:number, cvPattern:string}>} */
    this._sylStats = new Map();

    this._totalWords = 0;
  }

  /**
   * Ingest one syllabified word.
   *
   * @param {string[]} syllables
   */
  addWord(syllables) {
    if (!syllables || syllables.length === 0) return;
    this._totalWords++;
    const n = syllables.length;

    // ── Word-length distribution ──────────────────────────────
    this._lengthCounts.set(n, (this._lengthCounts.get(n) ?? 0) + 1);

    // ── Word-level CV pattern ─────────────────────────────────
    const wordCV = cvPattern(syllables.join(''));
    this._cvCounts.set(wordCV, (this._cvCounts.get(wordCV) ?? 0) + 1);

    // ── Per-syllable positional stats ─────────────────────────
    for (let i = 0; i < n; i++) {
      const syl = syllables[i];
      if (!this._sylStats.has(syl)) {
        this._sylStats.set(syl, {
          count:       0,
          startCount:  0,
          middleCount: 0,
          endCount:    0,
          cvPattern:   cvPattern(syl),
        });
      }
      const s = this._sylStats.get(syl);
      s.count++;
      if (i === 0)       s.startCount++;
      else if (i === n - 1) s.endCount++;
      else               s.middleCount++;
    }
  }

  /**
   * Finalises and returns the complete statistics package.
   * Call once after all addWord() calls.
   *
   * @returns {{
   *   nameLengths: object,
   *   cvPatterns:  object,
   *   syllableStats: object,
   * }}
   */
  finalize() {
    const total = this._totalWords;

    // ── nameLengths ───────────────────────────────────────────
    const nameLengths = {};
    for (const [len, count] of this._lengthCounts) {
      nameLengths[String(len)] = {
        count,
        probability: total > 0 ? parseFloat((count / total * 100).toFixed(2)) : 0,
      };
    }

    // ── cvPatterns ────────────────────────────────────────────
    // Only keep top-N patterns to avoid huge JSON
    const cvPatterns = {};
    const sortedCV = [...this._cvCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 200);  // top 200 patterns
    for (const [pat, count] of sortedCV) {
      cvPatterns[pat] = {
        count,
        probability: total > 0 ? parseFloat((count / total * 100).toFixed(2)) : 0,
      };
    }

    // ── syllableStats ─────────────────────────────────────────
    // Compute total syllable tokens for probOverall
    let totalSylTokens = 0;
    for (const s of this._sylStats.values()) totalSylTokens += s.count;

    const syllableStats = {};
    for (const [syl, s] of this._sylStats) {
      syllableStats[syl] = {
        count:       s.count,
        probOverall: totalSylTokens > 0
          ? parseFloat((s.count / totalSylTokens).toFixed(6))
          : 0,
        cvPattern:   s.cvPattern,
        positions: {
          start:  s.startCount,
          middle: s.middleCount,
          end:    s.endCount,
        },
      };
    }

    return { nameLengths, cvPatterns, syllableStats };
  }

  get totalWords() { return this._totalWords; }
}

/* ─────────────────────────────────────────────────────────────────────────────
   Prefix / Suffix Pool extraction
   ───────────────────────────────────────────────────────────────────────────── */

/**
 * Builds prefix and suffix pools from the syllabified corpus.
 * prefixPool = start-syllables that appear ≥ minCount times in start position
 * suffixPool = end-syllables that appear ≥ minCount times in end position
 *
 * @param {Map<string,{startCount:number,endCount:number,count:number}>} sylStats
 * @param {number} [minCount=5]
 * @returns {{ prefixPool: string[], suffixPool: string[] }}
 */
export function buildPositionalPools(sylStats, minCount = 5) {
  const prefixPool = [];
  const suffixPool = [];

  for (const [syl, s] of Object.entries(sylStats)) {
    // A syllable is a "prefix candidate" if it appears significantly at start
    if (s.positions.start >= minCount) prefixPool.push(syl);
    if (s.positions.end   >= minCount) suffixPool.push(syl);
  }

  // Sort by position-specific frequency (descending)
  prefixPool.sort((a, b) => sylStats[b].positions.start - sylStats[a].positions.start);
  suffixPool.sort((a, b) => sylStats[b].positions.end   - sylStats[a].positions.end);

  return { prefixPool, suffixPool };
}
