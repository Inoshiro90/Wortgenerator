/**
 * app.js — v4.1
 *
 * Runtime orchestrator for the browser-based Wortgenerator.
 *
 * v4.1 changes:
 *  - Removed .aff upload slot and all flag/category logic
 *  - Added analysis panels (Namensteiler-style)
 *  - Added length-mode controls (weighted/fixed/range/random)
 *  - Added starting-letter filter
 *  - Seeded RNG support
 *  - utils.js shared helpers
 */

import {
  parseExplicitHyphenation, parseHyphenationPatterns,
  parseInput, detectInputType,
}                                                     from './parser.js';
import { SyllableModel }                              from './model.js';
import { PhonologicalFilters }                        from './filters.js';
import { WordGenerator }                              from './generator.js';
import { loadModelFromFile, importModelData,
         ModelLibrary }                               from './model-v3-loader.js';
import { extractPrefixLetters, debounce,
         createSeededRNG, setRNG, resetRNG }          from './utils.js';
import { renderAnalysisPanels }                       from './analysis-tables.js';
import {
  initToast, showToast, setStatus,
  renderWordList, renderDataSummary, updateStatsBadges,
  renderSyllableInspector, renderRejectionStats,
  renderProfileCheckboxes,
}                                                     from './ui.js';

/* ═══════════════════════════════════════════════════════════
   PROFILE MANAGER
   Maps stable IDs → human-readable names + selection state.
   The SyllableModel uses IDs as keys; UI shows names.
   ═══════════════════════════════════════════════════════════ */

class ProfileManager {
  constructor() {
    /** @type {Map<string, {id:string, name:string, selected:boolean}>} */
    this._profiles = new Map();
    this._counter  = 0;
  }

  /**
   * Creates a new profile and returns its ID.
   * Falls back to "Profil N" if no name is provided.
   * @param {string} [name]
   * @returns {string} id
   */
  create(name) {
    const id    = `p${++this._counter}`;
    const label = (name || '').trim() || `Profil ${this._counter}`;
    this._profiles.set(id, { id, name: label, selected: true });
    return id;
  }

  /** @param {string} id @returns {{id:string,name:string,selected:boolean}|undefined} */
  get(id)       { return this._profiles.get(id); }

  /** @returns {{id:string,name:string,selected:boolean}[]} */
  getAll()      { return [...this._profiles.values()]; }

  /** @returns {{id:string,name:string,selected:boolean}[]} */
  getSelected() { return this.getAll().filter(p => p.selected); }

  /** @param {string} id @returns {string} */
  getName(id)   { return this._profiles.get(id)?.name ?? id; }

  /** @param {string} id @returns {boolean} */
  has(id)       { return this._profiles.has(id); }

  /**
   * Returns the ID of the first profile matching the given name, or null.
   * @param {string} name
   * @returns {string|null}
   */
  findByName(name) {
    for (const [id, p] of this._profiles) {
      if (p.name === name) return id;
    }
    return null;
  }

  /** @param {string} id @param {boolean} sel */
  setSelected(id, sel) {
    const p = this._profiles.get(id);
    if (p) p.selected = sel;
  }

  /** @returns {number} */
  get size()  { return this._profiles.size; }

  /** Returns plain {id: name} map for UI rendering. @returns {{[id:string]:string}} */
  getNameMap() {
    const m = {};
    for (const [id, p] of this._profiles) m[id] = p.name;
    return m;
  }

  /** Adds a new <option> to profileSelect, or updates existing. @param {HTMLSelectElement} sel */
  syncSelect(sel) {
    // Preserve "new" option at top
    const current = [...sel.options].map(o => o.value);
    for (const { id, name } of this.getAll()) {
      if (!current.includes(id)) {
        const opt = document.createElement('option');
        opt.value       = id;
        opt.textContent = name;
        sel.appendChild(opt);
      } else {
        const opt = [...sel.options].find(o => o.value === id);
        if (opt) opt.textContent = name;
      }
    }
  }
}

const profiles = new ProfileManager();

/* ═══════════════════════════════════════════════════════════
   DEMO DATA
   Pre-built LaTeX hyphenation texts for immediate use.
   Mirrors real \hyphenation{} block syntax.
   ═══════════════════════════════════════════════════════════ */

const DEMO_TEXT = {

  de: String.raw`% Deutsche Silbentrennung
% Simulierter \hyphenation{}-Block
\hyphenation{
ver\-ar\-bei\-tung
ent\-wick\-lung
be\-ar\-bei\-tung
wis\-sen\-schaft
tech\-no\-lo\-gie
ent\-schei\-dung
ver\-bin\-dung
kom\-mu\-ni\-ka\-tion
wahr\-schein\-lich\-keit
ge\-sell\-schaft
wirt\-schaft\-lich
ver\-wal\-tung
be\-deu\-tung
an\-wen\-dung
er\-fah\-rung
mög\-lich\-keit
ver\-ständ\-nis
ab\-wand\-lung
be\-stim\-mung
ein\-rich\-tung
for\-schung
grün\-dung
hal\-tung
leh\-rer
meis\-ter
nach\-richt
ord\-nung
rich\-tung
sam\-mel\-stel\-le
tra\-di\-tion
über\-le\-gung
ver\-fah\-ren
zei\-tung
an\-for\-de\-rung
aus\-ar\-bei\-tung
be\-ob\-ach\-tung
da\-ten\-bank
er\-geb\-nis
ge\-mein\-schaft
haupt\-stadt
in\-for\-ma\-tik
kunst\-werk
me\-tho\-de
na\-tur\-wis\-sen\-schaft
sprach\-wis\-sen\-schaft
um\-welt
vor\-schrift
wis\-sen\-schaft\-ler
zu\-sam\-men\-fas\-sung
an\-schau\-lich\-keit
be\-wäl\-ti\-gung
durch\-füh\-rung
ent\-fal\-tung
fach\-kennt\-nis
ge\-wis\-ser\-ma\-ßen
hand\-ha\-bung
in\-halt\-lich
je\-der\-mann
kenn\-zeich\-nung
leis\-tungs\-fä\-hig\-keit
maß\-nah\-me
nach\-hal\-tig\-keit
ob\-jekt\-ori\-en\-tie\-rung
pla\-nungs\-pro\-zess
qua\-li\-täts\-si\-che\-rung
recht\-fer\-ti\-gung
stra\-te\-gi\-sche
um\-set\-zung
ver\-ant\-wor\-tung
wahr\-neh\-mung
zu\-ord\-nung
}`,

  en: String.raw`% SyllaGen Demo — English Hyphenation
\hyphenation{
tech\-nol\-o\-gy
pro\-duc\-tion
de\-vel\-op\-ment
in\-for\-ma\-tion
com\-mu\-ni\-ca\-tion
un\-der\-stand\-ing
pos\-si\-bil\-i\-ty
re\-spon\-si\-bil\-i\-ty
ap\-pli\-ca\-tion
pres\-en\-ta\-tion
im\-ple\-men\-ta\-tion
con\-fig\-u\-ra\-tion
or\-ga\-ni\-za\-tion
gen\-er\-a\-tion
con\-sid\-er\-a\-tion
com\-pu\-ta\-tion
in\-ves\-ti\-ga\-tion
trans\-for\-ma\-tion
val\-i\-da\-tion
gen\-er\-a\-tive
lan\-guage
pro\-cess\-ing
sys\-tem
struc\-ture
na\-tion\-al
man\-age\-ment
per\-for\-mance
de\-ci\-sion
al\-go\-rithm
func\-tion
meth\-od
re\-source
ser\-vice
sim\-u\-la\-tion
spec\-i\-fi\-ca\-tion
ter\-mi\-nol\-o\-gy
ver\-i\-fi\-ca\-tion
dis\-tri\-bu\-tion
com\-bi\-na\-tion
rep\-re\-sen\-ta\-tion
clas\-si\-fi\-ca\-tion
in\-ter\-pre\-ta\-tion
com\-mu\-ni\-ty
ob\-ser\-va\-tion
par\-tic\-i\-pa\-tion
re\-la\-tion\-ship
sig\-nif\-i\-cance
trans\-par\-en\-cy
un\-der\-ly\-ing
vi\-su\-al\-i\-za\-tion
}`,

  fr: String.raw`% SyllaGen Demo — Coupures syllabiques français
\hyphenation{
com\-mu\-ni\-ca\-tion
dé\-ve\-lop\-pe\-ment
in\-for\-ma\-tion
or\-ga\-ni\-sa\-tion
so\-cié\-té
pos\-si\-bi\-li\-té
u\-ni\-ver\-si\-té
ad\-mi\-nis\-tra\-tion
ap\-pli\-ca\-tion
ca\-rac\-té\-ris\-tique
dé\-ter\-mi\-na\-tion
é\-du\-ca\-tion
fon\-da\-men\-tal
gou\-ver\-ne\-ment
in\-ter\-pré\-ta\-tion
jus\-ti\-fi\-ca\-tion
lan\-gage
ma\-ni\-fes\-ta\-tion
na\-tion\-a\-li\-té
ob\-ser\-va\-tion
par\-ti\-ci\-pa\-tion
re\-pré\-sen\-ta\-tion
struc\-ture
trans\-for\-ma\-tion
u\-ni\-fi\-ca\-tion
vi\-sua\-li\-sa\-tion
col\-la\-bo\-ra\-tion
con\-cen\-tra\-tion
dé\-cla\-ra\-tion
é\-va\-lu\-a\-tion
for\-ma\-tion
gé\-né\-ra\-tion
har\-mo\-ni\-sa\-tion
in\-no\-va\-tion
mo\-bi\-li\-sa\-tion
né\-go\-ci\-a\-tion
pla\-ni\-fi\-ca\-tion
ré\-a\-li\-sa\-tion
so\-li\-da\-ri\-té
u\-ni\-fi\-ca\-tion
}`,
};

/* ═══════════════════════════════════════════════════════════
   MODULE INSTANCES
   ═══════════════════════════════════════════════════════════ */

const model   = new SyllableModel();
const filters = new PhonologicalFilters();
const gen     = new WordGenerator(model, filters);
const library = new ModelLibrary();   // tracks loaded model metadata

/* ─────────────────────────────────────────────────────────
   v4: Three-file upload state
   ─────────────────────────────────────────────────────── */

/** Holds raw text content of the two upload slots. */
const fileSlots = {
  tex: null,   // { name, text }
  dic: null,
};

/**
 * Reads a File using TextDecoder, auto-detecting ISO-8859-1 vs UTF-8.
 * @param {File} file
 * @returns {Promise<string>}
 */
async function readFileText(file) {
  const buf = await file.arrayBuffer();
  let text = new TextDecoder('utf-8', { fatal: false }).decode(buf);
  if (text.includes('\uFFFD')) text = new TextDecoder('iso-8859-1').decode(buf);
  return text;
}

/**
 * Updates a file slot and refreshes the build button state.
 * @param {'tex'|'dic'} slot
 * @param {File} file
 */
async function setFileSlot(slot, file) {
  try {
    const text = await readFileText(file);
    fileSlots[slot] = { name: file.name, text };
    updateSlotBadge(slot, file.name, 'ok');
    updateBuildButton();
  } catch (err) {
    updateSlotBadge(slot, file.name, 'error');
    showToast(`Datei „${file.name}" konnte nicht gelesen werden.`, 'error');
  }
}

function updateSlotBadge(slot, name, state) {
  const badge = $(`slot-badge-${slot}`);
  const label = $(`slot-label-${slot}`);
  if (badge) { badge.textContent = state === 'ok' ? '✓' : '✕'; badge.className = `slot-badge slot-badge--${state}`; }
  if (label) label.textContent = name;
}

function updateBuildButton() {
  const btn = $('buildModelBtn');
  if (!btn) return;
  const ready = fileSlots.tex !== null && fileSlots.dic !== null;
  btn.disabled = !ready;
  btn.title    = ready ? 'Modell erstellen aus .tex + .dic' : '.tex und .dic Dateien werden benötigt';
}

/* ═══════════════════════════════════════════════════════════
   DOM HELPERS
   ═══════════════════════════════════════════════════════════ */

/** @param {string} id @returns {HTMLElement} */
const $ = id => document.getElementById(id);

/* ═══════════════════════════════════════════════════════════
   THEME
   ═══════════════════════════════════════════════════════════ */

function setupTheme() {
  const html       = document.documentElement;
  const toggleBtn  = $('themeToggle');
  const STORAGE_KEY = 'syllagen-theme';

  function apply(theme) {
    html.setAttribute('data-theme', theme);
    const label = theme === 'dark'
      ? 'Zu Light Mode wechseln'
      : 'Zu Dark Mode wechseln';
    toggleBtn.setAttribute('aria-label', label);
  }

  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved) {
    apply(saved);
  } else if (window.matchMedia('(prefers-color-scheme: dark)').matches) {
    apply('dark');
  }

  toggleBtn.addEventListener('click', () => {
    const next = html.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    apply(next);
    localStorage.setItem(STORAGE_KEY, next);
  });

  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', e => {
    if (!localStorage.getItem(STORAGE_KEY)) apply(e.matches ? 'dark' : 'light');
  });
}


/* ═══════════════════════════════════════════════════════════
   CLIPBOARD
   ═══════════════════════════════════════════════════════════ */

async function handleClipboard() {
  try {
    const text = await navigator.clipboard.readText();
    if (!text.trim()) {
      showToast('Zwischenablage ist leer.', 'warning');
      return;
    }
    $('textInput').value = text;
    showToast('Text aus Zwischenablage eingefügt.', 'success');
  } catch {
    showToast('Zwischenablage-Zugriff verweigert — bitte Text manuell einfügen.', 'error');
  }
}

/* ═══════════════════════════════════════════════════════════
   DEMO DATA
   ═══════════════════════════════════════════════════════════ */

function handleLoadDemo() {
  const lang  = $('demoLangPicker')?.value || 'de';
  const text  = DEMO_TEXT[lang];
  const NAMES = { de: 'Deutsch Demo', en: 'English Demo', fr: 'Français Demo' };

  if (!text) {
    showToast(`Keine Demo-Daten für „${lang}" vorhanden.`, 'warning');
    return;
  }

  $('textInput').value = text;

  // Pre-fill profile name with a suitable default
  const nameInput = $('profileNameInput');
  if (nameInput && !nameInput.value.trim()) {
    nameInput.value = NAMES[lang] ?? `Demo ${lang.toUpperCase()}`;
  }

  showToast(`Demo-Daten (${lang.toUpperCase()}) geladen.`, 'info');
}

/* ═══════════════════════════════════════════════════════════
   PARSING
   ═══════════════════════════════════════════════════════════ */

function handleParse() {
  const text      = $('textInput').value.trim();
  const statusEl  = $('statusMsg');

  if (!text) {
    setStatus(statusEl, 'Kein Text vorhanden. Bitte zuerst eine Datei laden oder Text eingeben.', 'error');
    return;
  }

  // ── Resolve / create profile ────────────────────────────
  let profileId;
  const sel       = $('profileSelect');
  const nameInput = $('profileNameInput');
  const selVal    = sel?.value ?? 'new';

  if (selVal === 'new' || !profiles.has(selVal)) {
    // Create a new profile (with optional custom name)
    profileId = profiles.create(nameInput?.value ?? '');
    // Add to select + pre-select it
    if (sel) {
      profiles.syncSelect(sel);
      sel.value = profileId;
    }
    if (nameInput) nameInput.value = '';
  } else {
    // Add to existing profile
    profileId = selVal;
  }

  // ── Parse ───────────────────────────────────────────────
  const result = parseInput(text, 'auto');
  const { words: allWords, format, explicit: explicitCount, liang: liangCount, positioned } = result;

  // ── Diagnostics (always shown in status, guards against silent empty) ──
  const totalTokens   = explicitCount + liangCount;
  const positionedCnt = positioned.length;

  if (allWords.length === 0 && positionedCnt === 0) {
    setStatus(statusEl,
      `Keine Silbentrennung gefunden. `
      + `Eingabe enthält ${text.split(/\s+/).length} Tokens, `
      + `davon 0 erkannte Patterns. `
      + `Unterstützt: \\- (explizit) und Frank-Liang-Patterns (z. B. .ab3a)`,
      'error');
    return;
  }

  // ── Ingest ──────────────────────────────────────────────
  // BUG FIX (v5): Liang word arrays must NOT go through addWords().
  // addWords() classifies by index, so when vowel-free segments are
  // filtered out, remaining segments get wrong positions (e.g. 'a' from
  // ['tde','a'] ends up in startSet because it becomes index 0).
  //
  // Rule:
  //   Explicit \- data  → addWords()           (index-based position is correct)
  //   Liang positioned  → addPositionedSyllables() (dot-derived position is correct)
  //   Liang word arrays → NOT used for addWords(); only addPositionedSyllables handles Liang.

  const explicitWords = allWords.slice(0, explicitCount);
  if (explicitWords.length > 0) {
    model.addWords(profileId, explicitWords);
  }
  if (positioned.length > 0) {
    model.addPositionedSyllables(profileId, positioned);
  }
  // (Liang word arrays intentionally skipped — see comment above)

  const stats    = model.getStats(profileId);
  const rejStats = model.getRejectionStats(profileId);

  if (!stats || stats.uniqueAll === 0) {
    setStatus(statusEl,
      `Alle Elemente wurden als phonologisch ungültig verworfen. `
      + `Eingeparste Patterns: ${totalTokens} · Positionierte Einträge: ${positionedCnt} · `
      + `Verworfen: ${rejStats?.total ?? 0}. Prüfe die Eingabedaten.`,
      'error');
    return;
  }

  // ── Status ──────────────────────────────────────────────
  const fmtLabels = {
    explicit: '\\- Trennung', liang: 'Liang-Patterns',
    mixed:    '\\- + Liang gemischt', unknown: 'unbekannt',
  };
  const fmtLabel  = fmtLabels[format] ?? format;
  const srcInfo   = liangCount > 0
    ? ` · ${explicitCount} explizit, ${liangCount} Liang-Patterns, ${positionedCnt} Einträge`
    : '';
  const rejInfo   = rejStats?.total > 0 ? ` · ${rejStats.total} verworfen` : '';
  const profName  = profiles.getName(profileId);

  setStatus(statusEl,
    `✓ ${stats.uniqueAll} einzigartige Elemente in „${profName}" — Format: ${fmtLabel}${srcInfo}${rejInfo}`,
    'success');

  showFormatBadge(format);
  renderRejectionStats(statusEl.parentElement, rejStats);
  _warnIfSkewedDistribution(profileId, stats);
  refreshAfterParse(profileId);
  showToast(`${stats.uniqueAll} Elemente in „${profName}" geladen.`, 'success');
}

/**
 * Warns if one pool is overwhelmingly dominant (sign of bad classification).
 * @param {string} lang
 * @param {object} stats
 */
function _warnIfSkewedDistribution(lang, stats) {
  const total = stats.uniqueStart + stats.uniqueMiddle + stats.uniqueEnd;
  if (total === 0) return;
  const startRatio = stats.uniqueStart / total;
  if (startRatio > 0.80 && stats.uniqueMiddle < 5) {
    showToast(
      `Warnung: Fast alle Elemente sind Startelemente (${stats.uniqueStart}/${total}). Mittlelemente: ${stats.uniqueMiddle}. Liang-Patterns korrekt klassifiziert?`,
      'warning', 6000,
    );
  }
}

/**
 * Updates the small format-indicator badge near the parse button.
 * @param {'explicit'|'liang'|'mixed'|'unknown'} format
 */
function showFormatBadge(format) {
  const el = $('formatBadge');
  if (!el) return;
  const MAP = {
    explicit: { label: '\\- Trennung', cls: 'badge-teal'    },
    liang:    { label: 'Liang',         cls: 'badge-purple'  },
    mixed:    { label: '\\- + Liang',   cls: 'badge-orange'  },
    unknown:  { label: 'unbekannt',     cls: 'badge-neutral' },
  };
  const { label, cls } = MAP[format] ?? MAP.unknown;
  el.textContent = label;
  el.className   = `badge ${cls}`;
  el.classList.remove('hidden');
}

/**
 * Updates all derived UI after new data is parsed.
 * @param {string} lang
 */
function refreshAfterParse(profileId) {
  const allStats   = model.getAllStats();
  const profStats  = allStats[profileId];

  if (profStats) {
    updateStatsBadges(
      { words: $('statWords'), syllables: $('statSyllables') },
      { words: profStats.wordCount, unique: profStats.uniqueAll },
    );
    $('statsRow').classList.remove('hidden');
  }

  // Summary (uses profile names)
  renderDataSummary($('summaryContent'), allStats, profiles.getNameMap());
  $('dataSummary').classList.remove('hidden');

  // Profile checkboxes in generator panel
  renderProfileCheckboxes(
    $('profileCheckboxesWrap'),
    profiles.getAll(),
    (id, checked) => profiles.setSelected(id, checked),
  );

  // Syllable inspector (nested A-Z)
  renderSyllableInspector(
    $('syllableInspector'),
    model,
    profiles.getNameMap(),
    (delId, delSyl) => {
      model.removeSyllable(delId, delSyl);
      showToast(`Element „${delSyl}" entfernt.`, 'info', 1500);
      const updated = model.getAllStats();
      const ls = updated[delId];
      if (ls) updateStatsBadges(
        { words: $('statWords'), syllables: $('statSyllables') },
        { words: ls.wordCount, unique: ls.uniqueAll },
      );
      renderDataSummary($('summaryContent'), updated, profiles.getNameMap());
    },
  );
  $('syllableInspectorWrap').classList.remove('hidden');

  $('emptyState').classList.add('hidden');
  $('generateBtn').removeAttribute('disabled');
}

/* ═══════════════════════════════════════════════════════════
   GENERATION
   ═══════════════════════════════════════════════════════════ */

function handleGenerate() {
  const mode           = $('modeSelect').value;
  const count          = clamp(parseInt($('wordCount').value)  || 20,  1, 100);
  const minSyl         = clamp(parseInt($('minSyl').value)     ||  2,  1,   8);
  const maxSyl         = clamp(parseInt($('maxSyl').value)     ||  4, minSyl, 8);
  const debug          = $('debugMode').checked;
  const ignorePosition = $('ignorePosition').checked;

  // ── Length mode (Problems 4 & 5): character-based fixed/range ──────────
  const lengthMode   = $('lengthModeSelect')?.value ?? 'weighted';
  const fixedCharLen = clamp(parseInt($('fixedLengthInput')?.value) || 8, 2, 30);
  const minCharLen   = clamp(parseInt($('minCharLen')?.value)       || 4, 2, 30);
  const maxCharLen   = clamp(Math.max(minCharLen, parseInt($('maxCharLen')?.value) || 10), 2, 30);

  // ── Problem 6+7: multi-letter picker — passed into generator for pre-seeding ──
  const startLetters = getSelectedStartLetters(); // Set<string> or null

  const genOpts = {
    ignorePosition,
    // Always use weighted/random for syllable count; char-length filtered afterwards
    lengthMode: (lengthMode === 'fixed' || lengthMode === 'range') ? 'weighted' : lengthMode,
    minLength:  minSyl,
    maxLength:  maxSyl,
    // Problem 3 fix: pass startLetters into generator so it can pre-seed the start pool.
    // The generator will filter data.start to only syllables beginning with these letters,
    // eliminating wasteful retry loops caused by post-generation letter filtering.
    startLetters: startLetters ?? undefined,
  };

  const selected = profiles.getSelected();
  if (selected.length === 0) {
    showToast('Kein Profil ausgewählt.', 'error');
    return;
  }

  // For char-length modes we need a larger pool since many generated words won't
  // match the exact length constraint. Letter filtering is now handled in the generator.
  const genCount = (lengthMode === 'fixed' || lengthMode === 'range') ? count * 10 : count;

  let rawWords;

  if (selected.length === 1) {
    const id = selected[0].id;
    if (!model.hasData(id)) {
      showToast(`Keine Daten in Profil "${profiles.getName(id)}". Bitte zuerst Modell laden.`, 'error');
      return;
    }
    rawWords = gen.generate(id, mode, genCount, minSyl, maxSyl, genOpts);
  } else {
    const ids = selected.map(p => p.id).filter(id => model.hasData(id));
    if (ids.length === 0) { showToast('Keine der ausgewählten Profile enthält Daten.', 'error'); return; }
    const mergedData = model.mergeLanguagePools(ids);
    rawWords = gen.generateFromData(mergedData, mode, genCount, minSyl, maxSyl, genOpts);
  }

  if (!rawWords || rawWords.length === 0) {
    const letHint = startLetters?.size > 0
      ? ` Keine Startelemente für ${[...startLetters].sort().join('/')} im Modell.` : '';
    showToast(`Keine Wörter generiert. Prüfe Einstellungen und geladene Daten.${letHint}`, 'warning');
    return;
  }

  // ── Char-length post-filter (Problems 4 & 5) ──────────────────────────────
  let words = rawWords;
  if (lengthMode === 'fixed') {
    words = words.filter(w => w.word.length === fixedCharLen);
  } else if (lengthMode === 'range') {
    words = words.filter(w => w.word.length >= minCharLen && w.word.length <= maxCharLen);
  }

  // Deduplicate (safety net; generator already deduplicates, but char-length filter
  // may have changed the effective pool)
  const seenWords = new Set();
  words = words.filter(w => { if (seenWords.has(w.word)) return false; seenWords.add(w.word); return true; });

  // Cap to requested count
  words = words.slice(0, count);

  if (words.length === 0) {
    const hint = lengthMode === 'fixed' ? ` (Zeichenanzahl ${fixedCharLen})`
               : lengthMode === 'range' ? ` (${minCharLen}–${maxCharLen} Zeichen)` : '';
    showToast(`Keine Wörter nach Filter${hint} gefunden. Einstellungen anpassen.`, 'warning');
    return;
  }

  // ── Problem 8: alphabetical sort (locale-aware, stable) ─────────────────
  words = [...words].sort((a, b) => a.word.localeCompare(b.word, 'de', { sensitivity: 'base' }));

  renderWordList($('wordOutput'), words, debug);
  $('outputCount').textContent = `${words.length} Wörter`;
  $('outputSection').classList.remove('hidden');
  $('emptyState').classList.add('hidden');

  $('wordOutput').classList.remove('word-output--animate');
  void $('wordOutput').offsetWidth;
  $('wordOutput').classList.add('word-output--animate');

  const profLabel   = selected.length === 1 ? `"${profiles.getName(selected[0].id)}"` : `${selected.length} Profile`;
  const letterLabel = startLetters?.size > 0 ? `, beginnt mit ${[...startLetters].sort().join('/')}` : '';
  const lenLabel    = lengthMode === 'fixed' ? `, ${fixedCharLen} Zeichen`
                    : lengthMode === 'range'  ? `, ${minCharLen}–${maxCharLen} Zeichen` : '';
  showToast(`${words.length} Wörter generiert (${profLabel}${lenLabel}${letterLabel}).`, 'success', 2000);
}

/* ═══════════════════════════════════════════════════════════
   COPY ALL
   ═══════════════════════════════════════════════════════════ */

async function handleCopyAll() {
  const chips = document.querySelectorAll('.word-chip__text');
  if (chips.length === 0) return;

  const text = Array.from(chips)
    .map(el => el.textContent.trim().toLowerCase())
    .join('\n');

  try {
    await navigator.clipboard.writeText(text);
    showToast(`${chips.length} Wörter in die Zwischenablage kopiert.`, 'success');
  } catch {
    showToast('Kopieren fehlgeschlagen.', 'error');
  }
}

/* ═══════════════════════════════════════════════════════════
   BROWSER MODEL BUILDER  (v4)
   Launches a WebWorker to build a model from uploaded files.
   ═══════════════════════════════════════════════════════════ */

let _buildWorker = null;

/**
 * Builds a model from the three file slots using a WebWorker.
 */
async function handleBuildModel() {
  const btn       = $('buildModelBtn');
  const statusEl  = $('statusMsg');
  const progressEl= $('buildProgressWrap');

  if (!fileSlots.tex || !fileSlots.dic) {
    showToast('.tex und .dic Dateien werden benötigt.', 'error');
    return;
  }

  // Terminate any existing worker
  if (_buildWorker) { _buildWorker.terminate(); _buildWorker = null; }

  btn.disabled    = true;
  btn.textContent = 'Baue Modell …';
  statusEl.classList.remove('hidden');
  setStatus(statusEl, 'Starte Browser-Builder …', 'info');
  if (progressEl) progressEl.classList.remove('hidden');

  // Derive label from dic filename
  const dicName   = fileSlots.dic.name.replace(/\.[^.]+$/, '');
  const profileId = profiles.findByName(dicName) ?? profiles.create(dicName);
  const existing  = profiles.findByName(dicName);
  if (existing && existing !== profileId) {
    model.clear(existing);
  }

  try {
    const result = await new Promise((resolve, reject) => {
      _buildWorker = new Worker('./js/workers/build-worker.js', { type: 'module' });

      _buildWorker.postMessage({
        type:    'build',
        texText: fileSlots.tex.text,
        dicText: fileSlots.dic.text,
        opts: {
          language:  'custom',
          label:     dicName,
          texName:   fileSlots.tex.name,
          dicName:   fileSlots.dic.name,
          chunkSize: 500,
        },
      });

      _buildWorker.onmessage = (e) => {
        const msg = e.data;
        if (msg.type === 'progress') {
          updateBuildProgress(msg);
        } else if (msg.type === 'done') {
          resolve(msg.model);
        } else if (msg.type === 'error') {
          reject(new Error(msg.message));
        }
      };
      _buildWorker.onerror = (e) => reject(new Error(e.message));
    });

    // Import the built model
    model.importV4(result, profileId);
    library.register({
      profileId,
      language:   result._meta?.language ?? 'custom',
      label:      result._meta?.label    ?? dicName,
      version:    result._meta?.version  ?? '4.0.0',
      categories: [], flags: [],
      stats:      model.getStats(profileId),
    });

    const sel = $('profileSelect');
    if (sel) { profiles.syncSelect(sel); sel.value = profileId; }
    profiles.setSelected(profileId, true);

    refreshAfterParse(profileId);
    $('emptyState')?.classList.add('hidden');
    $('generateBtn').disabled = false;

    // Populate dynamic category and flag selects
    refreshAnalysisPanels(profileId, result);
    populateStartLetters(result.positions);

    const s = model.getStats(profileId);
    setStatus(statusEl,
      `✓ Modell gebaut — ${s.uniqueAll.toLocaleString()} Silben · ` +
      `${s.uniqueStart.toLocaleString()} Start · ${s.uniqueEnd.toLocaleString()} End ` +
      'success'
    );
    showToast(`Modell „${dicName}" gebaut.`, 'success');

  } catch (err) {
    setStatus(statusEl, `Builder-Fehler: ${err.message}`, 'error');
    showToast('Modell konnte nicht gebaut werden.', 'error');
    console.error('[v4 builder]', err);
  } finally {
    btn.disabled    = false;
    btn.textContent = 'Modell erstellen';
    updateBuildButton();
    if (progressEl) progressEl.classList.add('hidden');
    _buildWorker = null;
  }
}

/** Updates the progress bar from a worker progress message. */
function updateBuildProgress({ step, stepLabel, word, total, pct }) {
  const bar   = $('buildProgressBar');
  const label = $('buildProgressLabel');
  const count = $('buildProgressCount');

  if (bar)   bar.style.width   = `${pct}%`;
  if (bar)   bar.setAttribute('aria-valuenow', pct);
  if (label) label.textContent = `Schritt ${step}: ${stepLabel}`;
  if (count && total > 0) {
    count.textContent = `Wort ${word.toLocaleString()} / ${total.toLocaleString()} (${pct} %)`;
  } else if (count) {
    count.textContent = `${pct} %`;
  }
}


/**
 * Renders analysis panels for a loaded model.
 */
function refreshAnalysisPanels(profileId, modelData) {
  const container = $('analysisPanels');
  if (!container || !modelData) return;
  renderAnalysisPanels(container, modelData, profiles.getName(profileId));
  $('analysisSection')?.classList.remove('hidden');
}

/**
 * Populates the starting-letter picker (Problem 6 — checkboxes like Namensgenerator).
 * Builds buttons for each letter found in the model's start pool.
 * Problem 7: the picker also powers a pre-indexed lookup so the filter happens
 * at post-generation stage with a direct Set.has() check — O(1) per word.
 */
function populateStartLetters(positions) {
  const picker = $('startLetterPicker');
  if (!picker) return;

  const letters = extractPrefixLetters(positions);

  // Rebuild picker: keep "Alle" button first, add one button per letter
  picker.innerHTML = '';

  const allBtn = document.createElement('button');
  allBtn.type = 'button';
  allBtn.className = 'letter-btn letter-btn--all is-active';
  allBtn.dataset.letter = '*';
  allBtn.title = 'Alle Buchstaben (kein Filter)';
  allBtn.textContent = 'Alle';
  picker.appendChild(allBtn);

  for (const l of letters) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'letter-btn';
    btn.dataset.letter = l;
    btn.title = `Nur Wörter mit ${l}`;
    btn.textContent = l;
    picker.appendChild(btn);
  }

  // Click handler: toggle individual letters; "Alle" deactivates all specific ones
  picker.addEventListener('click', e => {
    const btn = e.target.closest('.letter-btn');
    if (!btn) return;

    if (btn.dataset.letter === '*') {
      // Activate "Alle", deactivate all specific letters
      picker.querySelectorAll('.letter-btn').forEach(b => b.classList.remove('is-active'));
      btn.classList.add('is-active');
    } else {
      // Toggle this letter, ensure "Alle" is deactivated
      picker.querySelector('[data-letter="*"]')?.classList.remove('is-active');
      btn.classList.toggle('is-active');
      // If no specific letter is active, reactivate "Alle"
      const anyActive = [...picker.querySelectorAll('.letter-btn:not([data-letter="*"])')].some(b => b.classList.contains('is-active'));
      if (!anyActive) picker.querySelector('[data-letter="*"]')?.classList.add('is-active');
    }
  }, { capture: false });
}

/**
 * Returns the set of selected start letters, or null when "Alle" is active.
 * @returns {Set<string>|null}
 */
function getSelectedStartLetters() {
  const picker = $('startLetterPicker');
  if (!picker) return null;
  const allActive = picker.querySelector('[data-letter="*"]')?.classList.contains('is-active');
  if (allActive) return null;
  const active = [...picker.querySelectorAll('.letter-btn.is-active')].map(b => b.dataset.letter);
  return active.length > 0 ? new Set(active) : null;
}

/** Called when user drops / selects a .json file via the JSON-import input. */
async function handleJsonFileImport(file) {
  const statusEl = $('statusMsg');
  statusEl.classList.remove('hidden');
  setStatus(statusEl, `Importiere ${file.name} …`, 'info');

  try {
    const baseName = file.name.replace(/\.json$/i, '');
    const existing = profiles.findByName(baseName);
    const pid      = existing ?? profiles.create(baseName);

    // Read JSON manually for analysis refresh
    const text     = await readFileText(file);
    const jsonData = JSON.parse(text);
    const result   = importModelData(jsonData, pid, model);
    library.register(result);

    const sel = $('profileSelect');
    if (sel) { profiles.syncSelect(sel); sel.value = pid; }
    profiles.setSelected(pid, true);
    refreshAfterParse(pid);
    $('emptyState')?.classList.add('hidden');
    $('generateBtn').disabled = false;

    // Refresh analysis panels + start-letter picker
    refreshAnalysisPanels(pid, jsonData);
    populateStartLetters(jsonData.positions);

    const s = result.stats;
    setStatus(statusEl,
      `✓ ${result.label || baseName} (v${result.version}) — ` +
      `${s.uniqueAll.toLocaleString()} Silben`,
      'success'
    );
    showToast(`JSON importiert: ${result.label || baseName}`, 'success');

  } catch (err) {
    setStatus(statusEl, `Import-Fehler: ${err.message}`, 'error');
    showToast('JSON konnte nicht importiert werden.', 'error');
    console.error('[Wortgenerator] json import failed:', err);
  }
}

/* ═══════════════════════════════════════════════════════════
   UTILITY
   ═══════════════════════════════════════════════════════════ */

/** @param {number} v @param {number} lo @param {number} hi */
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

/* ═══════════════════════════════════════════════════════════
   BOOTSTRAP
   ═══════════════════════════════════════════════════════════ */

function init() {
  initToast($('toastContainer'));
  setupTheme();

  // ── v4 file-slot uploads (.tex + .dic only) ───────────────
  for (const slot of ['tex', 'dic']) {
    const input    = $(`upload-${slot}`);
    const dropZone = $(`dropzone-${slot}`);
    if (input) {
      input.addEventListener('change', async () => {
        const file = input.files?.[0];
        if (file) { await setFileSlot(slot, file); input.value = ''; }
      });
    }
    if (dropZone) {
      dropZone.addEventListener('dragover',  e => { e.preventDefault(); dropZone.classList.add('drag-over'); });
      dropZone.addEventListener('dragleave', ()  => dropZone.classList.remove('drag-over'));
      dropZone.addEventListener('drop', async e => {
        e.preventDefault(); dropZone.classList.remove('drag-over');
        const file = e.dataTransfer?.files?.[0];
        if (file) await setFileSlot(slot, file);
      });
      dropZone.addEventListener('click', () => input?.click());
    }
  }

  $('buildModelBtn')?.addEventListener('click', handleBuildModel);

  // ── JSON model import ─────────────────────────────────────
  const jsonInput = $('jsonFileInput');
  if (jsonInput) {
    jsonInput.addEventListener('change', async () => {
      const file = jsonInput.files?.[0];
      if (file) { await handleJsonFileImport(file); jsonInput.value = ''; }
    });
  }
  const jsonDropZone = $('jsonDropZone');
  if (jsonDropZone) {
    jsonDropZone.addEventListener('dragover',  e => { e.preventDefault(); jsonDropZone.classList.add('drag-over'); });
    jsonDropZone.addEventListener('dragleave', ()  => jsonDropZone.classList.remove('drag-over'));
    jsonDropZone.addEventListener('drop', async e => {
      e.preventDefault(); jsonDropZone.classList.remove('drag-over');
      const file = e.dataTransfer?.files?.[0];
      if (file?.name.endsWith('.json')) await handleJsonFileImport(file);
      else showToast('Nur .json-Dateien werden unterstützt.', 'error');
    });
  }

  // ── Length-mode: show/hide fixedLength and range inputs ──────────
  $('lengthModeSelect')?.addEventListener('change', function () {
    const fixedWrap = $('fixedLengthWrap');
    const rangeWrap = $('rangeLengthWrap');
    if (fixedWrap) fixedWrap.style.display = this.value === 'fixed' ? '' : 'none';
    if (rangeWrap) rangeWrap.style.display = this.value === 'range' ? '' : 'none';
  });

  // ── Existing handlers ─────────────────────────────────────
  $('clipboardBtn')?.addEventListener('click', handleClipboard);
  $('parseBtn')    ?.addEventListener('click', handleParse);
  $('generateBtn') ?.addEventListener('click', handleGenerate);
  $('copyAllBtn')  ?.addEventListener('click', handleCopyAll);
  $('textInput')   ?.addEventListener('keydown', e => { if (e.ctrlKey && e.key === 'Enter') handleParse(); });

  updateBuildButton();
}

document.addEventListener('DOMContentLoaded', init);
