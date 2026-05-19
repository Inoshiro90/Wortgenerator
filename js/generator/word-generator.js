/**
 * js/generator/word-generator.js
 *
 * Pseudo-word generator. Replaces the monolithic generator.js.
 *
 * Core algorithms (rule, markov, free variants) are unchanged.
 * What's new vs old generator.js:
 *
 *  - Uses pickSyllableCount() with 4 length modes (weighted/fixed/range/random)
 *  - Uses weightedSyllable() / markovNext() from utils/weighted.js
 *  - Uses global rng from utils/rng.js (swappable for seeded generation)
 *  - Adds startsWith filter with retry logic (no infinite loops)
 *  - convergenceLimit replaces pure hardStop — detects exhausted name space
 *  - No .aff / flag / category logic — pure statistical generation
 */

import { isWordPhonologicallyValid, isValidWordBoundaries } from '../filters.js';
import { rng }                    from '../utils/rng.js';
import { weightedSyllable, markovNext, randomPick } from '../utils/weighted.js';
import { pickSyllableCount }      from './length-picker.js';

/* ─────────────────────────────────────────────────────────
   Low-level generation algorithms
   ─────────────────────────────────────────────────────── */

/**
 * Rule-based: start + [middle*] + end
 */
function generateRuleBased(data, targetLen) {
  if (!data || data.start.length === 0) return null;

  const syllables = [];

  const start = weightedSyllable(data.start, data.frequency);
  if (!start) return null;
  syllables.push(start);

  const hasEnd  = data.end.length > 0 && targetLen >= 2;
  const midCount = Math.max(0, targetLen - (hasEnd ? 2 : 1));

  for (let i = 0; i < midCount; i++) {
    const pool = data.middle.length > 0 ? data.middle : data.start;
    const mid  = weightedSyllable(pool, data.frequency);
    if (mid) syllables.push(mid);
  }

  if (hasEnd) {
    const end = weightedSyllable(data.end, data.frequency);
    if (end) syllables.push(end);
  }

  return syllables;
}

/**
 * Markov chain: walk bigram table, stop probabilistically after min.
 */
function generateMarkov(data, minLen, maxLen) {
  if (!data || data.start.length === 0) return null;

  const first = weightedSyllable(data.start, data.frequency);
  if (!first) return null;

  const syllables = [first];
  let   current   = first;

  for (let step = 1; step < maxLen; step++) {
    if (syllables.length >= minLen) {
      const excess   = syllables.length - minLen;
      const stopProb = 0.30 + excess * 0.15;
      if (rng() < stopProb) break;
    }
    const next = markovNext(data.markov[current]);
    if (!next) break;
    syllables.push(next);
    current = next;
  }

  return syllables;
}

/**
 * Free-position rule: all syllables from data.all (ignores start/middle/end).
 */
function generateFreePosition(data, targetLen) {
  if (!data || data.all.length === 0) return null;
  const syllables = [];
  for (let i = 0; i < targetLen; i++) {
    const syl = weightedSyllable(data.all, data.frequency);
    if (syl) syllables.push(syl);
  }
  return syllables.length > 0 ? syllables : null;
}

/**
 * Free-position Markov: seed from data.all, walk Markov table.
 */
function generateFreeMarkov(data, minLen, maxLen) {
  if (!data || data.all.length === 0) return null;

  const seedPool = data.start.length > 0 ? data.start : data.all;
  const first    = weightedSyllable(seedPool, data.frequency);
  if (!first) return null;

  const syllables = [first];
  let   current   = first;

  for (let step = 1; step < maxLen; step++) {
    if (syllables.length >= minLen) {
      const excess   = syllables.length - minLen;
      const stopProb = 0.30 + excess * 0.15;
      if (rng() < stopProb) break;
    }
    const next = markovNext(data.markov[current])
              ?? weightedSyllable(data.all, data.frequency);
    if (!next) break;
    syllables.push(next);
    current = next;
  }

  return syllables;
}

/* ─────────────────────────────────────────────────────────
   WordGenerator — public API
   ─────────────────────────────────────────────────────── */

export class WordGenerator {
  /**
   * @param {import('../model.js').SyllableModel}         model
   * @param {import('../filters.js').PhonologicalFilters} filters
   */
  constructor(model, filters) {
    this._model   = model;
    this._filters = filters;
  }

  /* ── Main public API ─────────────────────────────────── */

  /**
   * Generates `count` unique pseudo-words from a stored language profile.
   *
   * @param {string}          profileId
   * @param {'rule'|'markov'} mode
   * @param {number}          count
   * @param {object}          [opts]
   * @param {'weighted'|'fixed'|'range'|'random'} [opts.lengthMode='weighted']
   * @param {number}          [opts.fixedLength]
   * @param {number}          [opts.minLength=2]
   * @param {number}          [opts.maxLength=5]
   * @param {boolean}         [opts.ignorePosition=false]
   * @param {string|null}     [opts.startsWith=null]  — filter by first letter
   * @returns {GeneratedWord[]}
   */
  generate(profileId, mode, count, opts = {}) {
    if (!this._model.hasData(profileId)) return [];
    const data = this._model.getData(profileId);
    const v4   = this._model.getV4Data?.(profileId);
    return this._batch(data, profileId, mode, count, {
      ...opts,
      _nameLengths: v4?.nameLengths ?? {},
    });
  }

  /**
   * Generates from a pre-built data object (e.g. merged pools).
   *
   * @param {object} data
   * @param {'rule'|'markov'} mode
   * @param {number} count
   * @param {object} [opts]
   * @returns {GeneratedWord[]}
   */
  generateFromData(data, mode, count, opts = {}) {
    if (!data) return [];
    return this._batch(data, '*', mode, count, opts);
  }

  /* ── Internal ────────────────────────────────────────── */

  /**
   * Runs the correct algorithm once for a given data+mode.
   * Returns raw syllable array, or null on failure.
   *
   * @private
   */
  _run(data, mode, nameLengths, opts) {
    const target = pickSyllableCount(nameLengths, opts);
    const free   = opts.ignorePosition === true;

    if (mode === 'markov') {
      return free
        ? generateFreeMarkov(data, target, Math.max(target, opts.maxLength ?? target))
        : generateMarkov(data, target, Math.max(target, opts.maxLength ?? target));
    }
    return free
      ? generateFreePosition(data, target)
      : generateRuleBased(data, target);
  }

  /**
   * Batch generation with deduplication, retry loop, convergence limit,
   * and optional startsWith filter.
   *
   * Convergence detection (from NG-V2):
   *  - After `convergenceLimit` consecutive failures we treat the space as exhausted.
   *  - This is safer than a fixed hardStop which may terminate valid attempts too early.
   *
   * @private
   */
  _batch(data, profileId, mode, count, opts) {
    const minLen     = Math.max(1, opts.minLength   ?? 2);
    const maxLen     = Math.max(minLen, opts.maxLength ?? 5);
    const nameLengths = opts._nameLengths ?? {};
    const startsWith = opts.startsWith ? opts.startsWith.toLowerCase() : null;

    const results          = [];
    const seen             = new Set();
    const hardStop         = Math.max(count * 80, 500);
    const convergenceLimit = Math.max(count * 10, 80);

    let attempts         = 0;
    let consecutiveNoNew = 0;

    while (results.length < count && attempts < hardStop) {
      attempts++;

      // Generate raw syllables
      const rawSyls = this._run(data, mode, nameLengths, {
        ...opts, minLength: minLen, maxLength: maxLen,
      });
      if (!rawSyls) { consecutiveNoNew++; continue; }

      // Filter pipeline
      const filtered = this._filters.apply(rawSyls, profileId);
      if (filtered.length < minLen)              { consecutiveNoNew++; continue; }
      if (!isWordPhonologicallyValid(filtered))  { consecutiveNoNew++; continue; }
      if (!isValidWordBoundaries(filtered))      { consecutiveNoNew++; continue; }

      const word = filtered.join('');
      if (!word || word.length === 0)            { consecutiveNoNew++; continue; }

      // startsWith filter
      if (startsWith && !word.startsWith(startsWith)) { consecutiveNoNew++; continue; }

      // Deduplication
      if (seen.has(word)) { consecutiveNoNew++; continue; }

      seen.add(word);
      consecutiveNoNew = 0;

      const n = filtered.length;
      results.push({
        word,
        syllables: filtered,
        annotated: filtered.map((text, i) => ({
          text,
          type: i === 0 ? 'start' : i === n - 1 && n > 1 ? 'end' : 'middle',
        })),
      });

      if (consecutiveNoNew >= convergenceLimit) break;
    }

    return results;
  }
}

/**
 * @typedef {{ word: string, syllables: string[], annotated: Array<{text:string,type:string}> }} GeneratedWord
 */
