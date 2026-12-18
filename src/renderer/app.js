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
  acceptLanguage: 'en-US,en;q=0.9',
  customHeaders: {},
  basicAuthUser: '',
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
  if (cols.length === 2) cols.push({ k: () => 'Configure custom search / extraction in Configuration', t: 'Info', w: 400 });
  return cols;
}

function filteredRows(tabId, filterIdx, search) {
  const t = TABS.find(x => x.id === tabId);
  if (!t.base) return [];
  const f = t.filters[filterIdx || 0] || t.filters[0];
  const q = (search || '').toLowerCase();
  const out = [];
  for (const r of S.rows) {
    if (!t.base(r) || !f.p(r)) continue;
    if (q && !(r.url.toLowerCase().includes(q) || (r.title || '').toLowerCase().includes(q))) continue;
    out.push(r);
  }
  return out;
}

function renderMain(force) {
  const t = currentTab();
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
    if (force || t.view !== 'graph') {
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
    const base = S.rows.filter(t.base);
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
      ['Address', `<a href="#" class="ext" data-url="${esc(r.url)}">${esc(r.url)}</a>`, true],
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
      r.redirectUrl && ['Redirect URL', r.redirectUrl],
      r.jsRedirectUrl && ['JavaScript Redirect', r.jsRedirectUrl],
      r.tooLarge && ['Size limit', 'Over the page size limit, not analysed'],
      r.redirectChain && ['Redirect Chain', r.redirectChain.map((u, i) => `${i ? '→ ' : ''}${esc(u)}`).join('<br>'), true],
      r.rendered != null && ['JS Rendered', r.rendered ? `Yes (${r.renderTime} ms)` : 'No'],
      r.renderError && ['Render Error', r.renderError],
    ])}</div><div>${kv([
      ['Title', r.title],
      ['Title Length', r.titleLength != null ? `${r.titleLength} chars · ${r.titlePixels}px` : ''],
      ['Meta Description', r.metaDescription],
      ['Meta Desc Length', r.metaDescLength != null ? `${r.metaDescLength} chars · ${r.metaDescPixels}px` : ''],
      ['H1', r.h1],
      ['H2', (r.h2 || []).slice(0, 6)],
      ['Canonical', r.canonical],
      ['Meta Robots', r.metaRobots],
      ['X-Robots-Tag', r.xRobotsTag],
      ['Language', r.lang],
      ['Viewport', r.viewport],
      ['Word Count', r.wordCount],
      ['Readability', r.readability != null ? `${r.readability} (Flesch)` : ''],
      ['Text Ratio', r.textRatio != null ? r.textRatio + '%' : ''],
      ['Images', r.imageCount != null ? `${r.imageCount} (${r.imagesMissingAlt} missing alt)` : ''],
      ['Hreflang', (r.hreflang || []).map(h => `${h.lang}: ${h.href}`)],
      ['Structured Data', (r.schemaTypes || []).join(', ')],
      ['Closest Near Duplicate', r.nearDupOf ? `${r.nearDupOf} (${r.closestSimilarity}%)` : ''],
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
      ? `<div class="imgs">${ims.map(im => `<div class="im ${im.altMissing ? 'bad' : ''}"><img loading="lazy" src="${esc(im.url)}" onerror="this.style.visibility='hidden'"><div><div class="u">${esc(im.url)}</div><div>${im.altMissing ? '<span class="bad-t">Missing alt attribute</span>' : im.alt === '' ? '<span class="warn-t">Empty alt (decorative)</span>' : 'Alt: ' + esc(im.alt)}</div><div class="muted">${im.width && im.height ? im.width + '×' + im.height : '<span class="warn-t">no dimensions</span>'}${im.loading ? ' · loading=' + esc(im.loading) : ''}</div></div></div>`).join('')}</div>`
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
    <button class="btn" id="expIssue">Export URLs</button><p class="muted small">Click a URL to explore it — the pages in its section (e.g. all articles under /stories), its links and issues. Double-click to show it in the grid.</p></div><div class="dgrid"></div></div>`;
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
  $('#expIssue').onclick = () => cs.exportCsv({ name: `${i.id}.csv`, csv: dgrid.toCsv() }).then(p => p && App.toast('Exported ' + p));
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
  const cfg = { ...S.cfg, mode };
  if (mode === 'spider') {
    if (!urlEl.value.trim()) return App.toast('Enter a URL to crawl', 'bad');
    cfg.startUrl = urlEl.value.trim();
    localStorage.setItem('cs:url', cfg.startUrl);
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
$('#btnAI').onclick = () => setTab('aiinsights');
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
    case 'export-all':
      return need() && cs.exportAll().then(done);
    case 'export-links':
      return need() && cs.exportLinks().then(done);
    case 'sitemap':
      return need() && cs.exportSitemap({ lastmod: true }).then(done);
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
    if (!t.view || t.view === 'issues' || t.view === 'dashboard' || t.view === 'structure')
      renderMain(t.view === 'dashboard' || t.view === 'structure');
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
      ['AI Assistant ✦', 'ai'],
      ['Limits & Speed', 1],
      ['User-Agent & HTTP', 2],
      ['Include / Exclude', 3],
      ['Rendering', 4],
      ['Custom Search', 5],
      ['Custom Extraction', 6],
      ['Thresholds', 7],
      ['Google (GSC & GA4)', 'google'],
      ['Database', 'database'],
      ['Report branding', 'brand'],
      ['Integrations', 8],
    ]
      .map(([s, i]) => `<button data-p="${i}" class="${String(i) === open ? 'active' : ''}">${s}</button>`)
      .join('')}</nav><div class="panes">
    <section data-p="ai" hidden>${aiConfigPane(c)}</section>
    <section data-p="google" hidden>${googleCfgHtml()}</section>
    <section data-p="database" hidden>${dbCfgHtml()}</section>
    <section data-p="brand" hidden><h4>Your brand on exported reports</h4><p class="muted">Shown on the PDF cover, page footers and the HTML report header.</p>
      <div class="brand-logo"><div class="bl-prev" id="blPrev">${c.brandLogo ? `<img src="${c.brandLogo}">` : '<span class="muted">No logo</span>'}</div><div><input type="hidden" data-k="brandLogo" id="blData" value="${esc(c.brandLogo || '')}"><button class="btn" id="blPick">Upload logo…</button> <button class="btn" id="blClear" ${c.brandLogo ? '' : 'hidden'}>Remove</button><small class="muted">PNG, JPG or SVG, up to 1 MB. A wide logo on a transparent background works best.</small></div></div>
      <div class="g2"><label class="fl">Company name<input data-k="brandName" value="${esc(c.brandName || '')}" placeholder="e.g. Acme Digital"></label><label class="fl">Website or contact<input data-k="brandWebsite" value="${esc(c.brandWebsite || '')}" placeholder="acme.com · hello@acme.com"></label>
      <label class="fl">Report title<input data-k="brandTitle" value="${esc(c.brandTitle || '')}" placeholder="SEO & AI Search Audit"></label><label class="fl">Prepared for (client)<input data-k="brandClient" value="${esc(c.brandClient || '')}" placeholder="optional"></label>
      <label class="fl">Accent colour<input type="color" data-k="brandColor" value="${esc(c.brandColor || '#0f766e')}"></label><label class="fl">Footer note<input data-k="brandFooter" value="${esc(c.brandFooter || '')}" placeholder="e.g. Confidential"></label></div></section>
    <section data-p="0"><h4>Crawl behaviour</h4>${chk('respectRobots', 'Respect robots.txt', 'Skip URLs disallowed for the selected user-agent')}${chk('crawlSitemaps', 'Discover & crawl XML sitemaps', 'Finds orphan pages and sitemap issues')}${chk('checkExternal', 'Check external links', 'HEAD request to verify status of outbound links')}${chk('checkImages', 'Check images', 'Fetch image status and size')}${chk('checkResources', 'Check CSS & JavaScript', 'Fetch status of stylesheet and script files')}${chk('followNofollow', 'Follow internal nofollow links')}${chk('crawlSubdomains', 'Crawl all subdomains')}${chk('treatWwwAsSame', 'Treat www and non-www as internal')}${chk('crawlCanonicals', 'Crawl canonical URLs')}${chk('crawlHreflang', 'Crawl hreflang URLs')}${chk('crawlPagination', 'Crawl rel next/prev')}${chk('stripQuery', 'Ignore all query strings')}</section>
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
      <h4>Authentication (staging sites)</h4><div class="g2"><label class="fl">Basic auth user<input data-k="basicAuthUser" value="${esc(c.basicAuthUser)}"></label><label class="fl">Basic auth password<input type="password" data-k="basicAuthPass" value="${esc(c.basicAuthPass)}"></label></div></section>
    <section data-p="3" hidden><h4>Include (regex, one per line)</h4><textarea data-k="includePatterns" rows="5" class="mono" placeholder="Only crawl URLs matching e.g. /blog/">${esc((c.includePatterns || []).join('\n'))}</textarea><h4>Exclude (regex, one per line)</h4><textarea data-k="excludePatterns" rows="5" class="mono" placeholder="e.g. \\?sort=|/tag/">${esc((c.excludePatterns || []).join('\n'))}</textarea>
      <h4>Strip these query parameters</h4><input data-k="ignoreParams" value="${esc((c.ignoreParams || DEFAULT_IGNORE).join(', '))}"></section>
    <section data-p="4" hidden><h4>JavaScript rendering</h4>${chk('renderJs', 'Render pages with JavaScript (Chromium)', 'Slower. Compares raw HTML with rendered DOM to measure JS dependency — important for AI crawlers that do not run JS.')}${num('renderWaitMs', 'Wait after load (ms)', 0, 20000)}</section>
    <section data-p="5" hidden><h4>Custom search</h4><p class="muted">Count occurrences of text or regex in each page's HTML or visible text.</p><div id="csRows">${rowsOf(c.customSearch, 'search')}</div><button class="btn" id="addSearch">+ Add search</button></section>
    <section data-p="6" hidden><h4>Custom extraction</h4><p class="muted">Extract data with CSS selectors (optionally an attribute) or a regex with a capture group.</p><div id="ceRows">${rowsOf(c.customExtraction, 'extract')}</div><button class="btn" id="addExtract">+ Add extractor</button></section>
    <section data-p="7" hidden><h4>Issue thresholds</h4><div class="g3">${num('titleMax', 'Title max chars', 10, 200, '', 1)}${num('titleMin', 'Title min chars', 1, 100, '', 1)}${num('titlePxMax', 'Title max pixels', 100, 1200, '', 1)}${num('descMax', 'Description max chars', 50, 400, '', 1)}${num('descMin', 'Description min chars', 1, 200, '', 1)}${num('descPxMax', 'Description max pixels', 200, 2000, '', 1)}${num('h1Max', 'H1 max chars', 10, 300, '', 1)}${num('lowWords', 'Low content words', 0, 5000, '', 1)}${num('slowMs', 'Slow response (ms)', 100, 20000, '', 1)}${num('urlMax', 'URL max length', 20, 2000, '', 1)}${num('deepDepth', 'High crawl depth', 1, 50, '', 1)}${num('maxOutlinks', 'High outlinks', 10, 5000, '', 1)}${num('largeImageKb', 'Large image (KB)', 10, 10000, '', 1)}${num('staleMonths', 'Stale content (months)', 1, 120, '', 1)}</div></section>
    <section data-p="8" hidden><h4>Google PageSpeed Insights</h4><label class="fl">API key (optional)<input data-k="psiKey" value="${esc(c.psiKey || '')}" placeholder="AIza…"><small>Used by the PageSpeed tab in the detail pane. Create a key in Google Cloud Console.</small></label></section>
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
          if (S.tab === 'custom') setTab('custom');
          App.toast('Configuration saved');
        },
      },
    ],
    true,
  );
  const m = $('#modal');
  m.querySelectorAll('.panes section').forEach(s => (s.hidden = s.dataset.p !== open));
  AIUI.bind(m.querySelector('section[data-p="ai"]'));
  bindGoogleCfg();
  bindDbCfg();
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
  return `<div class="crow" data-kind="extract"><input data-f="name" placeholder="Name" value="${esc(x.name || '')}"><select data-f="type"><option value="css" ${x.type !== 'regex' ? 'selected' : ''}>CSS selector</option><option value="regex" ${x.type === 'regex' ? 'selected' : ''}>Regex</option></select><input data-f="selector" class="grow" placeholder="e.g. .price or itemprop=&quot;sku&quot;" value="${esc(x.selector || '')}"><input data-f="attr" placeholder="attribute (optional)" value="${esc(x.attr || '')}"><select data-f="output"><option value="text" ${x.output !== 'html' ? 'selected' : ''}>Text</option><option value="html" ${x.output === 'html' ? 'selected' : ''}>HTML</option></select><button class="rm" title="Remove">×</button></div>`;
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
});
setTab('dashboard');
updateButtons();
updateStatus();
AIUI.refreshProviders();

/* smoke test hooks (used by `npm run smoke`) */
cs.onSmoke(({ url, renderJs, maxUrls, rate, auth }) => {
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
cs.recoveryInfo().then(info => {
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
});

syncBrand();
