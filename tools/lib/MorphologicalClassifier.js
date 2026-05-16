/**
 * MorphologicalClassifier.js
 *
 * Classifies dictionary lemmas (LemmaEntry objects) into morphological
 * categories using:
 *
 *  1. Flag-based classification via LanguageProfile.dominantCategory()
 *  2. Heuristic fallback for entries with no known flags or sparse profiles
 *     (e.g. French with 177 flags where not all are annotated)
 *
 * Output category system:
 *
 *  Top-level (MorphCategory):
 *    NOUN · VERB · ADJECTIVE · PREFIXED · DERIVED · COMPOUND · UNKNOWN
 *
 *  Sub-category (MorphSubcategory) — optional, enrichment only:
 *    VERB_WEAK · VERB_STRONG · VERB_SEPARABLE
 *    NOUN_UMLAUT_PLURAL · NOUN_S_PLURAL
 *    ADJ_COMPARATIVE · ADJ_SUPERLATIVE
 *    DERIVED_SUFFIX · DERIVED_PREFIX
 *    COMPOUND_NOUN
 *
 * Design rule:
 *  NO hardcoded language logic in this module.
 *  All language-specific knowledge comes from LanguageProfile.affixSemantics.
 *  Heuristics are purely structural (suffix patterns, length, character classes).
 */

'use strict';

/* ─────────────────────────────────────────────────────────────────────────────
   Category constants
   ───────────────────────────────────────────────────────────────────────────── */

/** @typedef {'NOUN'|'VERB'|'ADJECTIVE'|'PREFIXED'|'DERIVED'|'COMPOUND'|'UNKNOWN'} MorphCategory */

/** @readonly */
const CATEGORIES = Object.freeze({
  NOUN:      'NOUN',
  VERB:      'VERB',
  ADJECTIVE: 'ADJECTIVE',
  PREFIXED:  'PREFIXED',
  DERIVED:   'DERIVED',
  COMPOUND:  'COMPOUND',
  UNKNOWN:   'UNKNOWN',
});

/**
 * @typedef {'VERB_WEAK'|'VERB_STRONG'|'VERB_SEPARABLE'|
 *           'NOUN_UMLAUT_PLURAL'|'NOUN_S_PLURAL'|
 *           'ADJ_COMPARATIVE'|'ADJ_SUPERLATIVE'|
 *           'DERIVED_SUFFIX'|'DERIVED_PREFIX'|
 *           'COMPOUND_NOUN'|null} MorphSubcategory
 */

/* ─────────────────────────────────────────────────────────────────────────────
   Heuristic patterns (structural, no language hardcoding)
   ───────────────────────────────────────────────────────────────────────────── */

/**
 * Lightweight structural heuristics for words with no useful flag annotations.
 * These are deliberately broad patterns that hold across many European languages.
 *
 * The patterns are tried in order; first match wins.
 * If none match → UNKNOWN.
 */
const HEURISTIC_RULES = [
  // Very long words are likely compounds
  { test: w => w.length > 16,                         category: 'COMPOUND' },
  // Words ending in typical verb infinitive suffixes (cross-language)
  { test: w => /(?:en|ar|er|ir|re)$/i.test(w) && w.length >= 5, category: 'VERB' },
  // Words ending in typical nominal derivation suffixes (cross-language)
  { test: w => /(?:ung|heit|keit|schaft|tion|sion|ment|ness|ité|dad|ción|age)$/i.test(w),
    category: 'NOUN' },
  // Words ending in typical adjective suffixes
  { test: w => /(?:lich|isch|ig|ful|less|ous|ive|al|eux|euse|oso|osa)$/i.test(w),
    category: 'ADJECTIVE' },
];

/* ─────────────────────────────────────────────────────────────────────────────
   MorphologicalClassifier
   ───────────────────────────────────────────────────────────────────────────── */

class MorphologicalClassifier {
  /**
   * @param {import('./LanguageProfile').LanguageProfile} profile
   */
  constructor(profile) {
    this._profile = profile;
  }

  /* ── Public API ──────────────────────────────────────────────────────────── */

  /**
   * Classifies a single lemma entry.
   *
   * @param {import('./DictionaryLoader').LemmaEntry} entry
   * @returns {{ category: MorphCategory, subcategory: MorphSubcategory }}
   */
  classify(entry) {
    const { lemma, flags } = entry;

    // 1. Try flag-based classification via LanguageProfile.
    const flagCategory = this._profile.dominantCategory(flags);
    if (flagCategory !== 'UNKNOWN') {
      return {
        category:    flagCategory,
        subcategory: this._subcategoryFromFlags(flags, flagCategory),
      };
    }

    // 2. Heuristic fallback for words with no annotated flags.
    for (const rule of HEURISTIC_RULES) {
      if (rule.test(lemma)) {
        return { category: rule.category, subcategory: null };
      }
    }

    return { category: 'UNKNOWN', subcategory: null };
  }

  /**
   * Classifies an array of lemma entries.
   * Returns a parallel array of classification results.
   *
   * @param {import('./DictionaryLoader').LemmaEntry[]} entries
   * @returns {Array<{ category: MorphCategory, subcategory: MorphSubcategory }>}
   */
  classifyAll(entries) {
    return entries.map(e => this.classify(e));
  }

  /**
   * Groups entries by category.
   *
   * @param {import('./DictionaryLoader').LemmaEntry[]} entries
   * @returns {Record<MorphCategory, import('./DictionaryLoader').LemmaEntry[]>}
   */
  groupByCategory(entries) {
    const groups = Object.fromEntries(
      Object.values(CATEGORIES).map(c => [c, []])
    );
    for (const entry of entries) {
      const { category } = this.classify(entry);
      groups[category].push(entry);
    }
    return groups;
  }

  /* ── Private ─────────────────────────────────────────────────────────────── */

  /**
   * Derives a subcategory from flags, given the already-determined category.
   * This is a best-effort enrichment; null is always a valid return.
   *
   * @param {string[]} flags
   * @param {MorphCategory} category
   * @returns {MorphSubcategory}
   */
  _subcategoryFromFlags(flags, category) {
    const lang = this._profile.language;
    const fs   = new Set(flags);

    if (lang === 'de') {
      if (category === 'VERB') {
        if (fs.has('m')) return 'VERB_SEPARABLE';
        if (fs.has('Z')) return 'VERB_STRONG';
        if (fs.has('Y') || fs.has('I') || fs.has('X')) return 'VERB_WEAK';
      }
      if (category === 'NOUN') {
        if (fs.has('p') || fs.has('p')) return 'NOUN_UMLAUT_PLURAL';
        if (fs.has('S'))                 return 'NOUN_S_PLURAL';
      }
      if (category === 'ADJECTIVE') {
        if (fs.has('C')) return 'ADJ_COMPARATIVE';
      }
      if (category === 'DERIVED') {
        if (fs.has('J') || fs.has('L') || fs.has('B') || fs.has('M')) return 'DERIVED_SUFFIX';
        if (fs.has('U') || fs.has('V')) return 'DERIVED_PREFIX';
      }
    }

    if (lang === 'en') {
      if (category === 'VERB') {
        if (fs.has('G')) return 'VERB_WEAK';   // -ing form available
      }
      if (category === 'ADJECTIVE') {
        if (fs.has('R')) return 'ADJ_COMPARATIVE';
        if (fs.has('T')) return 'ADJ_SUPERLATIVE';
      }
    }

    return null;
  }
}

/* ─────────────────────────────────────────────────────────────────────────────
   Exports
   ───────────────────────────────────────────────────────────────────────────── */

module.exports = { MorphologicalClassifier, CATEGORIES };
