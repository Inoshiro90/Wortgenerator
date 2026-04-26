/**
 * filters.js — Phonotactic Filter System
 *
 * New in v4:
 *  - isValidWordBoundaries() — onset/coda hard constraints
 *  - FORBIDDEN_WORD_ONSETS / FORBIDDEN_WORD_CODAS / FORBIDDEN_JUNCTIONS
 */

/* ─────────────────────────────────────────────────────────
   Phonological Validation — Exports
   Used by model.js (ingestion filter) and generator.js (word check)
   ───────────────────────────────────────────────────────── */

/** Regex matching any vowel in German/English/French context. */
export const SYLLABLE_VOWELS = /[aeiouyäöüAEIOUYÄÖÜéàèêâîûœæùìòáíóúý]/;

/**
 * Simplified sonority scale (Plosive < Fricative < Nasal < Liquid < Glide < Vowel).
 * Digraphs like 'sch', 'ch' are handled via the first character heuristic.
 * @type {{ [char: string]: number }}
 */
export const SONORITY = {
  // Plosives (1)
  p:1, t:1, k:1, b:1, d:1, g:1, q:1,
  // Fricatives (2)
  f:2, v:2, s:2, z:2, x:2, c:2,
  // Nasals (3)
  m:3, n:3,
  // Liquids (4)
  l:4, r:4,
  // Glides / Semivowels (5)
  j:5, w:5, h:5, y:5,
  // Vowels (6) — checked via SYLLABLE_VOWELS, included for completeness
  a:6, e:6, i:6, o:6, u:6, ä:6, ö:6, ü:6, é:6, è:6, à:6,
};

/**
 * Returns true if the syllable contains at least one vowel.
 * @param {string} syl
 * @returns {boolean}
 */
export function hasVowel(syl) {
  return SYLLABLE_VOWELS.test(syl);
}

/* ─────────────────────────────────────────────────────────
   Onset / Coda Helpers
   ───────────────────────────────────────────────────────── */

/** @param {string} syl @returns {string} Consonants before first vowel */
function getOnset(syl) {
  const m = syl.toLowerCase().match(/^([^aeiouyäöüéàèêâîûœæùìòáíóúý]*)/);
  return m ? m[1] : '';
}

/** @param {string} syl @returns {string} Consonants after last vowel */
function getCoda(syl) {
  const m = syl.toLowerCase().match(/([^aeiouyäöüéàèêâîûœæùìòáíóúý]*)$/);
  return m ? m[1] : '';
}

/* ─────────────────────────────────────────────────────────
   Phonotactic Constraint Tables
   ───────────────────────────────────────────────────────── */

/**
 * Forbidden word-initial onsets (applied to the onset of the FIRST syllable).
 *
 * Rationale:
 *  - Doubled consonants (bb, kk …): never occur word-initially in German/English
 *  - ck: only after vowels, never word-initial
 *  - rm, rg, rf, rn, nz, ft: phonotactically impossible word-initially
 */
export const FORBIDDEN_WORD_ONSETS = new Set([
  'bb','cc','dd','ff','gg','hh','jj','kk','ll','mm',
  'nn','pp','qq','rr','ss','tt','vv','ww','xx','yy','zz',
  'ck','rm','rg','rf','rn','rk','rb','rd','rt','rs',
  'nz','nk','ng','ft','lt','nt',
]);

/**
 * Forbidden word-final codas (applied to the coda of the LAST syllable).
 *
 * Rationale:
 *  - dn, bn, km, gn, fn: unpronounceable in European languages as final clusters
 */
export const FORBIDDEN_WORD_CODAS = new Set([
  'dn','bn','km','gn','fn','ln','tn','mn','vn','wn',
  'bg','dg','fg','lb','rb','rl','wb',
]);

/**
 * Forbidden inter-syllable junctions (last char of syl[i] + first char of syl[i+1]).
 *
 * Beyond the same-consonant rule already in filterClusterReduction,
 * these specific bigrams are phonotactically odd at syllable junctions.
 */
export const FORBIDDEN_JUNCTIONS = new Set([
  'ck','rm','rg','rf','ft','nz','gf','bf','wf','vf',
  'bk','dk','fk','gk','pk','tk','wk','vk',
  'bm','dm','fm','gm','km','pm','tm','wm','vm',
]);

/**
 * Validates word-boundary phonotactics:
 *   1. Onset of first syllable must not be in FORBIDDEN_WORD_ONSETS
 *   2. Coda  of last  syllable must not be in FORBIDDEN_WORD_CODAS
 *   3. No inter-syllable junction in FORBIDDEN_JUNCTIONS
 *
 * @param {string[]} syllables
 * @returns {boolean}
 */
export function isValidWordBoundaries(syllables) {
  if (!syllables || syllables.length === 0) return false;

  // Rule 1 — word-initial onset
  const wordOnset = getOnset(syllables[0]);
  if (wordOnset.length >= 2 && FORBIDDEN_WORD_ONSETS.has(wordOnset.slice(0, 2))) return false;
  if (wordOnset.length >= 2 && FORBIDDEN_WORD_ONSETS.has(wordOnset)) return false;

  // Rule 2 — word-final coda
  const wordCoda = getCoda(syllables[syllables.length - 1]);
  if (wordCoda.length >= 2 && FORBIDDEN_WORD_CODAS.has(wordCoda.slice(-2))) return false;
  if (wordCoda.length >= 2 && FORBIDDEN_WORD_CODAS.has(wordCoda)) return false;

  // Rule 3 — inter-syllable junctions
  for (let i = 0; i < syllables.length - 1; i++) {
    const lastChar  = syllables[i].slice(-1).toLowerCase();
    const firstChar = syllables[i + 1][0].toLowerCase();
    const junction  = lastChar + firstChar;
    if (FORBIDDEN_JUNCTIONS.has(junction)) return false;
  }

  return true;
}

/**
 * Returns the length of the longest consecutive consonant run in a syllable.
 * German allows "Strick" (str=3 before vowel) or "Herbst" (rbst=4 after vowel).
 *
 * @param {string} syl
 * @returns {number}
 */
function maxConsRun(syl) {
  // Split on vowels, measure remaining consonant chunks
  const chunks = syl.toLowerCase().split(SYLLABLE_VOWELS);
  return Math.max(0, ...chunks.map(c => c.length));
}

/**
 * Validates a single syllable phonologically.
 *
 * Rules:
 *   1. Must contain at least one vowel (nucleus requirement)
 *   2. No consecutive consonant run longer than 4
 *      (German max: "Herbst" → rbst = 4, "Streng" → str = 3 before vowel)
 *   3. Minimum length 1
 *
 * @param {string} syl
 * @returns {boolean}
 */
export function isSyllableValid(syl) {
  if (!syl || syl.length === 0) return false;
  if (!hasVowel(syl))          return false;   // RULE 1: vowel required
  if (maxConsRun(syl) > 4)     return false;   // RULE 2: cluster limit
  return true;
}

/**
 * Returns the rejection reason for an invalid syllable, or null if valid.
 *
 * @param {string} syl
 * @returns {'noVowel' | 'cluster' | null}
 */
export function syllableRejectionReason(syl) {
  if (!syl || syl.length === 0 || !hasVowel(syl)) return 'noVowel';
  if (maxConsRun(syl) > 4) return 'cluster';
  return null;
}

/**
 * Validates a generated word (syllable array) phonologically.
 *
 * Word-level rules:
 *   1. Every syllable must individually be valid (has vowel)
 *   2. No more than 2 consecutive "consonant-heavy" syllables
 *      (defined as: ≥ 65 % of characters are consonants)
 *   3. The last syllable must not be all-consonants (enforced via rule 1)
 *
 * @param {string[]} syllables
 * @returns {boolean}
 */
export function isWordPhonologicallyValid(syllables) {
  if (!syllables || syllables.length === 0) return false;

  let heavyStreak = 0;

  for (const syl of syllables) {
    // Rule 1: every syllable needs a vowel
    if (!hasVowel(syl)) return false;

    // Rule 2: consonant-heavy streak check
    const vowelCount  = (syl.match(SYLLABLE_VOWELS) || []).length;
    const consRatio   = (syl.length - vowelCount) / syl.length;

    if (consRatio > 0.65) {
      heavyStreak++;
      if (heavyStreak > 2) return false;
    } else {
      heavyStreak = 0;
    }
  }

  return true;
}



/* ─────────────────────────────────────────────────────────
   Built-in Filter Functions (pipeline rules)
   ───────────────────────────────────────────────────────── */
function filterValidSyllables(syllables) {
  return syllables.filter(s => s && s.trim().length >= 1);
}

/**
 * Collapses two or more identical syllables appearing consecutively.
 * e.g. ["ver","ver","ung"] → ["ver","ung"]
 *
 * @param {string[]} syllables
 * @returns {string[]}
 */
function filterNoDoubleConsecutive(syllables) {
  if (syllables.length <= 1) return syllables;

  const result = [syllables[0]];
  for (let i = 1; i < syllables.length; i++) {
    if (syllables[i] !== syllables[i - 1]) {
      result.push(syllables[i]);
    }
  }
  return result;
}

/**
 * Heuristic: removes a syllable if its first character
 * is the same consonant as the last character of the previous
 * syllable — reducing awkward same-consonant clusters at junctions.
 *
 * Language-specific: currently active for 'de' and 'en'.
 *
 * @param {string[]} syllables
 * @param {string}   lang
 * @returns {string[]}
 */
function filterClusterReduction(syllables, lang) {
  // Languages where this rule is active
  const ACTIVE = new Set(['de', 'en']);
  if (!ACTIVE.has(lang) || syllables.length <= 1) return syllables;

  // Vowel sets per language (simplified)
  const VOWELS = {
    de: new Set('aeiouäöü'),
    en: new Set('aeiou'),
    fr: new Set('aeiouéàèêâîûœæùìòáíóú'),
  };
  const vowels = VOWELS[lang] || VOWELS.en;

  const result = [syllables[0]];
  for (let i = 1; i < syllables.length; i++) {
    const prev = result[result.length - 1];
    const curr = syllables[i];
    if (!prev || !curr) { result.push(curr); continue; }

    const lastChar  = prev.slice(-1).toLowerCase();
    const firstChar = curr[0].toLowerCase();

    // Drop current syllable if it creates an identical-consonant junction
    const isConsonantJunction =
      lastChar === firstChar && !vowels.has(lastChar);

    if (!isConsonantJunction) {
      result.push(curr);
    }
  }
  return result;
}

/* ─────────────────────────────────────────────────────────
   PhonologicalFilters
   ───────────────────────────────────────────────────────── */

export class PhonologicalFilters {
  constructor() {
    /**
     * Default pipeline — applied to every language.
     * Each entry is (syllables, lang) → syllables.
     * @type {Array<(s: string[], lang: string) => string[]>}
     */
    this._defaultPipeline = [
      (s, _)    => filterValidSyllables(s),
      (s, _)    => filterNoDoubleConsecutive(s),
    ];

    /**
     * Language-specific additional rules.
     * @type {{ [lang: string]: Array<(s: string[], lang: string) => string[]> }}
     */
    this._langPipeline = {
      de: [(s, lang) => filterClusterReduction(s, lang)],
      en: [(s, lang) => filterClusterReduction(s, lang)],
      fr: [],
    };

    /**
     * User-added custom rules.
     * Use lang = '*' to apply globally.
     * @type {{ [lang: string]: Array<(s: string[], lang: string) => string[]> }}
     */
    this._customRules = {};
  }

  /* ── Public API ──────────────────────────────── */

  /**
   * Registers a custom filter rule.
   *
   * @param {string} lang - Language code or '*' for all languages
   * @param {(syllables: string[], lang: string) => string[]} ruleFn
   *
   * @example
   *   filters.addRule('de', (syls) => syls.filter(s => s !== 'sch'));
   */
  addRule(lang, ruleFn) {
    if (typeof ruleFn !== 'function') throw new TypeError('ruleFn must be a function');
    if (!this._customRules[lang]) this._customRules[lang] = [];
    this._customRules[lang].push(ruleFn);
  }

  /**
   * Applies the full filter pipeline to a syllable array.
   *
   * Order: default rules → language rules → global custom → lang custom
   *
   * @param {string[]} syllables
   * @param {string}   lang
   * @returns {string[]}
   */
  apply(syllables, lang) {
    let result = [...syllables];

    for (const rule of this._defaultPipeline) {
      result = rule(result, lang);
    }

    for (const rule of (this._langPipeline[lang] || [])) {
      result = rule(result, lang);
    }

    for (const rule of (this._customRules['*'] || [])) {
      result = rule(result, lang);
    }

    for (const rule of (this._customRules[lang] || [])) {
      result = rule(result, lang);
    }

    return result;
  }
}
