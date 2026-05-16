/**
 * model-v3-loader.js
 *
 * Browser-side loader for v2 and v3 language models.
 *
 * Extends model-v2-loader.js with:
 *  - v3 category data hydration
 *  - in-memory model library  (ModelLibrary)
 *  - JSON file drag-and-drop / FileReader import
 *  - version auto-detection (v2 vs v3)
 *
 * The SyllableModel.import() interface is unchanged.
 * Category data is stored in a parallel structure on the model instance.
 */

/* ─────────────────────────────────────────────────────────────────────────────
   loadPrebuiltModel  (replaces the v2 version — fully backward-compatible)
   ───────────────────────────────────────────────────────────────────────────── */

/**
 * Fetches a pre-built JSON model and loads it.
 *
 * @param {string} url
 * @param {string} profileId
 * @param {import('./model.js').SyllableModel} model
 * @returns {Promise<ModelLoadResult>}
 */
export async function loadPrebuiltModel(url, profileId, model) {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`HTTP ${resp.status} loading "${url}"`);
  const data = await resp.json();
  return importModelData(data, profileId, model);
}

/**
 * Loads a model from a File object (drag-and-drop or <input type="file">).
 *
 * @param {File}   file
 * @param {string} profileId
 * @param {import('./model.js').SyllableModel} model
 * @returns {Promise<ModelLoadResult>}
 */
export async function loadModelFromFile(file, profileId, model) {
  const text = await file.text();
  let data;
  try { data = JSON.parse(text); }
  catch { throw new Error(`"${file.name}" is not valid JSON`); }
  return importModelData(data, profileId, model);
}

/* ─────────────────────────────────────────────────────────────────────────────
   importModelData  — core adapter (handles v2 + v3)
   ───────────────────────────────────────────────────────────────────────────── */

/**
 * @param {object} data       - Parsed JSON
 * @param {string} profileId
 * @param {import('./model.js').SyllableModel} model
 * @returns {ModelLoadResult}
 */
export function importModelData(data, profileId, model) {
  _assertModel(data);

  const meta    = data._meta;
  const version = meta.version ?? '2.0.0';
  const isV3    = version.startsWith('3.');
  const isV4    = version.startsWith('4.');

  // v4 models use a flat structure — delegate to SyllableModel.importV4()
  if (isV4) {
    model.importV4(data, profileId);
  } else {
    // v2 / v3: adapt to SyllableModel.import() legacy shape
    const pos    = data.positions;
    const legacy = {
      [profileId]: {
        start:     pos.start     ?? [],
        middle:    pos.middle    ?? [],
        end:       pos.end       ?? [],
        all:       pos.all       ?? [],
        frequency: data.frequency ?? {},
        markov:    data.markov    ?? {},
        wordCount: meta.stats?.wordCount ?? 0,
        rejected:  meta.stats?.rejected  ?? { noVowel: 0, cluster: 0 },
      },
    };
    model.import(legacy);

    // v3 category data
    if ((isV3 || isV4) && data.categories) {
      if (!model._categoryData) model._categoryData = {};
      model._categoryData[profileId] = data.categories;
    }
  }

  return {
    profileId,
    language:    meta.language    ?? 'unknown',
    orthography: meta.orthography ?? '',
    label:       meta.label       ?? meta.language ?? profileId,
    version,
    categories:  Object.keys(data.categories ?? {}),
    flags:       Object.keys(data.flags ?? {}),
    stats:       model.getStats(profileId),
  };
}

/* ─────────────────────────────────────────────────────────────────────────────
   ModelLibrary  — in-browser model registry
   ───────────────────────────────────────────────────────────────────────────── */

/**
 * Maintains a registry of loaded model metadata for the UI.
 * Does NOT hold model data itself — that lives in SyllableModel.
 */
export class ModelLibrary {
  constructor() {
    /** @type {Map<string, ModelLoadResult>} */
    this._entries = new Map();
  }

  register(result) {
    this._entries.set(result.profileId, result);
  }

  get(profileId) { return this._entries.get(profileId); }

  getAll() { return [...this._entries.values()]; }

  has(profileId) { return this._entries.has(profileId); }

  remove(profileId) { this._entries.delete(profileId); }

  /** Returns the profileId for a given language code, or null. */
  findByLanguage(lang) {
    for (const [id, entry] of this._entries) {
      if (entry.language === lang) return id;
    }
    return null;
  }
}

/* ─────────────────────────────────────────────────────────────────────────────
   getCategoryPool  — resolve category-scoped syllable data at runtime
   ───────────────────────────────────────────────────────────────────────────── */

/**
 * Returns position pools and markov for the requested category.
 * Falls back to global model data if the category is missing or too small.
 *
 * @param {import('./model.js').SyllableModel} model
 * @param {string} profileId
 * @param {string|null} category   - e.g. 'NOUN', 'VERB', or null/'any'
 * @returns {{ start: string[], middle: string[], end: string[], all: string[],
 *             frequency: object, markov: object, isFallback: boolean }}
 */
export function getCategoryPool(model, profileId, category) {
  const global = model._data?.[profileId];
  const catData = model._categoryData?.[profileId]?.[category];

  const MIN_POOL = 50;
  const useCat   = catData &&
    (catData.positions?.start?.length ?? 0) >= MIN_POOL &&
    category && category !== 'any';

  if (useCat) {
    return {
      start:      catData.positions.start,
      middle:     catData.positions.middle,
      end:        catData.positions.end,
      all:        catData.positions.all,
      frequency:  catData.frequency,
      markov:     catData.markov,
      isFallback: false,
    };
  }

  // Global fallback.
  return {
    start:      global?.start     ?? [],
    middle:     global?.middle    ?? [],
    end:        global?.end       ?? [],
    all:        global?.all       ?? [],
    frequency:  global?.frequency ?? {},
    markov:     global?.markov    ?? {},
    isFallback: !useCat,
  };
}

/* ─────────────────────────────────────────────────────────────────────────────
   Validation
   ───────────────────────────────────────────────────────────────────────────── */

function _assertModel(data) {
  if (!data || typeof data !== 'object')
    throw new Error('Model JSON must be an object');
  if (!data._meta)
    throw new Error('Model JSON missing "_meta" block');
  if (!data.positions || !Array.isArray(data.positions.start))
    throw new Error('Model JSON missing "positions.start"');
  if (typeof data.frequency !== 'object')
    throw new Error('Model JSON missing "frequency" map');
  if (typeof data.markov !== 'object')
    throw new Error('Model JSON missing "markov" map');
  // v4 models may have an empty frequency/markov initially — that is valid
}

/* ─────────────────────────────────────────────────────────────────────────────
   Types
   ───────────────────────────────────────────────────────────────────────────── */

/**
 * @typedef {Object} ModelLoadResult
 * @property {string}   profileId
 * @property {string}   language
 * @property {string}   orthography
 * @property {string}   label
 * @property {string}   version
 * @property {string[]} categories
 * @property {object}   stats
 */
