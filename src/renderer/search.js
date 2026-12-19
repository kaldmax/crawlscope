'use strict';
/* Search Console, Google Analytics, uploaded SEO files and target keywords. Global: SearchUI */
/* global cs, Views, App, S, esc, setTab, saveCfg, openConfig, modeEl, syncMode */

const SD = { state: null, sites: null, gaProps: null, busy: '', kw: null, kwBusy: false, queries: {} };
const fmt = n => (n == null ? '–' : Number(n).toLocaleString());
const delta = (cur, prev, invert) => {
  if (cur == null || prev == null || !prev) return '';
  const d = ((cur - prev) / prev) * 100;
  const good = invert ? d < 0 : d > 0;
  return ` <span class="dl ${Math.abs(d) < 1 ? 'muted' : good ? 'good-t' : 'bad-t'}">${d > 0 ? '▲' : d < 0 ? '▼' : ''}${Math.abs(d).toFixed(Math.abs(d) < 10 ? 1 : 0)}%</span>`;
};
const KIND = {
  'gsc-pages': 'Search Console · pages',
  'gsc-queries': 'Search Console · queries',
  'gsc-page-queries': 'Search Console · page + query',
  'ga-pages': 'Google Analytics · pages',
  sitemap: 'XML sitemap',
  'sitemap-index': 'Sitemap index',
  urls: 'URL list',
  keywords: 'Keyword list / keyword tool export',
  backlinks: 'Backlinks export',
  'url-data': 'Custom data by URL',
};
const KW_STATUS = {
  top3: ['Top 3', 'good'],
  striking: ['Striking distance', 'warn'],
  'low-rank': ['Ranks low', 'bad'],
  optimize: ['Needs on-page work', 'warn'],
  cannibalized: ['Cannibalized', 'bad'],
  'not-targeted': ['No page targets it', 'bad'],
  'no-data': ['Optimised · no ranking data', 'muted'],
};

const SearchUI = {
  async refresh() {
    SD.state = await cs.dataState();
    if (S.tab === 'search' || S.tab === 'keywords') Views[S.tab](document.querySelector('#customView'));
    return SD.state;
  },
  reset() {
    SD.kw = null;
    SD.queries = {};
  },
  async importFiles(paths) {
    SD.busy = 'import';
    SearchUI.rerender();
    const r = await cs.dataImport(paths ? { paths } : null);
    SD.busy = '';
    if (!r.ok) {
      App.toast(r.error, 'bad');
      return SearchUI.rerender();
    }
    SD.state = r.state;
    SD.kw = null;
    const good = r.added.filter(a => !a.error),
      bad = r.added.filter(a => a.error);
    if (good.length)
      App.toast(`Imported ${good.map(a => `${a.name} (${KIND[a.kind] || a.kind}, ${fmt(a.count)} rows)`).join(', ')}`, 'good');
    bad.forEach(b => App.toast(`${b.name}: ${b.error}`, 'bad'));
    SearchUI.rerender();
  },
  rerender() {
    if (S.tab === 'search' || S.tab === 'keywords') Views[S.tab](document.querySelector('#customView'));
    const cfg = document.querySelector('#modal .g-cfg');
    if (cfg) cfg.outerHTML = googleCfgHtml();
    bindGoogleCfg();
  },
  async loadSites() {
    SD.busy = 'sites';
    SearchUI.rerender();
    const [a, b] = await Promise.all([cs.gscSites(), cs.gaProperties()]);
    SD.busy = '';
    if (a.ok) SD.sites = a;
    else App.toast('Search Console: ' + a.error, 'bad');
    if (b.ok) SD.gaProps = b.properties;
    else App.toast('Analytics: ' + b.error, 'bad');
    SearchUI.rerender();
  },
  async fetchGsc(property, days) {
    SD.busy = 'gsc';
    SearchUI.rerender();
    const r = await cs.gscFetch({ property, days });
    SD.busy = '';
    if (!r.ok) App.toast(r.error, 'bad');
    else {
      SD.state = r.state;
      SD.kw = null;
      S.cfg.gscProperty = property;
      S.cfg.gscDays = days;
      saveCfg();
      App.toast('Search Console data loaded', 'good');
    }
    SearchUI.rerender();
  },
  async fetchGa(property, days) {
    SD.busy = 'ga';
    SearchUI.rerender();
    const p = (SD.gaProps || []).find(x => x.id === property);
    const r = await cs.gaFetch({ property, days, name: p ? p.name : '' });
    SD.busy = '';
    if (!r.ok) App.toast(r.error, 'bad');
    else {
      SD.state = r.state;
      S.cfg.gaProperty = property;
      saveCfg();
      App.toast('Analytics data loaded', 'good');
    }
    SearchUI.rerender();
  },
  bindDrop(el) {
    el.addEventListener('dragover', e => {
      e.preventDefault();
      el.classList.add('drop');
    });
    el.addEventListener('dragleave', () => el.classList.remove('drop'));
    el.addEventListener('drop', e => {
      e.preventDefault();
      el.classList.remove('drop');
      const paths = [...e.dataTransfer.files].map(f => cs.pathForFile(f)).filter(Boolean);
      if (paths.length) SearchUI.importFiles(paths);
    });
  },
  async crawlList(urls) {
    if (!urls.length) return;
    S.listUrls = urls;
    modeEl.value = 'list';
    syncMode();
    App.toast(`List mode: ${urls.length} URLs loaded — click Start to crawl them`, 'good');
  },
  /* detail pane: queries for one page + URL inspection */
  async renderPage(el, r) {
    if (!(r.internal && r.kind === 'html')) {
      el.innerHTML = '<div class="muted pad">Search data is shown for internal HTML pages.</div>';
      return;
    }
    const st = SD.state || (await SearchUI.refresh());
    if (SD.queries[r.id] === undefined) {
      SD.queries[r.id] = null;
      cs.gscQueries(r.id).then(q => {
        SD.queries[r.id] = q;
        if (S.record && S.record.id === r.id && S.detailTab === 'gsc') SearchUI.renderPage(el, r);
      });
    }
    const qs = SD.queries[r.id];
    const ix = r.gscIndex;
    const has = st && st.summary && (st.summary.hasGsc || st.summary.hasGa);
    el.innerHTML = `<div class="gsc-p">${
      !has
        ? `<div class="ai-empty"><b>No Search Console or Analytics data yet</b><div class="muted">Connect Google or import a Search Console / Analytics CSV in the Search Performance tab.</div><button class="btn primary" data-goto="search">Open Search Performance</button></div>`
        : `
      <div class="kpis">${[
        ['Clicks', fmt(r.gscClicks) + (r.gscClicksPrev != null ? delta(r.gscClicks, r.gscClicksPrev) : '')],
        ['Impressions', fmt(r.gscImpr)],
        ['CTR', r.gscCtr == null ? '–' : r.gscCtr + '%'],
        ['Avg position', r.gscPos ?? '–'],
        ['Sessions (GA4)', fmt(r.gaSessions) + (r.gaSessionsPrev != null ? delta(r.gaSessions, r.gaSessionsPrev) : '')],
        ['Engagement', r.gaEngagement == null ? '–' : r.gaEngagement + '%'],
      ]
        .map(([l, v]) => `<div class="kpi"><div class="kv">${v}</div><div class="kl">${l}</div></div>`)
        .join('')}</div>
      <div class="dcols"><div><h4>Google index status ${st.gsc ? `<button class="btn small" data-act="inspect">${ix ? 'Inspect again' : 'Inspect URL'}</button>` : ''}</h4>${ix ? (ix.error ? `<div class="bad-t">${esc(ix.error)}</div>` : `<table class="tbl kv"><tr><td>Verdict</td><td class="${ix.verdict === 'PASS' ? 'good-t' : 'bad-t'}">${esc(ix.verdict || '')}</td></tr><tr><td>Coverage</td><td>${esc(ix.coverage || '')}</td></tr><tr><td>Last crawl</td><td>${esc((ix.lastCrawl || '').slice(0, 10))} ${esc(ix.crawledAs || '')}</td></tr><tr><td>Google canonical</td><td class="u">${esc(ix.googleCanonical || '')}</td></tr><tr><td>Your canonical</td><td class="u">${esc(ix.userCanonical || '')}</td></tr><tr><td>Robots / fetch</td><td>${esc(ix.robots || '')} · ${esc(ix.pageFetch || '')}</td></tr></table>`) : `<div class="muted">${st.gsc ? 'Uses the Search Console URL Inspection API (about 2,000 checks a day).' : 'Connect Search Console to inspect index status.'}</div>`}</div>
      <div><h4>Search queries for this page</h4>${qs === null ? '<div class="muted">Loading…</div>' : qs.length ? `<table class="tbl"><thead><tr><th>Query</th><th class="r">Clicks</th><th class="r">Impr.</th><th class="r">CTR</th><th class="r">Pos.</th></tr></thead><tbody>${qs.map(q => `<tr><td>${esc(q.query)}</td><td class="r">${fmt(q.clicks)}</td><td class="r">${fmt(q.impressions)}</td><td class="r">${q.ctr ?? '–'}%</td><td class="r">${q.position ?? '–'}</td></tr>`).join('')}</tbody></table>` : '<div class="muted">No query data for this page. Query-level data comes from the Search Console connection or a page + query CSV.</div>'}</div></div>`
    }</div>`;
    el.querySelectorAll('[data-goto]').forEach(b => (b.onclick = () => setTab(b.dataset.goto)));
    const ib = el.querySelector('[data-act="inspect"]');
    if (ib)
      ib.onclick = async () => {
        ib.disabled = true;
        ib.textContent = 'Inspecting…';
        const res = await cs.gscInspect({ ids: [r.id] });
        if (!res.ok) App.toast(res.error, 'bad');
        else {
          r.gscIndex = res.results[0];
        }
        SearchUI.renderPage(el, r);
      };
  },
};
window.SearchUI = SearchUI;

function lineChart(daily) {
  if (!daily || daily.length < 2) return '';
  const W = 900,
    H = 150,
    P = 28;
  const max = k => Math.max(1, ...daily.map(d => d[k]));
  const pts = k => daily.map((d, i) => `${P + (i * (W - 2 * P)) / (daily.length - 1)},${H - P - (d[k] / max(k)) * (H - 2 * P)}`).join(' ');
  return `<svg class="lchart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><polyline points="${pts('impressions')}" fill="none" stroke="#a78bfa" stroke-width="2" vector-effect="non-scaling-stroke"/><polyline points="${pts('clicks')}" fill="none" stroke="#2dd4bf" stroke-width="2.5" vector-effect="non-scaling-stroke"/>
    <text x="${P}" y="${H - 6}" class="lt">${esc(daily[0].date)}</text><text x="${W - P}" y="${H - 6}" text-anchor="end" class="lt">${esc(daily[daily.length - 1].date)}</text></svg><div class="lleg"><span><i style="background:#2dd4bf"></i>Clicks (max ${fmt(max('clicks'))}/day)</span><span><i style="background:#a78bfa"></i>Impressions (max ${fmt(max('impressions'))}/day)</span></div>`;
}

function sourcesCard(st) {
  const g = st.google || {};
  const sites = SD.sites;
  const prop = (st.gsc && st.gsc.property) || S.cfg.gscProperty || (sites && sites.suggested) || '';
  const days = S.cfg.gscDays || 28;
  const daySel = id =>
    `<select id="${id}">${[7, 28, 90, 180, 365, 480].map(d => `<option value="${d}" ${d === days ? 'selected' : ''}>Last ${d === 480 ? '16 months' : d + ' days'}</option>`).join('')}</select>`;
  let google;
  if (!g.connected)
    google = `<div class="src-row"><div><b>Google Search Console & Analytics</b><div class="muted small">Connect your Google account to pull clicks, impressions, positions, queries, index status and GA4 traffic for every crawled URL.</div></div><button class="btn primary" data-act="g-setup">Connect Google…</button></div>`;
  else {
    google = `<div class="src-row"><div><b>Google</b> <span class="good-t">● connected</span> <span class="muted small">${esc(g.email || '')}</span></div>${sites ? '' : `<button class="btn" data-act="g-load" ${SD.busy ? 'disabled' : ''}>${SD.busy === 'sites' ? 'Loading properties…' : 'Choose properties…'}</button>`}<button class="btn small" data-act="g-disc">Disconnect</button></div>`;
    if (sites)
      google += `<div class="src-row"><label class="fl grow">Search Console property<select id="gscProp">${sites.sites.map(s => `<option ${s.url === prop ? 'selected' : ''}>${esc(s.url)}</option>`).join('') || '<option value="">No properties in this account</option>'}</select></label><label class="fl">Period${daySel('gscDays')}</label><button class="btn primary" data-act="gsc-fetch" ${SD.busy ? 'disabled' : ''}>${SD.busy === 'gsc' ? 'Fetching…' : st.gsc ? 'Refresh' : 'Fetch data'}</button></div>
      <div class="src-row"><label class="fl grow">Google Analytics 4 property<select id="gaProp"><option value="">— none —</option>${(SD.gaProps || []).map(p => `<option value="${esc(p.id)}" ${p.id === (S.cfg.gaProperty || '') ? 'selected' : ''}>${esc(p.name)} · ${esc(p.account)} (${esc(p.id)})</option>`).join('')}</select></label><button class="btn primary" data-act="ga-fetch" ${SD.busy ? 'disabled' : ''}>${SD.busy === 'ga' ? 'Fetching…' : st.ga ? 'Refresh' : 'Fetch data'}</button></div>`;
    if (st.gsc)
      google += `<div class="muted small">Search Console: ${esc(st.gsc.property)} · ${esc(st.gsc.range.startDate)} → ${esc(st.gsc.range.endDate)} · ${fmt(st.gsc.pages)} pages · ${fmt(st.gsc.queries)} page/query rows</div>`;
    if (st.ga) google += `<div class="muted small">Analytics: ${esc(st.ga.name || st.ga.property)} · ${fmt(st.ga.pages)} page paths</div>`;
  }
  return `<div class="card src" id="srcCard"><div class="ai-res-h"><h4>Data sources</h4><div class="spacer"></div><button class="btn" data-act="import" ${SD.busy ? 'disabled' : ''}>${SD.busy === 'import' ? 'Importing…' : '⤓ Import files…'}</button></div>
    ${google}
    <div class="drop-hint">Drop files here: Search Console exports (CSV or the ZIP from “Export › Download CSV”), Google Analytics CSV, XML sitemaps, URL lists, keyword exports (Ahrefs, Semrush, Keyword Planner), backlink exports or any CSV with a URL column.</div>
    ${st.imports.length ? `<table class="tbl imp">${st.imports.map(i => `<tr><td><b>${esc(i.name)}</b></td><td class="muted">${esc(KIND[i.kind] || i.kind)}</td><td class="r">${fmt(i.count)} rows</td><td class="r">${['sitemap', 'urls'].includes(i.kind) ? `<button class="btn small" data-crawl-imp="${i.n}">Crawl these URLs</button>` : ''}<button class="btn small" data-rm="${i.n}">Remove</button></td></tr>`).join('')}</table>` : ''}</div>`;
}

Views.search = async function (el) {
  const st = SD.state || (await SearchUI.refresh());
  if (S.tab !== 'search') return;
  const sm = st.summary || {};
  const rows = S.rows.filter(r => r.internal && r.kind === 'html' && r.status === 200);
  const has = sm.hasGsc || sm.hasGa;
  const top = (f, sort, n = 15) => rows.filter(f).sort(sort).slice(0, n);
  const t = sm.gscTotals,
    ga = sm.gaTotals;
  const tbl = (title, list, cols, note) =>
    list.length
      ? `<div class="card"><h4>${title} <span class="muted small">${note || ''}</span></h4><table class="tbl rv-t"><thead><tr><th>Page</th>${cols.map(c => `<th class="r">${c[0]}</th>`).join('')}</tr></thead><tbody>${list.map(r => `<tr class="click" data-rid="${r.id}"><td class="u">${lnkDrill(r.url)}${r.gscQuery ? `<div class="small muted">${esc(r.gscQuery)}</div>` : ''}</td>${cols.map(c => `<td class="r">${c[1](r)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
      : '';
  const C = {
    clicks: ['Clicks', r => fmt(r.gscClicks) + (r.gscClicksPrev != null ? delta(r.gscClicks, r.gscClicksPrev) : '')],
    impr: ['Impr.', r => fmt(r.gscImpr)],
    ctr: ['CTR', r => (r.gscCtr ?? '–') + '%'],
    pos: ['Position', r => r.gscPos ?? '–'],
    sess: ['Sessions', r => fmt(r.gaSessions) + (r.gaSessionsPrev != null ? delta(r.gaSessions, r.gaSessionsPrev) : '')],
    eng: ['Engagement', r => (r.gaEngagement == null ? '–' : r.gaEngagement + '%')],
  };
  el.innerHTML = `<div class="dash">
    ${sourcesCard(st)}
    ${!S.rows.length ? '<div class="card muted">Crawl a website to match the search data to its pages. Imported files and Google data are kept when you re-crawl.</div>' : ''}
    ${
      has && S.rows.length
        ? `<div class="kpis">
      ${t ? `<div class="kpi"><div class="kv">${fmt(t.clicks)}${delta(t.clicks, t.clicksPrev)}</div><div class="kl">Google clicks</div></div><div class="kpi"><div class="kv">${fmt(t.impressions)}${delta(t.impressions, t.impressionsPrev)}</div><div class="kl">Impressions</div></div><div class="kpi"><div class="kv">${t.ctr}%</div><div class="kl">CTR</div></div><div class="kpi"><div class="kv">${t.position ?? '–'}${t.positionPrev ? delta(t.position, t.positionPrev, true) : ''}</div><div class="kl">Avg position</div></div>` : ''}
      ${ga ? `<div class="kpi"><div class="kv">${fmt(ga.sessions)}${delta(ga.sessions, ga.sessionsPrev)}</div><div class="kl">GA4 sessions</div></div><div class="kpi"><div class="kv">${fmt(ga.conversions)}</div><div class="kl">Key events</div></div>` : ''}
      ${sm.pagesNoImpr != null ? `<div class="kpi"><div class="kv warn-t">${fmt(sm.pagesNoImpr)}</div><div class="kl">Indexable pages with no impressions</div></div>` : ''}
      <div class="kpi"><div class="kv ${sm.missing && sm.missing.length ? 'bad-t' : ''}">${fmt((sm.missing || []).length)}</div><div class="kl">Pages with traffic the crawl missed</div></div>
    </div>
    ${sm.daily && sm.daily.length ? `<div class="card"><h4>Daily clicks & impressions</h4>${lineChart(sm.daily)}</div>` : ''}
    <div class="cards2"><div>
      ${tbl(
        'Top pages',
        top(
          r => r.gscClicks || r.gaSessions,
          (a, b) => (b.gscClicks || 0) - (a.gscClicks || 0) || (b.gaSessions || 0) - (a.gaSessions || 0),
        ),
        [C.clicks, C.impr, C.pos, ...(sm.hasGa ? [C.sess] : [])],
      )}
      ${tbl(
        'Striking distance',
        top(
          r => r.gscPos >= 4 && r.gscPos <= 20 && r.gscImpr >= 50,
          (a, b) => b.gscImpr - a.gscImpr,
        ),
        [C.impr, C.pos, C.clicks],
        'positions 4–20 — quickest wins',
      )}
    </div><div>
      ${tbl(
        'High impressions, low CTR',
        top(
          r => r.gscImpr >= 200 && r.gscCtr < 2 && r.gscPos <= 15,
          (a, b) => b.gscImpr - a.gscImpr,
        ),
        [C.impr, C.ctr, C.pos],
        'rewrite titles & descriptions',
      )}
      ${tbl(
        'Losing clicks',
        top(
          r => r.gscClicksDelta < 0,
          (a, b) => a.gscClicksDelta - b.gscClicksDelta,
        ),
        [C.clicks, C.pos],
        'vs the previous period',
      )}
      ${
        sm.hasGa
          ? tbl(
              'Low engagement',
              top(
                r => r.gaSessions >= 30 && r.gaEngagement < 40,
                (a, b) => b.gaSessions - a.gaSessions,
              ),
              [C.sess, C.eng],
            )
          : ''
      }
    </div></div>
    ${
      (sm.missing || []).length
        ? `<div class="card"><div class="ai-res-h"><h4>Pages with traffic the crawl didn’t find (${sm.missing.length})</h4><div class="spacer"></div><button class="btn small" data-act="crawl-missing">Crawl these URLs</button></div><table class="tbl">${sm.missing
            .slice(0, 40)
            .map(
              m =>
                `<tr><td class="u">${lnk(m.url)}</td><td class="r">${m.clicks != null ? fmt(m.clicks) + ' clicks' : ''}</td><td class="r">${m.sessions != null ? fmt(m.sessions) + ' sessions' : ''}</td></tr>`,
            )
            .join('')}</table></div>`
        : ''
    }`
        : ''
    }
    ${
      sm.notCrawledCount
        ? `<div class="card"><div class="ai-res-h"><h4>Uploaded sitemap / list URLs not crawled (${fmt(sm.notCrawledCount)})</h4><div class="spacer"></div><button class="btn small" data-act="crawl-notcrawled">Crawl these URLs</button></div><div class="small">${sm.notCrawled
            .slice(0, 30)
            .map(u => lnk(u))
            .join('<br>')}</div></div>`
        : ''
    }
  </div>`;
  const on = (sel, fn) => {
    const b = el.querySelector(sel);
    if (b) b.onclick = fn;
  };
  on('[data-act="import"]', () => SearchUI.importFiles());
  on('[data-act="g-setup"]', () => openConfig('google'));
  on('[data-act="g-load"]', () => SearchUI.loadSites());
  on('[data-act="g-disc"]', async () => {
    SD.state = await cs.googleDisconnect();
    SD.sites = null;
    SD.gaProps = null;
    SearchUI.rerender();
  });
  on('[data-act="gsc-fetch"]', () => SearchUI.fetchGsc(el.querySelector('#gscProp').value, Number(el.querySelector('#gscDays').value)));
  on('[data-act="ga-fetch"]', () => {
    const v = el.querySelector('#gaProp').value;
    if (!v) return App.toast('Choose a GA4 property', 'bad');
    SearchUI.fetchGa(v, Number(el.querySelector('#gscDays') ? el.querySelector('#gscDays').value : 28));
  });
  on('[data-act="crawl-missing"]', () => SearchUI.crawlList(sm.missing.map(m => m.url)));
  on('[data-act="crawl-notcrawled"]', async () => {
    const r = await cs.dataNotCrawled();
    SearchUI.crawlList(r.notCrawled);
  });
  el.querySelectorAll('[data-rm]').forEach(
    b =>
      (b.onclick = async () => {
        SD.state = await cs.dataRemove(Number(b.dataset.rm));
        SD.kw = null;
        SearchUI.rerender();
      }),
  );
  el.querySelectorAll('[data-crawl-imp]').forEach(
    b => (b.onclick = async () => SearchUI.crawlList(await cs.dataUrls(Number(b.dataset.crawlImp)))),
  );
  el.querySelectorAll('[data-rid]').forEach(
    n =>
      (n.onclick = () => {
        S.detailTab = 'gsc';
        App.goToRecord(Number(n.dataset.rid), 'internal');
      }),
  );
  SearchUI.bindDrop(el.querySelector('#srcCard'));
  if (st.google && st.google.connected && !SD.sites && !SD.busy) SearchUI.loadSites();
};

Views.keywords = async function (el) {
  const st = SD.state || (await SearchUI.refresh());
  if (S.tab !== 'keywords') return;
  const text = S.cfg.keywords || '';
  if (S.rows.length && SD.kw === null && !SD.kwBusy) {
    SD.kwBusy = true;
    cs.keywordsReport(text).then(r => {
      SD.kw = r;
      SD.kwBusy = false;
      if (S.tab === 'keywords') Views.keywords(el);
    });
  }
  const list = SD.kw || [];
  const counts = {};
  list.forEach(k => {
    counts[k.status] = (counts[k.status] || 0) + 1;
  });
  const ck = v => (v ? '<span class="good-t">✓</span>' : '<span class="bad-t">✗</span>');
  const kwFiles = (st.imports || []).filter(i => i.kind === 'keywords');
  el.innerHTML = `<div class="dash">
    <div class="cards2"><div class="card"><div class="ai-res-h"><h4>Target keywords</h4><div class="spacer"></div><button class="btn small" data-act="kw-import">Import keyword file…</button></div>
      <textarea id="kwText" rows="8" placeholder="One keyword per line. Optionally pin a page:\nقصص اطفال\nbedtime stories | https://example.com/bedtime">${esc(text)}</textarea>
      <div class="btnrow"><button class="btn primary" data-act="kw-save">Save & analyse</button><span class="muted small">Matches each keyword to your pages (title, H1, URL, meta, headings${S.cfg.keywords ? ', body text' : ''}) and to Search Console queries. Arabic spelling variants (أ/ا, ة/ه, ى/ي, diacritics) are matched.</span></div>
      ${kwFiles.length ? `<div class="muted small">Keyword data from: ${kwFiles.map(f => esc(f.name)).join(', ')}</div>` : ''}</div>
    <div class="card"><h4>Overview</h4>${
      list.length
        ? `<div class="kw-sum">${Object.entries(KW_STATUS)
            .filter(([k]) => counts[k])
            .map(([k, [l, c]]) => `<div><b class="${c}-t">${counts[k]}</b><span>${l}</span></div>`)
            .join('')}</div>`
        : `<div class="muted">${S.rows.length ? 'Add keywords on the left.' : 'Crawl a website first.'}</div>`
    }
      <p class="muted small">Body-text counts are measured during the crawl, so add keywords before crawling to get them. Positions come from Search Console (connected or imported) or from an imported keyword-tool export.</p></div></div>
    ${
      list.length
        ? `<div class="card"><table class="tbl kw-t"><thead><tr><th>Keyword</th><th>Status</th><th class="r">Volume</th><th class="r">Position</th><th class="r">Clicks</th><th class="r">Impr.</th><th>Best page</th><th title="Title · H1 · Meta · URL · H2">T H1 M U H2</th><th class="r">On-page</th><th>Next steps</th></tr></thead><tbody>
      ${list
        .map(k => {
          const s = KW_STATUS[k.status] || [k.status, 'muted'];
          const c = k.page ? k.page.checks : {};
          return `<tr ${k.page ? `class="click" data-rid="${k.page.id}"` : ''}><td><b>${esc(k.keyword)}</b>${k.target ? '<div class="small muted">pinned page</div>' : ''}</td><td><span class="vchip ${s[1]}">${s[0]}</span></td><td class="r">${fmt(k.volume)}</td><td class="r">${k.position ?? '–'}${k.positionSource === 'import' ? '<div class="small muted">import</div>' : ''}</td><td class="r">${fmt(k.clicks)}</td><td class="r">${fmt(k.impressions)}</td>
        <td class="u">${k.page ? (k.page.id != null ? lnkDrill(k.page.url) : lnk(k.page.url)) : '<span class="muted">—</span>'}${k.ranking.length > 1 ? `<div class="small bad-t">${k.ranking.length} URLs rank</div>` : k.rankMismatch ? '<div class="small warn-t">Google ranks another URL</div>' : ''}</td>
        <td class="ck">${k.page ? `${ck(c.title)} ${ck(c.h1)} ${ck(c.meta)} ${ck(c.url)} ${ck(c.h2)}` : ''}</td><td class="r"><b class="${k.onPage >= 70 ? 'good-t' : k.onPage >= 40 ? 'warn-t' : 'bad-t'}">${k.onPage}</b></td><td class="small">${k.todo.map(esc).join('<br>')}</td></tr>`;
        })
        .join('')}
    </tbody></table></div>`
        : SD.kwBusy
          ? '<div class="card muted">Analysing…</div>'
          : ''
    }
  </div>`;
  el.querySelector('[data-act="kw-save"]').onclick = () => {
    S.cfg.keywords = el.querySelector('#kwText').value.trim();
    saveCfg();
    SD.kw = null;
    Views.keywords(el);
    App.toast('Keywords saved');
  };
  el.querySelector('[data-act="kw-import"]').onclick = () => SearchUI.importFiles();
  el.querySelectorAll('[data-rid]').forEach(n => (n.onclick = () => App.goToRecord(Number(n.dataset.rid), 'internal')));
};

/* ---- Configuration › Google ---- */
function googleCfgHtml() {
  const g = (SD.state && SD.state.google) || {};
  return `<div class="g-cfg"><h4>Google Search Console & Analytics</h4>
    ${
      g.connected
        ? `<div class="src-row"><div><span class="good-t">● Connected</span> ${esc(g.email || '')}</div><button class="btn small" id="gDisc">Disconnect</button></div><p class="muted small">Open the <b>Search Performance</b> tab to choose properties and fetch data.</p>`
        : `
    <p class="muted">CrawlScope connects with <b>your own</b> Google Cloud OAuth client, so your data goes only between this computer and Google. One-time setup, about 5 minutes:</p>
    <ol class="g-steps"><li>Open <a href="#" data-url="https://console.cloud.google.com/projectcreate">Google Cloud Console</a> and create a project (any name).</li>
      <li>Enable the <a href="#" data-url="https://console.cloud.google.com/apis/library/searchconsole.googleapis.com">Search Console API</a>, the <a href="#" data-url="https://console.cloud.google.com/apis/library/analyticsdata.googleapis.com">Google Analytics Data API</a> and the <a href="#" data-url="https://console.cloud.google.com/apis/library/analyticsadmin.googleapis.com">Google Analytics Admin API</a>.</li>
      <li>In <a href="#" data-url="https://console.cloud.google.com/auth/branding">Google Auth Platform</a>, configure the consent screen (External) and add your Google account under <b>Audience › Test users</b>.</li>
      <li>Under <a href="#" data-url="https://console.cloud.google.com/auth/clients">Clients</a>, create an OAuth client of type <b>Desktop app</b>, then paste its client ID and secret below.</li></ol>
    <div class="g2"><label class="fl">Client ID<input id="gCid" placeholder="1234…apps.googleusercontent.com"></label><label class="fl">Client secret<input id="gSec" type="password" placeholder="GOCSPX-…"></label></div>
    <div class="btnrow"><button class="btn primary" id="gConn">Sign in with Google…</button><span class="muted small">Read-only access to Search Console and Analytics. The sign-in is stored encrypted in your macOS keychain.</span></div>`
    }</div>`;
}
function bindGoogleCfg() {
  const m = document.querySelector('#modal .g-cfg');
  if (!m) return;
  m.querySelectorAll('a[data-url]').forEach(
    a =>
      (a.onclick = e => {
        e.preventDefault();
        cs.openExternal(a.dataset.url);
      }),
  );
  const c = m.querySelector('#gConn');
  if (c)
    c.onclick = async () => {
      c.disabled = true;
      c.textContent = 'Waiting for Google sign-in in your browser…';
      const r = await cs.googleConnect({ clientId: m.querySelector('#gCid').value, clientSecret: m.querySelector('#gSec').value });
      if (!r.ok) {
        App.toast(r.error, 'bad');
        c.disabled = false;
        c.textContent = 'Sign in with Google…';
        return;
      }
      App.toast('Google connected', 'good');
      await SearchUI.refresh();
      SearchUI.rerender();
    };
  const d = m.querySelector('#gDisc');
  if (d)
    d.onclick = async () => {
      SD.state = await cs.googleDisconnect();
      SD.sites = null;
      SD.gaProps = null;
      SearchUI.rerender();
    };
}
window.googleCfgHtml = googleCfgHtml;
window.bindGoogleCfg = bindGoogleCfg;
SearchUI.refresh();
