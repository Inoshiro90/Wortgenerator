/**
 * app.js — v4
 *
 * Runtime orchestrator for the browser-based Wortgenerator.
 *
 * v4 changes vs v3:
 *  - Removed hardcoded prebuilt model URLs and language selector
 *  - Three-file upload system: .tex + .dic + .aff → browser model builder
 *  - WebWorker-based pipeline with real progress bar
 *  - Dynamic category/flag selects populated from built model
 *  - v4 probabilistic generation (weighted word lengths, cv patterns)
 *  - JSON model import retained for v2/v3/v4 compatibility
 */

import {
  parseExplicitHyphenation, parseHyphenationPatterns,
  parseInput, detectInputType,
}                                                     from './parser.js';
import { SyllableModel }                              from './model.js';
import { PhonologicalFilters }                        from './filters.js';
import { WordGenerator }                              from './generator.js';
import { loadModelFromFile, importModelData,
         getCategoryPool, ModelLibrary }              from './model-v3-loader.js';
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

/** Holds raw text content of the three upload slots. */
const fileSlots = {
  tex: null,   // { name, text }
  dic: null,
  aff: null,
};

/**
 * Reads a File using TextDecoder, auto-detecting ISO-8859-1 vs UTF-8.
 * @param {File} file
 * @returns {Promise<string>}
 */
async function readFileText(file) {
  const buf = await file.arrayBuffer();
  // Try UTF-8 first; if replacement chars appear, retry as latin1
  let text = new TextDecoder('utf-8', { fatal: false }).decode(buf);
  if (text.includes('\uFFFD')) {
    text = new TextDecoder('iso-8859-1').decode(buf);
  }
  return text;
}

/**
 * Updates a file slot and refreshes the build button state.
 * @param {'tex'|'dic'|'aff'} slot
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

/** Updates the visual badge for an upload slot. */
function updateSlotBadge(slot, name, state) {
  const badge = $(`slot-badge-${slot}`);
  const label = $(`slot-label-${slot}`);
  if (badge) {
    badge.textContent = state === 'ok' ? '✓' : '✕';
    badge.className   = `slot-badge slot-badge--${state}`;
  }
  if (label) label.textContent = name;
}

/** Enables the build button only when .tex and .dic are loaded. */
function updateBuildButton() {
  const btn = $('buildModelBtn');
  if (!btn) return;
  const ready = fileSlots.tex !== null && fileSlots.dic !== null;
  btn.disabled = !ready;
  btn.title    = ready
    ? (fileSlots.aff ? 'Modell bauen (.tex + .dic + .aff)' : 'Modell bauen (.tex + .dic, kein .aff)')
    : '.tex und .dic Dateien werden benötigt';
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
   FILE INPUT
   ═══════════════════════════════════════════════════════════ */

function setupFileInput() {
  const zone      = $('uploadZone');
  const fileInput = $('fileInput');

  // Click handler
  zone.addEventListener('click', () => fileInput.click());
  zone.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput.click();
    }
  });

  // Drag-and-drop
  zone.addEventListener('dragover', e => {
    e.preventDefault();
    zone.classList.add('upload-zone--active');
  });
  zone.addEventListener('dragleave', e => {
    if (!zone.contains(e.relatedTarget)) {
      zone.classList.remove('upload-zone--active');
    }
  });
  zone.addEventListener('drop', e => {
    e.preventDefault();
    zone.classList.remove('upload-zone--active');
    const file = e.dataTransfer.files[0];
    if (file) handleFile(file);
  });

  // Standard input change
  fileInput.addEventListener('change', e => {
    const file = e.target.files[0];
    if (file) handleFile(file);
    // Reset so same file can be re-loaded
    fileInput.value = '';
  });
}

/**
 * Reads a File object and populates the textarea.
 * @param {File} file
 */
function handleFile(file) {
  const ALLOWED = /\.(tex|txt|sty)$/i;
  if (!ALLOWED.test(file.name)) {
    showToast('Nur .tex, .txt oder .sty Dateien werden unterstützt.', 'error');
    return;
  }

  const reader     = new FileReader();
  reader.onload    = e => {
    $('textInput').value = e.target.result;
    showToast(`„${file.name}" geladen (${(file.size / 1024).toFixed(1)} KB)`, 'success');
  };
  reader.onerror   = () => showToast('Datei konnte nicht gelesen werden.', 'error');
  reader.readAsText(file, 'UTF-8');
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
  const count          = clamp(parseInt($('wordCount').value) || 20,  1, 200);
  const minSyl         = clamp(parseInt($('minSyl').value)    ||  2,  1,   8);
  const maxSyl         = clamp(parseInt($('maxSyl').value)    ||  4, minSyl, 8);
  const debug          = $('debugMode').checked;
  const ignorePosition = $('ignorePosition').checked;
  const category       = $('categorySelect')?.value ?? 'any';
  const genOpts        = { ignorePosition };

  // ── Collect selected profiles ────────────────────────────
  const selected = profiles.getSelected();
  if (selected.length === 0) {
    showToast('Kein Profil ausgewählt. Wähle mindestens ein Profil aus.', 'error');
    return;
  }

  let words;

  if (selected.length === 1) {
    const id = selected[0].id;
    if (!model.hasData(id)) {
      showToast(`Keine Daten in Profil "${profiles.getName(id)}". Bitte zuerst Daten verarbeiten.`, 'error');
      return;
    }
    if (category && category !== 'any') {
      const pool = getCategoryPool(model, id, category);
      if (!pool.isFallback) {
        words = gen.generateFromData(pool, mode, count, minSyl, maxSyl, genOpts);
      } else {
        words = gen.generateWeighted(id, mode, count, minSyl, maxSyl, { ...genOpts, category });
        showToast(`Kategorie "${category}" hat zu wenig Daten — globales Modell.`, 'warning', 3000);
      }
    } else {
      // Use weighted generation if v4 data available
      words = gen.generateWeighted(id, mode, count, minSyl, maxSyl, genOpts);
    }
  } else {
    // Merge selected profiles (category not applied for multi-profile).
    const ids        = selected.map(p => p.id).filter(id => model.hasData(id));
    if (ids.length === 0) {
      showToast('Keine der ausgewählten Profile enthält Daten.', 'error');
      return;
    }
    const mergedData = model.mergeLanguagePools(ids);
    words = gen.generateFromData(mergedData, mode, count, minSyl, maxSyl, genOpts);
  }

  if (!words || words.length === 0) {
    showToast('Keine Wörter generiert. Prüfe Min-/Max-Elemente und die geladenen Daten.', 'warning');
    return;
  }

  renderWordList($('wordOutput'), words, debug);
  $('outputCount').textContent = `${words.length} Wörter`;
  $('outputSection').classList.remove('hidden');
  $('emptyState').classList.add('hidden');

  $('wordOutput').classList.remove('word-output--animate');
  void $('wordOutput').offsetWidth;
  $('wordOutput').classList.add('word-output--animate');

  const profLabel = selected.length === 1
    ? `"${profiles.getName(selected[0].id)}"`
    : `${selected.length} Profile`;
  const catLabel  = (category && category !== 'any') ? `, ${category}` : '';
  const posLabel  = ignorePosition ? ', positionsfrei' : '';
  showToast(`${words.length} Wörter generiert (${profLabel}${catLabel}${posLabel}).`, 'success', 2000);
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
        affText: fileSlots.aff?.text ?? null,
        opts: {
          language:  'custom',
          label:     dicName,
          texName:   fileSlots.tex.name,
          dicName:   fileSlots.dic.name,
          affName:   fileSlots.aff?.name ?? null,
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
      categories: Object.keys(result.categories ?? {}),
      flags:      Object.keys(result.flags ?? {}),
      stats:      model.getStats(profileId),
    });

    const sel = $('profileSelect');
    if (sel) { profiles.syncSelect(sel); sel.value = profileId; }
    profiles.setSelected(profileId, true);

    refreshAfterParse(profileId);
    $('emptyState')?.classList.add('hidden');
    $('generateBtn').disabled = false;

    // Populate dynamic category and flag selects
    syncCategorySelect(Object.keys(result.categories ?? {}));
    syncFlagSelect(result.flags ?? {});

    const s = model.getStats(profileId);
    setStatus(statusEl,
      `✓ Modell gebaut — ${s.uniqueAll.toLocaleString()} Silben · ` +
      `${s.uniqueStart.toLocaleString()} Start · ${s.uniqueEnd.toLocaleString()} End ` +
      (Object.keys(result.categories ?? {}).length ? `· Kategorien: ${Object.keys(result.categories).join(', ')}` : ''),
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
 * Populates the flag <select> dynamically from the model's flag inventory.
 * @param {object} flags  - model.flags  { flag: { count, semanticGuess, broadCategory, adds } }
 */
function syncFlagSelect(flags) {
  const sel = $('flagSelect');
  if (!sel) return;

  sel.innerHTML = '<option value="any">Alle Flags</option>';
  const sorted = Object.entries(flags)
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, 40);  // cap at 40 flags in the UI

  for (const [flag, info] of sorted) {
    const opt   = document.createElement('option');
    opt.value   = flag;
    const hint  = info.semanticGuess ? ` (${info.semanticGuess})` : '';
    opt.textContent = `${flag}${hint}  ×${info.count.toLocaleString()}`;
    sel.appendChild(opt);
  }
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

    const result = await loadModelFromFile(file, pid, model);
    library.register(result);

    const sel = $('profileSelect');
    if (sel) { profiles.syncSelect(sel); sel.value = pid; }
    profiles.setSelected(pid, true);
    refreshAfterParse(pid);
    $('emptyState')?.classList.add('hidden');
    $('generateBtn').disabled = false;

    syncCategorySelect(result.categories ?? []);
    if (result.flags) syncFlagSelect(result.flags);

    const s = result.stats;
    setStatus(statusEl,
      `✓ ${result.label || baseName} (v${result.version}) — ` +
      `${s.uniqueAll.toLocaleString()} Silben` +
      (result.categories?.length ? ` · ${result.categories.join(', ')}` : ''),
      'success'
    );
    showToast(`JSON importiert: ${result.label || baseName}`, 'success');

  } catch (err) {
    setStatus(statusEl, `Import-Fehler: ${err.message}`, 'error');
    showToast('JSON konnte nicht importiert werden.', 'error');
    console.error('[Wortgenerator] json import failed:', err);
  }
}

/**
 * Synchronises the category <select> from loaded model categories.
 * @param {string[]} categories
 */
function syncCategorySelect(categories) {
  const sel = $('categorySelect');
  if (!sel) return;
  const allCats = new Set(['any']);
  for (const entry of library.getAll()) {
    for (const c of (entry.categories ?? [])) allCats.add(c);
  }
  for (const c of categories) allCats.add(c);
  const prev = sel.value;
  sel.innerHTML = '';
  const LABELS = {
    any: 'Alle Kategorien',
    NOUN: 'Nomen', VERB: 'Verben', ADJECTIVE: 'Adjektive',
    PREFIXED: 'Präfixwörter', DERIVED: 'Ableitungen',
    COMPOUND: 'Komposita', UNKNOWN: 'Unklassifiziert',
  };
  for (const cat of allCats) {
    const opt = document.createElement('option');
    opt.value       = cat;
    opt.textContent = LABELS[cat] ?? cat;
    sel.appendChild(opt);
  }
  if ([...allCats].includes(prev)) sel.value = prev;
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
  setupFileInput();

  // ── v4 file-slot uploads ──────────────────────────────────
  for (const slot of ['tex', 'dic', 'aff']) {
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
        e.preventDefault();
        dropZone.classList.remove('drag-over');
        const file = e.dataTransfer?.files?.[0];
        if (file) { await setFileSlot(slot, file); }
      });
      // Click on drop zone triggers file input
      dropZone.addEventListener('click', () => input?.click());
    }
  }

  // Build model button
  const buildBtn = $('buildModelBtn');
  if (buildBtn) buildBtn.addEventListener('click', handleBuildModel);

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
    jsonDropZone.addEventListener('dragover', e => { e.preventDefault(); jsonDropZone.classList.add('drag-over'); });
    jsonDropZone.addEventListener('dragleave', ()  => jsonDropZone.classList.remove('drag-over'));
    jsonDropZone.addEventListener('drop', async e => {
      e.preventDefault();
      jsonDropZone.classList.remove('drag-over');
      const file = e.dataTransfer?.files?.[0];
      if (file?.name.endsWith('.json')) await handleJsonFileImport(file);
      else showToast('Nur .json-Dateien werden unterstützt.', 'error');
    });
  }

  // ── Existing handlers ─────────────────────────────────────
  $('clipboardBtn')?.addEventListener('click', handleClipboard);
  $('parseBtn')    ?.addEventListener('click', handleParse);
  $('generateBtn') ?.addEventListener('click', handleGenerate);
  $('copyAllBtn')  ?.addEventListener('click', handleCopyAll);

  $('textInput')?.addEventListener('keydown', e => {
    if (e.ctrlKey && e.key === 'Enter') handleParse();
  });

  // Initialise build button state
  updateBuildButton();
}

document.addEventListener('DOMContentLoaded', init);
