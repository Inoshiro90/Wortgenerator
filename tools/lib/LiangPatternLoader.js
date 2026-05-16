/**
 * LiangPatternLoader.js
 *
 * Extracts and parses Frank-Liang hyphenation patterns from a TeX .tex file.
 *
 * A pattern like  .ab3a  encodes:
 *
 *   letters  = ['a', 'b', 'a']          (alphabetic characters, lowercased)
 *   values   = [0, 0, 3, 0]             (inter-letter weight at each boundary)
 *              ↑                         values[k] sits BEFORE letters[k]
 *
 * The weight array has length = letters.length + 1:
 *   values[0]           = weight before the first letter
 *   values[k] (k≥1)     = weight between letters[k-1] and letters[k]
 *   values[letters.len] = weight after the last letter
 *
 * Word-boundary dots:
 *   .foo  →  wb.start = true   (pattern only matches at word start)
 *   foo.  →  wb.end   = true   (pattern only matches at word end)
 *
 * The `needle` field is the plain string used for String.prototype.indexOf
 * searches during Liang matching (dots included, digits stripped).
 */

'use strict';

const fs   = require('fs');
const path = require('path');

/* ─────────────────────────────────────────────────────────────────────────────
   Types (JSDoc)
   ───────────────────────────────────────────────────────────────────────────── */

/**
 * @typedef {Object} LiangPattern
 * @property {string}   raw     - Original token string, e.g. '.ab3a'
 * @property {string}   letters - Letter-only string (lowercased), e.g. 'aba'
 * @property {number[]} values  - Weight array, length = letters.length + 1
 * @property {{ start: boolean, end: boolean }} wb  - Word-boundary flags
 * @property {string}   needle  - Search string: dots + letters (no digits)
 */

/* ─────────────────────────────────────────────────────────────────────────────
   LiangPatternLoader
   ───────────────────────────────────────────────────────────────────────────── */

class LiangPatternLoader {
  /* ── Public API ──────────────────────────────────────────────────────────── */

  /**
   * Loads and parses a TeX hyphenation file from disk.
   * The file may be UTF-8 or Latin-1 — both are handled.
   *
   * @param {string} filePath
   * @returns {LiangPattern[]}
   */
  loadFromFile(filePath) {
    const absPath = path.resolve(filePath);
    // Read as raw bytes then decode as Latin-1 so that ISO-8859-1
    // encoded files (like hyph-de-1996.tex) are handled correctly.
    const raw  = fs.readFileSync(absPath);
    const text = raw.toString('latin1');
    return this._parse(text);
  }

  /**
   * Parses a TeX hyphenation file already loaded as a string.
   *
   * @param {string} text
   * @returns {LiangPattern[]}
   */
  loadFromString(text) {
    return this._parse(text);
  }

  /* ── Private ─────────────────────────────────────────────────────────────── */

  /**
   * Main parse routine.
   *
   * Strategy:
   *  1. Extract everything inside \patterns{ ... }
   *  2. Split on whitespace
   *  3. Accept tokens that look like Liang patterns (have ≥1 ASCII digit
   *     AND ≥1 alphabetic character, with only dots/letters/digits present)
   *  4. Parse each accepted token into a LiangPattern object
   *
   * @param {string} text
   * @returns {LiangPattern[]}
   */
  _parse(text) {
    // Extract the \patterns{...} block.
    // Use a regex that handles multi-line content and possible whitespace.
    const blockMatch = text.match(/\\patterns\s*\{([^}]*)\}/s);
    const block      = blockMatch ? blockMatch[1] : text;

    const tokens  = block.split(/[\s\r\n]+/);
    const out     = [];

    for (const token of tokens) {
      const trimmed = token.trim();
      if (!trimmed) continue;
      if (!this._isLiangToken(trimmed)) continue;

      const parsed = this._parseToken(trimmed);
      if (parsed) out.push(parsed);
    }

    return out;
  }

  /**
   * Returns true if a token looks like a Liang pattern.
   *
   * Rules:
   *  - Must contain at least one ASCII digit (0–9)
   *  - Must contain at least one alphabetic character (incl. Latin Extended)
   *  - Must contain only: ASCII digits, alphabetic chars, or dots
   *  - Must NOT contain backslashes, braces, or other TeX metacharacters
   *
   * @param {string} token
   * @returns {boolean}
   */
  _isLiangToken(token) {
    // Reject obvious TeX control sequences and structural characters.
    if (token.includes('\\') || token.includes('{') || token.includes('}')) {
      return false;
    }
    if (token.includes('%')) return false;

    let hasAsciiDigit  = false;
    let hasAlpha       = false;

    for (let i = 0; i < token.length; i++) {
      const cp = token.charCodeAt(i);
      const ch = token[i];

      if (cp >= 0x30 && cp <= 0x39) {
        // ASCII digit 0–9
        hasAsciiDigit = true;
      } else if (ch.match(/[a-zA-Z]/) || cp > 127) {
        // ASCII letter or Latin Extended (umlauts, ß, etc.)
        hasAlpha = true;
      } else if (ch === '.') {
        // word-boundary marker — allowed
      } else {
        // Any other character (superscript digits from bad encoding, etc.)
        // → reject the whole token
        return false;
      }
    }

    return hasAsciiDigit && hasAlpha;
  }

  /**
   * Parses a single Liang pattern token into a LiangPattern object.
   *
   * Algorithm:
   *  Walk the token character by character.
   *  - ASCII digits → update the weight of the CURRENT boundary position
   *    (the position BEFORE the next letter to be appended)
   *  - Alphabetic / extended chars → append to letters[], open a new
   *    boundary weight slot initialised to 0
   *  - Leading/trailing dots → set wb.start / wb.end
   *
   * The weight array always has exactly (letters.length + 1) entries.
   *
   * @param {string} token
   * @returns {LiangPattern | null}
   */
  _parseToken(token) {
    const wb = {
      start: token.startsWith('.'),
      end:   token.endsWith('.'),
    };

    // Strip boundary dots for inner parsing.
    let inner = token;
    if (wb.start) inner = inner.slice(1);
    if (wb.end)   inner = inner.slice(0, -1);

    // Edge case: token was only dots.
    if (!inner) return null;

    const letters = [];
    const values  = [0];  // values[0] = weight before first letter

    for (const ch of inner) {
      const cp = ch.charCodeAt(0);

      if (cp >= 0x30 && cp <= 0x39) {
        // ASCII digit: sets the weight of the CURRENT boundary
        // (the last slot in values[], which sits before the next letter).
        values[values.length - 1] = cp - 0x30;
      } else if (ch.match(/[a-zA-Z]/) || cp > 127) {
        // Letter: add to letters and open a new (zero) weight slot.
        letters.push(ch.toLowerCase());
        values.push(0);
      }
      // Dots inside the inner string should not occur in valid patterns;
      // silently ignore them.
    }

    if (letters.length === 0) return null;

    // Build the search needle: dots (if boundary) + letters (no digits).
    const needle =
      (wb.start ? '.' : '') +
      letters.join('') +
      (wb.end   ? '.' : '');

    return {
      raw:     token,
      letters: letters.join(''),
      values,
      wb,
      needle,
    };
  }
}

/* ─────────────────────────────────────────────────────────────────────────────
   Exports
   ───────────────────────────────────────────────────────────────────────────── */

module.exports = { LiangPatternLoader };
