/**
 * model.js — Syllable Data Model
 *
 * Central store for syllable inventories, frequency counts,
 * and Markov-chain bigram transition tables — all keyed by language.
 *
 * New in v3:
 *  - Phonological validation at ingestion (imports from filters.js)
 *  - addPositionedSyllables() — position-aware Liang ingestion
 *  - getRejectionStats()      — debug info (noVowel / cluster counts)
 *  - removeSyllable()         — delete one syllable from all pools
 */

import { isSyllableValid, syllableRejectionReason } from './filters.js';



/* ─────────────────────────────────────────────────────────
   Factory
   ───────────────────────────────────────────────────────── */

/**
 * Internal factory — uses Sets for O(1) deduplication.
 * The public-facing arrays are derived from Sets on demand.
 * @returns {LanguageDataInternal}
 */
function createLanguageData() {
  return {
    // Set-backed unique pools (internal)
    _startSet:  new Set(),
    _middleSet: new Set(),
    _endSet:    new Set(),
    _allSet:    new Set(),

    // Derived arrays (kept in sync after every mutation)
    start:     [],
    middle:    [],
    end:       [],
    all:       [],

    frequency: {},
    markov:    {},
    wordCount: 0,

    // Rejection tracking (new in v3)
    rejected: { noVowel: 0, cluster: 0 },
  };
}

/** Syncs derived arrays from their backing Sets. @param {object} d */
function _syncArrays(d) {
  d.start  = [...d._startSet];
  d.middle = [...d._middleSet];
  d.end    = [...d._endSet];
  d.all    = [...d._allSet];
}

/* ─────────────────────────────────────────────────────────
   SyllableModel
   ───────────────────────────────────────────────────────── */

/**
 * SyllableModel — manages syllable data for multiple languages.
 *
 * @example
 *   const model = new SyllableModel();
 *   model.addWords('de', [['ver','ar','bei','tung'], …]);
 *   model.hasData('de');   // true
 *   model.getStats('de');  // { wordCount: 1, uniqueAll: 4, … }
 */
export class SyllableModel {
  constructor() {
    /** @type {{ [lang: string]: LanguageData }} */
    this._data = {};
  }

  /* ── Internal ────────────────────────────────── */

  /** @param {string} lang */
  _init(lang) {
    if (!this._data[lang]) {
      this._data[lang] = createLanguageData();
    }
  }

  /* ── Mutation ────────────────────────────────── */

  /**
   * Ingests an array of parsed words into a language slot.
   *
   * @param {string}     lang     - Language code ('de', 'en', 'fr', …)
   * @param {string[][]} wordList - Output of parseExplicitHyphenation()
   */
  addWords(lang, wordList) {
    this._init(lang);
    const d = this._data[lang];

    for (const syllables of wordList) {
      if (!syllables || syllables.length === 0) continue;

      // ── Phonological validation at ingestion ──────────────
      // Filter out invalid syllables; track rejection reasons.
      const valid = [];
      for (const syl of syllables) {
        const reason = syllableRejectionReason(syl);
        if (reason) {
          d.rejected[reason] = (d.rejected[reason] || 0) + 1;
        } else {
          valid.push(syl);
        }
      }

      // Skip entire word if fewer than 1 valid syllable remains
      if (valid.length === 0) continue;

      d.wordCount++;
      const len = valid.length;

      // ── Position classification (index-based, correct for explicit \- words) ──
      d._startSet.add(valid[0]);
      if (len > 1) d._endSet.add(valid[len - 1]);
      for (let i = 1; i < len - 1; i++) {
        d._middleSet.add(valid[i]);
      }

      for (const syl of valid) d._allSet.add(syl);

      for (const syl of valid) {
        d.frequency[syl] = (d.frequency[syl] || 0) + 1;
      }

      for (let i = 0; i < len - 1; i++) {
        const from = valid[i];
        const to   = valid[i + 1];
        if (!d.markov[from]) d.markov[from] = {};
        d.markov[from][to] = (d.markov[from][to] || 0) + 1;
      }
    }

    _syncArrays(d);
  }

  /**
   * Removes all data for a single language.
   * @param {string} lang
   */
  clear(lang) {
    delete this._data[lang];
  }

  /** Removes all language data. */
  clearAll() {
    this._data = {};
  }

  /**
   * Ingests position-aware syllables from Liang pattern parsing.
   * Unlike addWords(), this method trusts the parser's position classification
   * (derived from boundary dots) rather than using syllable index within a word.
   *
   * Phonological validation is applied here too.
   *
   * BUG FIX (v5.1):
   *   wordCount is incremented once per accepted unique syllable so that
   *   hasData() returns true for Liang-only profiles. Previously wordCount
   *   stayed at 0 because addPositionedSyllables never touched it, making
   *   the entire profile invisible to getAllStats() and the generator.
   *
   * @param {string} lang
   * @param {Array<{syl: string, pos: 'start'|'middle'|'end'}>} positioned
   */
  addPositionedSyllables(lang, positioned) {
    if (!positioned || positioned.length === 0) return;
    this._init(lang);
    const d = this._data[lang];

    const sizeBefore = d._allSet.size;

    for (const { syl, pos } of positioned) {
      if (!syl) continue;

      // Phonological validation
      const reason = syllableRejectionReason(syl);
      if (reason) {
        d.rejected[reason] = (d.rejected[reason] || 0) + 1;
        continue;
      }

      // Add to correct positional Set
      if (pos === 'start')       d._startSet.add(syl);
      else if (pos === 'end')    d._endSet.add(syl);
      else                       d._middleSet.add(syl);

      d._allSet.add(syl);
      d.frequency[syl] = (d.frequency[syl] || 0) + 1;
    }

    // Increment wordCount by the number of NEW unique syllables added.
    // This allows hasData() and getAllStats() to recognise Liang-only profiles.
    d.wordCount += d._allSet.size - sizeBefore;

    // Markov table is NOT updated here — Liang patterns don't give us
    // reliable bigram sequences. Only addWords() builds Markov tables.
    _syncArrays(d);
  }

  /**
   * Removes a syllable from all pools of a language.
   * Cleans up frequency map and Markov table entries.
   *
   * @param {string} lang
   * @param {string} syl
   */
  removeSyllable(lang, syl) {
    const d = this._data[lang];
    if (!d) return;

    d._startSet.delete(syl);
    d._middleSet.delete(syl);
    d._endSet.delete(syl);
    d._allSet.delete(syl);
    delete d.frequency[syl];

    // Remove from Markov table
    delete d.markov[syl];
    for (const from of Object.keys(d.markov)) {
      delete d.markov[from][syl];
    }

    _syncArrays(d);
  }

  /**
   * Returns rejection statistics for a language.
   * @param {string} lang
   * @returns {{ noVowel: number, cluster: number, total: number } | null}
   */
  getRejectionStats(lang) {
    const d = this._data[lang];
    if (!d) return null;
    const { noVowel = 0, cluster = 0 } = d.rejected;
    return { noVowel, cluster, total: noVowel + cluster };
  }

  /* ── Queries ─────────────────────────────────── */

  /**
   * Returns true if the profile has at least one accepted syllable.
   *
   * BUG FIX (v5.1): previously checked `wordCount > 0`, which was always
   * false for Liang-only profiles because addPositionedSyllables() did not
   * increment wordCount. Now checks _allSet.size so both ingestion paths
   * (addWords + addPositionedSyllables) are recognised correctly.
   *
   * @param {string} lang
   * @returns {boolean}
   */
  hasData(lang) {
    return !!this._data[lang] && this._data[lang]._allSet.size > 0;
  }

  /**
   * Returns a read-only reference to the raw language data.
   * Used internally by the generator.
   *
   * @param {string} lang
   * @returns {LanguageData | null}
   */
  getData(lang) {
    return this._data[lang] || null;
  }

  /**
   * Merges the syllable pools of the specified languages into a single
   * virtual LanguageData object. Does NOT modify stored language data.
   *
   * Rules:
   *  - Pools are unioned via Sets → no cross-language duplicates
   *  - Frequencies are summed (equal weighting across languages)
   *  - Markov tables are merged by summing transition counts
   *  - wordCount is the sum of all included languages
   *
   * The returned object has the same shape as getData() and can be
   * passed directly to the generator.
   *
   * @param {string[]} langs  - Language codes to merge
   * @returns {object | null} - Merged LanguageData or null if no data found
   */
  mergeLanguagePools(langs) {
    const available = langs.filter(l => this.hasData(l));
    if (available.length === 0) return null;
    if (available.length === 1) return this._data[available[0]];

    const merged = createLanguageData();

    for (const lang of available) {
      const d = this._data[lang];

      // Union pools
      for (const s of d._startSet)  merged._startSet.add(s);
      for (const s of d._middleSet) merged._middleSet.add(s);
      for (const s of d._endSet)    merged._endSet.add(s);
      for (const s of d._allSet)    merged._allSet.add(s);

      // Sum frequencies
      for (const [syl, count] of Object.entries(d.frequency)) {
        merged.frequency[syl] = (merged.frequency[syl] || 0) + count;
      }

      // Merge Markov transitions
      for (const [from, transitions] of Object.entries(d.markov)) {
        if (!merged.markov[from]) merged.markov[from] = {};
        for (const [to, count] of Object.entries(transitions)) {
          merged.markov[from][to] = (merged.markov[from][to] || 0) + count;
        }
      }

      merged.wordCount += d.wordCount;
    }

    _syncArrays(merged);
    return merged;
  }

  /**
   * Returns human-readable statistics for a language.
   *
   * @param {string} lang
   * @returns {{
   *   wordCount: number,
   *   uniqueAll: number,
   *   uniqueStart: number,
   *   uniqueMiddle: number,
   *   uniqueEnd: number,
   *   totalSyllables: number,
   * } | null}
   */
  getStats(lang) {
    if (!this._data[lang]) return null;
    const d = this._data[lang];
    return {
      wordCount:      d.wordCount,
      uniqueAll:      d._allSet.size,
      uniqueStart:    d._startSet.size,
      uniqueMiddle:   d._middleSet.size,
      uniqueEnd:      d._endSet.size,
      totalSyllables: d.all.length,  // same as _allSet.size after dedup
    };
  }

  /**
   * Returns stats for every language that has data.
   * @returns {{ [lang: string]: ReturnType<SyllableModel['getStats']> }}
   */
  getAllStats() {
    const result = {};
    for (const lang of Object.keys(this._data)) {
      if (this.hasData(lang)) {
        result[lang] = this.getStats(lang);
      }
    }
    return result;
  }

  /* ── Serialization ───────────────────────────── */

  /**
   * Exports all data to a plain JSON-serializable object.
   * Sets are serialized as arrays.
   * @returns {object}
   */
  export() {
    const out = {};
    for (const [lang, d] of Object.entries(this._data)) {
      out[lang] = {
        start: d.start, middle: d.middle, end: d.end, all: d.all,
        frequency: d.frequency, markov: d.markov,
        wordCount: d.wordCount, rejected: d.rejected,
      };
    }
    return JSON.parse(JSON.stringify(out));
  }

  import(data) {
    const parsed = JSON.parse(JSON.stringify(data));
    for (const [lang, raw] of Object.entries(parsed)) {
      const d     = createLanguageData();
      d.frequency = raw.frequency || {};
      d.markov    = raw.markov    || {};
      d.wordCount = raw.wordCount || 0;
      d.rejected  = raw.rejected  || { noVowel: 0, cluster: 0 };

      for (const s of (raw.start  || [])) d._startSet.add(s);
      for (const s of (raw.middle || [])) d._middleSet.add(s);
      for (const s of (raw.end    || [])) d._endSet.add(s);
      for (const s of (raw.all    || [])) d._allSet.add(s);

      _syncArrays(d);
      this._data[lang] = d;
    }
  }

  /**
   * Imports a v4 (or v3) model JSON object from the browser builder.
   *
   * The v4 format uses a flat structure (not keyed by language):
   *   { _meta, positions, frequency, markov, nameLengths, cvPatterns,
   *     syllableStats, prefixPool, suffixPool, flags, categories }
   *
   * Stores extended v4 statistics alongside the core syllable model data
   * so that the probabilistic generator can access them.
   *
   * @param {object} data   - Parsed v4 model JSON
   * @param {string} profileId  - Key to store this model under
   */
  importV4(data, profileId) {
    const version = data._meta?.version ?? '2.0.0';
    const pos     = data.positions ?? {};

    // Core syllable data — compatible with existing generator
    const d = createLanguageData();
    d.frequency = data.frequency ?? {};
    d.markov    = data.markov    ?? {};
    d.wordCount = data._meta?.stats?.wordCount ?? 0;
    d.rejected  = data._meta?.stats?.rejected  ?? { noVowel: 0, cluster: 0 };

    for (const s of (pos.start  ?? [])) d._startSet.add(s);
    for (const s of (pos.middle ?? [])) d._middleSet.add(s);
    for (const s of (pos.end    ?? [])) d._endSet.add(s);
    for (const s of (pos.all    ?? [])) d._allSet.add(s);

    _syncArrays(d);
    this._data[profileId] = d;

    // v4 extended statistics — stored separately for the probabilistic generator
    if (!this._v4data) this._v4data = {};
    this._v4data[profileId] = {
      version,
      nameLengths:   data.nameLengths   ?? {},
      cvPatterns:    data.cvPatterns    ?? {},
      syllableStats: data.syllableStats ?? {},
      prefixPool:    data.prefixPool    ?? [],
      suffixPool:    data.suffixPool    ?? [],
      flags:         data.flags         ?? {},
      categories:    data.categories    ?? {},
    };

    // Category data (same structure as v3, used by getCategoryPool)
    if (!this._categoryData) this._categoryData = {};
    this._categoryData[profileId] = data.categories ?? {};
  }

  /**
   * Returns v4 extended statistics for a profile, or null.
   * @param {string} profileId
   * @returns {object|null}
   */
  getV4Data(profileId) {
    return this._v4data?.[profileId] ?? null;
  }
}
