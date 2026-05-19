/**
 * js/core/model-builder.js  — v4.1 (no .aff / no flags / no categories)
 *
 * Browser pipeline: .tex + .dic → v4 JSON model.
 *
 * Steps:
 *  1  Parse Liang patterns (.tex)
 *  2  Parse dictionary (.dic)
 *  3  Classify via heuristics (no .aff)
 *  4  Syllabify words  [chunked, yields to event loop]
 *  5  Analyse: CV, lengths, positional stats
 *  6  Compute probabilities
 *  7  Build Markov model
 *  8  Serialise JSON
 */

import { parseLiangPatterns, FullLiangInterpreter } from './liang-interpreter.js';
import { parseDictionary }                          from './dic-parser.js';
import { ProbabilityAnalyzer, buildPositionalPools }from './probability-analyzer.js';

/* ─────────────────────────────────────────────────────────
   Build steps
   ───────────────────────────────────────────────────────── */

export const BUILD_STEPS = [
  { id: 1, label: 'Parse Liang-Patterns (.tex)' },
  { id: 2, label: 'Parse Wörterbuch (.dic)' },
  { id: 3, label: 'Silbifizierung' },
  { id: 4, label: 'CV-Muster analysieren' },
  { id: 5, label: 'Wahrscheinlichkeiten berechnen' },
  { id: 6, label: 'Markov-Modell aufbauen' },
  { id: 7, label: 'Serialisiere JSON' },
];
const TOTAL_STEPS = BUILD_STEPS.length;

/* ─────────────────────────────────────────────────────────
   Vowel / cluster validation
   ───────────────────────────────────────────────────────── */

const VOWELS_RE = /[aeiouyäöüAEIOUYÄÖÜéàèêâîûœæùìòáíóúýÁÉÍÓÚÀÈÌÒÙÂÊÎÔÛãõñçß]/;
function hasVowel(s)    { return VOWELS_RE.test(s); }
function maxConsRun(s) {
  let max = 0;
  for (const p of s.toLowerCase().split(VOWELS_RE)) if (p.length > max) max = p.length;
  return max;
}
function isSylValid(s)  {
  return s &&
         s.length > 0 &&
         s.length <= MAX_SYL_LEN &&  // reject segments too long to be a single syllable
         hasVowel(s) &&
         maxConsRun(s) <= 4;
}

/**
 * MAX segment length for a single syllable.
 * Segments longer than this after Liang processing are almost never valid single
 * syllables — they are compound words or foreign words not covered by the patterns.
 * These get a simple CV-boundary fallback split, then the same isSylValid filter.
 */
const MAX_SYL_LEN = 7;

/**
 * Fallback syllabifier for segments Liang could not split.
 *
 * Algorithm: onset maximization — split before the onset of each new vowel group.
 * For a segment "thinktan": th-i-nk-ta-n → split before each new VC boundary.
 * This is a heuristic only; it's used as last resort for unsplit long segments.
 *
 * Segments shorter than MAX_SYL_LEN are returned as-is.
 *
 * @param {string} seg  Lowercase segment
 * @returns {string[]}
 */
function syllabifyFallback(seg) {
  if (seg.length <= MAX_SYL_LEN) return [seg];  // short enough, treat as syllable

  const syls = [];
  let cur = '';
  // Walk through chars; split at consonant→vowel boundary (after ≥ 2 chars)
  for (let i = 0; i < seg.length; i++) {
    cur += seg[i];
    const isVowel = VOWELS_RE.test(seg[i]);
    const nextIsVowel = i + 1 < seg.length && VOWELS_RE.test(seg[i + 1]);
    // Split AFTER a vowel if:
    //  - Current char is a vowel
    //  - Next char is a consonant (starts onset of next syllable)
    //  - Char after that is a vowel (so there IS a next syllable)
    //  - Current accumulation is long enough (≥ 2 chars)
    if (
      isVowel &&
      !nextIsVowel &&
      cur.length >= 2 &&
      i + 2 < seg.length &&
      VOWELS_RE.test(seg[i + 2])
    ) {
      syls.push(cur);
      cur = '';
    }
  }
  if (cur) syls.push(cur);
  return syls.length >= 2 ? syls : [seg];
}

/* ─────────────────────────────────────────────────────────
   Syllable accumulator bucket
   ───────────────────────────────────────────────────────── */

class Bucket {
  constructor() {
    this.startSet  = new Set();
    this.middleSet = new Set();
    this.endSet    = new Set();
    this.allSet    = new Set();
    this.freq      = {};
    this.markov    = {};
    this.words     = 0;
  }
  add(syls) {
    if (!syls || syls.length === 0) return;
    this.words++;
    const n = syls.length;
    this.startSet.add(syls[0]);
    (n >= 2 ? this.endSet : this.startSet).add(syls[n - 1]);
    for (let i = 1; i < n - 1; i++) this.middleSet.add(syls[i]);
    for (const s of syls) {
      this.allSet.add(s);
      this.freq[s] = (this.freq[s] || 0) + 1;
    }
    for (let i = 0; i < n - 1; i++) {
      const f = syls[i], t = syls[i + 1];
      if (!this.markov[f]) this.markov[f] = {};
      this.markov[f][t] = (this.markov[f][t] || 0) + 1;
    }
  }
  toJSON(freq) {
    const sort = set => [...set].sort((a, b) => (freq[b] || 0) - (freq[a] || 0));
    return {
      positions: {
        start:  sort(this.startSet),
        middle: sort(this.middleSet),
        end:    sort(this.endSet),
        all:    sort(this.allSet),
      },
      frequency: this.freq,
      markov:    this.markov,
      _wordCount: this.words,
    };
  }
  get bigrams() {
    return Object.values(this.markov).reduce((s, t) => s + Object.keys(t).length, 0);
  }
}

/* ─────────────────────────────────────────────────────────
   buildModel
   ───────────────────────────────────────────────────────── */

/**
 * @param {{ texText: string, dicText: string }} inputs
 * @param {object}   [opts]
 * @param {string}   [opts.language]
 * @param {string}   [opts.label]
 * @param {string}   [opts.texName]
 * @param {string}   [opts.dicName]
 * @param {number}   [opts.hyphenMinLeft=1]   — 1 (not 2) because we need syllabification,
 *                                              not typographic hyphenation.  The standard TeX
 *                                              \lefthyphenmin=2 prevents splits like «a|belsch»
 *                                              which are perfectly valid syllable boundaries.
 * @param {number}   [opts.hyphenMinRight=1]
 * @param {number}   [opts.chunkSize=500]
 * @param {Function} [opts.onProgress]
 * @returns {Promise<object>}  v4 JSON model
 */
export async function buildModel(inputs, opts = {}) {
  const {
    language       = 'custom',
    label          = 'Custom Model',
    texName        = 'patterns.tex',
    dicName        = 'dictionary.dic',
    hyphenMinLeft  = 1,   // Root-cause fix: 1 (not 2) — we need syllabification boundaries,
    hyphenMinRight = 1,   // not TeX typographic hyphenation safety margins.
    chunkSize      = 500,
    onProgress     = () => {},
  } = opts;

  function progress(stepId, word = 0, total = 0) {
    const stepLabel = BUILD_STEPS.find(s => s.id === stepId)?.label ?? `Step ${stepId}`;
    const base = (stepId - 1) / TOTAL_STEPS * 100;
    const pct  = total > 0
      ? Math.round(base + (word / total) * (100 / TOTAL_STEPS))
      : Math.round(base);
    onProgress({ step: stepId, stepLabel, word, total, pct: Math.min(pct, 99) });
  }

  // ── Step 1: Liang patterns ─────────────────────────────
  progress(1);
  const patterns = parseLiangPatterns(inputs.texText);
  const interp   = new FullLiangInterpreter(patterns, { left: hyphenMinLeft, right: hyphenMinRight });

  // ── Step 2: Dictionary ─────────────────────────────────
  progress(2);
  const lemmata = parseDictionary(inputs.dicText, {
    minLength: 4, maxLength: 20, lowercase: true, includeProper: false,
  });

  // ── Steps 3–6: Syllabify + analyse ────────────────────
  const bucket   = new Bucket();
  const prob     = new ProbabilityAnalyzer();
  const rejected = { noVowel: 0, cluster: 0 };
  const total    = lemmata.length;

  for (let i = 0; i < total; i += chunkSize) {
    progress(3, i, total);
    const chunk = lemmata.slice(i, i + chunkSize);
    for (const { lemma } of chunk) {
      const rawSyls = interp.applyToWord(lemma);
      const valid   = [];

      for (const s of rawSyls) {
        // Apply CV-fallback heuristic to segments that are too long to be a single syllable.
        // These arise when Liang has no matching patterns (foreign words, compounds).
        const candidates = syllabifyFallback(s);

        for (const seg of candidates) {
          if (!isSylValid(seg)) {
            if (!hasVowel(seg)) rejected.noVowel++;
            else                rejected.cluster++;
          } else {
            valid.push(seg);
          }
        }
      }

      if (valid.length === 0) continue;
      bucket.add(valid);
      prob.addWord(valid);
    }
    await new Promise(r => setTimeout(r, 0));
  }

  progress(4, total, total);
  await new Promise(r => setTimeout(r, 0));

  progress(5);
  const { nameLengths, cvPatterns, syllableStats } = prob.finalize();

  progress(6);
  await new Promise(r => setTimeout(r, 0));

  // ── Step 7: Serialise ──────────────────────────────────
  progress(7);
  const globalFreq = bucket.freq;
  const sort       = set => [...set].sort((a, b) => (globalFreq[b] || 0) - (globalFreq[a] || 0));
  const { prefixPool, suffixPool } = buildPositionalPools(syllableStats);

  const model = {
    _meta: {
      version:     '4.0.0',
      language,
      label,
      created:     new Date().toISOString(),
      sources:     { tex: texName, dic: dicName },
      stats: {
        wordCount:     bucket.words,
        uniqueAll:     bucket.allSet.size,
        uniqueStart:   bucket.startSet.size,
        uniqueMiddle:  bucket.middleSet.size,
        uniqueEnd:     bucket.endSet.size,
        markovBigrams: bucket.bigrams,
        rejected,
        liang: { patterns: patterns.length, hyphenMin: { left: hyphenMinLeft, right: hyphenMinRight } },
      },
    },
    // v2/v3-compatible top-level
    positions: {
      start:  sort(bucket.startSet),
      middle: sort(bucket.middleSet),
      end:    sort(bucket.endSet),
      all:    sort(bucket.allSet),
    },
    frequency: globalFreq,
    markov:    bucket.markov,
    // v4 extended
    nameLengths,
    cvPatterns,
    syllableStats,
    prefixPool,
    suffixPool,
    // No flags, no categories in this build
    flags:      {},
    categories: {},
  };

  onProgress({ step: TOTAL_STEPS, stepLabel: 'Fertig', word: total, total, pct: 100 });
  return model;
}
