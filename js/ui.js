/**
 * ui.js — UI Utilities & Rendering
 *
 * Provides:
 *  - Toast notification system
 *  - Status message display
 *  - Word list rendering
 *  - Data summary rendering
 *  - Stats badge updates
 *
 * All functions operate on existing DOM elements passed as parameters.
 * No internal DOM querying — keeps responsibility clean.
 */

/* ─────────────────────────────────────────────────────────
   Internal Helpers
   ───────────────────────────────────────────────────────── */

/** @param {string} str @returns {string} */
function esc(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* ─────────────────────────────────────────────────────────
   Toast System
   ───────────────────────────────────────────────────────── */

/** @type {HTMLElement | null} */
let _toastEl = null;

/**
 * Call once at app startup to register the toast container.
 * @param {HTMLElement} container
 */
export function initToast(container) {
  _toastEl = container;
}

/**
 * Shows a self-dismissing toast notification.
 *
 * @param {string}                            message
 * @param {'success'|'error'|'info'|'warning'} [type='info']
 * @param {number}                            [duration=3000] ms
 */
export function showToast(message, type = 'info', duration = 3000) {
  if (!_toastEl) return;

  const ICONS = { success: '✓', error: '✕', info: 'ℹ', warning: '⚠' };

  const toast = document.createElement('div');
  toast.className    = `toast toast-${type}`;
  toast.setAttribute('role', 'alert');
  toast.innerHTML    = `
    <span class="toast-icon">${ICONS[type] ?? ICONS.info}</span>
    <span class="toast-text">${esc(message)}</span>
  `;

  _toastEl.appendChild(toast);

  // Force a frame so the initial (invisible) state is rendered
  requestAnimationFrame(() =>
    requestAnimationFrame(() => toast.classList.add('toast--visible'))
  );

  setTimeout(() => {
    toast.classList.remove('toast--visible');
    toast.addEventListener('transitionend', () => toast.remove(), { once: true });
  }, duration);
}

/* ─────────────────────────────────────────────────────────
   Status Messages
   ───────────────────────────────────────────────────────── */

/**
 * Displays a status message in a container element.
 * Pass an empty `type` to hide the element.
 *
 * @param {HTMLElement}                                    el
 * @param {string}                                         message
 * @param {'success'|'error'|'info'|'warning'|''} [type]
 */
export function setStatus(el, message, type) {
  if (!el) return;

  if (!type || !message) {
    el.className  = 'status-msg';
    el.textContent = '';
    el.classList.add('hidden');
    return;
  }

  el.className  = `status-msg status-msg--${type}`;
  el.textContent = message;
  el.classList.remove('hidden');
}

/* ─────────────────────────────────────────────────────────
   Word List Rendering
   ───────────────────────────────────────────────────────── */

/**
 * Renders generated pseudo-words into the output container.
 * Each word chip is clickable (copies word to clipboard).
 *
 * In debug mode, shows each syllable with its position type
 * (start / middle / end) as a coloured inline label.
 *
 * @param {HTMLElement} container
 * @param {{ word: string, syllables: string[], annotated?: {text:string,type:string}[] }[]} words
 * @param {boolean} debugMode
 */
export function renderWordList(container, words, debugMode) {
  container.innerHTML = '';

  if (words.length === 0) {
    container.innerHTML = '<p class="word-output__empty">Keine Wörter generiert.</p>';
    return;
  }

  const TYPE_LABEL = { start: 'S', middle: 'M', end: 'E' };
  const fragment   = document.createDocumentFragment();

  for (const { word, syllables, annotated } of words) {
    const chip = document.createElement('div');
    chip.className = 'word-chip';
    chip.title     = 'Klicken zum Kopieren';

    const display = word.charAt(0).toUpperCase() + word.slice(1);

    const wordEl = document.createElement('span');
    wordEl.className   = 'word-chip__text';
    wordEl.textContent = display;
    chip.appendChild(wordEl);

    if (debugMode) {
      const dbg = document.createElement('div');
      dbg.className = 'word-chip__debug';

      // Use annotated metadata when available, fall back to plain index-based
      const source = annotated && annotated.length > 0
        ? annotated
        : syllables.map((text, i) => ({
            text,
            type: i === 0 ? 'start' : i === syllables.length - 1 ? 'end' : 'middle',
          }));

      for (let i = 0; i < source.length; i++) {
        const { text, type } = source[i];

        const sylEl = document.createElement('span');
        sylEl.className = `dbg-syl dbg-syl--${type}`;

        // The syllable text
        const sylText = document.createElement('span');
        sylText.className   = 'dbg-syl__text';
        sylText.textContent = text;

        // The type label (S / M / E)
        const sylBadge = document.createElement('span');
        sylBadge.className   = 'dbg-syl__badge';
        sylBadge.textContent = TYPE_LABEL[type] ?? '?';
        sylBadge.title       = type === 'start' ? 'StartElement'
                             : type === 'end'   ? 'Endelement'
                                                : 'Mittlelement';

        sylEl.appendChild(sylText);
        sylEl.appendChild(sylBadge);

        if (i < source.length - 1) {
          const sep = document.createElement('span');
          sep.className   = 'dbg-syl__sep';
          sep.textContent = '·';
          sylEl.appendChild(sep);
        }

        dbg.appendChild(sylEl);
      }

      chip.appendChild(dbg);
    }

    // Click-to-copy
    chip.addEventListener('click', () => {
      navigator.clipboard.writeText(word)
        .then(() => showToast(`„${display}" kopiert`, 'success', 1500))
        .catch(() => showToast('Kopieren fehlgeschlagen', 'error'));
    });

    fragment.appendChild(chip);
  }

  container.appendChild(fragment);
}

/* ─────────────────────────────────────────────────────────
   Data Summary Rendering
   ───────────────────────────────────────────────────────── */

/**
 * Renders a per-profile statistics summary.
 *
 * @param {HTMLElement} container
 * @param {object} allStats  — from model.getAllStats()
 * @param {{ [id: string]: string }} [nameMap={}]  — profile id → display name
 */
export function renderDataSummary(container, allStats, nameMap = {}) {
  container.innerHTML = '';

  const entries = Object.entries(allStats);
  if (entries.length === 0) {
    container.innerHTML = '<p class="summary__empty">Noch keine Daten geladen.</p>';
    return;
  }

  for (const [id, stats] of entries) {
    const label = nameMap[id] || id;
    const row = document.createElement('div');
    row.className = 'summary-row';
    row.innerHTML = `
      <div class="summary-row__lang">${esc(label)}</div>
      <div class="summary-row__badges">
        <span class="badge badge-blue">${stats.wordCount} Wörter</span>
        <span class="badge badge-teal">${stats.uniqueAll} Elemente</span>
        <span class="badge badge-neutral">S:${stats.uniqueStart} · M:${stats.uniqueMiddle} · E:${stats.uniqueEnd}</span>
      </div>
    `;
    container.appendChild(row);
  }
}

/* ─────────────────────────────────────────────────────────
   Stats Badges
   ───────────────────────────────────────────────────────── */

/**
 * Updates the inline statistics badges in the input panel.
 *
 * @param {{ words: HTMLElement, syllables: HTMLElement }} els
 * @param {{ words: number, unique: number }}              stats
 */
export function updateStatsBadges(els, stats) {
  if (els.words)     els.words.textContent     = `${stats.words} Wörter`;
  if (els.syllables) els.syllables.textContent = `${stats.unique} Elemente`;
}

/* ─────────────────────────────────────────────────────────
   Profile Checkboxes  (v5)
   ───────────────────────────────────────────────────────── */

/**
 * Renders a checkbox per profile in the generator panel.
 *
 * @param {HTMLElement} container
 * @param {{ id: string, name: string, selected: boolean }[]} profileList
 * @param {(id: string, checked: boolean) => void} onChange
 */
export function renderProfileCheckboxes(container, profileList, onChange) {
  container.innerHTML = '';

  if (profileList.length === 0) {
    container.innerHTML = '<p class="form-hint profile-empty">Noch keine Profile geladen.</p>';
    return;
  }

  for (const { id, name, selected } of profileList) {
    const label = document.createElement('label');
    label.className = 'form-check profile-check';

    const cb = document.createElement('input');
    cb.type    = 'checkbox';
    cb.checked = selected;
    cb.dataset.profileId = id;

    cb.addEventListener('change', () => onChange(id, cb.checked));

    const span = document.createElement('span');
    span.className   = 'check-label';
    span.textContent = name;

    label.appendChild(cb);
    label.appendChild(span);
    container.appendChild(label);
  }
}

/* ─────────────────────────────────────────────────────────
   Syllable Inspector  (v5 — nested A-Z, lazy, chunked)
   ───────────────────────────────────────────────────────── */

/** Max chips per chunk before "load more" button appears. */
const CHUNK_SIZE = 100;

/**
 * Renders a collapsible, alphabetically nested syllable inspector.
 *
 * Structure (all collapsible, all lazy):
 *   <details> [Profile name]
 *     <details> [Startsilben (N)]
 *       <details> [A (n)]  → chips
 *       <details> [B (n)]  → chips
 *       ...
 *     <details> [Mittelsilben]
 *     <details> [Endsilben]
 *
 * @param {HTMLElement} container
 * @param {import('./model.js').SyllableModel} model
 * @param {{ [id: string]: string }} nameMap
 * @param {(id: string, syl: string) => void} onDelete
 */
export function renderSyllableInspector(container, model, nameMap = {}, onDelete) {
  container.innerHTML = '';

  const allStats = model.getAllStats();
  const entries  = Object.entries(allStats);
  if (entries.length === 0) return;

  for (const [id, stats] of entries) {
    const data  = model.getData(id);
    if (!data) continue;

    const label   = nameMap[id] || id;
    const details = document.createElement('details');
    details.className = 'syl-inspector';

    const summary = document.createElement('summary');
    summary.className = 'syl-inspector__summary';
    summary.innerHTML = `
      <span class="syl-inspector__lang">${esc(label)}</span>
      <span class="syl-inspector__toggle-label">Elemente anzeigen</span>
      <span class="badge badge-teal" style="margin-left:auto">${stats.uniqueAll}</span>
    `;
    details.appendChild(summary);

    const body   = document.createElement('div');
    body.className = 'syl-inspector__body';
    details.appendChild(body);

    let rendered = false;

    details.addEventListener('toggle', () => {
      const lbl = summary.querySelector('.syl-inspector__toggle-label');
      if (lbl) lbl.textContent = details.open ? 'Elemente ausblenden' : 'Elemente anzeigen';

      if (details.open && !rendered) {
        rendered = true;
        _renderNestedBody(body, id, data, onDelete);
      }
    });

    container.appendChild(details);
  }
}

/**
 * Builds the three category <details> blocks with A-Z subgroups.
 * @private
 */
function _renderNestedBody(body, profileId, data, onDelete) {
  const CATEGORIES = [
    { key: 'start',  label: 'Startelemente',  set: data._startSet  },
    { key: 'middle', label: 'Mittlelemente', set: data._middleSet },
    { key: 'end',    label: 'Endelemente',    set: data._endSet    },
  ];

  for (const { key, label, set } of CATEGORIES) {
    if (set.size === 0) continue;

    const catDetails = document.createElement('details');
    catDetails.className = 'syl-cat';

    const catSummary = document.createElement('summary');
    catSummary.className = 'syl-cat__summary';
    catSummary.innerHTML = `
      <span class="syl-cat__label">${esc(label)}</span>
      <span class="badge badge-neutral syl-cat__count">${set.size}</span>
    `;
    catDetails.appendChild(catSummary);

    const catBody = document.createElement('div');
    catBody.className = 'syl-cat__body';
    catDetails.appendChild(catBody);

    let catRendered = false;

    catDetails.addEventListener('toggle', () => {
      if (catDetails.open && !catRendered) {
        catRendered = true;
        _renderAlphaGroups(catBody, profileId, key, set, onDelete);
      }
    });

    body.appendChild(catDetails);
  }
}

/**
 * Groups syllables by first letter, renders a <details> per letter group.
 * @private
 */
function _renderAlphaGroups(container, profileId, poolKey, sylSet, onDelete) {
  // Group syllables by uppercased first character
  /** @type {Map<string, string[]>} */
  const groups = new Map();

  for (const syl of [...sylSet].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))) {
    const letter = syl[0].toUpperCase();
    if (!groups.has(letter)) groups.set(letter, []);
    groups.get(letter).push(syl);
  }

  for (const [letter, syls] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    const grpDetails = document.createElement('details');
    grpDetails.className = 'syl-alpha-group';

    const grpSummary = document.createElement('summary');
    grpSummary.className = 'syl-alpha-group__summary';
    grpSummary.innerHTML = `
      <span class="syl-alpha-group__letter">${esc(letter)}</span>
      <span class="badge badge-neutral syl-alpha-group__count">${syls.length}</span>
    `;
    grpDetails.appendChild(grpSummary);

    const grpBody = document.createElement('div');
    grpBody.className = 'syl-grid syl-alpha-group__body';
    grpDetails.appendChild(grpBody);

    let grpRendered = false;

    grpDetails.addEventListener('toggle', () => {
      if (grpDetails.open && !grpRendered) {
        grpRendered = true;
        // Synthetic section element for count badge updates on delete
        const sectionEl = { querySelector: sel => grpBody.closest('.syl-cat')?.querySelector(sel) };
        _renderChunk(grpBody, syls, 0, profileId, grpDetails, onDelete);
      }
    });

    container.appendChild(grpDetails);
  }
}

/**
 * Renders up to CHUNK_SIZE chips; appends a "load more" button for the rest.
 * @private
 */
function _renderChunk(grid, syls, offset, profileId, groupEl, onDelete) {
  const existing = grid.querySelector('.syl-load-more');
  if (existing) existing.remove();

  const end      = Math.min(offset + CHUNK_SIZE, syls.length);
  const fragment = document.createDocumentFragment();

  for (let i = offset; i < end; i++) {
    fragment.appendChild(_makeSylChip(syls[i], profileId, groupEl, onDelete));
  }
  grid.appendChild(fragment);

  if (end < syls.length) {
    const remaining = syls.length - end;
    const btn       = document.createElement('button');
    btn.className   = 'syl-load-more btn btn-ghost btn-sm';
    btn.type        = 'button';
    btn.textContent = `+${remaining} weitere`;

    btn.addEventListener('click', () => {
      btn.remove();
      _renderChunk(grid, syls, end, profileId, groupEl, onDelete);
    }, { once: true });

    grid.appendChild(btn);
  }
}

/**
 * Creates a single syllable chip with a delete button.
 * @private
 */
function _makeSylChip(syl, profileId, _groupEl, onDelete) {
  const chip = document.createElement('span');
  chip.className = 'syl-chip';

  const text = document.createElement('span');
  text.className   = 'syl-chip__text';
  text.textContent = syl;

  const del = document.createElement('button');
  del.className   = 'syl-chip__del';
  del.textContent = '×';
  del.title       = `„${syl}" löschen`;
  del.setAttribute('aria-label', `Element „${syl}" löschen`);
  del.type        = 'button';

  del.addEventListener('click', e => {
    e.stopPropagation();
    onDelete(profileId, syl);
    chip.remove();
    // Update every badge that counts this set
    // (traverse up to find .syl-alpha-group__count, .syl-cat__count)
    const alphaCount = del.closest('.syl-alpha-group')?.querySelector('.syl-alpha-group__count');
    const catCount   = del.closest('.syl-cat')?.querySelector('.syl-cat__count');
    for (const badge of [alphaCount, catCount]) {
      if (!badge) continue;
      const n = parseInt(badge.textContent, 10);
      if (!isNaN(n)) badge.textContent = String(Math.max(0, n - 1));
    }
  });

  chip.appendChild(text);
  chip.appendChild(del);
  return chip;
}

/* ─────────────────────────────────────────────────────────
   Rejection Stats Banner
   ───────────────────────────────────────────────────────── */

/**
 * Renders a compact rejection-stats row for a language.
 * Appended to the status message area.
 *
 * @param {HTMLElement} container
 * @param {{ noVowel: number, cluster: number, total: number } | null} stats
 */
export function renderRejectionStats(container, stats) {
  // Remove previous rejection badge if any
  container.querySelectorAll('.rejection-stats').forEach(el => el.remove());

  if (!stats || stats.total === 0) return;

  const row = document.createElement('div');
  row.className = 'rejection-stats';
  row.innerHTML = `
    <span class="rejection-stats__label">Verworfene Elemente:</span>
    <span class="badge badge-orange" title="Keine Vokal-Nukleus">
      ${stats.noVowel} kein Vokal
    </span>
    <span class="badge badge-neutral" title="Zu langer Konsonantencluster">
      ${stats.cluster} Cluster
    </span>
  `;
  container.appendChild(row);
}

