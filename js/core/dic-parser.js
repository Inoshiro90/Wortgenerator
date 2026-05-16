/**
 * js/core/dic-parser.js
 *
 * Browser-compatible ESM port of tools/lib/DictionaryLoader.js.
 * Input is a pre-read text string instead of a file path.
 *
 * Handles both UTF-8 and ISO-8859-1 decoded text (caller does the decode).
 */

const ALPHA_RE = /^[a-zA-ZàâäéèêëîïôùûüçœæÀÂÄÉÈÊËÎÏÔÙÛÜÇŒÆáíóúñÁÍÓÚÑäöüÄÖÜßőűŐŰ]+$/u;

/**
 * @typedef {{ lemma: string, flags: string[] }} LemmaEntry
 */

/**
 * Parses a Hunspell .dic string into LemmaEntry objects.
 *
 * @param {string} text - Full .dic file content, already character-decoded
 * @param {object} [opts]
 * @param {number}  [opts.minLength=4]
 * @param {number}  [opts.maxLength=30]
 * @param {boolean} [opts.lowercase=true]
 * @param {boolean} [opts.includeProper=false]  - Include entries starting uppercase
 * @returns {LemmaEntry[]}
 */
export function parseDictionary(text, opts = {}) {
  const minLen       = opts.minLength     ?? 4;
  const maxLen       = opts.maxLength     ?? 30;
  const lowercase    = opts.lowercase     ?? true;
  const inclProper   = opts.includeProper ?? false;

  const lines = text.split('\n');
  const seen  = new Set();
  const out   = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();

    // First line: Hunspell word-count header (pure digits) — skip.
    if (i === 0 && /^\d+$/.test(line)) continue;

    // Skip blanks and comments.
    if (!line || line.startsWith('#') || line.startsWith('\t')) continue;

    const entry = parseLine(line, minLen, maxLen, lowercase, inclProper);
    if (!entry) continue;

    if (seen.has(entry.lemma)) continue;
    seen.add(entry.lemma);
    out.push(entry);
  }

  return out;
}

/**
 * @param {string} line
 * @param {number} minLen
 * @param {number} maxLen
 * @param {boolean} lowercase
 * @param {boolean} inclProper
 * @returns {LemmaEntry|null}
 */
function parseLine(line, minLen, maxLen, lowercase, inclProper) {
  const slashIdx = line.indexOf('/');
  const rawWord  = slashIdx >= 0 ? line.slice(0, slashIdx) : line;
  const rawFlags = slashIdx >= 0 ? line.slice(slashIdx + 1) : '';

  // Proper-noun filter (starts uppercase)
  if (!inclProper && rawWord.length > 0) {
    const first = rawWord[0];
    if (first === first.toUpperCase() && first !== first.toLowerCase()) return null;
  }

  const word = lowercase ? rawWord.toLowerCase() : rawWord;

  // Only alphabetic characters (Unicode letters)
  if (!ALPHA_RE.test(word)) return null;

  if (word.length < minLen || word.length > maxLen) return null;

  // Parse flags — each character is one flag (default FLAG mode)
  const flags = rawFlags ? Array.from(rawFlags) : [];

  return { lemma: word, flags };
}

/**
 * Detects whether a .dic file text is likely ISO-8859-1 encoded
 * (after being read as binary and decoded as UTF-8, producing replacement chars).
 *
 * In practice: call with the raw bytes via TextDecoder('iso-8859-1') if the
 * file's SET directive says ISO8859-1, or if TextDecoder('utf8') produces
 * replacement chars (U+FFFD).
 *
 * @param {string} text
 * @returns {boolean}
 */
export function hasEncodingArtifacts(text) {
  return text.includes('\uFFFD');
}
