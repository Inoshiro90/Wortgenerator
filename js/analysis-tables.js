/**
 * js/analysis-tables.js
 *
 * Renders all statistical analysis tables for the Wortgenerator.
 *
 * Adapted from Namensteiler/scripts/stats.js.
 *
 * Design rules:
 *  - NO full word-list rendering (can be 200K+ entries)
 *  - NO heavy charts/SVG/Canvas
 *  - Aggregated data only
 *  - Sortable columns (client-side, on already-rendered rows)
 *  - Searchable (filter rows by text)
 *  - Collapsible panels (via Bootstrap accordion)
 *  - Copy-as-TSV per table
 *  - Lazy: only render when panel is expanded
 */

/* ─────────────────────────────────────────────────────────
   Internal helpers
   ───────────────────────────────────────────────────────── */

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Flash a button green → back to original after 1.8s */
function flashBtn(btn, msg = 'Kopiert!') {
  if (!btn) return;
  const orig = btn.innerHTML;
  const origCls = [...btn.classList].find(c => c.startsWith('btn-'));
  btn.innerHTML = `<i class="bi bi-check-lg me-1"></i>${msg}`;
  if (origCls) btn.classList.replace(origCls, 'btn-success');
  setTimeout(() => {
    btn.innerHTML = orig;
    if (origCls) btn.classList.replace('btn-success', origCls);
  }, 1800);
}

/** Copy text to clipboard with fallback. */
async function copyText(text, btn) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = Object.assign(document.createElement('textarea'), {
        value: text,
        style: 'position:fixed;top:0;left:0;opacity:0',
      });
      document.body.appendChild(ta);
      ta.focus(); ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    flashBtn(btn);
  } catch { /* silently ignore */ }
}

/* ─────────────────────────────────────────────────────────
   Table factory — sortable + searchable
   ───────────────────────────────────────────────────────── */

/**
 * Creates a full table widget with:
 *  - Sort on column-header click
 *  - Per-table search box
 *  - Copy-as-TSV button
 *  - Max-rows cap to protect DOM performance
 *
 * @param {object} cfg
 * @param {string[]}       cfg.headers    - column labels
 * @param {Array<Array>}   cfg.rows       - data rows (cells = any value)
 * @param {string}         [cfg.tableId]  - optional id for the table element
 * @param {number}         [cfg.maxRows=500] - cap to avoid DOM explosion
 * @param {boolean}        [cfg.searchable=true]
 * @param {string}         [cfg.copyId]
 * @returns {HTMLElement}
 */
function makeTable({ headers, rows, tableId, maxRows = 500, searchable = true, copyId }) {
  const wrap = document.createElement('div');

  // ── Toolbar ────────────────────────────────────────────────────────────
  const toolbar = document.createElement('div');
  toolbar.className = 'd-flex align-items-center gap-2 mb-2 flex-wrap';

  // Copy button
  const copyBtn = document.createElement('button');
  copyBtn.className = 'btn btn-sm btn-outline-secondary';
  copyBtn.id = copyId ?? `copy-${Math.random().toString(36).slice(2)}`;
  copyBtn.innerHTML = '<i class="bi bi-clipboard me-1"></i>TSV kopieren';
  toolbar.appendChild(copyBtn);

  // Search box
  let searchInput = null;
  if (searchable) {
    searchInput = document.createElement('input');
    searchInput.type = 'text';
    searchInput.placeholder = 'Filter …';
    searchInput.className = 'form-control form-control-sm ms-auto';
    searchInput.style.maxWidth = '180px';
    toolbar.appendChild(searchInput);
  }

  wrap.appendChild(toolbar);

  // ── Table ────────────────────────────────────────────────────────────────
  const tableWrap = document.createElement('div');
  tableWrap.className = 'table-responsive';

  const table = document.createElement('table');
  table.className = 'table table-sm table-hover mb-0 analysis-table';
  table.style.fontSize = '.75rem';
  if (tableId) table.id = tableId;

  // Thead
  const thead = document.createElement('thead');
  thead.className = 'table-dark';
  const headerRow = document.createElement('tr');
  headers.forEach((h, colIdx) => {
    const th = document.createElement('th');
    th.innerHTML = `<span class="sort-header" data-col="${colIdx}" style="cursor:pointer;user-select:none">${esc(h)} <i class="bi bi-chevron-expand text-muted" style="font-size:.65rem"></i></span>`;
    headerRow.appendChild(th);
  });
  thead.appendChild(headerRow);
  table.appendChild(thead);

  // Tbody
  const tbody = document.createElement('tbody');

  // State
  let currentSort = { col: -1, dir: 1 };
  let allRows = rows.slice(0, maxRows);
  let filteredRows = [...allRows];

  function renderRows() {
    tbody.innerHTML = '';
    for (const row of filteredRows) {
      const tr = document.createElement('tr');
      row.forEach(cell => {
        const td = document.createElement('td');
        // Allow safe HTML for code/strong tags from caller
        td.innerHTML = cell === null || cell === undefined ? '' : String(cell);
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    }
  }

  function applyFilter(q) {
    const lq = q.toLowerCase();
    filteredRows = allRows.filter(row =>
      row.some(cell => String(cell ?? '').toLowerCase().includes(lq))
    );
    if (currentSort.col >= 0) sortBy(currentSort.col, false);
    else renderRows();
  }

  function sortBy(col, toggleDir = true) {
    if (toggleDir) {
      currentSort.dir = currentSort.col === col ? -currentSort.dir : 1;
      currentSort.col = col;
    }
    const dir = currentSort.dir;
    filteredRows.sort((a, b) => {
      const av = a[col] ?? '', bv = b[col] ?? '';
      const an = parseFloat(String(av).replace(',', '.'));
      const bn = parseFloat(String(bv).replace(',', '.'));
      if (!isNaN(an) && !isNaN(bn)) return (an - bn) * dir;
      return String(av).localeCompare(String(bv), 'de') * dir;
    });
    renderRows();
    // Update chevron icons
    thead.querySelectorAll('.sort-header').forEach(el => {
      const icon = el.querySelector('i');
      if (!icon) return;
      const c = parseInt(el.dataset.col, 10);
      icon.className = c === currentSort.col
        ? (currentSort.dir === 1 ? 'bi bi-chevron-up text-warning' : 'bi bi-chevron-down text-warning')
        : 'bi bi-chevron-expand text-muted';
      icon.style.fontSize = '.65rem';
    });
  }

  thead.addEventListener('click', e => {
    const sh = e.target.closest('.sort-header');
    if (!sh) return;
    sortBy(parseInt(sh.dataset.col, 10));
  });

  if (searchInput) {
    searchInput.addEventListener('input', () => applyFilter(searchInput.value));
  }

  // Copy handler
  copyBtn.addEventListener('click', () => {
    const plainHeaders = headers.map(h => h.replace(/<[^>]+>/g, ''));
    const plainRows    = filteredRows.map(r =>
      r.map(c => String(c ?? '').replace(/<[^>]+>/g, ''))
    );
    const tsv = [plainHeaders, ...plainRows].map(r => r.join('\t')).join('\n');
    copyText(tsv, copyBtn);
  });

  renderRows();
  table.appendChild(tbody);
  tableWrap.appendChild(table);
  wrap.appendChild(tableWrap);
  return wrap;
}

/* ─────────────────────────────────────────────────────────
   Collapsible panel wrapper
   ───────────────────────────────────────────────────────── */

let _panelCounter = 0;

/**
 * Wraps content in a collapsible Bootstrap card panel.
 * The panel renders its content lazily (on first expand).
 *
 * @param {object} cfg
 * @param {string}   cfg.title
 * @param {string}   [cfg.icon]       - Bootstrap icon class e.g. 'bi-bar-chart'
 * @param {Function} cfg.renderFn     - called with (container) when first expanded
 * @param {boolean}  [cfg.startOpen=false]
 * @returns {HTMLElement}
 */
export function makePanel({ title, icon = 'bi-table', renderFn, startOpen = false }) {
  const id    = `panel-${++_panelCounter}`;
  const bodyId = `${id}-body`;

  const card = document.createElement('div');
  card.className = 'card mb-3 analysis-card';

  const header = document.createElement('div');
  header.className = 'card-header d-flex align-items-center justify-content-between py-2';
  header.style.cursor = 'pointer';
  header.setAttribute('role', 'button');
  header.setAttribute('aria-expanded', startOpen ? 'true' : 'false');
  header.setAttribute('aria-controls', bodyId);

  header.innerHTML = `
    <span class="small text-uppercase fw-semibold text-muted" style="letter-spacing:.08em;font-size:.65rem">
      <i class="bi ${esc(icon)} me-1"></i>${esc(title)}
    </span>
    <i class="bi bi-chevron-${startOpen ? 'down' : 'right'} analysis-card__chevron text-muted" style="font-size:.75rem"></i>
  `;

  const body = document.createElement('div');
  body.id = bodyId;
  body.className = 'card-body p-0';
  body.style.display = startOpen ? '' : 'none';

  let rendered = false;

  header.addEventListener('click', () => {
    const open = body.style.display === 'none';
    body.style.display = open ? '' : 'none';
    header.setAttribute('aria-expanded', open ? 'true' : 'false');
    const chev = header.querySelector('.analysis-card__chevron');
    if (chev) chev.className = `bi bi-chevron-${open ? 'down' : 'right'} analysis-card__chevron text-muted`;

    if (open && !rendered) {
      rendered = true;
      renderFn(body);
    }
  });

  if (startOpen) {
    rendered = true;
    renderFn(body);
  }

  card.appendChild(header);
  card.appendChild(body);
  return card;
}

/* ─────────────────────────────────────────────────────────
   Panel content renderers
   ───────────────────────────────────────────────────────── */

/**
 * Renders a Name-Length distribution table into `container`.
 * @param {HTMLElement} container
 * @param {object} nameLengths  - { "3": {count, probability}, … }
 */
export function renderLengthTable(container, nameLengths) {
  if (!nameLengths || Object.keys(nameLengths).length === 0) {
    container.innerHTML = '<p class="text-muted small p-3">Keine Längendaten vorhanden.</p>';
    return;
  }
  const rows = Object.entries(nameLengths)
    .map(([len, v]) => [
      parseInt(len, 10),
      v.count ?? 0,
      typeof v.probability === 'number' ? v.probability.toFixed(2).replace('.', ',') + ' %' : '—',
    ])
    .sort((a, b) => a[0] - b[0]);

  const tbl = makeTable({
    headers: ['Silben', 'Anzahl', 'Wahrscheinlichkeit'],
    rows,
    searchable: false,
  });
  container.appendChild(tbl);
}

/**
 * Renders a CV-Pattern table.
 *
 * Model structure (v4, from ProbabilityAnalyzer.finalize()):
 *   cvPatterns = { "CVCVC": { count: N, probability: P }, ... }
 *   Keys are word-level CV pattern strings, NOT length numbers.
 *
 * Previous renderer treated keys as length numbers → NaN, and iterated
 * {count, probability} object entries as separate rows → wrong data in cells.
 *
 * @param {HTMLElement} container
 * @param {object} cvPatterns
 */
export function renderCVTable(container, cvPatterns) {
  if (!cvPatterns || Object.keys(cvPatterns).length === 0) {
    container.innerHTML = '<p class="text-muted small p-3">Keine CV-Musterdaten vorhanden.</p>';
    return;
  }

  const rows = [];

  for (const [pat, v] of Object.entries(cvPatterns)) {
    // Defensive: handle both flat number (legacy) and {count, probability} object
    let count, prob;
    if (typeof v === 'object' && v !== null) {
      count = v.count       ?? 0;
      prob  = v.probability ?? 0;   // already in percent (stored as %, e.g. 12.5)
    } else if (typeof v === 'number') {
      // Legacy: value is directly the probability
      count = 0;
      prob  = v;
    } else {
      continue;
    }

    // Derive character length from CV pattern length (V=vowel, C=consonant per char)
    const charLen = pat.length;

    rows.push([
      charLen,
      `<code>${esc(pat)}</code>`,
      count,
      prob.toFixed(2).replace('.', ',') + '\u202F%',
    ]);
  }

  if (rows.length === 0) {
    container.innerHTML = '<p class="text-muted small p-3">Keine CV-Musterdaten vorhanden.</p>';
    return;
  }

  // Sort by char-length ASC, then by count DESC
  rows.sort((a, b) => a[0] - b[0] || b[2] - a[2]);

  const tbl = makeTable({
    headers:  ['Zeichen', 'CV-Muster', 'Anzahl', 'Wahrscheinlichkeit'],
    rows,
    maxRows:  300,
    searchable: true,
  });
  container.appendChild(tbl);
}

/**
 * Renders a cluster (vowel/consonant combinations) table.
 * @param {HTMLElement} container
 * @param {object} combos  - { prefix: {len: {cluster: {cvPattern,count,probByLength,probOverall}}}, infix:…, suffix:… }
 * @param {string} title
 */
export function renderClusterTable(container, combos, title = '') {
  if (!combos || Object.keys(combos).length === 0) {
    container.innerHTML = `<p class="text-muted small p-3">Keine ${esc(title)}-Daten vorhanden.</p>`;
    return;
  }
  const POSITIONS = ['prefix', 'infix', 'suffix'];
  const POS_LABEL = { prefix: 'Präfix', infix: 'Infix', suffix: 'Suffix' };
  const rows = [];

  POSITIONS.forEach(pos => {
    const byLen = combos[pos] ?? {};
    Object.keys(byLen).map(Number).sort((a, b) => a - b).forEach(len => {
      Object.entries(byLen[String(len)] ?? {})
        .sort((a, b) => (b[1].probOverall ?? 0) - (a[1].probOverall ?? 0))
        .forEach(([cluster, v]) => {
          rows.push([
            len,
            POS_LABEL[pos],
            `<code>${esc(cluster)}</code>`,
            v.cvPattern ? `<code class="text-muted">${esc(v.cvPattern)}</code>` : '',
            v.count ?? 0,
            (v.probByLength ?? 0).toFixed(2).replace('.', ',') + ' %',
            (v.probOverall ?? 0).toFixed(2).replace('.', ',') + ' %',
          ]);
        });
    });
  });

  if (rows.length === 0) {
    container.innerHTML = `<p class="text-muted small p-3">Keine ${esc(title)}-Einträge vorhanden.</p>`;
    return;
  }

  const tbl = makeTable({
    headers: ['Länge', 'Position', 'Cluster', 'CV', 'Anzahl', 'Prob./Länge', 'Prob. gesamt'],
    rows,
    maxRows: 300,
  });
  container.appendChild(tbl);
}

/**
 * Renders a syllable table for one position (prefix | infix | suffix).
 * @param {HTMLElement} container
 * @param {object} sylByLen  - { "2": { syl: {cvPattern,count,probByLength,probOverall} }, … }
 * @param {string} position  - 'prefix' | 'infix' | 'suffix'
 */
export function renderSyllableTable(container, sylByLen, position = '') {
  if (!sylByLen || Object.keys(sylByLen).length === 0) {
    container.innerHTML = '<p class="text-muted small p-3">Keine Silbendaten vorhanden.</p>';
    return;
  }
  const rows = [];
  Object.keys(sylByLen).map(Number).sort((a, b) => a - b).forEach(len => {
    Object.entries(sylByLen[String(len)] ?? {})
      .sort((a, b) => (b[1].probOverall ?? b[1].count ?? 0) - (a[1].probOverall ?? a[1].count ?? 0))
      .forEach(([syl, v]) => {
        rows.push([
          len,
          `<strong>${esc(syl)}</strong>`,
          v.cvPattern ? `<code class="text-muted">${esc(v.cvPattern)}</code>` : '',
          v.count ?? 0,
          (v.probByLength ?? 0).toFixed ? (v.probByLength).toFixed(2).replace('.', ',') + ' %' : '—',
          (v.probOverall ?? 0).toFixed ? (v.probOverall * 100).toFixed(2).replace('.', ',') + ' %' : '—',
        ]);
      });
  });

  if (rows.length === 0) {
    container.innerHTML = '<p class="text-muted small p-3">Keine Silbendaten vorhanden.</p>';
    return;
  }

  const tbl = makeTable({
    headers: ['Länge', 'Silbe', 'CV', 'Anzahl', 'Prob./Länge', 'Prob. gesamt'],
    rows,
    maxRows: 400,
  });
  container.appendChild(tbl);
}

/* ─────────────────────────────────────────────────────────
   JSON Viewer
   ───────────────────────────────────────────────────────── */

/**
 * Renders a collapsible JSON viewer with copy + export buttons.
 *
 * @param {HTMLElement} container
 * @param {object}      modelData   - the current v4 model object
 * @param {string}      [filename]  - suggested export filename
 */
export function renderJSONViewer(container, modelData, filename = 'model.json') {
  container.innerHTML = '';

  const toolbar = document.createElement('div');
  toolbar.className = 'd-flex gap-2 mb-2 flex-wrap p-3 pb-0';

  const copyBtn = document.createElement('button');
  copyBtn.className = 'btn btn-sm btn-outline-primary';
  copyBtn.innerHTML = '<i class="bi bi-clipboard me-1"></i>JSON kopieren';

  const exportBtn = document.createElement('button');
  exportBtn.className = 'btn btn-sm btn-outline-success';
  exportBtn.innerHTML = '<i class="bi bi-download me-1"></i>JSON exportieren';

  toolbar.appendChild(copyBtn);
  toolbar.appendChild(exportBtn);
  container.appendChild(toolbar);

  const pre = document.createElement('pre');
  pre.className = 'm-0 p-3';
  pre.style.cssText = 'max-height:420px;overflow:auto;font-size:.72rem;background:var(--bs-body-bg)';

  // Pretty-print but cap at a reasonable depth to keep DOM light
  const jsonStr = JSON.stringify(modelData, jsonReplacer, 2);
  pre.textContent = jsonStr;
  container.appendChild(pre);

  copyBtn.addEventListener('click', () => copyText(jsonStr, copyBtn));

  exportBtn.addEventListener('click', () => {
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url  = URL.createObjectURL(blob);
    const a    = Object.assign(document.createElement('a'), { href: url, download: filename });
    document.body.appendChild(a); a.click();
    document.body.removeChild(a); URL.revokeObjectURL(url);
  });
}

/**
 * JSON replacer — no truncation.
 * Both viewer and export show the complete model data.
 */
function jsonReplacer(_key, value) {
  return value;
}

/* ─────────────────────────────────────────────────────────
   Full analysis panel builder
   ───────────────────────────────────────────────────────── */

/**
 * Populates a container with all analysis panels for a v4 model.
 * Panels render lazily (content created on first expand).
 *
 * @param {HTMLElement} container
 * @param {object}      model        - v4 model JSON object
 * @param {string}      [profileName]
 */
export function renderAnalysisPanels(container, model, profileName = 'Modell') {
  container.innerHTML = '';

  if (!model) {
    container.innerHTML = '<p class="text-muted small">Kein Modell geladen.</p>';
    return;
  }

  const filename = `${(profileName || 'model').replace(/\s+/g, '_')}.json`;

  // ── JSON Viewer ─────────────────────────────────────────────────────
  container.appendChild(makePanel({
    title:    'JSON-Viewer & Export',
    icon:     'bi-braces',
    startOpen: false,
    renderFn: body => renderJSONViewer(body, model, filename),
  }));

  // ── Namenslängen ───────────────────────────────────────────────────
  container.appendChild(makePanel({
    title:   'Wortlängen (Silbenanzahl)',
    icon:    'bi-rulers',
    renderFn: body => renderLengthTable(body, model.nameLengths),
  }));

  // ── CV-Muster ──────────────────────────────────────────────────────
  container.appendChild(makePanel({
    title:   'CV-Muster',
    icon:    'bi-alphabet',
    renderFn: body => renderCVTable(body, model.cvPatterns),
  }));

  // ── Silben: Präfix ─────────────────────────────────────────────────
  container.appendChild(makePanel({
    title:   'Silben — Präfix (erste Silbe)',
    icon:    'bi-arrow-bar-right',
    renderFn: body => renderSyllableTable(body, model.syllableStats
      ? _filterByPosition(model.syllableStats, 'start')
      : model.positions?.start
        ? _simplePositionMap(model.positions.start, model.frequency)
        : {}
    , 'prefix'),
  }));

  // ── Silben: Infix ──────────────────────────────────────────────────
  container.appendChild(makePanel({
    title:   'Silben — Infix (mittlere Silben)',
    icon:    'bi-arrows-expand-vertical',
    renderFn: body => renderSyllableTable(body, model.syllableStats
      ? _filterByPosition(model.syllableStats, 'middle')
      : {}
    , 'infix'),
  }));

  // ── Silben: Suffix ─────────────────────────────────────────────────
  container.appendChild(makePanel({
    title:   'Silben — Suffix (letzte Silbe)',
    icon:    'bi-arrow-bar-left',
    renderFn: body => renderSyllableTable(body, model.syllableStats
      ? _filterByPosition(model.syllableStats, 'end')
      : {}
    , 'suffix'),
  }));

  // ── Vokal-Cluster ──────────────────────────────────────────────────
  if (model.vowelCombinations) {
    container.appendChild(makePanel({
      title:   'Vokal-Cluster',
      icon:    'bi-soundwave',
      renderFn: body => renderClusterTable(body, model.vowelCombinations, 'Vokal-Cluster'),
    }));
  }

  // ── Konsonanten-Cluster ────────────────────────────────────────────
  if (model.consonantCombinations) {
    container.appendChild(makePanel({
      title:   'Konsonanten-Cluster',
      icon:    'bi-soundwave',
      renderFn: body => renderClusterTable(body, model.consonantCombinations, 'Konsonanten-Cluster'),
    }));
  }
}

/* ─────────────────────────────────────────────────────────
   Internal data helpers
   ───────────────────────────────────────────────────────── */

/**
 * Filters syllableStats (flat map) to only syllables that appear
 * predominantly in the given position.
 *
 * syllableStats: { syl: { count, probOverall, cvPattern, positions: {start,middle,end} } }
 * Returns: { len: { syl: {cvPattern, count, probByLength, probOverall} } }
 */
function _filterByPosition(syllableStats, pos) {
  const byLen = {};
  let totalPos = 0;

  for (const [syl, v] of Object.entries(syllableStats)) {
    const cnt = v.positions?.[pos] ?? 0;
    if (cnt === 0) continue;
    totalPos += cnt;
    const len = String(syl.length);
    if (!byLen[len]) byLen[len] = {};
    byLen[len][syl] = {
      cvPattern:    v.cvPattern ?? '',
      count:        cnt,
      probByLength: 0,   // filled below
      probOverall:  0,
    };
  }

  // Compute probByLength per length bucket
  for (const [len, entries] of Object.entries(byLen)) {
    const lenTotal = Object.values(entries).reduce((s, v) => s + v.count, 0);
    for (const v of Object.values(entries)) {
      v.probByLength = lenTotal > 0 ? v.count / lenTotal * 100 : 0;
      v.probOverall  = totalPos > 0 ? v.count / totalPos        : 0;
    }
  }

  return byLen;
}

/**
 * Builds a minimal sylByLen map from a positions array + frequency map,
 * for v2/v3 models that lack syllableStats.
 */
function _simplePositionMap(sylArray, freq) {
  const byLen = {};
  const total = sylArray.length;
  for (const syl of sylArray) {
    const len = String(syl.length);
    if (!byLen[len]) byLen[len] = {};
    byLen[len][syl] = {
      cvPattern: '',
      count:     freq?.[syl] ?? 1,
      probByLength: 0,
      probOverall:  total > 0 ? 1 / total : 0,
    };
  }
  return byLen;
}
