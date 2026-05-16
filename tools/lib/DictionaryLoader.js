/**
 * DictionaryLoader.js
 *
 * Loads and parses a Hunspell .dic file into a list of LemmaEntry objects.
 *
 * Handles:
 *  - ISO-8859-1 decoding (de-DE-1901.dic is Latin-1)
 *  - Hunspell entry format:  word/FLAGS  or  word
 *  - Flag string splitting into individual flag characters
 *  - Filtering: alphabetic-only, min length, deduplication
 *  - Optional lowercase normalisation
 */

'use strict';

const fs   = require('fs');
const path = require('path');

/* ─────────────────────────────────────────────────────────────────────────────
   Types (JSDoc)
   ───────────────────────────────────────────────────────────────────────────── */

/**
 * @typedef {Object} LemmaEntry
 * @property {string}   lemma  - Normalised base word (lowercase)
 * @property {string[]} flags  - Affix flag characters, e.g. ['D','I','X','Y','W']
 */

/**
 * @typedef {Object} DictionaryLoaderOptions
 * @property {number}  [minLength=3]          - Discard words shorter than this
 * @property {number}  [maxLength=30]         - Discard words longer than this
 * @property {boolean} [lowercase=true]       - Normalise to lowercase
 * @property {boolean} [includeProper=false]  - Include entries starting with uppercase
 * @property {string}  [encoding='latin1']    - Node.js Buffer encoding for the file
 */

/* ─────────────────────────────────────────────────────────────────────────────
   Constants
   ───────────────────────────────────────────────────────────────────────────── */

/** Characters accepted in a cleaned lemma (letters + German special chars). */
const ALPHA_RE = /^[a-zA-ZäöüÄÖÜß]+$/;

/* ─────────────────────────────────────────────────────────────────────────────
   DictionaryLoader
   ───────────────────────────────────────────────────────────────────────────── */

class DictionaryLoader {
  /**
   * @param {DictionaryLoaderOptions} [opts]
   */
  constructor(opts = {}) {
    this._minLength     = opts.minLength     ?? 3;
    this._maxLength     = opts.maxLength     ?? 30;
    this._lowercase     = opts.lowercase     ?? true;
    this._includeProper = opts.includeProper ?? false;
    this._encoding      = opts.encoding      ?? 'latin1';
  }

  /* ── Public API ──────────────────────────────────────────────────────────── */

  /**
   * Loads a .dic file from disk and returns the cleaned entry list.
   *
   * @param {string} filePath - Absolute or relative path to the .dic file
   * @returns {LemmaEntry[]}
   */
  loadFromFile(filePath) {
    const absPath = path.resolve(filePath);
    const raw     = fs.readFileSync(absPath);
    // Decode as Latin-1: each byte maps directly to its Unicode code point.
    const text    = raw.toString(this._encoding);
    return this._parse(text);
  }

  /**
   * Parses a .dic file already loaded as a string (must be decoded correctly).
   *
   * @param {string} text
   * @returns {LemmaEntry[]}
   */
  loadFromString(text) {
    return this._parse(text);
  }

  /* ── Private ─────────────────────────────────────────────────────────────── */

  /**
   * Core parser.  Skips the first line (Hunspell word-count header),
   * blank lines, and comment lines (starting with #).
   *
   * @param {string} text
   * @returns {LemmaEntry[]}
   */
  _parse(text) {
    const lines = text.split('\n');
    const seen  = new Set();
    const out   = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();

      // Line 0 is the count header (e.g. "221097") — skip.
      if (i === 0 && /^\d+$/.test(line)) continue;

      // Skip blanks and comments.
      if (!line || line.startsWith('#')) continue;

      const entry = this._parseLine(line);
      if (!entry) continue;

      // Deduplication on the normalised lemma.
      if (seen.has(entry.lemma)) continue;
      seen.add(entry.lemma);

      out.push(entry);
    }

    return out;
  }

  /**
   * Parses a single dictionary line.
   *
   * Format variants:
   *   forschen/DIXYW   →  lemma='forschen', flags=['D','I','X','Y','W']
   *   Schule           →  lemma='schule',   flags=[]
   *   µg               →  null  (non-alphabetic → discarded)
   *
   * @param {string} line
   * @returns {LemmaEntry | null}
   */
  _parseLine(line) {
    // Split on the first '/' only — flags may not contain '/' but be safe.
    const slashIdx = line.indexOf('/');
    const rawWord  = slashIdx >= 0 ? line.slice(0, slashIdx) : line;
    const rawFlags = slashIdx >= 0 ? line.slice(slashIdx + 1) : '';

    // Reject entries that start uppercase unless includeProper is set.
    if (!this._includeProper && rawWord.length > 0 && rawWord[0] === rawWord[0].toUpperCase()
        && rawWord[0] !== rawWord[0].toLowerCase()) {
      return null;
    }

    // Normalise.
    const word = this._lowercase ? rawWord.toLowerCase() : rawWord;

    // Alphabetic-only check (allows German umlauts and ß).
    if (!ALPHA_RE.test(word)) return null;

    // Length guard.
    if (word.length < this._minLength || word.length > this._maxLength) return null;

    // Parse flags: each character is one flag.
    // Hunspell flag strings look like "DIXYW" → ['D','I','X','Y','W']
    const flags = rawFlags ? rawFlags.split('') : [];

    return { lemma: word, flags };
  }
}

/* ─────────────────────────────────────────────────────────────────────────────
   Exports
   ───────────────────────────────────────────────────────────────────────────── */

module.exports = { DictionaryLoader };
