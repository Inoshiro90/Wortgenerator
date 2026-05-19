/**
 * generator.js — Probabilistic Word Generator (v4)
 *
 * Adapted from Namensgenerator-V2/js/generator.js.
 *
 * Length modes (matches Namensgenerator-V2's pickNameLength):
 *   weighted  — sample from model's nameLengths distribution
 *   fixed     — exact syllable count
 *   range     — min/max with weighted selection within range
 *   random    — uniform random from valid model lengths
 *
 * Starting-letter filter with retry + convergence limit.
 * Seeded RNG support via setRNG() from utils.js.
 */

import { isWordPhonologicallyValid, isValidWordBoundaries } from './filters.js';
import { weightedRandom, randomPick, randomInt, rng, normalizeName } from './utils.js';

/* ─────────────────────────────────────────────────────────
   Length selection  (4 modes, source: Namensgenerator-V2)
   ───────────────────────────────────────────────────────── */

/**
 * Returns all syllable lengths present in nameLengths, sorted ascending.
 * @param {object|null} nameLengths
 * @returns {number[]}
 */
function getValidLengths(nameLengths) {
  if (!nameLengths) return [];
  return Object.keys(nameLengths).map(Number).sort((a, b) => a - b);
}

/**
 * Picks a target syllable count according to the chosen length mode.
 *
 * @param {object|null} nameLengths  - model.nameLengths
 * @param {object}      opts
 * @param {string}  [opts.lengthMode='weighted']  weighted | fixed | range | random
 * @param {number}  [opts.fixedLength=3]
 * @param {number}  [opts.minLength=2]
 * @param {number}  [opts.maxLength=5]
 * @returns {number}
 */
function pickWordLength(nameLengths, opts = {}) {
  const {
    lengthMode  = 'weighted',
    fixedLength = 3,
    minLength   = 2,
    maxLength   = 5,
  } = opts;

  const valid = getValidLengths(nameLengths);

  switch (lengthMode) {
    case 'fixed': {
      if (valid.length === 0) return Math.max(1, fixedLength);
      const target = Math.max(1, fixedLength);
      return valid.reduce((best, l) =>
        Math.abs(l - target) < Math.abs(best - target) ? l : best
      );
    }

    case 'range': {
      const lo = Math.min(minLength, maxLength);
      const hi = Math.max(minLength, maxLength);
      const inRange = valid.filter(l => l >= lo && l <= hi);
      if (inRange.length > 0) {
        // Weighted selection within range if possible
        if (nameLengths) {
          const entries = inRange.map(l => [String(l), nameLengths[String(l)] ?? { probability: 1 }]);
          const picked  = weightedRandom(entries, ([, v]) => v.probability ?? v.count ?? 1);
          if (picked) return parseInt(picked[0], 10);
        }
        return randomPick(inRange);
      }
      if (valid.length > 0) return randomPick(valid);
      return randomInt(lo, hi);
    }

    case 'weighted': {
      if (!nameLengths || valid.length === 0) return randomInt(2, 4);
      const entries = Object.entries(nameLengths);
      const picked  = weightedRandom(entries, ([, v]) => v.probability ?? v.count ?? 1);
      return picked ? parseInt(picked[0], 10) : valid[0];
    }

    case 'random':
    default: {
      if (valid.length === 0) return randomInt(2, 5);
      return randomPick(valid);
    }
  }
}

/* ─────────────────────────────────────────────────────────
   Core syllable-selection helpers
   ───────────────────────────────────────────────────────── */

/**
 * Weighted pick from a syllable pool using the frequency map.
 */
function pickWeighted(pool, freq) {
  if (!pool || pool.length === 0) return null;
  return weightedRandom(pool, s => freq?.[s] ?? 1);
}

/**
 * Follows one Markov transition from the given state.
 */
function markovNext(transitions) {
  if (!transitions) return null;
  const nexts   = Object.keys(transitions);
  if (nexts.length === 0) return null;
  return weightedRandom(nexts, s => transitions[s]);
}

/* ─────────────────────────────────────────────────────────
   Rule-based generation:  start → [middle*] → end
   ───────────────────────────────────────────────────────── */

function generateRuleBased(data, targetLen) {
  if (!data?.start?.length) return null;

  const syllables    = [];
  const originTypes  = [];  // Problem 10: track data-source pool per syllable

  const start = pickWeighted(data.start, data.frequency);
  if (!start) return null;
  syllables.push(start);
  originTypes.push('start');

  // Fill middle syllables
  if (targetLen > 2 && data.middle?.length) {
    for (let i = 0; i < targetLen - 2; i++) {
      const mid = pickWeighted(data.middle, data.frequency);
      if (mid) { syllables.push(mid); originTypes.push('middle'); }
    }
  }

  // End syllable (only when target ≥ 2)
  if (targetLen >= 2 && data.end?.length) {
    const end = pickWeighted(data.end, data.frequency);
    if (end) { syllables.push(end); originTypes.push('end'); }
  }

  if (syllables.length === 0) return null;
  return { syllables, originTypes, word: syllables.join('') };
}

/* ─────────────────────────────────────────────────────────
   Markov-chain generation
   ───────────────────────────────────────────────────────── */

function generateMarkov(data, targetLen) {
  if (!data?.start?.length) return null;

  const syllables   = [];
  const originTypes = [];  // Problem 10

  let current = pickWeighted(data.start, data.frequency);
  if (!current) return null;
  syllables.push(current);
  originTypes.push('start');

  while (syllables.length < targetLen) {
    const next = markovNext(data.markov?.[current]);
    if (!next) break;
    syllables.push(next);
    // Markov transitions don't have a defined pool; classify by end-membership
    originTypes.push(data.end?.includes(next) ? 'end' : 'middle');
    current = next;

    if (syllables.length >= targetLen - 1 && data.end?.includes(next)) break;
  }

  // If still short, pad with middle syllables
  while (syllables.length < targetLen - 1 && data.middle?.length) {
    const mid = pickWeighted(data.middle, data.frequency);
    if (!mid) break;
    syllables.push(mid);
    originTypes.push('middle');
  }

  // Append end syllable
  if (targetLen >= 2 && syllables.length < targetLen && data.end?.length) {
    const end = pickWeighted(data.end, data.frequency);
    if (end) { syllables.push(end); originTypes.push('end'); }
  }

  if (syllables.length === 0) return null;
  return { syllables, originTypes, word: syllables.join('') };
}

/* ─────────────────────────────────────────────────────────
   Position-free generation (ignorePosition=true)
   ───────────────────────────────────────────────────────── */

function generateFreePosition(data, targetLen) {
  if (!data?.all?.length) return null;
  // Build a reverse-lookup: which pools does each syllable live in?
  const startSet  = new Set(data.start  ?? []);
  const middleSet = new Set(data.middle ?? []);
  const endSet    = new Set(data.end    ?? []);
  const syls = Array.from({ length: targetLen }, () => pickWeighted(data.all, data.frequency)).filter(Boolean);
  if (syls.length === 0) return null;
  // Problem 10: report true origin pool even when ignorePosition is active
  const originTypes = syls.map(s => startSet.has(s) ? 'start' : endSet.has(s) ? 'end' : 'middle');
  return { syllables: syls, originTypes, word: syls.join('') };
}

function generateFreeMarkov(data, targetLen) {
  if (!data?.all?.length) return null;
  const startSet  = new Set(data.start  ?? []);
  const endSet    = new Set(data.end    ?? []);

  const syllables   = [];
  const originTypes = [];  // Problem 10

  let current = pickWeighted(data.all, data.frequency);
  if (!current) return null;
  syllables.push(current);
  originTypes.push(startSet.has(current) ? 'start' : endSet.has(current) ? 'end' : 'middle');

  while (syllables.length < targetLen) {
    const next = markovNext(data.markov?.[current]) ?? pickWeighted(data.all, data.frequency);
    if (!next) break;
    syllables.push(next);
    originTypes.push(startSet.has(next) ? 'start' : endSet.has(next) ? 'end' : 'middle');
    current = next;
  }

  return { syllables, originTypes, word: syllables.join('') };
}

/* ─────────────────────────────────────────────────────────
   WordGenerator class
   ───────────────────────────────────────────────────────── */

export class WordGenerator {
  /**
   * @param {import('./model.js').SyllableModel}         model
   * @param {import('./filters.js').PhonologicalFilters} filters
   */
  constructor(model, filters) {
    this._model   = model;
    this._filters = filters;
  }

  /* ── Public API ────────────────────────────────────────── */

  /**
   * Generate words from a named profile.
   * Uses v4 nameLengths distribution when available.
   *
   * @param {string}  profileId
   * @param {string}  mode        - 'rule' | 'markov'
   * @param {number}  count
   * @param {number}  minSyl
   * @param {number}  maxSyl
   * @param {object}  [opts]
   * @param {string}  [opts.lengthMode]    - 'weighted'|'fixed'|'range'|'random'
   * @param {number}  [opts.fixedLength]
   * @param {boolean} [opts.ignorePosition]
   * @param {string}  [opts.startLetter]  - optional starting letter filter
   * @returns {Array<{word:string, syllables:string[], annotated:Array}>}
   */
  generate(profileId, mode, count, minSyl, maxSyl, opts = {}) {
    if (!this._model.hasData(profileId)) return [];
    const data       = this._model.getData(profileId);
    const v4         = this._model.getV4Data?.(profileId);
    const nameLengths = v4?.nameLengths ?? null;
    return this._batch(data, profileId, mode, count, minSyl, maxSyl, { ...opts, _nameLengths: nameLengths });
  }

  /**
   * Generate from a pre-built data object (merged pools, etc.)
   */
  generateFromData(data, mode, count, minSyl, maxSyl, opts = {}, profileId = '*') {
    return this._batch(data, profileId, mode, count, minSyl, maxSyl, opts);
  }

  /* ── Private ───────────────────────────────────────────── */

  /**
   * Runs one generation attempt and returns raw {syllables, word} or null.
   */
  _run(data, mode, targetLen, opts) {
    const free = opts.ignorePosition === true;
    if (mode === 'markov') {
      return free ? generateFreeMarkov(data, targetLen) : generateMarkov(data, targetLen);
    }
    return free ? generateFreePosition(data, targetLen) : generateRuleBased(data, targetLen);
  }

  /**
   * Batch generation with retry, dedup, and convergence limit.
   *
   * Problem 3 fix — start-letter pre-seeding:
   *   Instead of generating freely and filtering by start letter afterwards
   *   (wastes up to 90%+ of attempts), we pre-filter data.start to only syllables
   *   beginning with the requested letters BEFORE the generation loop starts.
   *   Every attempt then already produces a word starting with the right letter.
   *   Only deduplication and phonotactics cause rejections.
   *
   *   Supports both a single startLetter string (legacy) and a Set<string> (new).
   */
  _batch(data, profileId, mode, count, minSyl, maxSyl, opts) {
    const nameLengths = opts._nameLengths ?? null;

    // ── Start-letter pre-seeding ─────────────────────────────────────────
    let effectiveData = data;
    const startLetters = opts.startLetters instanceof Set ? opts.startLetters : null;
    const legacyLetter = (opts.startLetter ?? '').toUpperCase() || null;
    const letterFilter = startLetters ?? (legacyLetter ? new Set([legacyLetter]) : null);
    let letterFilterActive = false;

    if (letterFilter && letterFilter.size > 0 && data.start?.length > 0) {
      const filteredStart = data.start.filter(
        syl => syl.length > 0 && letterFilter.has(syl[0].toUpperCase())
      );
      if (filteredStart.length > 0) {
        effectiveData = { ...data, start: filteredStart };
        letterFilterActive = true;
      } else {
        // No start syllables for requested letters — return early with warning
        typeof console !== 'undefined' && console.warn(
          `[WordGenerator] No start syllables for letters: ${[...letterFilter].join(', ')}. ` +
          `Pool has ${data.start.length} entries. Try different letters or rebuild the model.`
        );
        return [];
      }
    }

    // ── Adaptive retry limits ─────────────────────────────────────────────
    // With pre-seeding, almost no attempts fail due to wrong start letter.
    // Limits only need to absorb phonotactic rejections + deduplication exhaustion.
    const hardMax          = Math.max(count * 40, 400);
    const convergenceLimit = Math.max(count * 8,  80);

    const results         = [];
    const seen            = new Set();
    let attempts          = 0;
    let consecutiveNoNew  = 0;

    while (results.length < count && attempts < hardMax) {
      attempts++;

      const targetLen = pickWordLength(nameLengths, {
        ...opts,
        minLength: minSyl,
        maxLength: maxSyl,
      });

      const raw = this._run(effectiveData, mode, targetLen, opts);
      if (!raw) { consecutiveNoNew++; continue; }

      // Phonotactic filters
      const filtered = this._filters.apply(raw.syllables, profileId);
      if (filtered.length < Math.max(1, minSyl)) { consecutiveNoNew++; continue; }
      if (!isWordPhonologicallyValid(filtered))   { consecutiveNoNew++; continue; }
      if (!isValidWordBoundaries(filtered))        { consecutiveNoNew++; continue; }

      const word = filtered.join('');
      if (!word || word.length < 2) { consecutiveNoNew++; continue; }

      // Safety net: verify first letter even with pre-seeded pool
      if (letterFilterActive && !letterFilter.has(word[0].toUpperCase())) {
        consecutiveNoNew++;
        continue;
      }

      if (seen.has(word)) { consecutiveNoNew++; continue; }

      // Problem 10: annotate with data-source pool origin, not word-position
      const originTypes = raw.originTypes ?? [];
      const annotated = filtered.map((text, i) => ({
        text,
        type: originTypes[i] ?? (i === 0 ? 'start' : i === filtered.length - 1 ? 'end' : 'middle'),
      }));

      seen.add(word);
      results.push({ syllables: filtered, annotated, word });
      consecutiveNoNew = 0;

      if (consecutiveNoNew >= convergenceLimit) {
        typeof console !== 'undefined' && console.debug(
          `[WordGenerator] Convergence after ${attempts} attempts: ${results.length}/${count} words.`
        );
        break;
      }
    }

    return results;
  }
}
