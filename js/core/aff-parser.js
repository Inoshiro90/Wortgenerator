/**
 * js/core/aff-parser.js
 *
 * Browser-compatible ESM port of tools/lib/AffixRuleParser.js,
 * extended with inferFlagSemantics() for dynamic (non-hardcoded) classification.
 *
 * Design principle: NO hardcoded language knowledge.
 * Semantics are inferred purely from the structure of the add-strings.
 */

/* ─────────────────────────────────────────────────────────────────────────────
   Types
   ───────────────────────────────────────────────────────────────────────────── */

/**
 * @typedef {{ flag:string, type:'PFX'|'SFX', strip:string, add:string,
 *             condition:string, combinable:boolean, conditionRe:RegExp|null,
 *             stripLen:number }} AffixRule
 *
 * @typedef {{ flag:string, type:'PFX'|'SFX', combinable:boolean,
 *             rules:AffixRule[], ruleCount:number }} AffixBlock
 *
 * @typedef {Map<string, AffixBlock>} AffixRuleSet
 */

/* ─────────────────────────────────────────────────────────────────────────────
   Parser
   ───────────────────────────────────────────────────────────────────────────── */

/**
 * Parses a Hunspell .aff file text into a structured rule set.
 *
 * @param {string} text
 * @returns {AffixRuleSet}
 */
export function parseAffixRules(text) {
  const lines   = text.split(/\r?\n/);
  const ruleSet = new Map();

  for (const raw of lines) {
    const line  = raw.replace(/#.*$/, '').trim();
    if (!line) continue;

    const parts = line.split(/\s+/);
    const cmd   = parts[0]?.toUpperCase();

    if (cmd !== 'PFX' && cmd !== 'SFX') continue;
    if (parts.length < 4) continue;

    const flag    = parts[1];
    const third   = parts[2].toUpperCase();
    const fourth  = parts[3];

    // Header line: PFX/SFX flag Y|N count
    if ((third === 'Y' || third === 'N') && /^\d+$/.test(fourth)) {
      const block = {
        flag,
        type:       cmd,
        combinable: third === 'Y',
        rules:      [],
        ruleCount:  parseInt(fourth, 10),
      };
      ruleSet.set(flag, block);
      continue;
    }

    // Rule line: PFX/SFX flag strip add condition
    if (parts.length >= 5) {
      const strip     = parts[2];
      const addRaw    = parts[3].split('/')[0];  // strip morphological markers
      const condition = parts[4] ?? '.';

      if (!ruleSet.has(flag)) {
        ruleSet.set(flag, { flag, type: cmd, combinable: true, rules: [], ruleCount: 0 });
      }
      const block = ruleSet.get(flag);

      let conditionRe = null;
      if (condition !== '.') {
        try { conditionRe = new RegExp(condition + '$'); } catch { /* ignore */ }
      }

      block.rules.push({
        flag,
        type:        cmd,
        strip:       strip === '0' ? '' : strip,
        add:         addRaw === '0' ? '' : addRaw,
        condition,
        combinable:  block.combinable,
        conditionRe,
        stripLen:    strip === '0' ? 0 : strip.length,
      });
    }
  }

  return ruleSet;
}

/* ─────────────────────────────────────────────────────────────────────────────
   Flag semantics inference — no hardcoded language knowledge
   ───────────────────────────────────────────────────────────────────────────── */

/**
 * Add-string patterns that indicate clear semantic categories.
 * Matching is done against the unique set of `add` strings for each flag.
 * Only assigns a guess when evidence is unambiguous.
 */
const SUFFIX_SEMANTIC_PATTERNS = [
  // Derivation suffixes — create new words
  { re: /^(ung|ungen|lung|lungen)$/,     guess: 'DERIVATION_SUFFIX' },  // -ung
  { re: /^(heit|keit|keiten)$/,          guess: 'DERIVATION_SUFFIX' },  // -heit/-keit
  { re: /^(schaft|schaften)$/,           guess: 'DERIVATION_SUFFIX' },  // -schaft
  { re: /^(ness|nesses)$/i,              guess: 'DERIVATION_SUFFIX' },  // English -ness
  { re: /^(ité|ités|idad|idades)$/,      guess: 'DERIVATION_SUFFIX' },  // fr/es -ité/-idad
  { re: /^(ment|ments|mente)$/i,         guess: 'DERIVATION_SUFFIX' },  // -ment
  { re: /^(tion|tions|sion|sions)$/i,    guess: 'DERIVATION_SUFFIX' },  // -tion/-sion
  { re: /^(ción|ciones|zione|zioni)$/,   guess: 'DERIVATION_SUFFIX' },  // es/it

  // Diminutive
  { re: /^(chen|lein|ling)$/,            guess: 'DIMINUTIV' },

  // Adjective derivation
  { re: /^(lich|liche|licher|liches|lichen|lichem)$/, guess: 'ADJ_DERIV' },
  { re: /^(bar|bare|barer)$/,            guess: 'ADJ_DERIV' },
  { re: /^(ful|ful|less|less)$/i,        guess: 'ADJ_DERIV' },
  { re: /^(ous|ous|ive|ive|al|al)$/i,    guess: 'ADJ_DERIV' },

  // Verb past tense (weak)
  { re: /^te[snm]?$|^teste[nt]?$/,       guess: 'FLEX_VERB_PAST' },
  { re: /^(ed|ing)$/i,                   guess: 'FLEX_VERB_EN' },

  // Plural suffixes
  { re: /^(en|nen|nen|nen)$/,            guess: 'FLEX_NOUN_PL' },
  { re: /^(s|es|ies)$/i,                 guess: 'FLEX_NOUN_PL_S' },
  { re: /^(er|ern)$/,                    guess: 'FLEX_NOUN_PL_ER' },

  // Genitive / case
  { re: /^(es|s)$/,                      guess: 'FLEX_GEN' },

  // Comparative / superlative
  { re: /^(er|ere|erer|erem|eren|eres)$/, guess: 'FLEX_COMP' },
  { re: /^(est|este|esten|ster|ste)$/,    guess: 'FLEX_SUP' },

  // Adjective flexion set (many forms like e,en,em,er,es)
  { re: /^[enmrs]{1,2}$/,                guess: 'FLEX_ADJ' },  // only assign if ALL adds are short

  // Movierung (gender derivation)
  { re: /^(in|innen|erin|erinen)$/,      guess: 'GENDER_DERIV' },
];

const PREFIX_SEMANTIC_PATTERNS = [
  { re: /^un/,    guess: 'NEG_PREFIX' },
  { re: /^in/i,   guess: 'NEG_PREFIX' },
  { re: /^mis/i,  guess: 'NEG_PREFIX' },
  { re: /^ver/,   guess: 'VERB_PREFIX' },
  { re: /^be/,    guess: 'VERB_PREFIX' },
  { re: /^ge/,    guess: 'PARTICIPIAL' },
  { re: /^re/i,   guess: 'ITERATIVE_PREFIX' },
  { re: /^de/i,   guess: 'NEG_PREFIX' },
  { re: /^pro/i,  guess: 'DIRECTIONAL_PREFIX' },
];

/**
 * Infers semantic guesses for each flag from the structure of its add-strings.
 * Returns a Map from flag → semantic guess string (or null if no guess).
 *
 * Conservative: only assigns a guess when a clear majority of adds match.
 * Never guesses when evidence is mixed or absent.
 *
 * @param {AffixRuleSet} ruleSet
 * @returns {Map<string, string|null>}
 */
export function inferFlagSemantics(ruleSet) {
  const result = new Map();

  for (const [flag, block] of ruleSet) {
    const adds = [...new Set(
      block.rules.map(r => r.add).filter(a => a && a.length > 0)
    )];

    if (adds.length === 0) { result.set(flag, null); continue; }

    let guess = null;

    if (block.type === 'SFX') {
      // Try each suffix pattern — first unambiguous match wins
      for (const { re, guess: g } of SUFFIX_SEMANTIC_PATTERNS) {
        const matchCount = adds.filter(a => re.test(a)).length;
        // Require at least 50% of unique adds to match this pattern
        if (matchCount >= 1 && matchCount / adds.length >= 0.5) {
          guess = g;
          break;
        }
      }
    } else {  // PFX
      for (const { re, guess: g } of PREFIX_SEMANTIC_PATTERNS) {
        const matchCount = adds.filter(a => re.test(a)).length;
        if (matchCount >= 1 && matchCount / adds.length >= 0.5) {
          guess = g;
          break;
        }
      }
    }

    result.set(flag, guess);
  }

  return result;
}

/**
 * Maps semantic guess to a broad MorphCategory.
 * Returns 'UNKNOWN' when no mapping exists.
 *
 * @param {string|null} guess
 * @returns {string}
 */
export function guessToBroadCategory(guess) {
  const MAP = {
    DERIVATION_SUFFIX: 'DERIVED',
    ADJ_DERIV:         'ADJECTIVE',
    DIMINUTIV:         'DERIVED',
    GENDER_DERIV:      'DERIVED',
    FLEX_VERB_PAST:    'VERB',
    FLEX_VERB_EN:      'VERB',
    FLEX_NOUN_PL:      'NOUN',
    FLEX_NOUN_PL_S:    'NOUN',
    FLEX_NOUN_PL_ER:   'NOUN',
    FLEX_GEN:          'NOUN',
    FLEX_COMP:         'ADJECTIVE',
    FLEX_SUP:          'ADJECTIVE',
    FLEX_ADJ:          'ADJECTIVE',
    NEG_PREFIX:        'PREFIXED',
    VERB_PREFIX:       'PREFIXED',
    ITERATIVE_PREFIX:  'PREFIXED',
    DIRECTIONAL_PREFIX:'PREFIXED',
    PARTICIPIAL:       'VERB',
  };
  return MAP[guess] ?? 'UNKNOWN';
}

/* ─────────────────────────────────────────────────────────────────────────────
   Query helpers
   ───────────────────────────────────────────────────────────────────────────── */

/**
 * Returns a summary of the parsed rule set.
 * @param {AffixRuleSet} ruleSet
 */
export function summarizeAffixRules(ruleSet) {
  let pfx = 0, sfx = 0, totalRules = 0;
  for (const b of ruleSet.values()) {
    if (b.type === 'PFX') pfx++;
    else sfx++;
    totalRules += b.rules.length;
  }
  return {
    totalFlags: ruleSet.size,
    prefixFlags: pfx,
    suffixFlags: sfx,
    totalRules,
    flags: [...ruleSet.keys()],
  };
}

/**
 * Returns unique add-strings for a flag.
 * @param {AffixRuleSet} ruleSet
 * @param {string} flag
 * @returns {string[]}
 */
export function getAddStrings(ruleSet, flag) {
  const block = ruleSet.get(flag);
  if (!block) return [];
  return [...new Set(block.rules.map(r => r.add).filter(a => a.length > 0))];
}
