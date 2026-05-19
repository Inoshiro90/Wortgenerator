/**
 * js/utils/weighted.js
 *
 * Weighted random selection utilities.
 * Adapted from Namensgenerator-V2/js/utils.js.
 */

import { rng } from './rng.js';

/**
 * Roulette-wheel weighted random selection.
 * Falls back to uniform distribution when all weights are 0.
 *
 * @template T
 * @param {T[]}             items
 * @param {(item: T) => number} getWeight
 * @returns {T|null}
 */
export function weightedRandom(items, getWeight) {
  if (!items || items.length === 0) return null;

  const weights = items.map(item => Math.max(0, getWeight(item)));
  const total   = weights.reduce((s, w) => s + w, 0);

  // Uniform fallback when all weights are zero
  if (total === 0) return items[Math.floor(rng() * items.length)];

  let threshold = rng() * total;
  for (let i = 0; i < items.length; i++) {
    threshold -= weights[i];
    if (threshold <= 0) return items[i];
  }
  return items[items.length - 1];
}

/**
 * Picks a random element from an array (uniform distribution).
 * @template T
 * @param {T[]} arr
 * @returns {T|null}
 */
export function randomPick(arr) {
  if (!arr || arr.length === 0) return null;
  return arr[Math.floor(rng() * arr.length)];
}

/**
 * Picks a random integer in [min, max] inclusive.
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
export function randomInt(min, max) {
  return Math.floor(rng() * (max - min + 1)) + min;
}

/**
 * Weighted pick from a syllable array using a frequency map.
 * Items not in the map get weight 1.
 *
 * @param {string[]}                   items
 * @param {{ [syl: string]: number }}  freq
 * @returns {string|null}
 */
export function weightedSyllable(items, freq) {
  return weightedRandom(items, s => (freq[s] ?? 1));
}

/**
 * Follows Markov transitions from a state.
 * @param {{ [to: string]: number }|undefined} transitions
 * @returns {string|null}
 */
export function markovNext(transitions) {
  if (!transitions) return null;
  const nexts   = Object.keys(transitions);
  const weights = Object.values(transitions);
  if (nexts.length === 0) return null;
  return weightedRandom(nexts, (_, i) => weights[i]);
}
