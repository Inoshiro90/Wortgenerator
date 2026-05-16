/**
 * LanguageProfile.js
 *
 * Encapsulates all language-specific configuration needed by the build pipeline:
 *  - file paths and encodings
 *  - Liang hyphenation parameters
 *  - affix flag → morphological category mappings
 *  - character normalization settings
 *
 * The design is intentionally data-driven and sprachagnostisch: the core
 * pipeline (DictionaryLoader, FullLiangInterpreter, ModelSerializer) never
 * contains hardcoded language logic.  All language knowledge lives here.
 *
 * Built-in profiles:  de · en · fr · es
 * Custom profiles:    new LanguageProfile({ language: 'nl', … })
 */

'use strict';

/* ─────────────────────────────────────────────────────────────────────────────
   Flag-semantic classification tables
   ───────────────────────────────────────────────────────────────────────────── */

/**
 * For each language, maps affix flag characters to MorphCategory strings.
 * Only flags with clear morphological semantics need entries here; unknown
 * flags are silently classified as UNKNOWN by MorphologicalClassifier.
 *
 * Intentionally partial — the classifier falls back gracefully.
 *
 * @type {Record<string, Record<string, import('./MorphologicalClassifier').MorphCategory>>}
 */
const FLAG_SEMANTICS = {
  de: {
    // Prefixes
    U: 'PREFIXED',      // un-
    V: 'PREFIXED',      // ver-
    i: 'PREFIXED',      // in-/im-
    k: 'PREFIXED',      // ko-/kon-
    m: 'PREFIXED',      // trennbare Verbpräfixe

    // Derivation suffixes → DERIVED
    F: 'DERIVED',       // -in/-innen  (Movierung)
    L: 'DERIVED',       // -lich/-tlich
    M: 'DERIVED',       // -chen/-lein (Diminutiv)
    J: 'DERIVED',       // -ung/-ungen
    B: 'DERIVED',       // -bar

    // Noun flexion → NOUN
    E: 'NOUN',
    N: 'NOUN',
    P: 'NOUN',
    p: 'NOUN',
    Q: 'NOUN',
    q: 'NOUN',
    R: 'NOUN',
    S: 'NOUN',
    T: 'NOUN',

    // Adjective flexion → ADJECTIVE
    A: 'ADJECTIVE',
    a: 'ADJECTIVE',
    C: 'ADJECTIVE',
    c: 'ADJECTIVE',

    // Verb flexion → VERB
    D: 'VERB',
    I: 'VERB',
    W: 'VERB',
    X: 'VERB',
    Y: 'VERB',
    Z: 'VERB',
    O: 'VERB',
    j: 'VERB',
    g: 'VERB',
    e: 'VERB',
  },

  en: {
    // Prefixes
    A: 'PREFIXED',   // re-
    I: 'PREFIXED',   // in-
    U: 'PREFIXED',   // un-
    C: 'PREFIXED',   // de-
    E: 'PREFIXED',   // dis-
    F: 'PREFIXED',   // con-
    K: 'PREFIXED',   // pro-

    // Nouns
    N: 'NOUN',       // plural -s
    X: 'NOUN',       // plural -es
    M: 'NOUN',       // -ment
    Z: 'NOUN',       // -tion/-sion

    // Adjectives
    R: 'ADJECTIVE',  // -er comparative
    T: 'ADJECTIVE',  // -est superlative

    // Verbs
    V: 'VERB',       // -s (3rd person)
    W: 'VERB',       // -ed past
    G: 'VERB',       // -ing participle

    // Derived
    D: 'DERIVED',    // -ly
    S: 'DERIVED',    // -ness
  },

  fr: {
    // French affix system is very large (177 flags).
    // We annotate the most semantically clear ones.
    // Verb conjugation flags (common in French -er/-ir/-re verbs):
    // Systematically, flags 'a'-'z' and 'A'-'Z' are used;
    // we classify by pattern rather than hardcode all 177.
    // The MorphologicalClassifier will use heuristic fallback for French.
  },

  es: {
    // Spanish prefixes
    a: 'PREFIXED',   // a-/an-
    b: 'PREFIXED',   // ante-
    c: 'PREFIXED',   // anti-
    d: 'PREFIXED',   // auto-
    // Others are verb/noun flexion — heuristic fallback used
  },
};

/* ─────────────────────────────────────────────────────────────────────────────
   LanguageProfile class
   ───────────────────────────────────────────────────────────────────────────── */

class LanguageProfile {
  /**
   * @param {object} cfg
   * @param {string}  cfg.language          - ISO 639-1 code, e.g. 'de'
   * @param {string}  [cfg.orthography]     - e.g. '1996', 'reform', 'traditional'
   * @param {string}  [cfg.label]           - Human-readable label
   * @param {string}  [cfg.dictionaryEncoding='utf8']
   * @param {number}  [cfg.hyphenMinLeft=2]
   * @param {number}  [cfg.hyphenMinRight=2]
   * @param {object}  [cfg.affixSemantics]  - flag → MorphCategory overrides
   * @param {number}  [cfg.dictMinLength=4]
   * @param {number}  [cfg.dictMaxLength=20]
   * @param {boolean} [cfg.includeProperNouns=false]
   */
  constructor(cfg) {
    this.language           = cfg.language;
    this.orthography        = cfg.orthography    ?? '';
    this.label              = cfg.label          ?? cfg.language.toUpperCase();
    this.dictionaryEncoding = cfg.dictionaryEncoding ?? 'utf8';
    this.hyphenMinLeft      = cfg.hyphenMinLeft  ?? 2;
    this.hyphenMinRight     = cfg.hyphenMinRight ?? 2;
    this.dictMinLength      = cfg.dictMinLength  ?? 4;
    this.dictMaxLength      = cfg.dictMaxLength  ?? 20;
    this.includeProperNouns = cfg.includeProperNouns ?? false;

    // Merge built-in flag semantics with any caller-supplied overrides.
    const builtIn = FLAG_SEMANTICS[this.language] ?? {};
    this.affixSemantics = { ...builtIn, ...(cfg.affixSemantics ?? {}) };
  }

  /**
   * Returns the MorphCategory for a given flag character, or 'UNKNOWN'.
   * @param {string} flag
   * @returns {string}
   */
  classifyFlag(flag) {
    return this.affixSemantics[flag] ?? 'UNKNOWN';
  }

  /**
   * Returns the dominant MorphCategory from an array of flags.
   * Priority: VERB > NOUN > ADJECTIVE > DERIVED > PREFIXED > COMPOUND > UNKNOWN
   * @param {string[]} flags
   * @returns {string}
   */
  dominantCategory(flags) {
    const PRIORITY = ['VERB','NOUN','ADJECTIVE','DERIVED','PREFIXED','COMPOUND','UNKNOWN'];
    const cats = flags.map(f => this.classifyFlag(f));
    for (const p of PRIORITY) {
      if (cats.includes(p)) return p;
    }
    return 'UNKNOWN';
  }

  /**
   * Serialises the profile to a plain object (for embedding in model _meta).
   * @returns {object}
   */
  toJSON() {
    return {
      language:    this.language,
      orthography: this.orthography,
      label:       this.label,
      hyphenMin:   { left: this.hyphenMinLeft, right: this.hyphenMinRight },
    };
  }
}

/* ─────────────────────────────────────────────────────────────────────────────
   Built-in profile factory
   ───────────────────────────────────────────────────────────────────────────── */

/**
 * Returns a ready-made LanguageProfile for the given language code.
 * Throws if no built-in profile exists.
 *
 * @param {string} lang  - 'de' | 'en' | 'fr' | 'es'
 * @returns {LanguageProfile}
 */
function getBuiltInProfile(lang) {
  const PROFILES = {
    de: new LanguageProfile({
      language:    'de',
      orthography: '1996',
      label:       'Deutsch (1996)',
      dictionaryEncoding: 'utf8',
      hyphenMinLeft:  2,
      hyphenMinRight: 2,
    }),
    'de-1901': new LanguageProfile({
      language:    'de',
      orthography: '1901',
      label:       'Deutsch (1901)',
      dictionaryEncoding: 'utf8',
      hyphenMinLeft:  2,
      hyphenMinRight: 2,
    }),
    en: new LanguageProfile({
      language:    'en',
      orthography: 'gb',
      label:       'English (GB)',
      dictionaryEncoding: 'utf8',
      hyphenMinLeft:  2,
      hyphenMinRight: 3,
    }),
    'en-us': new LanguageProfile({
      language:    'en',
      orthography: 'us',
      label:       'English (US)',
      dictionaryEncoding: 'utf8',
      hyphenMinLeft:  2,
      hyphenMinRight: 3,
    }),
    fr: new LanguageProfile({
      language:    'fr',
      orthography: 'standard',
      label:       'Français',
      dictionaryEncoding: 'utf8',
      hyphenMinLeft:  2,
      hyphenMinRight: 2,
    }),
    es: new LanguageProfile({
      language:    'es',
      orthography: 'standard',
      label:       'Español',
      dictionaryEncoding: 'utf8',
      hyphenMinLeft:  2,
      hyphenMinRight: 2,
    }),
  };

  if (!PROFILES[lang]) {
    throw new Error(
      `No built-in LanguageProfile for "${lang}". ` +
      `Available: ${Object.keys(PROFILES).join(', ')}`
    );
  }
  return PROFILES[lang];
}

/* ─────────────────────────────────────────────────────────────────────────────
   Exports
   ───────────────────────────────────────────────────────────────────────────── */

module.exports = { LanguageProfile, getBuiltInProfile };
