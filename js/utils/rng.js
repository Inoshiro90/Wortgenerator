/**
 * js/utils/rng.js
 *
 * Seeded PRNG (Mulberry32) + global RNG state.
 * Adapted from Namensgenerator-V2/js/utils.js.
 *
 * The global `rng` is used by all random operations in the generator.
 * Swap it via setRNG() to enable reproducible / seeded generation.
 */

/**
 * Creates a seeded pseudo-random number generator (Mulberry32).
 * Same seed always produces the same sequence.
 *
 * @param {number|string} seed
 * @returns {() => number}  Returns values in [0, 1)
 */
export function createSeededRNG(seed) {
  if (typeof seed === 'string') {
    // djb2 string hash
    seed = seed.split('').reduce(
      (h, c) => Math.imul(31, h) + c.charCodeAt(0) | 0,
      5381
    );
  }
  let s = seed >>> 0;
  return function mulberry32() {
    s += 0x6D2B79F5;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** @type {() => number} */
export let rng = Math.random;

/** Replace the global RNG (e.g. with a seeded version). */
export function setRNG(newRng) { rng = newRng; }

/** Reset the global RNG to Math.random. */
export function resetRNG() { rng = Math.random; }
