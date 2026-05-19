/**
 * js/utils.js
 *
 * Shared utilities for the Wortgenerator.
 *
 * Ported and adapted from Namensgenerator-V2/js/utils.js:
 *  - createSeededRNG  (Mulberry32 PRNG)
 *  - setRNG / resetRNG
 *  - weightedRandom   (Roulette-Wheel, generic weight function)
 *  - randomPick
 *  - randomInt
 *
 * Plus project-specific helpers:
 *  - normalizeName, capitalize
 *  - formatNumber, debounce, isValidJSON
 *  - extractPrefixLetters  (from model syllable data)
 */

/* ─────────────────────────────────────────────────────────
   Seeded PRNG  (Mulberry32)
   ───────────────────────────────────────────────────────── */

/**
 * Creates a seeded PRNG.  Same seed → same sequence.
 * @param {number|string} seed
 * @returns {() => number}  values in [0, 1)
 */
export function createSeededRNG(seed) {
  if (typeof seed === 'string') {
    seed = seed.split('').reduce((h, c) => Math.imul(31, h) + c.charCodeAt(0) | 0, 5381);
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

/** Replace the global RNG (e.g. with a seeded one). */
export function setRNG(fn) { rng = fn; }

/** Reset to Math.random. */
export function resetRNG() { rng = Math.random; }

/* ─────────────────────────────────────────────────────────
   Weighted random selection  (Roulette-Wheel)
   ───────────────────────────────────────────────────────── */

/**
 * Picks one item from `items`, weighted by `getWeight(item)`.
 *
 * Falls back to uniform random if all weights are 0.
 *
 * @template T
 * @param {T[]} items
 * @param {(item: T) => number} getWeight
 * @returns {T | null}
 */
export function weightedRandom(items, getWeight) {
  if (!items || items.length === 0) return null;

  const weights = items.map(i => Math.max(0, getWeight(i)));
  const total   = weights.reduce((s, w) => s + w, 0);

  if (total === 0) return items[Math.floor(rng() * items.length)];

  let threshold = rng() * total;
  for (let i = 0; i < items.length; i++) {
    threshold -= weights[i];
    if (threshold <= 0) return items[i];
  }
  return items[items.length - 1];
}

/**
 * Picks uniformly from an array.
 * @template T
 * @param {T[]} arr
 * @returns {T | null}
 */
export function randomPick(arr) {
  if (!arr || arr.length === 0) return null;
  return arr[Math.floor(rng() * arr.length)];
}

/**
 * Random integer in [min, max] inclusive.
 */
export function randomInt(min, max) {
  return Math.floor(rng() * (max - min + 1)) + min;
}

/* ─────────────────────────────────────────────────────────
   Name normalisation
   ───────────────────────────────────────────────────────── */

export function capitalize(str) {
  if (!str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1).toLowerCase();
}

/**
 * Normalises a generated word: trim, lowercase body, capitalise first letter.
 */
export function normalizeName(name) {
  if (!name) return '';
  return name.trim().replace(/\s+/g, ' ').split(' ').map(capitalize).join(' ');
}

/* ─────────────────────────────────────────────────────────
   Model helpers
   ───────────────────────────────────────────────────────── */

/**
 * Extracts all first characters from syllable prefix pools.
 * Used to populate the "starting letter" picker.
 *
 * @param {object|null} syllableData  - model.positions object
 * @returns {string[]}  sorted uppercase letters
 */
export function extractPrefixLetters(syllableData) {
  if (!syllableData?.start) return [];
  const chars = new Set();
  for (const syl of syllableData.start) {
    if (syl && syl.length > 0) chars.add(syl[0].toUpperCase());
  }
  return [...chars].sort((a, b) => a.localeCompare(b, 'de'));
}

/* ─────────────────────────────────────────────────────────
   General helpers
   ───────────────────────────────────────────────────────── */

export function formatNumber(n) {
  return Number(n).toLocaleString('de-DE');
}

export function debounce(fn, delay) {
  let timer;
  return function (...args) {
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), delay);
  };
}

export function isValidJSON(str) {
  try { JSON.parse(str); return true; } catch { return false; }
}
