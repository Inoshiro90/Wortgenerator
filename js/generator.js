/**
 * generator.js — Pseudo-Word Generator
 *
 * Implements two generation strategies × two position modes.
 *
 * New in v4:
 *   - Strict minSyl enforcement AFTER the filter pipeline
 *     (filters can silently remove syllables; we retry instead of accepting short words)
 *   - Position annotation on every result: annotated[] = [{text, type}]
 *   - Word-boundary phonotactic check via isValidWordBoundaries()
 */

import { isWordPhonologicallyValid, isValidWordBoundaries } from './filters.js';

/* ─────────────────────────────────────────────────────────
   Weighted length sampling from v4 nameLengths
   ───────────────────────────────────────────────────────── */

/**
 * Samples a syllable count from the model's nameLengths distribution.
 * Falls back to uniform random in [min, max] when no distribution exists.
 *
 * @param {object} nameLengths  - { "2": {count, probability}, … }
 * @param {number} minSyl
 * @param {number} maxSyl
 * @returns {number}
 */
function sampleWordLength(nameLengths, minSyl, maxSyl) {
  if (!nameLengths || Object.keys(nameLengths).length === 0) {
    return minSyl + Math.floor(Math.random() * (maxSyl - minSyl + 1));
  }

  // Collect valid lengths within [min, max]
  const entries = Object.entries(nameLengths)
    .map(([k, v]) => ({ len: parseInt(k, 10), prob: v.probability ?? v.count ?? 0 }))
    .filter(e => e.len >= minSyl && e.len <= maxSyl);

  if (entries.length === 0) {
    return minSyl + Math.floor(Math.random() * (maxSyl - minSyl + 1));
  }

  const total = entries.reduce((s, e) => s + e.prob, 0);
  let rand = Math.random() * total;
  for (const e of entries) {
    rand -= e.prob;
    if (rand <= 0) return e.len;
  }
  return entries[entries.length - 1].len;
}

/**
 * Picks an item from an array using frequency-weighted random selection.
 * @param {string[]} items
 * @param {{ [syl: string]: number }} freq
 * @returns {string | null}
 */
function weightedRandom(items, freq) {
  if (!items || items.length === 0) return null;

  const weights = items.map(s => (freq[s] || 1));
  const total   = weights.reduce((a, b) => a + b, 0);
  let   rand    = Math.random() * total;

  for (let i = 0; i < items.length; i++) {
    rand -= weights[i];
    if (rand <= 0) return items[i];
  }
  return items[items.length - 1];
}

/**
 * Follows Markov transitions from a given state.
 * Returns the next state, or null if no transitions exist.
 *
 * @param {{ [to: string]: number }} transitions
 * @returns {string | null}
 */
function markovNext(transitions) {
  if (!transitions) return null;
  const nexts   = Object.keys(transitions);
  const weights = Object.values(transitions);
  if (nexts.length === 0) return null;

  const total = weights.reduce((a, b) => a + b, 0);
  let   rand  = Math.random() * total;

  for (let i = 0; i < nexts.length; i++) {
    rand -= weights[i];
    if (rand <= 0) return nexts[i];
  }
  return nexts[nexts.length - 1];
}

/* ─────────────────────────────────────────────────────────
   Core Generation Algorithms
   ───────────────────────────────────────────────────────── */

/**
 * Rule-Based generation:
 * Builds a word as:  start + [0..N middle] + end
 *
 * @param {object} data        - LanguageData from SyllableModel
 * @param {number} minSyllables
 * @param {number} maxSyllables
 * @returns {{ syllables: string[], word: string } | null}
 */
function generateRuleBased(data, minSyllables, maxSyllables) {
  if (!data || data.start.length === 0) return null;

  const min = Math.max(1, minSyllables);
  const max = Math.max(min, maxSyllables);

  // Random target length in [min, max]
  const target = min + Math.floor(Math.random() * (max - min + 1));

  const syllables = [];

  // Always add a start syllable
  const start = weightedRandom(data.start, data.frequency);
  if (!start) return null;
  syllables.push(start);

  // How many middle syllables?
  // Leave room for end syllable when we have end data and target ≥ 2
  const hasEnd   = data.end.length > 0 && target >= 2;
  const midCount = Math.max(0, target - (hasEnd ? 2 : 1));

  for (let i = 0; i < midCount; i++) {
    // Prefer real middle syllables; fall back to start syllables
    const pool = data.middle.length > 0 ? data.middle : data.start;
    const mid  = weightedRandom(pool, data.frequency);
    if (mid) syllables.push(mid);
  }

  // Add end syllable
  if (hasEnd) {
    const end = weightedRandom(data.end, data.frequency);
    if (end) syllables.push(end);
  }

  return { syllables, word: syllables.join('') };
}

/**
 * Markov Chain generation:
 * Walks bigram transition table from a random start syllable.
 * Stop probability increases after minSyllables is reached.
 *
 * @param {object} data
 * @param {number} minSyllables
 * @param {number} maxSyllables
 * @returns {{ syllables: string[], word: string } | null}
 */
function generateMarkov(data, minSyllables, maxSyllables) {
  if (!data || data.start.length === 0) return null;

  const min = Math.max(1, minSyllables);
  const max = Math.max(min, maxSyllables);

  // Begin from a start syllable
  const first = weightedRandom(data.start, data.frequency);
  if (!first) return null;

  const syllables = [first];
  let   current   = first;

  for (let step = 1; step < max; step++) {
    // Consider stopping once we've hit the minimum
    if (syllables.length >= min) {
      // Stop probability ramps up linearly from 30 % to 75 %
      const excess   = syllables.length - min;
      const stopProb = 0.30 + excess * 0.15;
      if (Math.random() < stopProb) break;
    }

    const next = markovNext(data.markov[current]);
    if (!next) break;

    syllables.push(next);
    current = next;
  }

  return { syllables, word: syllables.join('') };
}

/**
 * Free-position Rule-Based generation:
 * Ignores start/middle/end distinction — all syllables drawn from `data.all`.
 * Useful for merged language pools or experimental generation.
 *
 * @param {object} data
 * @param {number} minSyllables
 * @param {number} maxSyllables
 * @returns {{ syllables: string[], word: string } | null}
 */
function generateFreePosition(data, minSyllables, maxSyllables) {
  if (!data || data.all.length === 0) return null;

  const min    = Math.max(1, minSyllables);
  const max    = Math.max(min, maxSyllables);
  const target = min + Math.floor(Math.random() * (max - min + 1));

  const syllables = [];
  for (let i = 0; i < target; i++) {
    const syl = weightedRandom(data.all, data.frequency);
    if (syl) syllables.push(syl);
  }

  return syllables.length > 0
    ? { syllables, word: syllables.join('') }
    : null;
}

/**
 * Free-position Markov generation:
 * Like generateMarkov but uses `data.all` for the seed syllable
 * when no dedicated start pool exists (e.g. after language merge).
 *
 * @param {object} data
 * @param {number} minSyllables
 * @param {number} maxSyllables
 * @returns {{ syllables: string[], word: string } | null}
 */
function generateFreeMarkov(data, minSyllables, maxSyllables) {
  if (!data || data.all.length === 0) return null;

  const min  = Math.max(1, minSyllables);
  const max  = Math.max(min, maxSyllables);

  // Fall back to `all` pool when `start` is unavailable
  const seedPool = data.start.length > 0 ? data.start : data.all;
  const first    = weightedRandom(seedPool, data.frequency);
  if (!first) return null;

  const syllables = [first];
  let   current   = first;

  for (let step = 1; step < max; step++) {
    if (syllables.length >= min) {
      const excess   = syllables.length - min;
      const stopProb = 0.30 + excess * 0.15;
      if (Math.random() < stopProb) break;
    }

    // If no transition from current, pick a random syllable from all
    const next = markovNext(data.markov[current])
              ?? weightedRandom(data.all, data.frequency);
    if (!next) break;

    syllables.push(next);
    current = next;
  }

  return { syllables, word: syllables.join('') };
}

/**
 * WordGenerator — High-level API for generating pseudo-words.
 *
 * @example
 *   const gen = new WordGenerator(model, filters);
 *   gen.generate('de', 'markov', 20, 2, 4);
 *   gen.generate('de', 'rule',   20, 2, 4, { ignorePosition: true });
 *   gen.generateFromData(mergedData, 'rule', 20, 2, 4);
 */
export class WordGenerator {
  /**
   * @param {import('./model.js').SyllableModel}         model
   * @param {import('./filters.js').PhonologicalFilters} filters
   */
  constructor(model, filters) {
    this._model   = model;
    this._filters = filters;
  }

  /* ── Internal dispatch ───────────────────────── */

  /**
   * Selects and runs the correct algorithm.
   * @param {object}          data
   * @param {'rule'|'markov'} mode
   * @param {number}          minSyl
   * @param {number}          maxSyl
   * @param {{ ignorePosition?: boolean }} opts
   */
  _run(data, mode, minSyl, maxSyl, opts) {
    const free = opts.ignorePosition === true;
    if (mode === 'markov') {
      return free ? generateFreeMarkov(data, minSyl, maxSyl)
                  : generateMarkov(data, minSyl, maxSyl);
    }
    return free ? generateFreePosition(data, minSyl, maxSyl)
                : generateRuleBased(data, minSyl, maxSyl);
  }

  /* ── Single-word via stored language key ─────── */

  /**
   * Generates a single pseudo-word from a stored language.
   *
   * @param {string}          lang
   * @param {'rule'|'markov'} mode
   * @param {number}          minSyl
   * @param {number}          maxSyl
   * @param {{ ignorePosition?: boolean }} [opts={}]
   * @returns {{ word: string, syllables: string[] } | null}
   */
  generateOne(lang, mode, minSyl, maxSyl, opts = {}) {
    if (!this._model.hasData(lang)) return null;
    return this._fromData(this._model.getData(lang), lang, mode, minSyl, maxSyl, opts);
  }

  /* ── Single-word via external LanguageData ───── */

  /**
   * Generates a single pseudo-word directly from a LanguageData object.
   * Use with model.mergeLanguagePools() for cross-language generation.
   *
   * @param {object}          data
   * @param {'rule'|'markov'} mode
   * @param {number}          minSyl
   * @param {number}          maxSyl
   * @param {{ ignorePosition?: boolean }} [opts={}]
   * @param {string}          [lang='*']  - passed to the filter pipeline
   * @returns {{ word: string, syllables: string[] } | null}
   */
  generateOneFromData(data, mode, minSyl, maxSyl, opts = {}, lang = '*') {
    return this._fromData(data, lang, mode, minSyl, maxSyl, opts);
  }

  /** @private */
  _fromData(data, lang, mode, minSyl, maxSyl, opts) {
    const raw = this._run(data, mode, minSyl, maxSyl, opts);
    if (!raw) return null;

    // Run the full filter pipeline (may remove syllables)
    const filtered = this._filters.apply(raw.syllables, lang);

    // ── BUG FIX (v4): enforce minSyl AFTER filtering ──────────
    // The pipeline (e.g. filterClusterReduction) can silently drop
    // syllables. If the result is below the minimum, we return null
    // so the retry loop in _batch tries again.
    if (filtered.length < Math.max(1, minSyl)) return null;

    // Phonological validity (v3)
    if (!isWordPhonologicallyValid(filtered)) return null;

    // Onset / coda / junction constraints (v4)
    if (!isValidWordBoundaries(filtered)) return null;

    // ── Position annotation (v4) ──────────────────────────────
    // Attach a semantic type label to each syllable so the debug
    // display can show "ver(Start) · ar(Mitte) · tung(Ende)".
    const len = filtered.length;
    const annotated = filtered.map((text, i) => ({
      text,
      type: i === 0
        ? 'start'
        : i === len - 1 && len > 1
          ? 'end'
          : 'middle',
    }));

    return {
      syllables: filtered,  // backward-compatible plain array
      annotated,            // [{text, type}] — used by debug UI
      word: filtered.join(''),
    };
  }

  /**
   * Generates `count` words using the v4 weighted-length distribution.
   * Falls back gracefully to rule-based when no v4 data is available.
   *
   * @param {string}          lang
   * @param {'rule'|'markov'} mode
   * @param {number}          count
   * @param {number}          minSyl
   * @param {number}          maxSyl
   * @param {{ ignorePosition?: boolean, lengthMode?: 'weighted'|'minmax'|'random',
   *            category?: string, maxAttempts?: number }} [opts={}]
   * @returns {{ word: string, syllables: string[] }[]}
   */
  generateWeighted(lang, mode, count, minSyl, maxSyl, opts = {}) {
    if (!this._model.hasData(lang)) return [];

    const v4     = this._model.getV4Data?.(lang);
    const data   = this._model.getData(lang);
    const catData = opts.category && opts.category !== 'any'
      ? this._model._categoryData?.[lang]?.[opts.category]
      : null;

    // If category pool is available and large enough, use it
    const useData = (catData && (catData.positions?.start?.length ?? 0) >= 20)
      ? {
          start:     catData.positions.start,
          middle:    catData.positions.middle,
          end:       catData.positions.end,
          all:       catData.positions.all,
          frequency: catData.frequency,
          markov:    catData.markov,
        }
      : data;

    const nameLengths = v4?.nameLengths ?? {};

    return this._batch(useData, lang, mode, count, minSyl, maxSyl, {
      ...opts,
      _nameLengths: nameLengths,
    });
  }

  /** @private — overrides target length when nameLengths distribution is available */
  _runWithLength(data, mode, minSyl, maxSyl, opts) {
    const nameLengths = opts._nameLengths;
    const free        = opts.ignorePosition === true;

    if (nameLengths && Object.keys(nameLengths).length > 0
        && opts.lengthMode !== 'random' && opts.lengthMode !== 'minmax') {
      // Sample target length from model distribution
      const target = sampleWordLength(nameLengths, minSyl, maxSyl);
      // Generate with fixed target length
      if (mode === 'markov') {
        return free
          ? generateFreeMarkov(data, target, target)
          : generateMarkov(data, target, target);
      }
      return free
        ? generateFreePosition(data, target, target)
        : generateRuleBased(data, target, target);
    }

    return this._run(data, mode, minSyl, maxSyl, opts);
  }

  /* ── Batch via stored language ───────────────── */

  /**
   * Generates `count` unique pseudo-words from a stored language.
   */
  generate(lang, mode, count, minSyl, maxSyl, opts = {}) {
    if (!this._model.hasData(lang)) return [];
    return this._batch(this._model.getData(lang), lang, mode, count, minSyl, maxSyl, opts);
  }

  /* ── Batch via external LanguageData ─────────── */

  /**
   * Generates `count` unique pseudo-words from a pre-built LanguageData.
   * Primary entry point when using merged pools.
   *
   * @param {object}          data
   * @param {'rule'|'markov'} mode
   * @param {number}          count
   * @param {number}          minSyl
   * @param {number}          maxSyl
   * @param {{ ignorePosition?: boolean, maxAttempts?: number }} [opts={}]
   * @param {string}          [lang='*']
   * @returns {{ word: string, syllables: string[] }[]}
   */
  generateFromData(data, mode, count, minSyl, maxSyl, opts = {}, lang = '*') {
    if (!data) return [];
    return this._batch(data, lang, mode, count, minSyl, maxSyl, opts);
  }

  /** @private */
  _batch(data, lang, mode, count, minSyl, maxSyl, opts) {
    const results     = [];
    const seen        = new Set();
    const maxAttempts = opts.maxAttempts ?? 6;
    const hardStop    = count * maxAttempts;
    let   attempts    = 0;

    // Use weighted length if v4 nameLengths available and not overridden
    const hasNameLengths = opts._nameLengths && Object.keys(opts._nameLengths).length > 0;

    while (results.length < count && attempts < hardStop) {
      attempts++;
      const raw = hasNameLengths
        ? this._runWithLength(data, mode, minSyl, maxSyl, opts)
        : this._run(data, mode, minSyl, maxSyl, opts);
      if (!raw) continue;

      const filtered = this._filters.apply(raw.syllables, lang);
      if (filtered.length < Math.max(1, minSyl)) continue;
      if (!isWordPhonologicallyValid(filtered)) continue;
      if (!isValidWordBoundaries(filtered)) continue;

      const word = filtered.join('');
      if (!word || seen.has(word)) continue;

      const len = filtered.length;
      const annotated = filtered.map((text, i) => ({
        text,
        type: i === 0 ? 'start' : i === len - 1 && len > 1 ? 'end' : 'middle',
      }));

      seen.add(word);
      results.push({ syllables: filtered, annotated, word });
    }

    return results;
  }
}
