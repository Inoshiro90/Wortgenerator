/**
 * model-v2-loader.js
 *
 * Browser-side loader for pre-built v2.0.0 language models.
 *
 * Replaces live .tex parsing with a simple fetch() of a static JSON file.
 * The SyllableModel API remains unchanged — only the ingestion path differs.
 *
 * ── v2 model format ────────────────────────────────────────────────────────
 *
 *  {
 *    "_meta": { "version": "2.0.0", "language": "de", … },
 *    "positions": {
 *      "start":  string[],
 *      "middle": string[],
 *      "end":    string[],
 *      "all":    string[]
 *    },
 *    "frequency": { [syl: string]: number },
 *    "markov":    { [from: string]: { [to: string]: number } }
 *  }
 *
 * ── Integration with SyllableModel ─────────────────────────────────────────
 *
 *  SyllableModel.import() expects the legacy format keyed by language code:
 *
 *    { "de": { start, middle, end, all, frequency, markov, wordCount } }
 *
 *  importV2() adapts the new format to this shape and calls import().
 *
 * ── Usage ───────────────────────────────────────────────────────────────────
 *
 *  // In app.js — replace the existing parseHyphenationPatterns path:
 *
 *  import { loadPrebuiltModel } from './model-v2-loader.js';
 *
 *  // On page load (or profile creation):
 *  const profileId = profiles.create('Deutsch (1901)');
 *  await loadPrebuiltModel('models/de-1901-v2.json', profileId, model);
 */

import { SyllableModel } from './model.js';

/* ─────────────────────────────────────────────────────────────────────────────
   loadPrebuiltModel
   ───────────────────────────────────────────────────────────────────────────── */

/**
 * Fetches a pre-built v2.0.0 JSON model and injects it into a SyllableModel
 * under the given profile ID.
 *
 * @param {string}        url       - URL of the model JSON (relative or absolute)
 * @param {string}        profileId - Target profile key in the SyllableModel
 * @param {SyllableModel} model     - The shared SyllableModel instance
 * @returns {Promise<ModelLoadResult>}
 *
 * @throws {Error} If the fetch fails or the JSON is malformed.
 */
export async function loadPrebuiltModel(url, profileId, model) {
  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`Failed to load model from "${url}": HTTP ${resp.status}`);
  }

  const data = await resp.json();
  return importV2(data, profileId, model);
}

/**
 * Synchronous variant — use when the JSON is already in memory
 * (e.g. bundled as a JS module, or retrieved via other means).
 *
 * @param {object}        data      - Parsed v2 model JSON
 * @param {string}        profileId - Target profile key
 * @param {SyllableModel} model     - The shared SyllableModel instance
 * @returns {ModelLoadResult}
 */
export function importV2(data, profileId, model) {
  _assertV2(data);

  const meta = data._meta;
  const pos  = data.positions;

  // Adapt v2 format to the shape SyllableModel.import() expects.
  // SyllableModel.import() reads:  { [lang]: { start, middle, end, all,
  //                                            frequency, markov, wordCount } }
  const legacy = {
    [profileId]: {
      start:     pos.start  ?? [],
      middle:    pos.middle ?? [],
      end:       pos.end    ?? [],
      all:       pos.all    ?? [],
      frequency: data.frequency ?? {},
      markov:    data.markov    ?? {},
      wordCount: meta.stats?.wordCount ?? pos.all?.length ?? 0,
      rejected:  meta.stats?.rejected  ?? { noVowel: 0, cluster: 0 },
    },
  };

  model.import(legacy);

  return {
    profileId,
    language:    meta.language,
    orthography: meta.orthography,
    version:     meta.version,
    stats:       model.getStats(profileId),
  };
}

/* ─────────────────────────────────────────────────────────────────────────────
   Validation helper
   ───────────────────────────────────────────────────────────────────────────── */

/**
 * Asserts that a parsed JSON object looks like a v2 model.
 * Throws a descriptive error if validation fails.
 *
 * @param {unknown} data
 */
function _assertV2(data) {
  if (!data || typeof data !== 'object') {
    throw new Error('Model JSON must be an object');
  }
  if (!data._meta) {
    throw new Error('Model JSON missing "_meta" block');
  }
  const v = data._meta.version;
  if (!v || !v.startsWith('2.')) {
    throw new Error(`Expected model version 2.x, got "${v}"`);
  }
  if (!data.positions || !Array.isArray(data.positions.start)) {
    throw new Error('Model JSON missing "positions.start" array');
  }
  if (typeof data.frequency !== 'object') {
    throw new Error('Model JSON missing "frequency" map');
  }
  if (typeof data.markov !== 'object') {
    throw new Error('Model JSON missing "markov" map');
  }
}

/* ─────────────────────────────────────────────────────────────────────────────
   Types
   ───────────────────────────────────────────────────────────────────────────── */

/**
 * @typedef {Object} ModelLoadResult
 * @property {string} profileId
 * @property {string} language
 * @property {string} orthography
 * @property {string} version
 * @property {object} stats        - from SyllableModel.getStats()
 */
