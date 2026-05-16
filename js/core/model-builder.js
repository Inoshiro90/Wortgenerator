/**
 * js/core/model-builder.js
 *
 * Browser pipeline orchestrator for v4 model building.
 * Runs entirely in a WebWorker context (or main thread with async chunking).
 *
 * Pipeline steps (matches UI progress labels):
 *  1  Parse .tex  → Liang patterns
 *  2  Parse .dic  → LemmaEntry[]
 *  3  Parse .aff  → AffixRuleSet + flag semantics
 *  4  Classify    → category per lemma
 *  5  Syllabify   → FullLiangInterpreter per lemma  [slow, chunked]
 *  6  Analyse     → ProbabilityAnalyzer (CV, lengths, stats)
 *  7  Serialize   → v4 JSON model
 *
 * Progress events emitted via onProgress callback:
 *   { step, stepLabel, word, total, pct }
 */

import { parseLiangPatterns, FullLiangInterpreter } from './liang-interpreter.js';
import { parseDictionary }                          from './dic-parser.js';
import { parseAffixRules, inferFlagSemantics,
         guessToBroadCategory, summarizeAffixRules,
         getAddStrings }                            from './aff-parser.js';
import { ProbabilityAnalyzer, buildPositionalPools }from './probability-analyzer.js';

/* ─────────────────────────────────────────────────────────────────────────────
   Build steps metadata
   ───────────────────────────────────────────────────────────────────────────── */

export const BUILD_STEPS = [
  { id: 1,  label: 'Parse Liang-Patterns (.tex)' },
  { id: 2,  label: 'Parse Wörterbuch (.dic)' },
  { id: 3,  label: 'Parse Affix-Regeln (.aff)' },
  { id: 4,  label: 'Klassifiziere Lemmata' },
  { id: 5,  label: 'Silbifizierung' },
  { id: 6,  label: 'Analysiere CV-Muster' },
  { id: 7,  label: 'Analysiere Positionen' },
  { id: 8,  label: 'Berechne Wahrscheinlichkeiten' },
  { id: 9,  label: 'Baue Markov-Modell' },
  { id: 10, label: 'Baue Kategorien-Modelle' },
  { id: 11, label: 'Erzeuge Flag-Inventar' },
  { id: 12, label: 'Serialisiere JSON' },
];

const TOTAL_STEPS = BUILD_STEPS.length;

/* ─────────────────────────────────────────────────────────────────────────────
   Vowel / cluster validation (self-contained, no filters.js dep in worker)
   ───────────────────────────────────────────────────────────────────────────── */

const VOWELS_RE = /[aeiouyäöüAEIOUYÄÖÜéàèêâîûœæùìòáíóúýÁÉÍÓÚÀÈÌÒÙÂÊÎÔÛãõñçß]/;

function hasVowel(s)      { return VOWELS_RE.test(s); }
function maxConsRun(s) {
  const parts = s.toLowerCase().split(VOWELS_RE);
  let max = 0; for (const p of parts) if (p.length > max) max = p.length;
  return max;
}
function isSylValid(s)    { return s && s.length > 0 && hasVowel(s) && maxConsRun(s) <= 4; }

/* ─────────────────────────────────────────────────────────────────────────────
   CategoryBucket — minimal in-worker accumulator
   ───────────────────────────────────────────────────────────────────────────── */

class Bucket {
  constructor() {
    this.startSet  = new Set();
    this.middleSet = new Set();
    this.endSet    = new Set();
    this.allSet    = new Set();
    this.freq      = {};
    this.markov    = {};
    this.words     = 0;
  }
  add(syls) {
    if (!syls || syls.length === 0) return;
    this.words++;
    const n = syls.length;
    this.startSet.add(syls[0]);
    if (n >= 2) this.endSet.add(syls[n - 1]);
    else        this.endSet.add(syls[0]);
    for (let i = 1; i < n - 1; i++) this.middleSet.add(syls[i]);
    for (const s of syls) {
      this.allSet.add(s);
      this.freq[s] = (this.freq[s] || 0) + 1;
    }
    for (let i = 0; i < n - 1; i++) {
      const f = syls[i], t = syls[i + 1];
      if (!this.markov[f]) this.markov[f] = {};
      this.markov[f][t] = (this.markov[f][t] || 0) + 1;
    }
  }
  toJSON(globalFreq) {
    const sort = set => [...set].sort((a, b) => (globalFreq[b] || 0) - (globalFreq[a] || 0));
    return {
      positions: { start: sort(this.startSet), middle: sort(this.middleSet),
                   end: sort(this.endSet), all: sort(this.allSet) },
      frequency: this.freq,
      markov:    this.markov,
      _wordCount: this.words,
    };
  }
  get bigrams() {
    return Object.values(this.markov).reduce((s, t) => s + Object.keys(t).length, 0);
  }
}

/* ─────────────────────────────────────────────────────────────────────────────
   ModelBuilder
   ───────────────────────────────────────────────────────────────────────────── */

/**
 * Builds a v4 model from raw text inputs.
 *
 * @param {object}   inputs
 * @param {string}   inputs.texText  - .tex file content
 * @param {string}   inputs.dicText  - .dic file content
 * @param {string}   [inputs.affText]  - .aff file content (optional)
 * @param {object}   [opts]
 * @param {string}   [opts.language='custom']
 * @param {string}   [opts.label]
 * @param {string}   [opts.texName]
 * @param {string}   [opts.dicName]
 * @param {string}   [opts.affName]
 * @param {number}   [opts.hyphenMinLeft=2]
 * @param {number}   [opts.hyphenMinRight=2]
 * @param {number}   [opts.dicMinLength=4]
 * @param {number}   [opts.dicMaxLength=20]
 * @param {number}   [opts.chunkSize=500]  - words per async chunk
 * @param {function} [opts.onProgress]  - callback({step,stepLabel,word,total,pct})
 * @returns {Promise<object>}  v4 JSON model
 */
export async function buildModel(inputs, opts = {}) {
  const {
    language     = 'custom',
    label        = 'Custom Model',
    texName      = 'patterns.tex',
    dicName      = 'dictionary.dic',
    affName      = 'affixes.aff',
    hyphenMinLeft  = 2,
    hyphenMinRight = 2,
    dicMinLength   = 4,
    dicMaxLength   = 20,
    chunkSize      = 500,
    onProgress     = () => {},
  } = opts;

  function progress(stepId, word = 0, total = 0) {
    const stepLabel = BUILD_STEPS.find(s => s.id === stepId)?.label ?? `Step ${stepId}`;
    const pct = total > 0
      ? Math.round((stepId - 1) / TOTAL_STEPS * 100 + (word / total) * (100 / TOTAL_STEPS))
      : Math.round((stepId - 1) / TOTAL_STEPS * 100);
    onProgress({ step: stepId, stepLabel, word, total, pct: Math.min(pct, 99) });
  }

  // ── Step 1: Parse Liang patterns ──────────────────────────
  progress(1);
  const patterns = parseLiangPatterns(inputs.texText);
  const interp   = new FullLiangInterpreter(patterns, { left: hyphenMinLeft, right: hyphenMinRight });

  // ── Step 2: Parse dictionary ───────────────────────────────
  progress(2);
  const lemmata = parseDictionary(inputs.dicText, {
    minLength: dicMinLength,
    maxLength: dicMaxLength,
    lowercase: true,
    includeProper: false,
  });

  // ── Step 3: Parse affix rules ──────────────────────────────
  progress(3);
  let ruleSet         = null;
  let flagSemantics   = null;   // Map<flag, semanticGuess>
  let flagBroadCats   = null;   // Map<flag, broadCategory>
  let affSummary      = null;
  let flagInventory   = {};     // flag → { count, adds, semanticGuess, broadCategory }

  if (inputs.affText) {
    ruleSet       = parseAffixRules(inputs.affText);
    flagSemantics = inferFlagSemantics(ruleSet);
    flagBroadCats = new Map();
    affSummary    = summarizeAffixRules(ruleSet);

    for (const [flag, guess] of flagSemantics) {
      flagBroadCats.set(flag, guessToBroadCategory(guess));
    }

    // Build flag inventory (counts filled later)
    for (const flag of ruleSet.keys()) {
      flagInventory[flag] = {
        count:         0,
        adds:          getAddStrings(ruleSet, flag),
        semanticGuess: flagSemantics.get(flag) ?? null,
        broadCategory: flagBroadCats.get(flag) ?? 'UNKNOWN',
      };
    }
  }

  // ── Step 4: Classify lemmata ───────────────────────────────
  progress(4);
  // Classify each lemma by its dominant flag category
  const classified = lemmata.map(entry => {
    let category = 'UNKNOWN';
    if (flagBroadCats) {
      const cats = entry.flags.map(f => flagBroadCats.get(f) ?? 'UNKNOWN');
      const PRIORITY = ['VERB', 'NOUN', 'ADJECTIVE', 'DERIVED', 'PREFIXED', 'COMPOUND'];
      for (const p of PRIORITY) {
        if (cats.includes(p)) { category = p; break; }
      }
    }
    // Update flag inventory counts
    for (const f of entry.flags) {
      if (flagInventory[f]) flagInventory[f].count++;
    }
    return { ...entry, category };
  });

  // ── Steps 5–10: Syllabify + analyse ───────────────────────
  const global = new Bucket();
  const cats   = new Map();     // category → Bucket
  const prob   = new ProbabilityAnalyzer();

  const total  = classified.length;
  let   rejected = { noVowel: 0, cluster: 0 };

  for (let i = 0; i < total; i += chunkSize) {
    // Progress update at start of each chunk
    progress(5, i, total);

    const chunk = classified.slice(i, i + chunkSize);

    for (const { lemma, category } of chunk) {
      const rawSyls = interp.applyToWord(lemma);

      // Validate syllables
      const valid = [];
      for (const s of rawSyls) {
        if (!isSylValid(s)) {
          if (!hasVowel(s)) rejected.noVowel++;
          else              rejected.cluster++;
        } else {
          valid.push(s);
        }
      }
      if (valid.length === 0) continue;

      // Global bucket
      global.add(valid);

      // Category bucket
      if (category && category !== 'UNKNOWN') {
        if (!cats.has(category)) cats.set(category, new Bucket());
        cats.get(category).add(valid);
      }

      // Probability analysis
      prob.addWord(valid);
    }

    // Yield control back to the event loop every chunk
    await new Promise(r => setTimeout(r, 0));
  }

  // ── Step 6-8: Finalize analysis ────────────────────────────
  progress(6, total, total);
  await new Promise(r => setTimeout(r, 0));

  progress(8);
  const { nameLengths, cvPatterns, syllableStats } = prob.finalize();

  // ── Step 9: Already built Markov in Bucket.add() ──────────
  progress(9);
  await new Promise(r => setTimeout(r, 0));

  // ── Step 10: Category models ───────────────────────────────
  progress(10);
  const MIN_CAT_WORDS = 20;
  const categories = {};
  const globalFreq  = global.freq;

  for (const [cat, bucket] of cats) {
    if (bucket.words < MIN_CAT_WORDS) continue;
    categories[cat] = bucket.toJSON(bucket.freq);
  }

  // ── Step 11: Prefix/suffix pools ──────────────────────────
  progress(11);
  const { prefixPool, suffixPool } = buildPositionalPools(syllableStats);

  // ── Step 12: Serialize ─────────────────────────────────────
  progress(12);

  const sortedGlobal = (set) =>
    [...set].sort((a, b) => (globalFreq[b] || 0) - (globalFreq[a] || 0));

  const catStats = {};
  for (const [c, b] of cats) {
    if (b.words < MIN_CAT_WORDS) continue;
    catStats[c] = { words: b.words, silben: b.allSet.size, bigrams: b.bigrams };
  }

  const model = {
    _meta: {
      version:     '4.0.0',
      language,
      label,
      created:     new Date().toISOString(),
      sources: {
        tex: texName,
        dic: dicName,
        aff: affName || null,
      },
      stats: {
        wordCount:     global.words,
        uniqueAll:     global.allSet.size,
        uniqueStart:   global.startSet.size,
        uniqueMiddle:  global.middleSet.size,
        uniqueEnd:     global.endSet.size,
        markovBigrams: global.bigrams,
        categories:    catStats,
        rejected,
        liang: {
          patterns: patterns.length,
          hyphenMin: { left: hyphenMinLeft, right: hyphenMinRight },
        },
        affix: affSummary ?? null,
      },
    },

    // ── Global model (backward-compatible with v2/v3) ─────────
    positions: {
      start:  sortedGlobal(global.startSet),
      middle: sortedGlobal(global.middleSet),
      end:    sortedGlobal(global.endSet),
      all:    sortedGlobal(global.allSet),
    },
    frequency: globalFreq,
    markov:    global.markov,

    // ── v4 extended statistics ─────────────────────────────────
    nameLengths,
    cvPatterns,
    syllableStats,
    prefixPool,
    suffixPool,

    // ── Flag inventory (dynamic, from .aff) ───────────────────
    flags: flagInventory,

    // ── Category sub-models ────────────────────────────────────
    categories,
  };

  onProgress({ step: TOTAL_STEPS, stepLabel: 'Fertig', word: total, total, pct: 100 });
  return model;
}
