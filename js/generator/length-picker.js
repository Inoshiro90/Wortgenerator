/**
 * js/generator/length-picker.js
 *
 * Determines target word length (in syllables) using one of four modes.
 * Adapted from Namensgenerator-V2/js/generator.js :: pickNameLength().
 *
 * Modes:
 *   'weighted' — sample from model's nameLengths probability distribution
 *   'fixed'    — exact syllable count chosen by user
 *   'range'    — uniform random within [min, max]
 *   'random'   — uniform random ignoring model probabilities
 */

import { weightedRandom, randomPick, randomInt } from '../utils/weighted.js';

/**
 * Returns all syllable-count values defined in nameLengths, sorted ascending.
 * This is the single source of truth for which lengths exist in the model.
 *
 * @param {object|null} nameLengths  - { "3": {count, probability}, … }
 * @returns {number[]}
 */
export function getValidLengths(nameLengths) {
  if (!nameLengths) return [];
  return Object.keys(nameLengths).map(Number).sort((a, b) => a - b);
}

/**
 * Picks the target number of syllables for one word.
 *
 * @param {object|null} nameLengths  - from model, may be null/empty
 * @param {object} opts
 * @param {'weighted'|'fixed'|'range'|'random'} [opts.lengthMode='weighted']
 * @param {number} [opts.fixedLength=3]
 * @param {number} [opts.minLength=2]
 * @param {number} [opts.maxLength=5]
 * @returns {number}
 */
export function pickSyllableCount(nameLengths, opts = {}) {
  const {
    lengthMode  = 'weighted',
    fixedLength = 3,
    minLength   = 2,
    maxLength   = 5,
  } = opts;

  const valid = getValidLengths(nameLengths);

  switch (lengthMode) {

    // ── Fixed: closest existing length to the requested value ────────────
    case 'fixed': {
      const target = Math.max(1, fixedLength);
      if (valid.length === 0) return target;
      return valid.reduce((best, l) =>
        Math.abs(l - target) < Math.abs(best - target) ? l : best
      );
    }

    // ── Range: weighted within [min, max] ─────────────────────────────────
    // Uses model probabilities for lengths that fall within the range.
    // Falls back to uniform random if no model lengths are in range.
    case 'range': {
      const lo = Math.min(minLength, maxLength);
      const hi = Math.max(minLength, maxLength);

      if (nameLengths && Object.keys(nameLengths).length > 0) {
        const inRange = Object.entries(nameLengths)
          .filter(([k]) => { const n = parseInt(k, 10); return n >= lo && n <= hi; })
          .map(([k, v]) => ({ len: parseInt(k, 10), prob: v.probability ?? v.count ?? 1 }));

        if (inRange.length > 0) {
          const picked = weightedRandom(inRange, e => e.prob);
          if (picked) return picked.len;
        }
      }

      // Fallback: closest valid length, or raw uniform random
      if (valid.length > 0) {
        const inValid = valid.filter(l => l >= lo && l <= hi);
        if (inValid.length > 0) return randomPick(inValid);
        return valid.reduce((best, l) => {
          const midRange = (lo + hi) / 2;
          return Math.abs(l - midRange) < Math.abs(best - midRange) ? l : best;
        });
      }
      return randomInt(lo, hi);
    }

    // ── Weighted: sample from full model distribution ─────────────────────
    case 'weighted': {
      if (!nameLengths || Object.keys(nameLengths).length === 0) {
        return randomInt(minLength, maxLength);
      }
      const entries = Object.entries(nameLengths)
        .map(([k, v]) => ({ len: parseInt(k, 10), prob: v.probability ?? v.count ?? 1 }));
      const picked = weightedRandom(entries, e => e.prob);
      return picked ? picked.len : randomInt(minLength, maxLength);
    }

    // ── Random: uniform over model lengths (ignores probabilities) ────────
    case 'random':
    default: {
      if (valid.length === 0) return randomInt(minLength, maxLength);
      return randomPick(valid) ?? randomInt(minLength, maxLength);
    }
  }
}
