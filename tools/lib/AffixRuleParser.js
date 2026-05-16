/**
 * AffixRuleParser.js
 *
 * Parses a Hunspell .aff file into a structured, in-memory rule set.
 *
 * Produces:
 *  - AffixRule objects  (one per rule line)
 *  - AffixBlock objects (one per flag, grouping all its rules)
 *  - MorphRuleSet       (Map<flag, AffixBlock>)
 *
 * Handles:
 *  - SET directive (encoding declaration — informational only; files are
 *    expected to be UTF-8 or pre-decoded before reaching this parser)
 *  - PFX and SFX blocks with combinability flag (Y/N)
 *  - Strip / Add / Condition fields
 *  - '0' strip/add tokens (Hunspell no-op sentinel)
 *  - Multi-character flags (FLAG UTF-8 / FLAG long)
 *  - AF alias lines (ignored — not needed for classification)
 *  - Comment lines (# …)
 *
 * Intentionally NOT handled here:
 *  - Full morphological expansion (that belongs in Phase 2 / MorphologicalExpander)
 *  - COMPOUNDRULE, REP, MAP, BREAK directives
 *
 * Design note — sprachagnostisch:
 *  This parser knows nothing about German, English, French, or Spanish.
 *  It emits raw structural data; semantic interpretation is delegated to
 *  LanguageProfile and MorphologicalClassifier.
 */

'use strict';

const fs   = require('fs');
const path = require('path');

/* ─────────────────────────────────────────────────────────────────────────────
   Types (JSDoc)
   ───────────────────────────────────────────────────────────────────────────── */

/**
 * @typedef {Object} AffixRule
 * @property {string}  flag        - Flag character (or string for multi-char flags)
 * @property {'PFX'|'SFX'} type   - Prefix or suffix
 * @property {string}  strip       - Characters to strip ('0' means none)
 * @property {string}  add         - Characters to append ('0' means none)
 * @property {string}  condition   - Condition regex string ('.' means unconditional)
 * @property {boolean} combinable  - Whether this flag can combine with others (Y)
 * @property {RegExp|null} conditionRe  - Pre-compiled condition regex, or null
 * @property {number}  stripLen    - Precomputed length of strip (0 if strip='0')
 */

/**
 * @typedef {Object} AffixBlock
 * @property {string}    flag        - Flag character
 * @property {'PFX'|'SFX'} type
 * @property {boolean}   combinable
 * @property {AffixRule[]} rules
 * @property {number}    ruleCount   - Expected count from header line
 */

/**
 * @typedef {Map<string, AffixBlock>} MorphRuleSet
 */

/* ─────────────────────────────────────────────────────────────────────────────
   AffixRuleParser
   ───────────────────────────────────────────────────────────────────────────── */

class AffixRuleParser {
  /* ── Public API ──────────────────────────────────────────────────────────── */

  /**
   * Load and parse a .aff file from disk.
   * @param {string} filePath
   * @returns {MorphRuleSet}
   */
  loadFromFile(filePath) {
    const abs  = path.resolve(filePath);
    const text = fs.readFileSync(abs, 'utf8');
    return this.parse(text);
  }

  /**
   * Parse a .aff file from a string.
   * @param {string} text
   * @returns {MorphRuleSet}
   */
  parse(text) {
    const lines      = text.split(/\r?\n/);
    const ruleSet    = new Map();
    let   flagMode   = 'char';   // 'char' | 'long' | 'utf8'
    let   currentBlock = null;   // AffixBlock being filled

    for (let i = 0; i < lines.length; i++) {
      const raw  = lines[i];
      const line = raw.replace(/#.*$/, '').trim();   // strip inline comments
      if (!line) continue;

      const parts = line.split(/\s+/);
      const cmd   = parts[0].toUpperCase();

      // ── Global directives ──────────────────────────────────────────────────
      if (cmd === 'FLAG') {
        const val = (parts[1] ?? '').toLowerCase();
        if (val === 'long')  flagMode = 'long';
        if (val === 'utf-8' || val === 'utf8') flagMode = 'utf8';
        continue;
      }

      if (cmd === 'SET') continue;  // encoding handled by caller

      // ── PFX / SFX header: PFX flag Y|N count ──────────────────────────────
      if ((cmd === 'PFX' || cmd === 'SFX') && parts.length >= 4) {
        const flag       = parts[1];
        const combStr    = parts[2].toUpperCase();
        const count      = parseInt(parts[3], 10) || 0;
        const combinable = combStr === 'Y';

        // Check whether this is a HEADER line (4th token is a number)
        // vs. a RULE line (4th token is strip/add string).
        if (!isNaN(parseInt(parts[3], 10))) {
          // Header line — start a new block.
          currentBlock = {
            flag,
            type: cmd,
            combinable,
            rules:     [],
            ruleCount: count,
          };
          ruleSet.set(flag, currentBlock);
          continue;
        }
      }

      // ── PFX / SFX rule: PFX flag strip add condition ──────────────────────
      if ((cmd === 'PFX' || cmd === 'SFX') && parts.length >= 5) {
        const flag      = parts[1];
        const strip     = parts[2];
        const addRaw    = parts[3];
        const condition = parts[4] ?? '.';

        // addRaw may contain morphological class info after '/', e.g. 'ungen/S'
        // We only want the surface form for now.
        const add = addRaw.split('/')[0];

        // Reuse or create the block (handles files where rules precede header).
        if (!ruleSet.has(flag)) {
          ruleSet.set(flag, {
            flag,
            type:       cmd,
            combinable: true,
            rules:      [],
            ruleCount:  0,
          });
        }
        const block = ruleSet.get(flag);

        const stripLen = (strip === '0') ? 0 : strip.length;
        let   conditionRe = null;
        if (condition !== '.') {
          try { conditionRe = new RegExp(condition + '$'); }
          catch { conditionRe = null; }
        }

        block.rules.push({
          flag,
          type:        cmd,
          strip:       strip === '0' ? '' : strip,
          add:         add   === '0' ? '' : add,
          condition,
          combinable:  block.combinable,
          conditionRe,
          stripLen,
        });
        continue;
      }
    }

    return ruleSet;
  }

  /* ── Query helpers ───────────────────────────────────────────────────────── */

  /**
   * Returns all prefix blocks from a rule set.
   * @param {MorphRuleSet} ruleSet
   * @returns {AffixBlock[]}
   */
  static getPrefixes(ruleSet) {
    return [...ruleSet.values()].filter(b => b.type === 'PFX');
  }

  /**
   * Returns all suffix blocks from a rule set.
   * @param {MorphRuleSet} ruleSet
   * @returns {AffixBlock[]}
   */
  static getSuffixes(ruleSet) {
    return [...ruleSet.values()].filter(b => b.type === 'SFX');
  }

  /**
   * Returns all combinable blocks (Y).
   * @param {MorphRuleSet} ruleSet
   * @returns {AffixBlock[]}
   */
  static getCombinableBlocks(ruleSet) {
    return [...ruleSet.values()].filter(b => b.combinable);
  }

  /**
   * Returns all add-strings for a given flag.
   * Useful for building suffix inventories.
   * @param {MorphRuleSet} ruleSet
   * @param {string} flag
   * @returns {string[]}
   */
  static getAddStrings(ruleSet, flag) {
    const block = ruleSet.get(flag);
    if (!block) return [];
    return [...new Set(block.rules.map(r => r.add).filter(a => a.length > 0))];
  }

  /**
   * Produces a diagnostic summary of a parsed rule set.
   * @param {MorphRuleSet} ruleSet
   * @returns {object}
   */
  static summarize(ruleSet) {
    const pfxBlocks = AffixRuleParser.getPrefixes(ruleSet);
    const sfxBlocks = AffixRuleParser.getSuffixes(ruleSet);
    return {
      totalFlags:   ruleSet.size,
      prefixFlags:  pfxBlocks.length,
      suffixFlags:  sfxBlocks.length,
      totalRules:   [...ruleSet.values()].reduce((s, b) => s + b.rules.length, 0),
      combinable:   [...ruleSet.values()].filter(b => b.combinable).length,
      flags:        [...ruleSet.keys()],
    };
  }
}

/* ─────────────────────────────────────────────────────────────────────────────
   Exports
   ───────────────────────────────────────────────────────────────────────────── */

module.exports = { AffixRuleParser };
