/**
 * ModelSerializer.js  —  v3
 *
 * Extends the Phase 1 ModelSerializer with category-aware model building.
 *
 * Each call to addWord() now accepts an optional { category, subcategory }
 * annotation.  The serializer maintains:
 *
 *   1. global model    — same as v2, all words merged
 *   2. per-category models — same structure but scoped to a MorphCategory
 *
 * Output JSON schema v3.0.0:
 *
 *  {
 *    "_meta": { version, language, orthography, created, stats },
 *    "positions": { start[], middle[], end[], all[] },
 *    "frequency":  { syl: count },
 *    "markov":     { from: { to: count } },
 *    "categories": {
 *      "NOUN":      { positions, frequency, markov },
 *      "VERB":      { positions, frequency, markov },
 *      "ADJECTIVE": { … },
 *    }
 *  }
 *
 * Backward compatibility:
 *  The v2 top-level keys (positions, frequency, markov) are preserved.
 *  The browser runtime falls back to them when a requested category
 *  has insufficient data.
 */

'use strict';

const VOWELS_RE = /[aeiouyäöüAEIOUYÄÖÜéàèêâîûœæùìòáíóúýÁÉÍÓÚÀÈÌÒÙÂÊÎÔÛãõñçß]/;
function hasVowel(syl) { return VOWELS_RE.test(syl); }
function maxConsRun(syl) {
  const parts = syl.toLowerCase().split(VOWELS_RE);
  let max = 0;
  for (const p of parts) if (p.length > max) max = p.length;
  return max;
}
function rejectionReason(syl) {
  if (!syl || syl.length === 0 || !hasVowel(syl)) return 'noVowel';
  if (maxConsRun(syl) > 4) return 'cluster';
  return null;
}

const MIN_CATEGORY_WORDS = 20;

class CategoryBucket {
  constructor() {
    this._startSet  = new Set();
    this._middleSet = new Set();
    this._endSet    = new Set();
    this._allSet    = new Set();
    this._frequency = {};
    this._markov    = {};
    this._wordCount = 0;
  }
  addWord(valid) {
    if (!valid || valid.length === 0) return;
    this._wordCount++;
    const n = valid.length;
    this._startSet.add(valid[0]);
    if (n >= 2) this._endSet.add(valid[n - 1]);
    else        this._endSet.add(valid[0]);
    for (let i = 1; i < n - 1; i++) this._middleSet.add(valid[i]);
    for (const s of valid) {
      this._allSet.add(s);
      this._frequency[s] = (this._frequency[s] || 0) + 1;
    }
    for (let i = 0; i < n - 1; i++) {
      const from = valid[i], to = valid[i + 1];
      if (!this._markov[from]) this._markov[from] = {};
      this._markov[from][to] = (this._markov[from][to] || 0) + 1;
    }
  }
  toJSON(freq) {
    const sort = set => [...set].sort((a, b) => (freq[b] || 0) - (freq[a] || 0));
    return {
      positions: {
        start:  sort(this._startSet),
        middle: sort(this._middleSet),
        end:    sort(this._endSet),
        all:    sort(this._allSet),
      },
      frequency:  this._frequency,
      markov:     this._markov,
      _wordCount: this._wordCount,
    };
  }
  get wordCount()    { return this._wordCount; }
  get uniqueAll()    { return this._allSet.size; }
  get markovBigrams() {
    return Object.values(this._markov).reduce((s, t) => s + Object.keys(t).length, 0);
  }
}

class ModelSerializer {
  constructor(opts = {}) {
    this._lang        = opts.lang        ?? 'de';
    this._orthography = opts.orthography ?? 'unknown';
    this._label       = opts.label       ?? opts.lang ?? 'unknown';
    this._global      = new CategoryBucket();
    this._cats        = new Map();
    this._rejected    = { noVowel: 0, cluster: 0 };
  }

  addWord(syllables, annotation = {}) {
    if (!syllables || syllables.length === 0) return;
    const valid = [];
    for (const syl of syllables) {
      const reason = rejectionReason(syl);
      if (reason) { this._rejected[reason] = (this._rejected[reason] || 0) + 1; }
      else        { valid.push(syl); }
    }
    if (valid.length === 0) return;
    this._global.addWord(valid);
    const cat = annotation.category;
    if (cat && cat !== 'UNKNOWN') {
      if (!this._cats.has(cat)) this._cats.set(cat, new CategoryBucket());
      this._cats.get(cat).addWord(valid);
    }
  }

  addWords(items) {
    for (const { syllables, annotation } of items) {
      this.addWord(syllables, annotation ?? {});
    }
  }

  toJSON() {
    const globalJSON = this._global.toJSON(this._global._frequency);
    const categories = {};
    for (const [cat, bucket] of this._cats) {
      if (bucket.wordCount < MIN_CATEGORY_WORDS) continue;
      categories[cat] = bucket.toJSON(bucket._frequency);
    }
    return {
      _meta: {
        version:     '3.0.0',
        language:     this._lang,
        orthography:  this._orthography,
        label:        this._label,
        created:      new Date().toISOString(),
        stats: {
          wordCount:     this._global.wordCount,
          uniqueAll:     this._global.uniqueAll,
          uniqueStart:   this._global._startSet.size,
          uniqueMiddle:  this._global._middleSet.size,
          uniqueEnd:     this._global._endSet.size,
          markovBigrams: this._global.markovBigrams,
          categories:    Object.fromEntries(
            [...this._cats.entries()].map(([c, b]) => [c, {
              words: b.wordCount, silben: b.uniqueAll, bigrams: b.markovBigrams,
            }])
          ),
          rejected: { ...this._rejected },
        },
      },
      positions:  globalJSON.positions,
      frequency:  globalJSON.frequency,
      markov:     globalJSON.markov,
      categories,
    };
  }

  getStats() {
    return {
      wordCount:     this._global.wordCount,
      uniqueAll:     this._global.uniqueAll,
      markovBigrams: this._global.markovBigrams,
      categories:    [...this._cats.keys()],
      rejected:      { ...this._rejected },
    };
  }
}

module.exports = { ModelSerializer };
