'use strict';
/* global cs, TABS, Grid, Views, Charts, getVal, fmtCell, esc, fmtBytes, scoreClass */
window.__errors = [];
window.addEventListener('error', e => window.__errors.push(String(e.message)));
window.addEventListener('unhandledrejection', e => window.__errors.push(String((e.reason && e.reason.message) || e.reason)));

const $ = s => document.querySelector(s);
const DEFAULT_CFG = {
  maxUrls: 10000,
  maxDepth: 20,
  concurrency: 5,
  maxUrlsPerSecond: 0,
  timeoutMs: 20000,
  userAgentPreset: 'crawlscope',
  userAgent: '',
  respectRobots: true,
  followNofollow: false,
  crawlSubdomains: false,
  treatWwwAsSame: true,
  checkExternal: true,
  checkImages: true,
  checkResources: false,
  crawlCanonicals: true,
  crawlHreflang: true,
  crawlPagination: true,
  crawlSitemaps: true,
  includePatterns: [],
  excludePatterns: [],
  stripQuery: false,
  renderJs: false,
  renderWaitMs: 1500,
  renderDevice: 'mobile',
  renderAxe: false,
  renderCoverage: false,
  customJsText: '',
  acceptLanguage: 'en-US,en;q=0.9',
  customHeaders: {},
  basicAuthUser: '',
  robotsCustomText: '',
  segmentsText: '',
  spellCheck: true,
  spellIgnore: '',
  robotsUseCustom: false,
  basicAuthPass: '',
  customSearch: [],
  customExtraction: [],
  psiKey: '',
  aiProvider: '',
  aiModel: '',
  aiLanguage: 'English',
  aiShotDesktop: true,
  aiShotMobile: true,
  aiSendContent: true,
  aiSendCode: true,
  aiFocus: ['visual', 'mobile', 'content', 'seo', 'code', 'accessibility', 'geo'],
  aiReviewScope: 'top',
  aiReviewMax: 20,
  aiConcurrency: 2,
  aiReviewAuto: false,
  aiInstructions: '',
  trustChecks: ['facts', 'references', 'studies', 'copyright', 'license', 'legal', 'ymyl', 'originality', 'freshness'],
  trustWeb: true,
  trustFetchRefs: true,
  trustMaxRefs: 10,
  trustScope: 'top',
  trustMax: 10,
  retries: 3,
  autoThrottle: true,
  keywords: '',
  gscProperty: '',
  gscDays: 28,
  gaProperty: '',
  thresholds: {
    titleMax: 60,
    titleMin: 30,
    titlePxMax: 561,
    descMax: 155,
    descMin: 70,
    descPxMax: 985,
    h1Max: 70,
    lowWords: 200,
    slowMs: 1000,
    urlMax: 115,
    deepDepth: 4,
    maxOutlinks: 150,
    largeImageKb: 100,
    staleMonths: 12,
  },
};

const S = {
  rows: [],
  byId: new Map(),
  tab: 'dashboard',
  filter: {},
  search: '',
  segment: '',
  selectedId: null,
  selectedIssue: null,
  result: null,
  state: 'idle',
  stats: {},
  detailTab: 'details',
  record: null,
  listUrls: [],
  cfg: loadCfg(),
  lastCount: 0,
  lastT: Date.now(),
  speed: 0,
};

function loadCfg() {
  try {
    const c = JSON.parse(localStorage.getItem('cs:config') || '{}');
    return { ...DEFAULT_CFG, ...c, thresholds: { ...DEFAULT_CFG.thresholds, ...(c.thresholds || {}) } };
  } catch {
    return { ...DEFAULT_CFG };
  }
}
function saveCfg() {
  localStorage.setItem('cs:config', JSON.stringify(S.cfg));
  syncBrand();
  if (window.Gate) Gate.settingsChanged();
}
function syncBrand() {
  const c = S.cfg;
  try {
    cs.setBrand({
      name: c.brandName || '',
      website: c.brandWebsite || '',
      logo: c.brandLogo || '',
      color: c.brandColor || '',
      title: c.brandTitle || '',
      footer: c.brandFooter || '',
      preparedFor: c.brandClient || '',
    });
  } catch {}
}

/* ============================ App API ============================ */
const App = {
  toast(msg, kind) {
    const t = document.createElement('div');
    t.className = 'toast ' + (kind || '');
    t.textContent = msg;
    $('#toasts').appendChild(t);
    setTimeout(() => t.classList.add('out'), 3200);
    setTimeout(() => t.remove(), 3700);
  },
  modal(title, html, buttons = [{ label: 'Close' }], wide) {
    const m = $('#modal');
    m.innerHTML = `<div class="m-box ${wide ? 'wide' : ''}"><div class="m-head"><h3>${esc(title)}</h3><button class="x">×</button></div><div class="m-body">${html}</div><div class="m-foot">${buttons.map((b, i) => `<button class="btn ${b.primary ? 'primary' : ''}" data-i="${i}">${esc(b.label)}</button>`).join('')}</div></div>`;
    m.classList.add('show');
    const close = () => m.classList.remove('show');
    m.querySelector('.x').onclick = close;
    m.querySelectorAll('.m-foot .btn').forEach(
      b =>
        (b.onclick = async () => {
          const fn = buttons[Number(b.dataset.i)].action;
          if (fn && (await fn(m)) === false) return;
          close();
        }),
    );
    return m;
  },
  setSegment(name) {
    setSegment(name);
  },
  setTab(id) {
    setTab(id);
  },
  openIssue(id) {
    S.selectedIssue = id;
    setTab('issues');
  },
  goToRecord(id, tab) {
    setTab(tab || 'internal');
    S.filter[S.tab] = 0;
    $('#filter').value = '0';
    S.search = '';
    $('#search').value = '';
    renderMain(true);
    const i = grid.rows.findIndex(r => r.id === id);
    if (i >= 0) grid.select(i, true);
    else App.selectRecord(id);
  },
  selectRecord(id) {
    S.selectedId = id;
    loadDetail();
  },
};
window.App = App;

/* ============================ Layout ============================ */
const tabsEl = $('#tabs');
tabsEl.innerHTML = TABS.map(
  t => `<button class="tab" data-tab="${t.id}">${esc(t.label)}${t.badge ? `<span class="tb">${t.badge}</span>` : ''}</button>`,
).join('');
tabsEl.addEventListener('click', e => {
  const b = e.target.closest('.tab');
  if (b) setTab(b.dataset.tab);
});

const grid = new Grid($('#grid'), {
  empty: 'No URLs match this view yet.',
  onSelect: r => {
    if (S.tab === 'issues') {
      S.selectedIssue = r.key;
      renderDetail();
      return;
    }
    S.selectedId = r.id;
    loadDetail();
  },
  onOpen: r => {
    if (S.tab !== 'issues' && r.url) cs.openExternal(r.url);
  },
  onContext: (r, e) => S.tab !== 'issues' && contextMenu(r, e),
});
let dgrid = null;

function currentTab() {
  return TABS.find(t => t.id === S.tab);
}

function setTab(id) {
  S.tab = id;
  tabsEl.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === id));
  const t = currentTab();
  const isGrid = !t.view || t.view === 'issues';
  $('#grid').style.display = isGrid ? '' : 'none';
  $('#customView').style.display = isGrid ? 'none' : '';
  $('#filterbar').style.display = isGrid ? '' : 'none';
  if (t.view === 'issues') {
    $('#filter').innerHTML = ['All', 'Issues', 'Warnings', 'Opportunities', 'High priority']
      .map((l, i) => `<option value="${i}">${l}</option>`)
      .join('');
    grid.setColumns(
      [
        { k: 'name', t: 'Issue Name', w: 340 },
        { k: 'cat', t: 'Category', w: 140 },
        { k: 'type', t: 'Issue Type', w: 110, f: 'type' },
        { k: 'priority', t: 'Priority', w: 90, f: 'pri' },
        { k: 'count', t: 'URLs', w: 80, f: 'num' },
        { k: 'pct', t: '% of Pages', w: 90, f: 'num' },
      ],
      'issues',
    );
  } else if (!t.view) {
    const cols = t.id === 'custom' ? customCols() : t.cols;
    $('#filter').innerHTML = t.filters.map((f, i) => `<option value="${i}">${esc(f.l)}</option>`).join('');
    $('#filter').value = String(S.filter[id] || 0);
    grid.setColumns(cols, id);
  }
  renderMain(true);
  renderSidebar();
  if (S.tab !== 'issues' && S.detailTab === 'issue') S.detailTab = 'details';
  renderDetail();
}

function customCols() {
  const cols = [
    { k: 'url', t: 'Address', w: 380, f: 'url' },
    { k: 'status', t: 'Status Code', w: 90, f: 'status' },
  ];
  for (const c of S.cfg.customSearch || [])
    if (c.name) cols.push({ k: r => (r.custom || {})['search:' + c.name], t: 'Search: ' + c.name, w: 150 });
  for (const c of S.cfg.customExtraction || [])
    if (c.name) cols.push({ k: r => (r.custom || {})['extract:' + c.name], t: 'Extract: ' + c.name, w: 260 });
  for (const m of String(S.cfg.customJsText || '').matchAll(/^\s*\/\/\s*name\s*:\s*(.+)$/gim)) {
    const name = m[1].trim().slice(0, 60);
    cols.push({ k: r => (r.customJs || {})[name], t: 'JS: ' + name, w: 200 });
  }
  if (cols.length === 2) cols.push({ k: () => 'Configure custom search, extraction or JavaScript in Configuration', t: 'Info', w: 400 });
  return cols;
}

/* ============================ Segments ============================ */
let segFn = null,
  segKey = '';
function segStart() {
  return (S.site && S.site.startUrl) || (S.result && S.result.config && S.result.config.startUrl) || urlEl.value.trim();
}
/** The segment a URL belongs to (Configuration › Segments, or its folder when no rules are set). */
function segOf(url) {
  const key = (S.cfg.segmentsText || '') + '|' + segStart();
  if (key !== segKey) {
    segFn = Segments.segmenter(S.cfg.segmentsText, segStart());
    segKey = key;
  }
  return segFn(url);
}
const inSeg = r => !S.segment || segOf(r.url) === S.segment;
let segSelKey = '';
function refreshSegmentSelect(force) {
  const sel = $('#segment');
  const key = S.rows.length + '|' + (S.cfg.segmentsText || '') + '|' + S.segment;
  if (!force && key === segSelKey) return;
  segSelKey = key;
  const counts = new Map();
  for (const r of S.rows) if (r.internal && r.kind === 'html') counts.set(segOf(r.url), (counts.get(segOf(r.url)) || 0) + 1);
  const names = [...counts.keys()].sort((a, b) => counts.get(b) - counts.get(a));
  if (S.segment && !counts.has(S.segment)) names.unshift(S.segment);
  sel.innerHTML =
    `<option value="">All segments</option>` +
    names.map(n => `<option value="${esc(n)}">${esc(n)} (${(counts.get(n) || 0).toLocaleString()})</option>`).join('');
  sel.value = S.segment;
  sel.hidden = names.length < 2 && !S.segment;
}
function setSegment(name) {
  S.segment = name || '';
  refreshSegmentSelect(true);
  renderMain(true);
  renderSidebar();
}

function filteredRows(tabId, filterIdx, search) {
  const t = TABS.find(x => x.id === tabId);
  if (!t.base) return [];
  const f = t.filters[filterIdx || 0] || t.filters[0];
  const q = (search || '').toLowerCase();
  const out = [];
  for (const r of S.rows) {
    if (!t.base(r) || !f.p(r)) continue;
    if (S.segment && !inSeg(r)) continue;
    if (q && !(r.url.toLowerCase().includes(q) || (r.title || '').toLowerCase().includes(q))) continue;
    out.push(r);
  }
  return out;
}

function renderMain(force) {
  const t = currentTab();
  refreshSegmentSelect();
  if (t.view === 'issues') {
    const fi = Number($('#filter').value || 0);
    let list = (S.result ? S.result.issues : liveIssues()).map(i => ({ ...i, key: i.id }));
    if (fi === 1) list = list.filter(i => i.type === 'issue');
    else if (fi === 2) list = list.filter(i => i.type === 'warning');
    else if (fi === 3) list = list.filter(i => i.type === 'opportunity');
    else if (fi === 4) list = list.filter(i => i.priority === 'high');
    if (S.search) list = list.filter(i => i.name.toLowerCase().includes(S.search.toLowerCase()));
    grid.selected = S.selectedIssue;
    grid.setRows(list);
    $('#rowcount').textContent = `${list.length} issue types`;
    if (S.selectedIssue && force) {
      const i = list.findIndex(x => x.key === S.selectedIssue);
      if (i >= 0) grid.select(i, true);
    }
    return;
  }
  if (t.view) {
    const el = $('#customView');
    if (force || (t.view !== 'graph' && t.view !== 'compare')) {
      el.innerHTML = '';
      Views[t.view](el, S);
    }
    return;
  }
  const rows = filteredRows(S.tab, S.filter[S.tab], S.search);
  grid.selected = S.selectedId;
  grid.setRows(rows);
  $('#rowcount').textContent = `${rows.length.toLocaleString()} of ${S.rows.filter(t.base).length.toLocaleString()}`;
}

let ISSUE_META = [];
let ASSUME_OK_DEFAULT = '';
function liveIssues() {
  const counts = new Map();
  for (const r of S.rows) for (const id of r.issues || []) counts.set(id, (counts.get(id) || 0) + 1);
  return ISSUE_META.filter(i => counts.has(i.id))
    .map(i => ({ ...i, count: counts.get(i.id), pct: 0, urls: S.rows.filter(r => (r.issues || []).includes(i.id)).map(r => r.id) }))
    .sort((a, b) => ({ high: 3, medium: 2, low: 1 })[b.priority] - { high: 3, medium: 2, low: 1 }[a.priority] || b.count - a.count);
}

/* custom formats for the issues grid */
const _fmt = fmtCell;
// eslint-disable-next-line no-global-assign
fmtCell = function (v, f) {
  if (f === 'pri') return `<span class="pri ${v}">${v}</span>`;
  if (f === 'type') return `<span class="ti-t ${v}">${v}</span>`;
  return _fmt(v, f);
};

/* ============================ Sidebar ============================ */
let sideMode = 'overview';
$('#sidetabs').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  sideMode = b.dataset.side;
  $('#sidetabs')
    .querySelectorAll('button')
    .forEach(x => x.classList.toggle('active', x === b));
  renderSidebar();
});

function renderSidebar() {
  const el = $('#sideview');
  if (sideMode === 'issues') {
    const list = S.result ? S.result.issues : liveIssues();
    el.innerHTML = list.length
      ? list
          .map(
            i =>
              `<div class="si ${S.selectedIssue === i.id && S.tab === 'issues' ? 'active' : ''}" data-issue="${i.id}"><span class="dot ${i.priority}"></span><span class="si-n">${esc(i.name)}</span><b>${i.count}</b></div>`,
          )
          .join('')
      : '<div class="muted pad">Issues appear here as pages are crawled.</div>';
    el.querySelectorAll('[data-issue]').forEach(n => (n.onclick = () => App.openIssue(n.dataset.issue)));
    return;
  }
  let html = '';
  for (const t of TABS) {
    if (!t.base) continue;
    const base = S.rows.filter(r => t.base(r) && inSeg(r));
    html += `<details class="ov" ${S.tab === t.id ? 'open' : ''}><summary><span>${esc(t.label)}</span><b>${base.length}</b></summary>`;
    t.filters.forEach((f, i) => {
      const n = base.filter(f.p).length;
      const pct = base.length ? Math.round((n / base.length) * 100) : 0;
      html += `<div class="ovf ${S.tab === t.id && (S.filter[t.id] || 0) === i ? 'active' : ''} ${n ? '' : 'zero'}" data-t="${t.id}" data-f="${i}"><span>${esc(f.l)}</span><span class="c">${n}</span><span class="p">${pct}%</span></div>`;
    });
    html += '</details>';
  }
  el.innerHTML = html;
  el.querySelectorAll('.ovf').forEach(
    n =>
      (n.onclick = () => {
        S.filter[n.dataset.t] = Number(n.dataset.f);
        setTab(n.dataset.t);
      }),
  );
}

/* ============================ Detail pane ============================ */
const DTABS = [
  ['details', 'URL Details'],
  ['inlinks', 'Inlinks'],
  ['outlinks', 'Outlinks'],
  ['images', 'Images'],
  ['serp', 'SERP Snippet'],
  ['ai', 'AI Analysis'],
  ['aiassist', 'AI Assistant ✦'],
  ['trust', 'Trust & Sources ✦'],
  ['gsc', 'Search Data'],
  ['issues', 'Issues'],
  ['schema', 'Structured Data'],
  ['headings', 'Headings'],
  ['headers', 'HTTP Headers'],
  ['source', 'View Source'],
  ['rendering', 'Rendering'],
  ['psi', 'PageSpeed'],
];
$('#dtabs').innerHTML = DTABS.map(([id, l]) => `<button data-d="${id}">${l}</button>`).join('');
$('#dtabs').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  S.detailTab = b.dataset.d;
  renderDetail();
});

async function loadDetail() {
  if (S.selectedId == null) {
    S.record = null;
    renderDetail();
    return;
  }
  S.record = await cs.record(S.selectedId);
  renderDetail();
}

/** Page detail: raw vs rendered, browser errors, mobile, accessibility and unused code. */
function renderingDetail(r) {
  const kb = n => (n / 1024).toFixed(0) + ' KB';
  const parts = [];
  const lh = r.lighthouse;
  if (lh)
    parts.push(
      `<h4>Lighthouse (${esc(lh.strategy)})</h4>` +
        kv([
          [
            'Scores',
            `Performance ${lh.performance} · Accessibility ${lh.accessibility} · Best practices ${lh.bestPractices} · SEO ${lh.seo}`,
          ],
          ['Lab', `LCP ${lh.lcp ?? '–'} s · TBT ${lh.tbt ?? '–'} ms · CLS ${lh.cls ?? '–'}`],
          [
            'Real users (CrUX)',
            lh.fieldLcp != null || lh.fieldInp != null
              ? `LCP ${lh.fieldLcp ?? '–'} ms · INP ${lh.fieldInp ?? '–'} ms · CLS ${lh.fieldCls ?? '–'}`
              : 'Not enough Chrome users for this page',
          ],
          ['Biggest savings', (lh.opps || []).map(o => o.title + (o.savings ? ` (${o.savings})` : '')).join(' · ')],
        ]),
    );
  if (!r.rendered && !r.renderError)
    return `<div class="pad rendering">${parts.join('')}<p class="muted">This page was not rendered. Turn on JavaScript rendering in Configuration › Rendering, then crawl again.</p></div>`;
  if (r.renderError) parts.push(`<p class="bad">Could not render: ${esc(r.renderError)}</p>`);
  const d = r.renderDiff;
  if (d) {
    const ch = Object.values(d.changed);
    parts.push(
      `<h4>HTML vs after JavaScript</h4>` +
        kv([
          ['Words', `${d.rawWords} in the HTML → ${d.renderedWords} after JavaScript (${r.jsDependency || 0}% added by JavaScript)`],
          ['Links', `${d.rawLinks} in the HTML → ${d.renderedLinks} after JavaScript (${d.jsOnlyLinks} only after JavaScript)`],
        ]) +
        (ch.length
          ? `<table class="kv diff"><tr><th>Changed by JavaScript</th><td><b>In the HTML</b></td><td><b>After JavaScript</b></td></tr>${ch
              .map(x => `<tr><th>${esc(x.label)}</th><td>${esc(x.raw || '(none)')}</td><td>${esc(x.rendered || '(none)')}</td></tr>`)
              .join('')}</table>`
          : '<p class="muted">JavaScript does not change the title, description, H1, canonical, robots, language, hreflang or structured data.</p>') +
        (d.jsOnlySample.length
          ? `<details><summary>Links that only exist after JavaScript (${d.jsOnlyLinks})</summary>${d.jsOnlySample.map(u => `<div class="mono small">${esc(u)}</div>`).join('')}</details>`
          : ''),
    );
  }
  const errs = r.renderErrorSample || [];
  const failed = r.renderFailedSample || [];
  parts.push(
    `<h4>Browser console and network</h4>` +
      (errs.length || failed.length
        ? (errs.length
            ? `<p><b>${r.renderConsoleErrors} JavaScript error(s)</b></p>${errs.map(e => `<div class="mono small">${esc(e.message)}${e.source ? ` <span class="muted">— ${esc(e.source)}:${e.line}</span>` : ''}</div>`).join('')}`
            : '') +
          (failed.length
            ? `<p><b>${r.renderFailedRequests} failed request(s)</b></p>${failed.map(f => `<div class="mono small">${f.status || esc(f.error || '')} ${esc(f.url)}</div>`).join('')}`
            : '')
        : '<p class="muted">No JavaScript errors or failed requests.</p>'),
  );
  if (r.mobileChecked)
    parts.push(
      `<h4>Mobile usability (412 px screen)</h4>` +
        kv([
          ['Sideways scrolling', r.mobileOverflowPx > 5 ? `Yes, ${r.mobileOverflowPx} px wider than the screen` : 'No'],
          ['Text smaller than 12 px', r.mobileSmallTextPct + '% of the text'],
          ['Tap targets under 24×24 px', `${r.mobileSmallTargets} of ${r.mobileTapTargets}`],
        ]) +
        ((r.mobileWideElements || []).length ? `<p class="muted small">Sticking out: ${esc(r.mobileWideElements.join(' · '))}</p>` : '') +
        ((r.mobileTapSample || []).length
          ? `<p class="muted small">Small targets: ${esc(r.mobileTapSample.map(t => `${t.text} (${t.size})`).join(' · '))}</p>`
          : ''),
    );
  if (r.a11yChecked) {
    const v = r.a11yViolations || [];
    const order = ['critical', 'serious', 'moderate', 'minor'];
    parts.push(
      `<h4>Accessibility (axe-core)</h4>` +
        (v.length
          ? `<table class="kv a11y"><tr><th>Impact</th><td><b>Problem</b></td><td><b>Elements</b></td><td><b>Example</b></td></tr>${v
              .slice()
              .sort((a, b) => order.indexOf(a.impact) - order.indexOf(b.impact))
              .map(
                x =>
                  `<tr><th class="imp-${esc(x.impact)}">${esc(x.impact)}</th><td>${esc(x.help)} <a href="#" data-url="${esc(x.url)}" class="ext muted small">how to fix ↗</a></td><td>${x.nodes}</td><td class="mono small">${esc((x.sample[0] || {}).target || '')}</td></tr>`,
              )
              .join('')}</table>`
          : '<p class="good">No accessibility problems found by axe-core.</p>'),
    );
  } else if (r.a11yError) parts.push(`<h4>Accessibility</h4><p class="muted">The audit could not run: ${esc(r.a11yError)}</p>`);
  if (r.coverage) {
    const c = r.coverage;
    parts.push(
      `<h4>Unused code while the page loads</h4>` +
        kv([
          ['JavaScript', `${kb(c.jsUnused)} unused of ${kb(c.jsBytes)} (${r.jsUnusedPct}%)`],
          ['CSS', `${kb(c.cssUnused)} unused of ${kb(c.cssBytes)} (${r.cssUnusedPct}%)`],
        ]) +
        `<table class="kv"><tr><th>File</th><td><b>Unused</b></td><td><b>Total</b></td></tr>${c.files
          .map(
            f =>
              `<tr><th class="mono small">${esc(f.type.toUpperCase())} ${esc(f.url)}</th><td>${kb(f.unused)}</td><td>${kb(f.total)}</td></tr>`,
          )
          .join('')}</table>`,
    );
  }
  if (r.customJs) parts.push(`<h4>Custom JavaScript</h4>` + kv(Object.entries(r.customJs).map(([k, v]) => [k, v])));
  return `<div class="pad rendering">${parts.join('')}</div>`;
}

function kv(rows) {
  return (
    '<table class="kv">' +
    rows
      .filter(Boolean)
      .map(([k, v, raw]) => `<tr><th>${esc(k)}</th><td>${raw ? v : esc(v == null ? '' : Array.isArray(v) ? v.join(' | ') : v)}</td></tr>`)
      .join('') +
    '</table>'
  );
}

async function renderDetail() {
  const el = $('#dview');
  $('#dtabs').style.display = S.tab === 'issues' ? 'none' : '';
  $('#dtabs')
    .querySelectorAll('button')
    .forEach(b => b.classList.toggle('active', b.dataset.d === S.detailTab));
  if (S.tab === 'issues') return renderIssueDetail(el);
  const r = S.record;
  if (!r) {
    el.innerHTML = '<div class="muted pad">Select a URL to see its details.</div>';
    return;
  }
  const d = S.detailTab;
  if (d === 'details') {
    el.innerHTML = `<div class="dcols"><div>${kv([
      ['Address', lnk(r.url, r.url), true],
      ['Status', `${r.status} ${r.statusText || ''}`],
      ['Content Type', r.contentType],
      ['Indexability', r.indexable ? 'Indexable' : 'Non-Indexable'],
      ['Indexability Status', r.indexabilityStatus],
      ['Crawl Depth', r.depth],
      ['Size', fmtBytes(r.size)],
      ['Transferred', fmtBytes(r.transferSize)],
      ['Response Time', r.responseTime != null ? r.responseTime + ' ms' : ''],
      ['Unique Inlinks', r.inlinks],
      ['Unique Outlinks', r.outlinks],
      ['External Outlinks', r.externalOutlinks],
      ['Link Score', r.linkScore],
      ['In Sitemap', r.inSitemap ? 'Yes' : 'No'],
      ['Last Modified', r.lastModified],
      ['Compression', r.compression],
      r.redirectUrl && ['Redirect URL', lnk(r.redirectUrl, r.redirectUrl), true],
      r.jsRedirectUrl && ['JavaScript Redirect', lnk(r.jsRedirectUrl, r.jsRedirectUrl), true],
      r.tooLarge && ['Size limit', 'Over the page size limit, not analysed'],
      r.redirectChain && ['Redirect Chain', r.redirectChain.map((u, i) => `${i ? '→ ' : ''}${lnk(u, u)}`).join('<br>'), true],
      r.rendered != null && ['JS Rendered', r.rendered ? `Yes (${r.renderTime} ms)` : 'No'],
      r.renderError && ['Render Error', r.renderError],
    ])}</div><div>${kv([
      ['Title', r.title],
      ['Title Length', r.titleLength != null ? `${r.titleLength} chars · ${r.titlePixels}px` : ''],
      ['Meta Description', r.metaDescription],
      ['Meta Desc Length', r.metaDescLength != null ? `${r.metaDescLength} chars · ${r.metaDescPixels}px` : ''],
      ['H1', r.h1],
      ['H2', (r.h2 || []).slice(0, 6)],
      ['Canonical', r.canonical ? lnk(r.canonical, r.canonical) : '', true],
      ['Meta Robots', r.metaRobots],
      ['X-Robots-Tag', r.xRobotsTag],
      ['Language', r.lang],
      ['Viewport', r.viewport],
      ['Word Count', r.wordCount],
      ['Readability', r.readability != null ? `${r.readability} (Flesch)` : ''],
      ['Text Ratio', r.textRatio != null ? r.textRatio + '%' : ''],
      ['Images', r.imageCount != null ? `${r.imageCount} (${r.imagesMissingAlt} missing alt)` : ''],
      ['Hreflang', (r.hreflang || []).map(h => `${esc(h.lang)}: ${lnk(h.href, h.href)}`).join('<br>'), true],
      ['Structured Data', (r.schemaTypes || []).join(', ')],
      ['Closest Near Duplicate', r.nearDupOf ? `${lnk(r.nearDupOf, r.nearDupOf)} (${esc(r.closestSimilarity)}%)` : '', true],
    ])}</div></div>`;
    el.querySelectorAll('.ext').forEach(
      a =>
        (a.onclick = e => {
          e.preventDefault();
          cs.openExternal(a.dataset.url);
        }),
    );
  } else if (d === 'inlinks' || d === 'outlinks') {
    el.innerHTML = '<div class="dgrid"></div>';
    dgrid = new Grid(el.querySelector('.dgrid'), {
      empty: 'No links.',
      onClick: x => x.internal && Explorer.open(x.otherId),
      onOpen: x => App.goToRecord(x.otherId, x.internal ? 'internal' : 'external'),
    });
    dgrid.setColumns(
      [
        { k: 'type', t: 'Type', w: 90 },
        { k: 'url', t: d === 'inlinks' ? 'From' : 'To', w: 380, f: 'url' },
        { k: 'anchor', t: 'Anchor / Alt Text', w: 240 },
        { k: 'status', t: 'Status Code', w: 90, f: 'status' },
        { k: x => !x.nofollow, t: 'Follow', w: 70, f: 'bool' },
        { k: 'inContent', t: 'In Content', w: 85, f: 'bool' },
      ],
      'dlinks',
    );
    const links = await cs.links({ id: r.id, dir: d === 'inlinks' ? 'in' : 'out' });
    dgrid.setRows(links.map((l, i) => ({ ...l, key: i })));
  } else if (d === 'images') {
    const ims = r.images || [];
    el.innerHTML = ims.length
      ? `<div class="imgs">${ims.map(im => `<div class="im ${im.altMissing ? 'bad' : ''}"><img loading="lazy" src="${esc(im.url)}" onerror="this.style.visibility='hidden'"><div><div>${lnk(im.url, im.url)}</div><div>${im.altMissing ? '<span class="bad-t">Missing alt attribute</span>' : im.alt === '' ? '<span class="warn-t">Empty alt (decorative)</span>' : 'Alt: ' + esc(im.alt)}</div><div class="muted">${im.width && im.height ? im.width + '×' + im.height : '<span class="warn-t">no dimensions</span>'}${im.loading ? ' · loading=' + esc(im.loading) : ''}</div></div></div>`).join('')}</div>`
      : '<div class="muted pad">No images on this page.</div>';
  } else if (d === 'serp') {
    renderSerp(el, r);
  } else if (d === 'ai') {
    if (!r.ai) {
      el.innerHTML = '<div class="muted pad">AI analysis is available for internal HTML pages that return 200.</div>';
      return;
    }
    const grp = (g, label) =>
      `<div class="aig"><h4>${label} <span class="score ${scoreClass(r.ai[g])}">${r.ai[g]}</span></h4><table class="tbl sig">${r.ai.signals
        .filter(s => s.group === g)
        .map(
          s =>
            `<tr><td>${esc(s.label)}</td><td class="sb"><span class="hb-t"><span class="hb-f" style="width:${s.score * 100}%;background:${s.score >= 0.7 ? '#10b981' : s.score >= 0.4 ? '#f59e0b' : '#ef4444'}"></span></span></td><td class="muted">${esc(s.value)}</td><td class="r muted">${s.weight}</td></tr>`,
        )
        .join('')}</table></div>`;
    el.innerHTML = `<div class="ai-d"><div class="rings">${Charts.ring(r.ai.geo, 'GEO')}${Charts.ring(r.ai.aeo, 'AEO')}${Charts.ring(r.ai.aio, 'AIO')}</div>
      <div class="ai-recs"><h4>Recommendations</h4>${r.ai.recommendations.map(x => `<div class="rec"><span class="chip ${x.group}">${x.group.toUpperCase()}</span><b>${esc(x.label)}</b> — ${esc(x.tip)}</div>`).join('') || '<div class="muted">This page is in great shape for AI search.</div>'}</div></div>
      <div class="dcols3">${grp('geo', 'GEO · Generative Engine Optimization')}${grp('aeo', 'AEO · Answer Engine Optimization')}${grp('aio', 'AIO · AI Overviews readiness')}</div>`;
  } else if (d === 'aiassist') {
    AIUI.renderPage(el, r);
  } else if (d === 'trust') {
    TrustUI.renderPage(el, r);
  } else if (d === 'gsc') {
    SearchUI.renderPage(el, r);
  } else if (d === 'issues') {
    const ids = r.issues || [];
    el.innerHTML = ids.length
      ? ids
          .map(id => {
            const m = ISSUE_META.find(x => x.id === id) || { name: id };
            return `<div class="iss"><span class="pri ${m.priority}">${m.priority}</span><div><b>${esc(m.name)}</b> <span class="ti-t ${m.type}">${m.type}</span><div class="muted">${esc(m.desc || '')}</div><div class="fix">Fix: ${esc(m.fix || '')}</div></div></div>`;
          })
          .join('')
      : '<div class="muted pad">No issues found for this URL. 🎉</div>';
  } else if (d === 'schema') {
    const probs = r.schemaProblems || [];
    el.innerHTML = `<div class="dcols"><div>${kv([
      ['Types', (r.schemaTypes || []).join(', ') || 'None'],
      ['Microdata', (r.microdataTypes || []).join(', ')],
      ['Errors', r.schemaErrors],
      ['Warnings', r.schemaWarnings],
    ])}
      ${(r.jsonLdErrors || []).map(e => `<div class="iss"><span class="pri high">parse</span><div>${esc(e)}</div></div>`).join('')}
      ${probs.map(p => `<div class="iss"><span class="pri ${p.severity === 'error' ? 'high' : 'low'}">${p.severity}</span><div>${esc(p.message)}</div></div>`).join('')}</div>
      <div><pre class="code">${esc((r.jsonLd || []).map(j => JSON.stringify(j, null, 2)).join('\n\n') || '// no JSON-LD')}</pre></div></div>`;
  } else if (d === 'headings') {
    const hs = r.headings || [];
    el.innerHTML = hs.length
      ? `<div class="outline">${hs.map(h => `<div style="padding-left:${(h.level - 1) * 18}px"><span class="hl">H${h.level}</span> ${esc(h.text) || '<span class="bad-t">(empty)</span>'}${/\?\s*$/.test(h.text) ? ' <span class="chip aeo">question</span>' : ''}</div>`).join('')}</div>`
      : '<div class="muted pad">No headings.</div>';
  } else if (d === 'headers') {
    el.innerHTML = kv(Object.entries(r.headers || {}));
  } else if (d === 'source') {
    el.innerHTML = `<div class="pad"><button class="btn" id="fetchSrc">Fetch HTML source</button> <span class="muted">Re-downloads the page with the crawl user-agent.</span></div><pre class="code" id="src"></pre>`;
    $('#fetchSrc').onclick = async () => {
      $('#src').textContent = 'Loading…';
      const s = await cs.source(r.url);
      $('#src').textContent = s.ok ? s.text.slice(0, 400000) : 'Error: ' + s.error;
    };
  } else if (d === 'rendering') {
    el.innerHTML = renderingDetail(r);
    el.querySelectorAll('.ext').forEach(
      a =>
        (a.onclick = e => {
          e.preventDefault();
          cs.openExternal(a.dataset.url);
        }),
    );
  } else if (d === 'psi') {
    el.innerHTML = `<div class="pad"><button class="btn primary" data-s="mobile">Run PageSpeed (mobile)</button> <button class="btn" data-s="desktop">Desktop</button> <span class="muted">Uses Google PageSpeed Insights API${S.cfg.psiKey ? ' with your key' : ' (add an API key in Configuration for higher quota)'}.</span></div><div id="psiOut"></div>`;
    el.querySelectorAll('[data-s]').forEach(
      b =>
        (b.onclick = async () => {
          const out = $('#psiOut');
          out.innerHTML = '<div class="pad muted">Running Lighthouse via PageSpeed Insights… (can take ~30s)</div>';
          const res = await cs.psi({ url: r.url, strategy: b.dataset.s, key: S.cfg.psiKey });
          if (!res.ok) {
            out.innerHTML = `<div class="pad bad-t">${esc(res.error)}</div>`;
            return;
          }
          out.innerHTML = `<div class="rings">${Object.entries(res.cats)
            .map(([k, v]) => Charts.ring(v, k.replace('-', ' ')))
            .join(
              '',
            )}</div><div class="dcols"><div><h4>Lab metrics</h4>${kv(Object.entries(res.lab))}</div><div><h4>Field data (CrUX) ${res.overall ? '· ' + esc(res.overall) : ''}</h4>${kv(Object.entries(res.field).map(([k, v]) => [k.replace(/_/g, ' '), `${v.p75} (${v.category})`])) || '<div class="muted">No field data.</div>'}<h4>Opportunities</h4>${res.opps.map(o => `<div>${esc(o.title)} <span class="muted">${esc(o.savings)}</span></div>`).join('') || '<div class="muted">None</div>'}</div></div>`;
        }),
    );
  }
}

function renderSerp(el, r) {
  let host = '';
  let crumbs = '';
  try {
    const u = new URL(r.url);
    host = u.hostname.replace(/^www\./, '');
    crumbs = [u.hostname, ...u.pathname.split('/').filter(Boolean)].join(' › ');
  } catch {}
  const th = S.cfg.thresholds;
  el.innerHTML = `<div class="dcols"><div>
    <div class="serp"><div class="serp-site"><span class="fav">${esc(host[0] || '?').toUpperCase()}</span><div><div class="sn">${esc((r.og && r.og.site_name) || host)}</div><div class="sc">${esc(crumbs)}</div></div></div>
    <div class="serp-t" id="serpT"></div><div class="serp-d" id="serpD"></div></div>
    <div class="muted small">Approximate desktop rendering. Google may rewrite titles and descriptions.</div></div>
    <div><label class="fl">Title<input id="eT" value="${esc(r.title || '')}"></label><div class="meter" id="mT"></div>
    <label class="fl">Meta description<textarea id="eD" rows="3">${esc(r.metaDescription || '')}</textarea></label><div class="meter" id="mD"></div></div></div>`;
  const upd = () => {
    const t = $('#eT').value,
      dsc = $('#eD').value;
    $('#serpT').textContent = t || '(no title)';
    $('#serpD').textContent = dsc || '(no description — Google will pick text from the page)';
    const pw = (s, px) => {
      const c = document.createElement('canvas').getContext('2d');
      c.font = `${px}px Arial`;
      return Math.round(c.measureText(s).width);
    };
    const tp = pw(t, 20),
      dp = pw(dsc, 14);
    const m = (id, len, px, maxC, maxP) => {
      $(id).innerHTML =
        `<span class="hb-t"><span class="hb-f" style="width:${Math.min(100, (px / maxP) * 100)}%;background:${px > maxP ? '#ef4444' : '#10b981'}"></span></span> ${len} chars · ${px}px <span class="muted">(max ${maxC} / ${maxP}px)</span>`;
    };
    m('#mT', t.length, tp, th.titleMax, th.titlePxMax);
    m('#mD', dsc.length, dp, th.descMax, th.descPxMax);
  };
  $('#eT').oninput = upd;
  $('#eD').oninput = upd;
  upd();
}

function renderIssueDetail(el) {
  const list = S.result ? S.result.issues : liveIssues();
  const i = list.find(x => x.id === S.selectedIssue);
  if (!i) {
    el.innerHTML = '<div class="muted pad">Select an issue to see its description, how to fix it and the affected URLs.</div>';
    return;
  }
  el.innerHTML = `<div class="isd"><div class="isd-info"><h3>${esc(i.name)}</h3><div><span class="pri ${i.priority}">${i.priority}</span> <span class="ti-t ${i.type}">${i.type}</span> <span class="muted">${esc(i.cat)} · ${i.count} URLs</span></div>
    <p>${esc(i.desc)}</p><p class="fix"><b>How to fix:</b> ${esc(i.fix)}</p>${i.siteWide && !i.urls.length ? '<p class="muted">This is a site-wide issue.</p>' : ''}
    <div class="isd-view" id="isdView" hidden><button class="btn small active" data-isv="links">Links</button><button class="btn small" data-isv="pages">Pages (${i.urls.length})</button></div>
    <button class="btn" id="expIssue">Export</button><p class="muted small" id="isdHint">Click a URL to explore it — the pages in its section (e.g. all articles under /stories), its links and issues. Double-click to show it in the grid.</p></div><div class="dgrid"></div></div>`;
  dgrid = new Grid(el.querySelector('.dgrid'), {
    empty: 'No URLs.',
    onSelect: x => {
      S.selectedId = x.id;
    },
    onClick: x => Explorer.open(x.id),
    onOpen: x => App.goToRecord(x.id, x.internal ? 'internal' : 'external'),
  });
  dgrid.setColumns(
    [
      { k: 'url', t: 'Address', w: 420, f: 'url' },
      { k: 'status', t: 'Status', w: 80, f: 'status' },
      { k: 'title', t: 'Title', w: 260 },
      { k: 'inlinks', t: 'Inlinks', w: 80, f: 'num' },
    ],
    'issueurls',
  );
  dgrid.setRows(i.urls.map(id => S.byId.get(id)).filter(Boolean));
  let view = 'pages';
  $('#expIssue').onclick = () =>
    cs.exportCsv({ name: `${i.id}-${view}.csv`, csv: dgrid.toCsv() }).then(p => p && App.toast('Exported ' + p));
  // link issues: show every offending link, the page it is on, and what it points to
  cs.issueLinks(i.id).then(res => {
    if (!res || !res.rows.length || S.selectedIssue !== i.id || !el.querySelector('#isdView')) return;
    const rows = res.rows.map((x, n) => ({ ...x, page: x.id, id: 'l' + n }));
    const what = res.label ||
      {
        spelling: ['Word', 'Words'],
        grammar: ['Mistake', 'Mistakes'],
        competing: ['Pair', 'Pairs'],
        opportunity: ['Suggested link', 'Suggested links'],
      }[res.mode] || ['Link', 'Links'];
    const linkCols = res.cols
      ? res.cols
      : res.mode === 'competing'
        ? [
            { k: 'fromUrl', t: 'Page', w: 300, f: 'url' },
            { k: 'toUrl', t: 'Competes with', w: 300, f: 'url' },
            { k: 'sim', t: 'Topic overlap %', w: 115, f: 'num' },
            { k: 'fromTitle', t: 'Title', w: 260 },
            { k: 'toTitle', t: 'Other title', w: 260 },
            { k: 'topic', t: 'Topic', w: 200 },
            { k: 'fromClicks', t: 'Clicks', w: 70, f: 'num' },
            { k: 'toClicks', t: 'Other clicks', w: 90, f: 'num' },
          ]
        : res.mode === 'opportunity'
          ? [
              { k: 'fromUrl', t: 'Add a link on', w: 300, f: 'url' },
              { k: 'toUrl', t: 'Linking to', w: 300, f: 'url' },
              { k: 'anchor', t: 'Suggested link text', w: 240 },
              { k: 'sim', t: 'Relatedness %', w: 105, f: 'num' },
              { k: 'fromLinkScore', t: 'Source Link Score', w: 120, f: 'num' },
              { k: 'toInlinks', t: 'Target inlinks', w: 105, f: 'num' },
              { k: 'topic', t: 'Topic', w: 200 },
            ]
          : res.mode === 'spelling'
            ? [
                { k: 'word', t: 'Word', w: 150 },
                { k: 'suggest', t: 'Suggestions', w: 180 },
                { k: 'count', t: 'Times', w: 60, f: 'num' },
                { k: 'context', t: 'In context', w: 420 },
                { k: 'fromUrl', t: 'Found on page', w: 300, f: 'url' },
                { k: 'source', t: 'Checked by', w: 110 },
              ]
            : res.mode === 'grammar'
              ? [
                  { k: 'word', t: 'Text', w: 160 },
                  { k: 'message', t: 'Problem', w: 320 },
                  { k: 'replacements', t: 'Suggestions', w: 170 },
                  { k: 'context', t: 'In context', w: 380 },
                  { k: 'fromUrl', t: 'Found on page', w: 300, f: 'url' },
                ]
              : res.mode === 'source'
                ? [
                    { k: 'fromUrl', t: 'Found on page', w: 260, f: 'url' },
                    { k: 'toUrl', t: 'Link URL', w: 280, f: 'url' },
                    { k: 'status', t: 'Status', w: 70, f: 'status' },
                    { k: 'anchor', t: 'Link text', w: 180 },
                    { k: 'where', t: 'Position', w: 90 },
                    { k: 'statusText', t: 'Response', w: 140 },
                    { k: 'type', t: 'Type', w: 80 },
                    { k: 'follow', t: 'Follow', w: 65, f: 'bool' },
                  ]
                : [
                    { k: 'toUrl', t: 'URL', w: 280, f: 'url' },
                    { k: 'status', t: 'Status', w: 70, f: 'status' },
                    { k: 'fromUrl', t: 'Linked from', w: 280, f: 'url' },
                    { k: 'anchor', t: 'Link text', w: 180 },
                    { k: 'where', t: 'Position', w: 90 },
                    { k: 'type', t: 'Type', w: 80 },
                    { k: 'statusText', t: 'Response', w: 140 },
                    ...(res.rows.some(x => x.redirectTo) ? [{ k: 'redirectTo', t: 'Redirects to', w: 240, f: 'url' }] : []),
                  ];
    const pageRows = i.urls.map(id => S.byId.get(id)).filter(Boolean);
    const pageCols = dgrid.cols;
    const sw = el.querySelector('#isdView');
    const show = v => {
      view = v;
      sw.querySelectorAll('[data-isv]').forEach(b => b.classList.toggle('active', b.dataset.isv === v));
      if (v === 'links') {
        dgrid.opts.onClick = x => Explorer.open(x.page);
        dgrid.opts.onOpen = x => App.goToRecord(x.page, 'internal');
        dgrid.setColumns(linkCols, 'issuelinks-' + (res.cols ? i.id : res.mode));
        dgrid.setRows(rows);
      } else {
        dgrid.opts.onClick = x => Explorer.open(x.id);
        dgrid.opts.onOpen = x => App.goToRecord(x.id, x.internal ? 'internal' : 'external');
        dgrid.setColumns(pageCols, 'issueurls');
        dgrid.setRows(pageRows);
      }
      el.querySelector('#isdHint').textContent =
        v === 'links'
          ? `${rows.length.toLocaleString()} ${(rows.length === 1 ? what[0] : what[1]).toLowerCase()}${res.rows.length >= 20000 ? ' (first 20,000)' : ''}. Click a row to explore the page ${res.mode === 'spelling' || res.mode === 'grammar' || res.mode === 'table' ? 'it is on' : res.mode === 'competing' ? 'in the first column' : res.mode === 'opportunity' ? 'to add the link to' : 'the link is on'}; use ↗ to open a URL in your browser.`
          : 'Click a URL to explore it — the pages in its section, its links and issues. Double-click to show it in the grid.';
    };
    sw.querySelector('[data-isv="links"]').textContent = `${what[1]} (${rows.length.toLocaleString()})`;
    if (res.mode === 'spelling') rows.forEach(x => (x.suggest = (x.suggestions || []).join(' · ')));
    sw.hidden = false;
    sw.querySelectorAll('[data-isv]').forEach(b => (b.onclick = () => show(b.dataset.isv)));
    show('links');
  });
}

/* ============================ Context menu ============================ */
function contextMenu(r, e) {
  const m = $('#ctx');
  m.innerHTML = [
    ['explore', 'Explore page & section ›'],
    ['open', 'Open in browser'],
    ['copy', 'Copy URL'],
    ['in', 'Show inlinks'],
    ['out', 'Show outlinks'],
    ['ai', 'AI scores'],
    ['aiassist', 'AI page audit ✦'],
    ['serp', 'SERP snippet'],
  ]
    .map(([k, l]) => `<div data-k="${k}">${l}</div>`)
    .join('');
  m.style.left = e.clientX + 'px';
  m.style.top = e.clientY + 'px';
  m.classList.add('show');
  m.onclick = ev => {
    const k = ev.target.dataset.k;
    m.classList.remove('show');
    if (k === 'explore') Explorer.open(r.id);
    else if (k === 'open') cs.openExternal(r.url);
    else if (k === 'copy') {
      navigator.clipboard.writeText(r.url);
      App.toast('URL copied');
    } else {
      S.detailTab = { in: 'inlinks', out: 'outlinks', ai: 'ai', aiassist: 'aiassist', serp: 'serp' }[k];
      renderDetail();
    }
  };
}
document.addEventListener('click', e => {
  if (!e.target.closest('#ctx')) $('#ctx').classList.remove('show');
});

/* ============================ Toolbar ============================ */
const modeEl = $('#mode'),
  urlEl = $('#url');
modeEl.value = localStorage.getItem('cs:mode') || 'spider';
urlEl.value = localStorage.getItem('cs:url') || '';
function syncMode() {
  const m = modeEl.value;
  urlEl.placeholder =
    m === 'spider'
      ? 'Enter a URL to spider, e.g. https://example.com'
      : m === 'sitemap'
        ? 'Enter an XML sitemap URL, e.g. https://example.com/sitemap.xml'
        : 'List mode — click “Upload list” to paste or load URLs';
  urlEl.disabled = m === 'list';
  $('#btnList').style.display = m === 'list' ? '' : 'none';
  localStorage.setItem('cs:mode', m);
}
modeEl.onchange = syncMode;
syncMode();

$('#btnList').onclick = () => openListModal();
function openListModal(then) {
  App.modal(
    'List mode – URLs to crawl',
    `<p class="muted">Paste one URL per line (or load a .txt/.csv file). Only these URLs are crawled.</p><textarea id="listTa" rows="14" class="mono">${esc(S.listUrls.join('\n'))}</textarea><button class="btn" id="listFile">Load from file…</button>`,
    [
      { label: 'Cancel' },
      {
        label: 'Save list',
        primary: true,
        action: () => {
          S.listUrls = $('#listTa')
            .value.split(/[\s,]+/)
            .map(s => s.trim())
            .filter(s => /^https?:\/\//i.test(s) || /^[\w-]+\.[\w.-]+/.test(s));
          urlEl.value = `${S.listUrls.length} URLs in list`;
          then && then();
        },
      },
    ],
  );
  $('#listFile').onclick = async () => {
    const t = await cs.openText();
    if (t) $('#listTa').value = (t.match(/https?:\/\/[^\s,"'<>]+/g) || []).join('\n');
  };
}

let starting = false;
async function start() {
  if (starting) return;
  if (S.state === 'running' || S.state === 'paused') return App.toast('A crawl is already running. Stop it first, or press Clear.', 'bad');
  const mode = modeEl.value;
  const cfg = { ...S.cfg, mode, robotsOverride: S.cfg.robotsUseCustom ? S.cfg.robotsCustomText || '' : '' };
  if (mode === 'spider') {
    if (!urlEl.value.trim()) return App.toast('Enter a URL to crawl', 'bad');
    cfg.startUrl = urlEl.value.trim();
    localStorage.setItem('cs:url', cfg.startUrl);
    if (window.Gate) Gate.settingsChanged();
  }
  if (mode === 'sitemap') {
    if (!urlEl.value.trim()) return App.toast('Enter a sitemap URL', 'bad');
    cfg.sitemapUrl = urlEl.value.trim();
  }
  if (mode === 'list') {
    if (!S.listUrls.length) return openListModal(start);
    cfg.listUrls = S.listUrls;
  }
  starting = true;
  resetData();
  S.state = 'running';
  updateButtons();
  updateStatus();
  try {
    await cs.start(cfg);
  } finally {
    starting = false;
  }
}
function resetData() {
  S.rows = [];
  S.byId = new Map();
  S.result = null;
  S.site = null;
  S.selectedId = null;
  S.record = null;
  S.selectedIssue = null;
  S.lastCount = 0;
  S.lastT = Date.now();
  S.speed = 0;
  AIUI.reset();
  TrustUI.reset();
  YmylUI.reset();
  SearchUI.reset();
  renderMain(true);
  renderSidebar();
  renderDetail();
}
$('#btnStart').onclick = start;
$('#btnPause').onclick = () => (S.state === 'paused' ? cs.resume() : cs.pause());
$('#btnStop').onclick = () => cs.stop();
$('#btnClear').onclick = async () => {
  await cs.clear();
  resetData();
  S.state = 'idle';
  S.stats = {};
  updateButtons();
  updateStatus();
};
$('#btnConfig').onclick = openConfig;
$('#btnAI').onclick = () => (AIUI.ready() ? setTab('aiinsights') : openConfig('integrations'));
$('#tabs').addEventListener(
  'wheel',
  e => {
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      e.currentTarget.scrollLeft += e.deltaY;
      e.preventDefault();
    }
  },
  { passive: false },
);
$('#btnExport').onclick = exportTab;
urlEl.addEventListener('keydown', e => {
  if (e.key === 'Enter') start();
});
let st;
$('#search').addEventListener('input', e => {
  clearTimeout(st);
  st = setTimeout(() => {
    S.search = e.target.value;
    renderMain();
  }, 150);
});
$('#segment').addEventListener('change', e => setSegment(e.target.value));
$('#filter').addEventListener('change', e => {
  S.filter[S.tab] = Number(e.target.value);
  renderMain();
  renderSidebar();
});

$('#btnReports').onclick = e => {
  e.stopPropagation();
  $('#reportsMenu').classList.toggle('show');
};
document.addEventListener('click', () => $('#reportsMenu').classList.remove('show'));
$('#reportsMenu').addEventListener('click', e => {
  const k = e.target.dataset.act;
  if (k) action(k);
});

function exportTab() {
  const t = currentTab();
  if (t.view && t.view !== 'issues') return App.toast('Switch to a data tab to export it', 'bad');
  cs.exportCsv({ name: `${t.id}-${new Date().toISOString().slice(0, 10)}.csv`, csv: grid.toCsv() }).then(
    p => p && App.toast('Exported ' + p),
  );
}

async function action(k) {
  const done = p => p && App.toast('Saved ' + p);
  const need = () => {
    if (!S.rows.length) {
      App.toast('Crawl something first', 'bad');
      return false;
    }
    return true;
  };
  switch (k) {
    case 'start':
      return start();
    case 'pause':
      return S.state === 'paused' ? cs.resume() : cs.pause();
    case 'stop':
      return cs.stop();
    case 'clear':
      return $('#btnClear').onclick();
    case 'config':
      return openConfig();
    case 'find':
      return $('#search').focus();
    case 'analyze':
      if (need()) {
        await cs.analyze();
        App.toast('Analysis updated');
      }
      return;
    case 'export-tab':
      return exportTab();
    case 'ai-summary':
      return need() && (setTab('aiinsights'), AIUI.run('summary'));
    case 'report':
      return need() && cs.exportReport().then(done);
    case 'pdf':
      if (!need()) return;
      App.toast('Building PDF report…');
      return cs
        .exportPdf({})
        .then(done)
        .catch(e => App.toast(e.message, 'bad'));
    case 'ai-review':
      return need() && setTab('aireview');
    case 'grammar':
      return grammarModal();
    case 'lighthouse':
      return lighthouseModal();
    case 'logs':
      return importLogs();
    case 'compare':
      return setTab('compare');
    case 'schedules':
      return Schedules.open();
    case 'ymyl':
      return setTab('ymyl');
    case 'trust':
      return need() && setTab('trust');
    case 'search':
      return setTab('search');
    case 'progress':
      return setTab('progress');
    case 'db-save':
      return ProgressUI.save();
    case 'keywords':
      return setTab('keywords');
    case 'import':
      return SearchUI.importFiles();
    case 'google':
      return openConfig('google');
    case 'export-issues':
      return need() && cs.exportIssues().then(done);
    case 'export-xlsx':
      return need() && cs.exportXlsx().then(done);
    case 'export-sheets':
      return need() && exportSheets();
    case 'export-all':
      return need() && cs.exportAll().then(done);
    case 'export-links':
      return need() && cs.exportLinks().then(done);
    case 'sitemap':
      return need() && sitemapModal();
    case 'llms':
      return need() && cs.exportLlms().then(done);
    case 'save':
      return need() && cs.save().then(done);
    case 'open': {
      try {
        const r = await cs.open();
        if (r) {
          App.toast('Opened ' + r.file);
          setTab('dashboard');
        }
      } catch (e) {
        App.toast(e.message, 'bad');
      }
    }
  }
}
cs.onMenu(action);

function updateButtons() {
  const running = S.state === 'running' || S.state === 'paused';
  $('#btnStart').disabled = running;
  $('#btnPause').disabled = !running;
  $('#btnStop').disabled = !running;
  $('#btnPause').textContent = S.state === 'paused' ? 'Resume' : 'Pause';
  document.body.dataset.state = S.state;
}

function updateStatus() {
  const s = S.stats || {};
  const total = (s.crawled || 0) + (s.queued || 0);
  const pct = total ? Math.round(((s.crawled || 0) / total) * 100) : 0;
  $('#progress').style.transform = `scaleX(${(S.state === 'finished' ? 100 : pct) / 100})`;
  const el = s.elapsedMs ? Math.round(s.elapsedMs / 1000) : 0;
  $('#status').innerHTML =
    `<span class="sdot ${S.state}"></span><b>${{ idle: 'Idle', running: 'Crawling', paused: 'Paused', stopped: 'Stopped', finished: 'Completed', error: 'Error' }[S.state] || S.state}</b>
    <span>Crawled <b>${(s.crawled || 0).toLocaleString()}</b></span><span>Queued <b>${(s.queued || 0).toLocaleString()}</b></span>
    <span>${pct}%</span><span>${S.speed.toFixed(1)} URLs/s</span><span>${Math.floor(el / 60)}m ${el % 60}s</span>${s.active ? `<span>${s.active} threads active</span>` : ''}${s.throttled ? `<span class="warn-t" title="The server returned 429/502/503/504 ${s.throttled} times. CrawlScope retries those URLs and slows down automatically.">Server busy — ${s.paceMs ? `slowed to 1 URL / ${(s.paceMs / 1000).toFixed(1)}s per thread` : 'recovered'} (${s.throttled} retries)</span>` : ''}`;
}

/* ============================ Data events ============================ */
let renderTimer = null,
  sideTimer = 0;
function scheduleRender() {
  if (renderTimer) return;
  renderTimer = setTimeout(() => {
    renderTimer = null;
    const t = currentTab();
    if (!t.view || t.view === 'issues' || t.view === 'dashboard' || t.view === 'structure' || t.view === 'segments')
      renderMain(t.view === 'dashboard' || t.view === 'structure' || t.view === 'segments');
    if (Date.now() - sideTimer > 1200) {
      sideTimer = Date.now();
      renderSidebar();
    }
  }, 450);
}
function upsert(rows) {
  for (const r of rows) {
    const ex = S.byId.get(r.id);
    if (ex) Object.assign(ex, r);
    else {
      S.byId.set(r.id, r);
      S.rows.push(r);
    }
  }
}
cs.onSite(site => {
  S.site = site;
  if (S.tab === 'dashboard') scheduleRender();
});
cs.onRows(({ rows, stats }) => {
  upsert(rows);
  S.stats = stats;
  const now = Date.now();
  if (now - S.lastT > 1500) {
    S.speed = ((stats.crawled - S.lastCount) / (now - S.lastT)) * 1000;
    S.lastCount = stats.crawled;
    S.lastT = now;
  }
  updateStatus();
  if (rows.length) scheduleRender();
});
cs.onRefresh(({ rows, stats, result }) => {
  S.rows = [];
  S.byId = new Map();
  upsert(rows);
  S.stats = stats;
  S.result = result;
  if (result && result.siteFiles) S.site = result.siteFiles;
  if (result && result.config) {
    const t = result.config;
    if (t.mode === 'spider' && t.startUrl) urlEl.value = t.startUrl;
  }
  updateStatus();
  renderMain(true);
  renderSidebar();
  if (S.selectedId != null) loadDetail();
  else renderDetail();
  AIUI.load();
  SearchUI.reset();
  SearchUI.refresh();
});
cs.onState(({ state, stats }) => {
  const prev = S.state;
  S.state = state;
  S.stats = stats;
  updateButtons();
  updateStatus();
  if (state === 'finished' && prev !== 'finished') {
    App.toast(`Crawl complete — ${stats.crawled} URLs. Analysis ready.`, 'good');
    if (S.cfg.aiReviewAuto && AIUI.ready()) setTimeout(() => AIUI.startReview(), 1500);
  }
});
cs.onError(({ message }) => {
  App.toast(message, 'bad');
  S.state = 'error';
  updateButtons();
  updateStatus();
});

/* ============================ Configuration ============================ */
function openConfig(open) {
  const c = S.cfg;
  const t = c.thresholds;
  if (typeof open !== 'string') open = '0';
  const chk = (k, l, d) =>
    `<label class="cb"><input type="checkbox" data-k="${k}" ${c[k] ? 'checked' : ''}><span><b>${l}</b>${d ? `<small>${d}</small>` : ''}</span></label>`;
  const num = (k, l, min, max, d, th) =>
    `<label class="fl">${l}<input type="number" data-k="${k}" ${th ? 'data-th="1"' : ''} min="${min}" max="${max}" value="${th ? t[k] : c[k]}">${d ? `<small>${d}</small>` : ''}</label>`;
  const rowsOf = (arr, kind) => (arr || []).map(x => cfgRow(kind, x)).join('');
  App.modal(
    'Configuration',
    `<div class="cfg"><nav>${[
      ['Spider', 0],
      ['Integrations ✦', 'integrations'],
      ['AI Assistant ✦', 'ai'],
      ['Limits & Speed', 1],
      ['User-Agent, HTTP & Sign-in', 2],
      ['Include / Exclude', 3],
      ['robots.txt', 'robots'],
      ['Segments', 'segments'],
      ['Rendering', 4],
      ['Content checks', 'content'],
      ['Custom Search', 5],
      ['Custom Extraction', 6],
      ['Thresholds', 7],
      ['Google (GSC & GA4)', 'google'],
      ['Report branding', 'brand'],
    ]
      .map(([s, i]) => `<button data-p="${i}" class="${String(i) === open ? 'active' : ''}">${s}</button>`)
      .join('')}</nav><div class="panes">
    <section data-p="ai" hidden>${aiConfigPane(c)}</section>
    <section data-p="google" hidden>${googleCfgHtml()}</section>
    <section data-p="brand" hidden><h4>Your brand on exported reports</h4><p class="muted">Shown on the PDF cover, page footers and the HTML report header.</p>
      <div class="brand-logo"><div class="bl-prev" id="blPrev">${c.brandLogo ? `<img src="${c.brandLogo}">` : '<span class="muted">No logo</span>'}</div><div><input type="hidden" data-k="brandLogo" id="blData" value="${esc(c.brandLogo || '')}"><button class="btn" id="blPick">Upload logo…</button> <button class="btn" id="blClear" ${c.brandLogo ? '' : 'hidden'}>Remove</button><small class="muted">PNG, JPG or SVG, up to 1 MB. A wide logo on a transparent background works best.</small></div></div>
      <div class="g2"><label class="fl">Company name<input data-k="brandName" value="${esc(c.brandName || '')}" placeholder="e.g. Acme Digital"></label><label class="fl">Website or contact<input data-k="brandWebsite" value="${esc(c.brandWebsite || '')}" placeholder="acme.com · hello@acme.com"></label>
      <label class="fl">Report title<input data-k="brandTitle" value="${esc(c.brandTitle || '')}" placeholder="SEO & AI Search Audit"></label><label class="fl">Prepared for (client)<input data-k="brandClient" value="${esc(c.brandClient || '')}" placeholder="optional"></label>
      <label class="fl">Accent colour<input type="color" data-k="brandColor" value="${esc(c.brandColor || '#0f766e')}"></label><label class="fl">Footer note<input data-k="brandFooter" value="${esc(c.brandFooter || '')}" placeholder="e.g. Confidential"></label></div></section>
    <section data-p="0"><h4>Crawl behaviour</h4>${chk('respectRobots', 'Respect robots.txt', 'Skip URLs disallowed for the selected user-agent')}${chk('crawlSitemaps', 'Discover & crawl XML sitemaps', 'Finds orphan pages and sitemap issues')}${chk('checkExternal', 'Check external links', 'HEAD request to verify status of outbound links')}<label class="fl cfg-assume">Sites that block crawlers <small class="muted">(one domain per line; links to these sites, and their subdomains, are not checked and count as working)</small><textarea data-k="assumeOkDomains" rows="5" class="mono" spellcheck="false" placeholder="t.me">${esc(c.assumeOkDomains ?? ASSUME_OK_DEFAULT)}</textarea><small>Telegram, WhatsApp, LinkedIn, Instagram and others refuse crawlers or time out, so their working links would show as broken. Applies to the next crawl.</small></label>${chk('checkImages', 'Check images', 'Fetch image status and size')}${chk('checkResources', 'Check CSS & JavaScript', 'Fetch status of stylesheet and script files')}${chk('followNofollow', 'Follow internal nofollow links')}${chk('crawlSubdomains', 'Crawl all subdomains')}${chk('treatWwwAsSame', 'Treat www and non-www as internal')}${chk('crawlCanonicals', 'Crawl canonical URLs')}${chk('crawlHreflang', 'Crawl hreflang URLs')}${chk('crawlPagination', 'Crawl rel next/prev')}${chk('stripQuery', 'Ignore all query strings')}</section>
    <section data-p="1" hidden><h4>Limits</h4><div class="g2">${num('maxUrls', 'Max internal URLs', 1, 5000000)}${num('maxDepth', 'Max crawl depth', 0, 100)}</div><h4>Speed</h4><div class="g2">${num('concurrency', 'Threads (concurrent requests)', 1, 50)}${num('maxUrlsPerSecond', 'Max URLs/second (0 = unlimited)', 0, 100)}${num('timeoutMs', 'Request timeout (ms)', 1000, 120000)}</div><h4>When the server pushes back</h4><div class="g2">${num('retries', 'Retries for 429 / 502 / 503 / 504', 0, 6)}${chk('autoThrottle', 'Slow down automatically', 'Backs off when the server rate-limits or overloads, then speeds up again')}</div></section>
    <section data-p="2" hidden><h4>User-agent</h4><label class="fl">Preset<select data-k="userAgentPreset">${Object.keys(UAS)
      .map(k => `<option value="${k}" ${c.userAgentPreset === k ? 'selected' : ''}>${k}</option>`)
      .join(
        '',
      )}</select></label><label class="fl">Custom user-agent string (overrides preset)<input data-k="userAgent" value="${esc(c.userAgent)}" placeholder="${esc(UAS[c.userAgentPreset] || '')}"></label>
      <label class="fl">Accept-Language<input data-k="acceptLanguage" value="${esc(c.acceptLanguage)}"></label><label class="fl">Custom HTTP headers (one per line, Name: value)<textarea data-k="customHeaders" rows="3" class="mono">${esc(
        Object.entries(c.customHeaders || {})
          .map(([k, v]) => k + ': ' + v)
          .join('\n'),
      )}</textarea></label>
      <h4>Authentication (staging sites)</h4><div class="g2"><label class="fl">Basic auth user<input data-k="basicAuthUser" value="${esc(c.basicAuthUser)}"></label><label class="fl">Basic auth password<input type="password" data-k="basicAuthPass" value="${esc(c.basicAuthPass)}"></label></div>
      <h4>Sign in with a login form</h4><p class="muted small">For members-only or admin pages. Open the login page, sign in yourself in the window that appears, then click <b>I've signed in</b>. The crawl then sends that session's cookies to this site only and skips log-out links. CrawlScope never sees your password, and the session is kept in memory only: it is not saved with settings or crawl files and ends when you quit or sign out here.</p>
      <div class="cmp-row"><input id="loginUrl" placeholder="https://www.example.com/login" spellcheck="false" value="${esc(localStorage.getItem('cs:loginUrl') || '')}"><button class="btn" id="loginOpen">Open login page…</button><button class="btn primary" id="loginDone" hidden>I've signed in</button><button class="btn" id="loginClear" hidden>Sign out</button></div>
      <div class="small" id="loginStat"></div></section>
    <section data-p="robots" hidden><h4>robots.txt tester</h4><p class="muted">Check which URLs Googlebot, Bingbot and AI crawlers may fetch, and which line decides it. Edit the file here to try changes before you publish them.</p>
      <label class="fl">robots.txt<textarea data-k="robotsCustomText" id="rbText" rows="9" spellcheck="false" placeholder="User-agent: *&#10;Disallow: /admin/">${esc(c.robotsCustomText || '')}</textarea></label>
      <div class="btnrow"><button class="btn small" id="rbLive">Load the live robots.txt</button>${chk('robotsUseCustom', 'Crawl with this version instead of the live file', 'Only for the crawled site. Useful to test a new robots.txt before publishing it.')}</div>
      <label class="fl">URLs to test (one per line)<textarea id="rbUrls" rows="4" spellcheck="false" placeholder="https://example.com/admin/&#10;https://example.com/blog/post">${esc(
        (S.rows || [])
          .filter(r => r.internal)
          .slice(0, 5)
          .map(r => r.url)
          .join('\n'),
      )}</textarea></label>
      <div class="rb-agents">${['Googlebot', 'Bingbot', 'OAI-SearchBot', 'GPTBot', 'Claude-SearchBot', 'ClaudeBot', 'PerplexityBot', 'Google-Extended', '*'].map((a, i) => `<label class="cb inline"><input type="checkbox" data-rbagent="${a}" ${i < 3 || a === 'ClaudeBot' ? 'checked' : ''}><span>${a === '*' ? 'Any other bot (*)' : a}</span></label>`).join('')}</div>
      <div class="btnrow"><button class="btn primary small" id="rbTest">Test URLs</button><span class="muted small" id="rbNote"></span></div><div id="rbOut"></div></section>
    <section data-p="content" hidden><h4>Spelling</h4>${chk('spellCheck', 'Check spelling on English pages', 'Offline, during the crawl. US and UK spellings are both accepted. Names, brands and acronyms (words with a capital letter) are skipped.')}
      <label class="fl">Words to ignore (one per line or comma-separated)<textarea data-k="spellIgnore" id="spIgnore" rows="5" class="mono" spellcheck="false" placeholder="haddota&#10;edtech">${esc(c.spellIgnore || '')}</textarea><small>Applies to the next crawl.</small></label>
      ${(() => {
        const v = (S.result && S.result.site && S.result.site.spellingVocabulary) || [];
        return v.length
          ? `<p class="muted small">These words were flagged on many pages, so they were treated as the site’s own vocabulary and not reported: ${v
              .slice(0, 40)
              .map(x => `<code>${esc(x.word)}</code> (${x.pages})`)
              .join(
                ', ',
              )}${v.length > 40 ? '…' : ''}. If any of them is a real typo in a shared template, fix it there.</p><button class="btn small" id="spAddVocab">Add them to the ignore list</button>`
          : '';
      })()}
      <h4>Grammar and other languages</h4><p class="muted">Grammar, style and non-English spelling use LanguageTool. Run it from <b>Reports › Spelling &amp; grammar check</b>. Add a Premium key or your own server in <a href="#" data-act="int-open">Integrations</a>.</p></section>
    <section data-p="segments" hidden><h4>URL segments</h4><p class="muted">Group URLs into named sections, such as Blog, Products or Arabic stories. Pick a segment from the list next to the filter to see only its URLs in every tab, and compare sections in the <b>Segments</b> tab and the report. Leave this empty to group pages by folder automatically.</p>
      <label class="fl">One segment per line: <code>Name: pattern</code>. The pattern is a regular expression tested against the URL path, so <code>/blog/</code> matches any blog URL. The first matching line wins; anything else goes to “Other”.<textarea data-k="segmentsText" id="sgText" rows="8" class="mono" spellcheck="false" placeholder="English stories: ^/en/stories/&#10;Arabic stories: ^/stories/&#10;Parents: /parents-and-educators/&#10;Categories: /categories/">${esc(c.segmentsText || '')}</textarea></label>
      <div class="btnrow"><button class="btn small" id="sgPreview">Preview on this crawl</button><button class="btn small" id="sgAuto">Start from the site’s folders</button><span class="muted small" id="sgNote"></span></div><div id="sgOut"></div></section>
    <section data-p="3" hidden><h4>Include (regex, one per line)</h4><textarea data-k="includePatterns" rows="5" class="mono" placeholder="Only crawl URLs matching e.g. /blog/">${esc((c.includePatterns || []).join('\n'))}</textarea><h4>Exclude (regex, one per line)</h4><textarea data-k="excludePatterns" rows="5" class="mono" placeholder="e.g. \\?sort=|/tag/">${esc((c.excludePatterns || []).join('\n'))}</textarea>
      <h4>Strip these query parameters</h4><input data-k="ignoreParams" value="${esc((c.ignoreParams || DEFAULT_IGNORE).join(', '))}"></section>
    <section data-p="4" hidden><h4>JavaScript rendering</h4>${chk('renderJs', 'Render pages with JavaScript (Chromium)', 'Slower. Compares the HTML the server sends with the page after JavaScript runs: words, links, title, canonical and robots tags that only JavaScript adds or changes. AI crawlers do not run JavaScript.')}${num('renderWaitMs', 'Wait after load (ms)', 0, 20000)}
      <label class="fl">Render as<select data-k="renderDevice"><option value="mobile" ${c.renderDevice !== 'desktop' ? 'selected' : ''}>Phone (412 px, like Google’s smartphone crawler)</option><option value="desktop" ${c.renderDevice === 'desktop' ? 'selected' : ''}>Desktop (1366 px)</option></select><small>Phone rendering also checks mobile usability: content wider than the screen, small text and small tap targets.</small></label>
      <h4>Checks on rendered pages</h4>
      ${chk('renderAxe', 'Accessibility audit (axe-core, WCAG 2.2 AA)', 'Missing labels, low contrast, missing alt text, wrong ARIA, keyboard traps… Adds about half a second per page.')}
      ${chk('renderCoverage', 'Unused CSS and JavaScript', 'Measures how much of each script and stylesheet the page does not use while it loads.')}
      <h4>Custom JavaScript</h4><p class="muted">Run your own JavaScript in every rendered page. Whatever it returns becomes a column in the Custom JS tab. Start each snippet with a <code>// name: Column name</code> line. Up to 10 snippets, 8 seconds each.</p>
      <textarea data-k="customJsText" rows="7" class="mono" placeholder="// name: Newsletter form
return !!document.querySelector('form[action*=subscribe]');

// name: Product cards
return document.querySelectorAll('.product-card').length;">${esc(c.customJsText || '')}</textarea>
      <p class="muted small">Snippets run inside the crawled site’s pages with JavaScript rendering on. They cannot reach CrawlScope or your files.</p></section>
    <section data-p="5" hidden><h4>Custom search</h4><p class="muted">Count occurrences of text or regex in each page's HTML or visible text.</p><div id="csRows">${rowsOf(c.customSearch, 'search')}</div><button class="btn" id="addSearch">+ Add search</button></section>
    <section data-p="6" hidden><h4>Custom extraction</h4><p class="muted">Extract data with CSS selectors, XPath (for example <code>//h2[1]</code> or <code>count(//img)</code>) or a regex with a capture group. Leave the attribute empty to take the text.</p><div id="ceRows">${rowsOf(c.customExtraction, 'extract')}</div><button class="btn" id="addExtract">+ Add extractor</button></section>
    <section data-p="7" hidden><h4>Issue thresholds</h4><div class="g3">${num('titleMax', 'Title max chars', 10, 200, '', 1)}${num('titleMin', 'Title min chars', 1, 100, '', 1)}${num('titlePxMax', 'Title max pixels', 100, 1200, '', 1)}${num('descMax', 'Description max chars', 50, 400, '', 1)}${num('descMin', 'Description min chars', 1, 200, '', 1)}${num('descPxMax', 'Description max pixels', 200, 2000, '', 1)}${num('h1Max', 'H1 max chars', 10, 300, '', 1)}${num('lowWords', 'Low content words', 0, 5000, '', 1)}${num('slowMs', 'Slow response (ms)', 100, 20000, '', 1)}${num('urlMax', 'URL max length', 20, 2000, '', 1)}${num('deepDepth', 'High crawl depth', 1, 50, '', 1)}${num('maxOutlinks', 'High outlinks', 10, 5000, '', 1)}${num('largeImageKb', 'Large image (KB)', 10, 10000, '', 1)}${num('staleMonths', 'Stale content (months)', 1, 120, '', 1)}</div></section>
    <section data-p="integrations" hidden>${intPaneHtml()}</section>
  </div></div>`,
    [
      {
        label: 'Reset to defaults',
        action: () => {
          S.cfg = { ...DEFAULT_CFG };
          saveCfg();
          App.toast('Configuration reset');
        },
      },
      { label: 'Cancel' },
      {
        label: 'Save',
        primary: true,
        action: m => {
          readCfg(m);
          saveCfg();
          cs.segmentsSet({ text: S.cfg.segmentsText || '' });
          setSegment(S.segment);
          if (S.tab === 'custom' || S.tab === 'segments') setTab(S.tab);
          App.toast('Configuration saved');
        },
      },
    ],
    true,
  );
  const m = $('#modal');
  m.querySelectorAll('.panes section').forEach(s => (s.hidden = s.dataset.p !== open));
  AIUI.bind(m.querySelector('section[data-p="ai"]'));
  IntUI.load();
  cs.loginStatus().then(st => Login.show(st));
  bindRobotsTester(m);
  bindSegmentsCfg(m);
  const spAdd = m.querySelector('#spAddVocab');
  if (spAdd)
    spAdd.onclick = () => {
      const ta = m.querySelector('#spIgnore');
      const have = new Set(ta.value.split(/[\n,]+/).map(s => s.trim().toLowerCase()));
      const add = ((S.result && S.result.site && S.result.site.spellingVocabulary) || []).map(x => x.word).filter(w => !have.has(w));
      ta.value = [ta.value.trim(), ...add].filter(Boolean).join('\n');
      App.toast(`${add.length} word${add.length === 1 ? '' : 's'} added. Save to keep them.`);
    };
  m.querySelectorAll('[data-act="int-open"]').forEach(
    a => (a.onclick = e => (e.preventDefault(), m.querySelector('nav [data-p="integrations"]').click())),
  );
  bindGoogleCfg();
  const blFile = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/png,image/jpeg,image/svg+xml,image/webp' });
  blFile.onchange = () => {
    const f = blFile.files[0];
    if (!f) return;
    if (f.size > 1048576) return App.toast('Logo must be under 1 MB', 'bad');
    const rd = new FileReader();
    rd.onload = () => {
      $('#blData').value = rd.result;
      $('#blPrev').innerHTML = `<img src="${rd.result}">`;
      $('#blClear').hidden = false;
    };
    rd.readAsDataURL(f);
  };
  $('#blPick').onclick = () => blFile.click();
  $('#blClear').onclick = () => {
    $('#blData').value = '';
    $('#blPrev').innerHTML = '<span class="muted">No logo</span>';
    $('#blClear').hidden = true;
  };
  m.querySelectorAll('.cfg nav button').forEach(
    b =>
      (b.onclick = () => {
        m.querySelectorAll('.cfg nav button').forEach(x => x.classList.toggle('active', x === b));
        m.querySelectorAll('.panes section').forEach(s => (s.hidden = s.dataset.p !== b.dataset.p));
      }),
  );
  $('#addSearch').onclick = () => $('#csRows').insertAdjacentHTML('beforeend', cfgRow('search', {}));
  $('#addExtract').onclick = () => $('#ceRows').insertAdjacentHTML('beforeend', cfgRow('extract', {}));
  m.addEventListener('click', e => {
    if (e.target.classList.contains('rm')) e.target.closest('.crow').remove();
  });
}
const AI_FOCUS = [
  ['visual', 'Visual design & layout'],
  ['mobile', 'Mobile usability'],
  ['ux', 'UX & navigation'],
  ['content', 'Content quality & E-E-A-T'],
  ['seo', 'On-page SEO'],
  ['code', 'Code & technical (HTML, schema, scripts)'],
  ['accessibility', 'Accessibility'],
  ['performance', 'Performance'],
  ['geo', 'AI search (GEO · AEO · AIO)'],
  ['conversion', 'Conversion & calls to action'],
];
const AI_LANGS = [
  'English',
  'Arabic',
  'French',
  'Spanish',
  'German',
  'Portuguese',
  'Italian',
  'Dutch',
  'Turkish',
  'Russian',
  'Hindi',
  'Indonesian',
  'Japanese',
  'Korean',
  'Chinese',
];
function aiConfigPane(c) {
  const chk = (k, l, d) =>
    `<label class="cb"><input type="checkbox" data-k="${k}" ${c[k] ? 'checked' : ''}><span><b>${l}</b>${d ? `<small>${d}</small>` : ''}</span></label>`;
  const num = (k, l, min, max, d) =>
    `<label class="fl">${l}<input type="number" data-k="${k}" min="${min}" max="${max}" value="${c[k]}">${d ? `<small>${d}</small>` : ''}</label>`;
  const focus = c.aiFocus || [];
  return `<div class="ai-cfg">${AIUI.providerCard()}
    <h4>Language</h4><div class="g2"><label class="fl">Write AI reports in<select data-k="aiLanguage">${AI_LANGS.map(l => `<option ${c.aiLanguage === l ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
    <h4>AI page review — what the AI looks at</h4>
    <div class="g2">${chk('aiShotDesktop', 'Desktop screenshot', 'Full-page capture at 1366px; judges design, layout and above-the-fold content')}${chk('aiShotMobile', 'Mobile screenshot', 'iPhone-size capture (390px); judges mobile usability')}${chk('aiSendContent', 'Page content', 'The main text, headings and lists')}${chk('aiSendCode', 'Page code', 'The &lt;head&gt;, structured data, scripts and stylesheets, and a cleaned HTML outline')}</div>
    <h4>Focus areas</h4><div class="g2 focus">${AI_FOCUS.map(([k, l]) => `<label class="cb"><input type="checkbox" data-focus="${k}" ${focus.includes(k) ? 'checked' : ''}><span><b>${l}</b></span></label>`).join('')}</div>
    <h4>Which pages</h4><div class="g3"><label class="fl">Pages to review<select data-k="aiReviewScope"><option value="top" ${c.aiReviewScope === 'top' ? 'selected' : ''}>Most important (by internal links)</option><option value="issues" ${c.aiReviewScope === 'issues' ? 'selected' : ''}>Pages with the most issues</option><option value="all" ${c.aiReviewScope === 'all' ? 'selected' : ''}>All HTML pages (shallowest first)</option></select></label>${num('aiReviewMax', 'Maximum pages per run', 1, 500, 'Each page takes about 30–90 seconds')}${num('aiConcurrency', 'Pages reviewed in parallel', 1, 4, 'Higher uses your plan’s limits faster')}</div>
    ${chk('aiReviewAuto', 'Review pages automatically when a crawl finishes', 'Uses your subscription’s usage; off by default')}
    <h4>Trust & compliance audit</h4><p class="muted small">Fact check, references, studies, copyright, licences and legal compliance — runs from the <b>Trust & Compliance</b> tab.</p>
    <div class="g2 focus">${TRUST_CHECKS.map(([k, l, d]) => `<label class="cb"><input type="checkbox" data-tcheck="${k}" ${(c.trustChecks || []).includes(k) ? 'checked' : ''}><span><b>${l}</b><small>${d}</small></span></label>`).join('')}</div>
    <div class="g2">${chk('trustWeb', 'Verify with live web search', 'Claude and ChatGPT search the web to confirm claims and sources. More accurate, about 1–3 minutes per page. Not available with Ollama.')}${chk('trustFetchRefs', 'Open every cited source', 'CrawlScope fetches each referenced link (status, title, summary) so the AI can check it supports the claim')}</div>
    <div class="g3"><label class="fl">Pages to audit<select data-k="trustScope"><option value="top" ${c.trustScope === 'top' ? 'selected' : ''}>Most important (by internal links)</option><option value="issues" ${c.trustScope === 'issues' ? 'selected' : ''}>Pages with the most issues</option><option value="all" ${c.trustScope === 'all' ? 'selected' : ''}>All HTML pages</option></select></label>${num('trustMax', 'Maximum pages per run', 1, 500)}${num('trustMaxRefs', 'Sources checked per page', 0, 15)}</div>
    <h4>Context for the AI (optional)</h4><textarea data-k="aiInstructions" rows="3" placeholder="e.g. Arabic kids' stories site; audience is parents in the Gulf; main goal is newsletter sign-ups.">${esc(c.aiInstructions || '')}</textarea>
    <p class="muted small">Screenshots, page text and code are sent to the AI provider you choose, under your own account. Crawled pages are treated as untrusted: the AI runs with all tools disabled.</p></div>`;
}
const DEFAULT_IGNORE = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid', 'fbclid', 'msclkid'];
let UAS = {};
function cfgRow(kind, x) {
  if (kind === 'search')
    return `<div class="crow" data-kind="search"><input data-f="name" placeholder="Name" value="${esc(x.name || '')}"><select data-f="mode"><option value="contains" ${x.mode !== 'not' ? 'selected' : ''}>Contains</option><option value="not" ${x.mode === 'not' ? 'selected' : ''}>Does not contain</option></select><select data-f="type"><option value="text" ${x.type !== 'regex' ? 'selected' : ''}>Text</option><option value="regex" ${x.type === 'regex' ? 'selected' : ''}>Regex</option></select><input data-f="value" class="grow" placeholder="Search for…" value="${esc(x.value || '')}"><select data-f="scope"><option value="html" ${x.scope !== 'text' ? 'selected' : ''}>HTML</option><option value="text" ${x.scope === 'text' ? 'selected' : ''}>Visible text</option></select><button class="rm" title="Remove">×</button></div>`;
  return `<div class="crow" data-kind="extract"><input data-f="name" placeholder="Name" value="${esc(x.name || '')}"><select data-f="type"><option value="css" ${!x.type || x.type === 'css' ? 'selected' : ''}>CSS selector</option><option value="xpath" ${x.type === 'xpath' ? 'selected' : ''}>XPath</option><option value="regex" ${x.type === 'regex' ? 'selected' : ''}>Regex</option></select><input data-f="selector" class="grow" placeholder="e.g. .price · //span[@itemprop=&quot;sku&quot;] · price: ([0-9.]+)" value="${esc(x.selector || '')}"><input data-f="attr" placeholder="attribute (optional)" value="${esc(x.attr || '')}"><select data-f="output"><option value="text" ${x.output !== 'html' ? 'selected' : ''}>Text</option><option value="html" ${x.output === 'html' ? 'selected' : ''}>HTML</option></select><button class="rm" title="Remove">×</button></div>`;
}
function readCfg(m) {
  const c = S.cfg;
  m.querySelectorAll('[data-k]').forEach(inp => {
    const k = inp.dataset.k;
    if (inp.dataset.th) {
      c.thresholds[k] = Number(inp.value);
      return;
    }
    if (inp.type === 'checkbox') c[k] = inp.checked;
    else if (inp.type === 'number') c[k] = Number(inp.value);
    else if (k === 'includePatterns' || k === 'excludePatterns')
      c[k] = inp.value
        .split('\n')
        .map(s => s.trim())
        .filter(Boolean);
    else if (k === 'ignoreParams') c[k] = inp.value.split(/[,\s]+/).filter(Boolean);
    else if (k === 'customHeaders')
      c[k] = Object.fromEntries(
        inp.value
          .split('\n')
          .map(l => l.split(/:(.*)/s))
          .filter(p => p[0] && p[1])
          .map(p => [p[0].trim(), p[1].trim()]),
      );
    else c[k] = inp.value;
  });
  const rows = kind =>
    [...m.querySelectorAll(`.crow[data-kind="${kind}"]`)]
      .map(r => Object.fromEntries([...r.querySelectorAll('[data-f]')].map(i => [i.dataset.f, i.value.trim()])))
      .filter(x => x.name);
  c.customSearch = rows('search');
  c.customExtraction = rows('extract');
  const fx = [...m.querySelectorAll('[data-focus]')];
  if (fx.length) c.aiFocus = fx.filter(i => i.checked).map(i => i.dataset.focus);
  const tx = [...m.querySelectorAll('[data-tcheck]')];
  if (tx.length) c.trustChecks = tx.filter(i => i.checked).map(i => i.dataset.tcheck);
}

/* ============================ Splitters ============================ */
function splitter(handle, onMove) {
  handle.addEventListener('mousedown', e => {
    e.preventDefault();
    document.body.classList.add('resizing');
    const mm = ev => onMove(ev);
    const mu = () => {
      document.body.classList.remove('resizing');
      document.removeEventListener('mousemove', mm);
      document.removeEventListener('mouseup', mu);
    };
    document.addEventListener('mousemove', mm);
    document.addEventListener('mouseup', mu);
  });
}
splitter($('#hsplit'), e => {
  const b = $('#center').getBoundingClientRect();
  const h = Math.max(120, Math.min(b.height - 160, b.bottom - e.clientY));
  $('#detail').style.height = h + 'px';
  localStorage.setItem('cs:dh', h);
});
splitter($('#vsplit'), e => {
  const w = Math.max(220, Math.min(520, window.innerWidth - e.clientX));
  $('#sidebar').style.width = w + 'px';
  localStorage.setItem('cs:sw', w);
});
if (localStorage.getItem('cs:dh')) $('#detail').style.height = localStorage.getItem('cs:dh') + 'px';
if (localStorage.getItem('cs:sw')) $('#sidebar').style.width = localStorage.getItem('cs:sw') + 'px';

/* ============================ Boot ============================ */
cs.defaults().then(d => {
  UAS = d.userAgents;
  ISSUE_META = d.issues;
  ASSUME_OK_DEFAULT = d.assumeOkDomains || '';
});
setTab('dashboard');
updateButtons();
updateStatus();
AIUI.refreshProviders();

/* smoke test hooks (used by `npm run smoke`) */
cs.onSmoke(({ url, renderJs, maxUrls, rate, auth, extra }) => {
  modeEl.value = 'spider';
  syncMode();
  urlEl.value = url;
  S.cfg = {
    ...S.cfg,
    renderJs: !!renderJs,
    checkExternal: false,
    ...(maxUrls ? { maxUrls } : {}),
    ...(rate ? { maxUrlsPerSecond: rate } : {}),
    ...(auth ? { basicAuthUser: auth[0], basicAuthPass: auth[1] } : {}),
    ...(extra || {}),
  };
  start();
});
window.__smokeAI = async tasks => {
  const log = [];
  if (!AIUI.ready()) await AIUI.refreshProviders();
  for (const t of tasks) {
    const t0 = Date.now();
    if (t === 'page') {
      const r = S.rows.find(x => /blog\/post-1$/.test(x.url));
      await AIUI.run('page', { id: r.id });
      log.push({
        t,
        ok: !!AIS.pageCache[r.id],
        s: Math.round((Date.now() - t0) / 1000),
        len: AIS.pageCache[r.id] ? AIS.pageCache[r.id].md.length : 0,
      });
    } else if (t === 'ask') {
      await AIUI.run('ask', { question: 'Which 3 pages should I fix first and why?' });
      log.push({ t, ok: AIS.qa.length > 0, s: Math.round((Date.now() - t0) / 1000), len: AIS.qa[0] ? AIS.qa[0].md.length : 0 });
    } else {
      await AIUI.run(t);
      const v = { summary: AIS.summary, meta: AIS.meta, llms: AIS.llms }[t];
      log.push({
        t,
        ok: !!v,
        s: Math.round((Date.now() - t0) / 1000),
        len: v ? (v.md || v.text || JSON.stringify(v.rows || '')).length : 0,
        rows: t === 'meta' && v ? (v.rows || []).length : undefined,
      });
    }
    if (AIS.error) log[log.length - 1].error = AIS.error;
  }
  return log;
};
window.__smoke = tab => {
  if (tab.startsWith('config-')) {
    openConfig(tab.slice(7));
    return;
  }
  if (tab.startsWith('segment:')) {
    setSegment(tab.slice(8));
    setTab('internal');
    return;
  }
  if (tab.startsWith('issue:')) {
    App.openIssue(tab.slice(6));
    return;
  }
  if (tab === 'rendering-page') {
    // the page with the most rendering findings, with its Rendering detail open
    setTab('rendering');
    const score = r => (r.a11yRules || 0) + (r.renderConsoleErrors || 0) + (r.renderChanged || []).length + (r.mobileSmallTargets ? 1 : 0);
    const r = S.rows.filter(x => x.rendered).sort((a, b) => score(b) - score(a))[0];
    if (r) {
      S.selectedId = r.id;
      S.detailTab = 'rendering';
      loadDetail();
    }
    return;
  }
  if (tab === 'ymyl-page') {
    setTab('ymyl');
    const lv = { high: 3, medium: 2, low: 1 };
    const ym = S.rows.filter(r => lv[r.ymylLevel]);
    const r =
      ym.find(x => x.aiTrust && x.aiTrust.ymyl) ||
      ym.sort((a, b) => lv[b.ymylLevel] - lv[a.ymylLevel] || (a.ymylScore ?? 100) - (b.ymylScore ?? 100))[0];
    if (r) {
      YS.page = r.id;
      Views.ymyl(document.querySelector('#customView'));
    }
    return;
  }
  if (tab.startsWith('explore:')) {
    const q = tab.slice(8);
    setTab('internal');
    const r = S.rows.find(x => x.url.replace(/\/$/, '').endsWith(q));
    if (r) Explorer.open(r.id);
    return;
  }
  if (tab === 'aiassist') {
    setTab('internal');
    let i = grid.rows.findIndex(r => r.aiReview && !r.aiReview.error);
    if (i < 0) i = grid.rows.findIndex(r => /blog\/post-1$/.test(r.url));
    S.detailTab = 'aiassist';
    if (i >= 0) grid.select(i, true);
    return;
  }
  setTab(tab);
  if (tab === 'internal' || tab === 'ai') {
    const i = grid.rows.findIndex(r => r.kind === 'html' && r.ai);
    if (i >= 0) {
      S.detailTab = tab === 'ai' ? 'ai' : 'serp';
      grid.select(i, true);
    }
  }
  if (tab === 'issues' && grid.rows.length) grid.select(0, true);
};

/* ============================ Crash recovery ============================ */
// A checkpoint is left behind when CrawlScope closes (or crashes) with a crawl in progress, or crashes before a finished crawl was saved.
async function restoreCrawl() {
  const r = await cs.recoveryRestore();
  if (!r.ok) return App.toast(r.error, 'bad');
  setTab('dashboard');
  App.toast(
    r.state === 'paused'
      ? `Crawl restored. Press Resume to crawl the remaining ${(r.queued || 0).toLocaleString()} URLs.`
      : 'Crawl restored.',
    'good',
  );
}
/** Offers the open project's unsaved crawl, once per project per launch. Called when a project opens. */
const recoveryAsked = new Set();
async function offerRecovery() {
  const key = String(typeof Gate !== 'undefined' ? Gate.pid || '' : '');
  if (recoveryAsked.has(key)) return;
  recoveryAsked.add(key);
  const info = await cs.recoveryInfo();
  if (!info) return;
  const unfinished = info.state === 'running' || info.state === 'paused';
  const site = esc(info.host || info.startUrl || 'your last site');
  const when = new Date(info.savedAt).toLocaleString();
  App.modal(
    'Restore your last crawl?',
    `<p>${unfinished ? `The crawl of <b>${site}</b> was still running when CrawlScope closed.` : `CrawlScope closed before the crawl of <b>${site}</b> was saved.`}</p>
    <p class="muted">${(info.crawled || 0).toLocaleString()} URLs crawled${unfinished ? `, ${(info.queued || 0).toLocaleString()} still queued` : ''} · last saved ${esc(when)}</p>`,
    [
      {
        label: 'Discard',
        action: () => {
          cs.recoveryDiscard();
        },
      },
      {
        label: unfinished ? 'Restore and continue later' : 'Restore crawl',
        primary: true,
        action: () => {
          restoreCrawl();
        },
      },
    ],
  );
}

syncBrand();

/* ============================ Spelling & grammar ============================ */
let grammarJob = null;
function grammarModal() {
  const pages = S.rows.filter(r => r.internal && r.kind === 'html' && r.status === 200 && r.indexable);
  if (!pages.length) return App.toast('Crawl a site first', 'bad');
  const spelled = pages.filter(r => r.spellingChecked).length;
  const errs = pages.filter(r => r.spellingErrors > 0).length;
  const done = pages.filter(r => r.grammarChecked).length;
  if (grammarJob && grammarJob.running) {
    App.modal('Spelling & grammar check', `<p>Checking page ${grammarJob.done + 1} of ${grammarJob.total}…</p>`, [
      { label: 'Stop', action: () => cs.grammarCancel() },
      { label: 'Close', primary: true },
    ]);
    return;
  }
  App.modal(
    'Spelling & grammar check',
    `<p><b>Spelling</b> is checked offline on English pages during every crawl: ${spelled.toLocaleString()} page${spelled === 1 ? '' : 's'} checked, ${errs.toLocaleString()} with possible mistakes.</p>
    <p><b>Grammar, style, and spelling in other languages</b> use LanguageTool. ${done ? `${done.toLocaleString()} of ${pages.length.toLocaleString()} indexable pages have been checked.` : ''}</p>
    <div class="g2"><label class="fl">Pages to check<input type="number" id="grMax" min="1" max="1000" value="${Math.min(25, pages.length)}"><small>Most-visited and most-linked pages first. The free service checks about 20 pages a minute.</small></label>
    <label class="cb"><input type="checkbox" id="grFresh"><span><b>Check again</b><small>Include pages that were already checked</small></span></label></div>
    <p class="muted small">The visible text of these pages is sent to LanguageTool (languagetool.org), or to your own server if you set one in Integrations. Nothing else is sent.</p>`,
    [
      { label: 'Cancel' },
      {
        label: 'Check grammar',
        primary: true,
        action: m => {
          const max = Number(m.querySelector('#grMax').value) || 25;
          cs.grammarRun({ max, fresh: m.querySelector('#grFresh').checked }).then(r => {
            if (r && !r.ok) App.toast(r.error, 'bad');
          });
          App.toast('Grammar check started');
        },
      },
    ],
  );
}
cs.onGrammarProgress(j => {
  grammarJob = j;
  const box = $('#grammarBar') || Object.assign(document.createElement('div'), { id: 'grammarBar', className: 'jobbar' });
  if (!box.parentNode) document.body.appendChild(box);
  if (j.running) {
    box.innerHTML = `Grammar check: ${j.done} / ${j.total} pages${j.note ? ' · ' + esc(j.note) : ''} <button class="btn small" id="grStop">Stop</button>`;
    box.querySelector('#grStop').onclick = () => cs.grammarCancel();
  } else {
    box.remove();
    const msg = `Grammar check finished: ${j.done} page${j.done === 1 ? '' : 's'}, ${j.errors} grammar mistake${j.errors === 1 ? '' : 's'}.`;
    App.toast(
      j.failed && j.error ? `${msg} ${j.failed} failed: ${j.error}` : msg + ' See Content › Grammar Errors.',
      j.failed ? 'bad' : 'good',
    );
  }
});

/* ============================ Server logs ============================ */
let logsBusy = false;
async function importLogs(mode) {
  if (logsBusy) return App.toast('Logs are still being read', 'bad');
  logsBusy = true;
  try {
    const r = mode === 'reverify' ? await cs.logsReverify() : await cs.logsImport({});
    if (!r || r.canceled) return;
    if (!r.ok) return App.toast(r.error, 'bad');
    if (mode === 'reverify') App.toast(`Checked ${r.verify.checked.toLocaleString()} bot IPs`, 'good');
    else {
      const unknown = r.files.filter(f => f.format === 'not recognised').map(f => f.name);
      App.toast(
        unknown.length
          ? `Could not read the format of ${unknown.join(', ')}`
          : `Read ${r.lines.toLocaleString()} lines: ${r.botHits.toLocaleString()} bot requests`,
        unknown.length ? 'bad' : 'good',
      );
    }
    if (r.verify && r.verify.notes && r.verify.notes.length) App.toast(r.verify.notes[0], 'bad');
    setTab('logs');
  } finally {
    logsBusy = false;
    const b = $('#logsBar');
    if (b) b.remove();
  }
}
App.importLogs = importLogs;
cs.onLogsProgress(p => {
  const box = $('#logsBar') || Object.assign(document.createElement('div'), { id: 'logsBar', className: 'jobbar' });
  if (p.stage === 'done') return box.remove();
  if (!box.parentNode) document.body.appendChild(box);
  box.textContent =
    p.stage === 'read'
      ? `Reading ${p.file}: ${p.lines.toLocaleString()} lines…`
      : `Checking bots are real: ${p.done.toLocaleString()} of ${p.total.toLocaleString()} IPs…`;
});

/* ============================ Bulk Lighthouse ============================ */
let lhJob = null;
function lighthouseModal() {
  const pages = S.rows.filter(r => r.internal && r.kind === 'html' && r.status === 200 && r.indexable);
  if (!pages.length) return App.toast('Crawl a site first', 'bad');
  if (lhJob && lhJob.running) {
    App.modal('Bulk Lighthouse', `<p>Testing page ${lhJob.done + 1} of ${lhJob.total}…</p>`, [
      { label: 'Stop', action: () => cs.lighthouseCancel() },
      { label: 'Close', primary: true },
    ]);
    return;
  }
  const done = pages.filter(r => r.lighthouse).length;
  App.modal(
    'Bulk Lighthouse (PageSpeed Insights)',
    `<p>Runs Google Lighthouse on many pages through PageSpeed Insights and adds Performance, Accessibility, Best Practices and SEO scores, lab timings and real-user Core Web Vitals to the Rendering tab. ${done ? `${done.toLocaleString()} page${done === 1 ? '' : 's'} tested so far.` : ''}</p>
    <div class="g3"><label class="fl">Pages to test<input type="number" id="lhMax" min="1" max="2000" value="${Math.min(20, pages.length)}"><small>Most-visited and strongest pages first.</small></label>
    <label class="fl">Device<select id="lhStrat"><option value="mobile">Mobile</option><option value="desktop">Desktop</option></select></label>
    <label class="cb"><input type="checkbox" id="lhFresh"><span><b>Test again</b><small>Include pages already tested</small></span></label></div>
    <p class="muted small">Each test takes 10–30 seconds. Without a Google API key (Integrations › Google API key) the shared quota is small, so pages are tested one at a time; with a key, three at a time. Only page URLs are sent to Google.</p>`,
    [
      { label: 'Cancel' },
      {
        label: 'Start',
        primary: true,
        action: m => {
          cs.lighthouseRun({
            max: Number(m.querySelector('#lhMax').value) || 20,
            strategy: m.querySelector('#lhStrat').value,
            fresh: m.querySelector('#lhFresh').checked,
          }).then(r => {
            if (r && !r.ok) App.toast(r.error, 'bad');
          });
          App.toast('Lighthouse started');
        },
      },
    ],
  );
}
cs.onLighthouseProgress(j => {
  lhJob = j;
  const box = $('#lhBar') || Object.assign(document.createElement('div'), { id: 'lhBar', className: 'jobbar' });
  if (!box.parentNode) document.body.appendChild(box);
  if (j.running) {
    box.innerHTML = `Lighthouse (${esc(j.strategy)}): ${j.done} / ${j.total} pages <button class="btn small" id="lhStop">Stop</button>`;
    box.querySelector('#lhStop').onclick = () => cs.lighthouseCancel();
  } else {
    box.remove();
    const msg = `Lighthouse finished: ${j.done - j.failed} page${j.done - j.failed === 1 ? '' : 's'} tested.`;
    App.toast(j.failed && j.error ? `${msg} ${j.failed} failed: ${j.error}` : msg + ' See the Rendering tab.', j.failed ? 'bad' : 'good');
  }
});

/* ============================ Segments configuration ============================ */
function bindSegmentsCfg(m) {
  const sec = m.querySelector('section[data-p="segments"]');
  if (!sec) return;
  const ta = sec.querySelector('#sgText');
  sec.querySelector('#sgPreview').onclick = () => {
    const { rules, errors } = Segments.parseRules(ta.value);
    const fn = Segments.segmenter(ta.value, segStart());
    const sum = Segments.summarize(S.rows, fn);
    sec.querySelector('#sgNote').textContent = errors.length
      ? errors.join(' · ')
      : rules.length
        ? `${rules.length} rule${rules.length === 1 ? '' : 's'}`
        : 'No rules: grouped by folder';
    sec.querySelector('#sgOut').innerHTML = sum.length
      ? `<table class="rb-t"><thead><tr><th>Segment</th><th>Pages</th><th>Example</th></tr></thead><tbody>${sum
          .map(s => {
            const ex = S.rows.find(r => r.internal && r.kind === 'html' && fn(r.url) === s.name);
            return `<tr><td>${esc(s.name)}</td><td>${s.pages.toLocaleString()}</td><td class="u">${ex ? esc(prettyUrl(ex.url)) : ''}</td></tr>`;
          })
          .join('')}</tbody></table>`
      : '<p class="muted">Crawl a site first to preview.</p>';
  };
  sec.querySelector('#sgAuto').onclick = () => {
    const sum = Segments.summarize(S.rows, Segments.segmenter('', segStart())).filter(s => s.pages >= 2 && s.name !== 'External');
    if (!sum.length) return App.toast('Crawl a site first', 'bad');
    const esc2 = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    ta.value = sum
      .filter(s => s.name.startsWith('/'))
      .map(s => {
        const folder = s.name.replace(/ \(.*\)$/, '');
        const label = folder.replace(/^\/|\/$/g, '').replace(/[-_]/g, ' ');
        return `${label}: ^${esc2(folder)}`;
      })
      .join('\n');
    sec.querySelector('#sgPreview').click();
  };
}

/* ============================ robots.txt tester ============================ */
function bindRobotsTester(m) {
  const sec = m.querySelector('section[data-p="robots"]');
  if (!sec) return;
  const text = sec.querySelector('#rbText');
  const urls = () =>
    sec
      .querySelector('#rbUrls')
      .value.split('\n')
      .map(s => s.trim())
      .filter(Boolean);
  sec.querySelector('#rbLive').onclick = async () => {
    const u = urls()[0] || (S.site && S.site.startUrl) || document.querySelector('#url').value.trim();
    if (!u) return App.toast('Enter a URL to test first', 'bad');
    const r = await cs.robotsTest({ live: true, urls: [/^https?:/.test(u) ? u : 'https://' + u], agents: ['*'] });
    if (!r.ok) return App.toast(r.error, 'bad');
    text.value = r.text || '';
    App.toast(r.text ? 'Live robots.txt loaded' : 'This site has no robots.txt (everything is allowed)');
  };
  sec.querySelector('#rbTest').onclick = async () => {
    const agents = [...sec.querySelectorAll('[data-rbagent]:checked')].map(i => i.dataset.rbagent);
    if (!urls().length) return App.toast('Enter at least one URL', 'bad');
    const r = await cs.robotsTest({ text: text.value, urls: urls(), agents });
    if (!r.ok) return App.toast(r.error, 'bad');
    const byUrl = {};
    r.rows.forEach(x => ((byUrl[x.url] = byUrl[x.url] || {})[x.agent] = x));
    sec.querySelector('#rbNote').textContent = `${r.rows.filter(x => !x.allowed).length} blocked of ${r.rows.length} checks`;
    sec.querySelector('#rbOut').innerHTML =
      `<table class="rb-t"><thead><tr><th>URL</th>${agents.map(a => `<th>${esc(a)}</th>`).join('')}</tr></thead><tbody>${Object.entries(
        byUrl,
      )
        .map(
          ([u, m2]) =>
            `<tr><td class="u">${esc(prettyUrl(u))}</td>${agents
              .map(a => {
                const x = m2[a];
                return `<td title="${esc(x.line > 0 ? 'Line ' + x.line + ': ' + x.rule : x.rule)}"><span class="st ${x.allowed ? 'ok' : 'bad'}">${x.allowed ? 'Allowed' : 'Blocked'}</span>${x.line > 0 ? `<div class="muted small">L${x.line}: ${esc(x.rule)}</div>` : ''}</td>`;
              })
              .join('')}</tr>`,
        )
        .join('')}</tbody></table>`;
  };
}

/* ============================ XML sitemap options ============================ */
function sitemapModal() {
  const o = S.cfg.sitemapOpts || { lastmod: true, priority: false, changefreq: '', images: false, include: '', exclude: '' };
  const n = S.rows.filter(r => r.internal && r.kind === 'html' && r.status === 200 && r.indexable).length;
  App.modal(
    'Generate XML sitemap',
    `<p class="muted">Includes the ${n} indexable HTML pages that returned 200. Redirects, errors, noindex and canonicalised pages are left out.</p>
    <div class="g2"><label class="cb"><input type="checkbox" id="smLast" ${o.lastmod ? 'checked' : ''}><span><b>Last modified</b><small>From the page’s dateModified or the Last-Modified header</small></span></label>
    <label class="cb"><input type="checkbox" id="smPri" ${o.priority ? 'checked' : ''}><span><b>Priority</b><small>1.0 for the home page, lower with each click of depth</small></span></label>
    <label class="cb"><input type="checkbox" id="smImg" ${o.images ? 'checked' : ''}><span><b>Image sitemap</b><small>Adds the images on each page (image:image)</small></span></label>
    <label class="fl">Change frequency<select id="smFreq">${['', 'auto', 'daily', 'weekly', 'monthly', 'yearly'].map(f => `<option value="${f}" ${o.changefreq === f ? 'selected' : ''}>${f === '' ? 'Leave out (Google ignores it)' : f === 'auto' ? 'Guess from depth and page type' : f}</option>`).join('')}</select></label></div>
    <div class="g2"><label class="fl">Only URLs matching (regex, one per line)<textarea id="smInc" rows="3" placeholder="/blog/">${esc(o.include || '')}</textarea></label>
    <label class="fl">Leave out URLs matching<textarea id="smExc" rows="3" placeholder="\\?page=">${esc(o.exclude || '')}</textarea></label></div>`,
    [
      { label: 'Cancel' },
      {
        label: 'Save sitemap…',
        primary: true,
        action: async m => {
          const opts = {
            lastmod: m.querySelector('#smLast').checked,
            priority: m.querySelector('#smPri').checked,
            images: m.querySelector('#smImg').checked,
            changefreq: m.querySelector('#smFreq').value,
            include: m.querySelector('#smInc').value,
            exclude: m.querySelector('#smExc').value,
          };
          S.cfg.sitemapOpts = opts;
          saveCfg();
          const r = await cs.exportSitemap(opts);
          if (r) App.toast('Sitemap saved', 'good');
        },
      },
    ],
  );
}

/* ============================ Compare crawls ============================ */
const Compare = {
  state: { running: null, result: null },
  defaults: {},
  SECTIONS: [
    ['newErrors', 'Pages that started returning errors', ['Before', 'After']],
    ['becameNonIndexable', 'Pages that became non-indexable', ['Before', 'After']],
    ['robotsChanged', 'Meta robots changed', ['Before', 'After']],
    ['canonicalChanged', 'Canonical changed', ['Before', 'After']],
    ['removed', 'Pages missing from this crawl', null],
    ['added', 'New pages', null],
    ['statusChanged', 'Status code changed', ['Before', 'After']],
    ['titleChanged', 'Title changed', ['Before', 'After']],
    ['descriptionChanged', 'Meta description changed', ['Before', 'After']],
    ['h1Changed', 'H1 changed', ['Before', 'After']],
    ['contentDropped', 'Lost 30% or more of their words', ['Words before', 'Words after']],
    ['schemaLost', 'Lost structured data', ['Before', 'After']],
    ['slower', 'Much slower', ['ms before', 'ms after']],
    ['inlinksDropped', 'Lost half or more of their internal links', ['Before', 'After']],
    ['becameIndexable', 'Pages that became indexable', ['Before', 'After']],
  ],
  settings() {
    try {
      return JSON.parse(localStorage.getItem('cs.compare' + (window.Gate && Gate.pid ? '.' + Gate.pid : '')) || '{}');
    } catch {
      return {};
    }
  },
  save(o) {
    localStorage.setItem('cs.compare' + (window.Gate && Gate.pid ? '.' + Gate.pid : ''), JSON.stringify(o));
  },
  async run(kind, opts) {
    if (kind !== 'file' && kind !== 'rerun' && !opts.url) return App.toast('Enter the address of the site to compare with', 'bad');
    if (kind === 'crawl') this.state.running = opts.url;
    if (opts.url) this.save({ ...this.settings(), url: opts.url });
    if (S.tab === 'compare') renderMain(true);
    let r;
    try {
      r = kind === 'file' ? await cs.compareFile(opts) : kind === 'crawl' ? await cs.compareCrawl(opts) : await cs.compareRerun(opts);
    } catch (e) {
      r = { ok: false, error: e.message };
    } finally {
      this.state.running = null;
    }
    if (r && !r.canceled) {
      this.state.result = r.ok ? r : { error: r.error };
      if (r.ok) {
        const f = r.verdict.failed.length;
        App.toast(f ? `${f} check${f === 1 ? '' : 's'} failed` : 'Compared: all checks passed', f ? 'bad' : 'good');
      }
    }
    if (S.tab === 'compare') renderMain(true);
    else setTab('compare');
  },
};
cs.compareDefaults().then(d => (Compare.defaults = d || {}));
cs.onCompareProgress(p => {
  const el = $('#cmpProg');
  if (el && !p.done) el.textContent = `Crawling ${p.url}: ${p.crawled.toLocaleString()} crawled, ${p.queued.toLocaleString()} queued…`;
});

/* ============================ Scheduled crawls ============================ */
const Schedules = {
  list: [],
  editing: null, // schedule being edited, {} for a new one
  login: null,
  progress: {},
  async open() {
    const r = await cs.schedulesList();
    this.list = r.ok ? r.list : [];
    this.login = await cs.schedulesLogin({});
    if (!IS.list) IS.list = await cs.intList();
    this.editing = this.list.length ? null : {};
    App.modal('Scheduled crawls & alerts', '<div id="schedBox"></div>', [{ label: 'Close' }], true);
    this.draw();
  },
  draw() {
    const box = $('#schedBox');
    if (!box) return;
    const when = t => (t ? new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '–');
    const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const every = s =>
      s.every === 'hourly'
        ? `Every hour at :${s.time.split(':')[1]}`
        : s.every === 'weekly'
          ? `${DAYS[s.weekday]}s at ${s.time}`
          : `Every day at ${s.time}`;
    const lastText = l => {
      if (!l) return '<span class="muted">Not run yet</span>';
      if (!l.ok) return `<span class="bad-t">Failed: ${esc(l.error)}</span>`;
      const f = l.failed.length;
      return `${f ? `<b class="bad-t">${f} check${f === 1 ? '' : 's'} failed</b>` : `<span class="good-t">${l.compared ? 'All checks passed' : 'First run: saved as the baseline'}</span>`} · ${l.urls.toLocaleString()} URLs · health ${l.health}${l.healthBefore != null && l.healthBefore !== l.health ? ` (was ${l.healthBefore})` : ''}${l.alertErrors ? `<div class="bad-t small">${l.alertErrors.map(esc).join('<br>')}</div>` : ''}`;
    };
    const rows = this.list
      .map(s => {
        const p = this.progress[s.id];
        return `<div class="sch-item ${s.enabled ? '' : 'off'}">
        <div class="sch-main"><b>${esc(s.name)}</b> <span class="muted small">${esc(s.url)}</span>
          <div class="small">${s.enabled ? every(s) + ` · next ${when(s.nextRun)}` : 'Paused'}${s.renderJs ? ' · JavaScript rendering' : ''}${s.maxUrls ? ` · up to ${s.maxUrls.toLocaleString()} URLs` : ''}</div>
          <div class="small">${s.running ? `<b>Crawling now${p ? `: ${p.crawled.toLocaleString()} crawled, ${p.queued.toLocaleString()} queued` : '…'}</b>` : s.queued ? 'Waiting to run…' : `Last run ${s.last ? when(s.last.at) : ''}: ${lastText(s.last)}`}</div></div>
        <div class="sch-act">
          ${s.running || s.queued ? `<button class="btn small" data-sa="cancel" data-id="${s.id}">Stop</button>` : `<button class="btn small" data-sa="run" data-id="${s.id}">Run now</button>`}
          ${s.last && s.last.report ? `<button class="btn small" data-sa="report" data-id="${s.id}">Report</button>` : ''}
          <button class="btn small" data-sa="folder" data-id="${s.id}" title="${esc(s.folder)}">Files</button>
          <button class="btn small" data-sa="edit" data-id="${s.id}">Edit</button>
          <button class="btn small" data-sa="delete" data-id="${s.id}">Delete</button></div></div>`;
      })
      .join('');
    const ints = (IS && IS.list) || {};
    const e = this.editing;
    const form = e
      ? (() => {
          const v = {
            url: e.url || urlEl.value.trim() || '',
            name: e.name || '',
            every: e.every || 'daily',
            time: e.time || '06:00',
            weekday: e.weekday ?? 1,
            rules: e.rules ?? (Compare.defaults.rules || ''),
            notifyWhen: e.notifyWhen || 'failed',
            channels: e.channels || { desktop: true },
            maxUrls: e.maxUrls || S.cfg.maxUrls || 500,
          };
          const opt = (val, label, cur) => `<option value="${val}" ${String(cur) === String(val) ? 'selected' : ''}>${label}</option>`;
          return `<div class="sch-form card"><h4>${e.id ? 'Edit schedule' : 'New schedule'}</h4>
          <div class="sch-grid">
            <label class="fl">Site to crawl<input id="schUrl" value="${esc(v.url)}" placeholder="https://www.example.com/" spellcheck="false"></label>
            <label class="fl">Name<input id="schName" value="${esc(v.name)}" placeholder="Optional"></label>
            <label class="fl">How often<select id="schEvery">${opt('hourly', 'Every hour', v.every)}${opt('daily', 'Every day', v.every)}${opt('weekly', 'Every week', v.every)}</select></label>
            <label class="fl" id="schDayL">Day<select id="schDay">${DAYS.map((d, i) => opt(i, d, v.weekday)).join('')}</select></label>
            <label class="fl">Time<input id="schTime" type="time" value="${esc(v.time)}"></label>
            <label class="fl">Max URLs<input id="schMax" type="number" min="1" value="${esc(v.maxUrls)}"></label>
          </div>
          <p class="muted small">The crawl uses your current Configuration settings (user agent, speed, JavaScript rendering, include and exclude rules, sign-in). ${e.id ? 'Saving updates them.' : ''}</p>
          <label class="fl">Alert rules <span class="muted small">(same as the Compare tab; the first run becomes the baseline)</span><textarea id="schRules" rows="7" spellcheck="false">${esc(v.rules)}</textarea></label>
          <div class="sch-grid">
            <label class="fl">Tell me<select id="schWhen">${opt('failed', 'When a check fails or the crawl fails', v.notifyWhen)}${opt('always', 'After every run', v.notifyWhen)}${opt('never', 'Never (just save the results)', v.notifyWhen)}</select></label>
          </div>
          <div class="sch-ch">
            <label class="cb"><input type="checkbox" id="schDesk" ${v.channels.desktop !== false ? 'checked' : ''}><span>Desktop notification</span></label>
            <label class="cb"><input type="checkbox" id="schMail" ${v.channels.email ? 'checked' : ''} ${ints.smtp && ints.smtp.saved ? '' : 'disabled'}><span>Email${ints.smtp && ints.smtp.saved ? ` to ${esc(ints.smtp.fields.to)}` : ' <small>(set up Email in Configuration → Integrations)</small>'}</span></label>
            <label class="cb"><input type="checkbox" id="schHook" ${v.channels.webhook ? 'checked' : ''} ${ints.slack && ints.slack.saved ? '' : 'disabled'}><span>Slack, Teams, Discord or Google Chat${ints.slack && ints.slack.saved ? '' : ' <small>(set up the webhook in Configuration → Integrations)</small>'}</span></label>
          </div>
          <div class="cmp-row"><button class="btn primary" id="schSave">${e.id ? 'Save changes' : 'Add schedule'}</button>${this.list.length ? '<button class="btn" id="schCancel">Cancel</button>' : ''}</div></div>`;
        })()
      : '<button class="btn primary" id="schNew">+ New schedule</button>';
    const L = this.login || {};
    box.innerHTML = `<p class="muted">Crawl sites automatically and get told when something breaks: pages that start returning errors or become noindex, lost titles and canonicals, a falling health score. Each run is compared with the one before and saved to Documents/CrawlScope/scheduled (the last 10 crawls are kept per schedule), and to the project's crawl history.</p>
      <p class="muted small">Schedules run while CrawlScope is open${navigator.platform.startsWith('Mac') ? ' (closing the window keeps it running; quit it with ⌘Q to stop)' : '. Keep the app open, minimised if you like'}. A run missed while it was closed happens once when it next opens.</p>
      ${rows ? `<div class="sch-list">${rows}</div>` : ''}${form}
      ${L.supported ? `<label class="cb sch-login"><input type="checkbox" id="schLogin" ${L.openAtLogin ? 'checked' : ''}><span><b>Open CrawlScope when I log in</b><small>Starts hidden, so schedules keep running after a restart.</small></span></label>` : ''}`;
    const q = s => box.querySelector(s);
    const reload = r => {
      if (!r.ok) return App.toast(r.error, 'bad');
      this.list = r.list;
      this.draw();
    };
    if (q('#schNew')) q('#schNew').onclick = () => ((this.editing = {}), this.draw());
    if (q('#schCancel')) q('#schCancel').onclick = () => ((this.editing = null), this.draw());
    if (q('#schEvery')) {
      const day = () => (q('#schDayL').style.display = q('#schEvery').value === 'weekly' ? '' : 'none');
      q('#schEvery').onchange = day;
      day();
    }
    if (q('#schSave'))
      q('#schSave').onclick = async () => {
        const cfg = { ...S.cfg, robotsOverride: S.cfg.robotsUseCustom ? S.cfg.robotsCustomText || '' : '' };
        const r = await cs.schedulesSave({
          id: e.id,
          url: q('#schUrl').value.trim(),
          name: q('#schName').value,
          every: q('#schEvery').value,
          weekday: Number(q('#schDay').value),
          time: q('#schTime').value,
          rules: q('#schRules').value,
          notifyWhen: q('#schWhen').value,
          channels: { desktop: q('#schDesk').checked, email: q('#schMail').checked, webhook: q('#schHook').checked },
          config: { ...cfg, maxUrls: Number(q('#schMax').value) || 500 },
        });
        if (r.ok) {
          this.editing = null;
          App.toast('Schedule saved', 'good');
        }
        reload(r);
      };
    if (q('#schLogin'))
      q('#schLogin').onchange = async () => {
        this.login = await cs.schedulesLogin({ value: q('#schLogin').checked });
      };
    box.querySelectorAll('[data-sa]').forEach(b => {
      b.onclick = async () => {
        const s = this.list.find(x => x.id === b.dataset.id);
        const a = b.dataset.sa;
        if (a === 'run') reload(await cs.schedulesRun({ id: s.id }));
        if (a === 'cancel') reload(await cs.schedulesCancel({ id: s.id }));
        if (a === 'report') cs.schedulesOpen({ path: s.last.report });
        if (a === 'folder') cs.schedulesOpen({ path: s.folder });
        if (a === 'edit') ((this.editing = s), this.draw());
        if (a === 'delete' && confirm(`Delete the schedule for ${s.name}? Its saved crawls stay in the folder.`))
          reload(await cs.schedulesDelete({ id: s.id }));
      };
    });
  },
};
cs.onSchedulesUpdate(list => {
  Schedules.list = list;
  if (!Schedules.editing) Schedules.draw();
});
cs.onSchedulesProgress(p => {
  Schedules.progress[p.id] = p;
  if (!Schedules.editing) Schedules.draw();
});

/* ============================ Sign in with a login form ============================ */
const Login = {
  show(st) {
    const el = $('#loginStat');
    if (!el) return;
    $('#loginDone').hidden = !st.open;
    $('#loginClear').hidden = !st.signedIn;
    el.innerHTML = st.signedIn
      ? `<span class="good-t">● Signed in to ${esc(st.host)}</span> <span class="muted">(${st.count} cookie${st.count === 1 ? '' : 's'}: ${st.names.map(esc).join(', ')}). Crawls of this site now run signed in.</span>`
      : st.open
        ? "Sign in in the window that opened, then click <b>I've signed in</b>."
        : '<span class="muted">Not signed in.</span>';
  },
};
document.addEventListener('click', async e => {
  const id = e.target && e.target.id;
  if (id === 'loginOpen') {
    const url = $('#loginUrl').value.trim();
    localStorage.setItem('cs:loginUrl', url);
    const r = await cs.loginOpen({ url });
    if (!r.ok) return App.toast(r.error, 'bad');
    Login.show(r);
  }
  if (id === 'loginDone') {
    const st = await cs.loginDone();
    Login.show(st);
    if (!st.signedIn) App.toast('No sign-in cookies were found for that site. Did the sign-in finish?', 'bad');
  }
  if (id === 'loginClear') Login.show(await cs.loginClear());
});
cs.onLoginUpdate(st => {
  Login.show(st);
  if (st.signedIn) App.toast(`Signed in to ${st.host}: crawls of this site will use the session`, 'good');
});

/** Sends the crawl to a new Google Sheets spreadsheet in the user's Drive. */
async function exportSheets() {
  const st = await cs.dataState();
  if (!st.google || !st.google.connected) {
    App.toast('Connect your Google account first to export to Google Sheets.', 'bad');
    return openConfig('google');
  }
  const links = (S.rows || []).length < 20000;
  App.toast(`Creating a Google Sheets spreadsheet${links ? '' : ' (without the links sheet, the crawl is large)'}…`);
  const off = cs.onSheetsProgress(p => {
    const b = document.querySelector('#toasts .toast:last-child');
    if (b) b.textContent = `Writing to Google Sheets… ${Math.round((p.done / p.total) * 100)}%`;
  });
  const r = await cs.exportSheets({ links });
  if (typeof off === 'function') off();
  if (!r.ok) return App.toast(r.error, 'bad');
  App.toast(`Opened “${r.title}” in Google Sheets`, 'good');
}
