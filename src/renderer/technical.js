'use strict';
/* Technical tab: soft 404s and crawl traps at a glance, the URL parameter inventory, out-of-stock
   products, a product feed compared with the pages, and a redirect map checked for a migration.
   Global: TECH */
/* global cs, Views, App, S, esc, lnk, lnkDrill, setTab */

const TECH = { sec: 'overview', state: null, prog: null, busy: false };
const TECH_SECTIONS = [
  ['overview', 'Overview'],
  ['params', 'URL parameters'],
  ['products', 'Products'],
  ['feed', 'Feed check'],
  ['redirects', 'Redirect map'],
];
const csvCell = v => {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
const toCsv = rows => rows.map(r => r.map(csvCell).join(',')).join('\n');
const techExport = (name, rows) => cs.exportCsv({ name, csv: toCsv(rows) }).then(p => p && App.toast('Exported ' + p, 'good'));
const issueCount = id => {
  const i = S.result && S.result.issues.find(x => x.id === id);
  return i ? i.count : 0;
};

function techOverview(t) {
  const p = t.probe;
  const probe = !p
    ? '<span class="muted">Not checked in this crawl (crawl again to check).</span>'
    : p.status === 200
      ? `<b class="bad-t">Missing pages answer 200 OK.</b> The made-up URL ${lnk(p.url)} returned 200${p.title ? ` with the title “${esc(p.title)}”` : ''}. Every broken link becomes a soft 404.`
      : p.status >= 300 && p.status < 400
        ? `<b class="warn-t">Missing pages redirect</b> (${p.status} to ${esc(p.location || '?')}). Return 404 instead.`
        : p.status === 404 || p.status === 410
          ? `<b class="good-t">Missing pages return ${p.status}.</b> Good.`
          : `A made-up URL returned ${p.status || 'no response'}.`;
  const row = (id, label, text) => {
    const n = issueCount(id);
    return `<tr class="${n ? 'click' : ''}" data-iss="${n ? id : ''}"><td><b>${label}</b><div class="muted small">${text}</div></td><td class="r"><b class="${n ? 'bad-t' : 'good-t'}">${n ? n.toLocaleString() : '✓'}</b></td></tr>`;
  };
  return `<div class="card"><h4>Missing pages</h4><p>${probe}</p></div>
    <div class="card"><h4>Technical checks in this crawl</h4><p class="muted small">Click a row to see the pages.</p><table class="tbl tech-ov">
      ${row('soft_404', 'Soft 404 pages', '200 OK pages that are really “not found” pages')}
      ${row('crawl_trap', 'Possible crawl traps', 'Repeating folders, very deep paths, many parameters, calendars')}
      ${row('url_param_explosion', 'Pages with many parameter variations', 'One path reachable under 25+ parameter combinations')}
      ${row('pag_noindex', 'Paginated pages set to noindex', 'Items listed only on deeper pages can drop out')}
      ${row('pag_canonical_first', 'Paginated pages canonicalised to page 1', 'Deeper pages may be ignored')}
      ${row('pag_next_broken', 'rel="next" to a broken page', 'The next page does not return 200')}
      ${row('pag_next_not_linked', 'Next page not linked', 'Only in rel="next", which Google no longer uses')}
      ${row('infinite_scroll', 'Infinite scroll / “Load more” without page links', 'Search engines do not scroll or click')}
      ${row('prod_out_of_stock', 'Out-of-stock products', 'See the Products section')}
      ${row('prod_discontinued', 'Discontinued products still indexable', 'Redirect or return 410')}
    </table></div>
    ${
      (t.explosions || []).length
        ? `<div class="card"><h4>Paths with the most parameter variations</h4><table class="tbl">${t.explosions
            .slice(0, 20)
            .map(x => `<tr><td class="u">${lnk(x.path)}</td><td class="r">${x.count.toLocaleString()} URLs</td></tr>`)
            .join('')}</table></div>`
        : ''
    }`;
}

function techParams(t) {
  const list = t.params || [];
  if (!list.length) return '<div class="card muted">No crawled internal URL has query parameters.</div>';
  const kinds = {
    tracking: 'Tracking',
    session: 'Session ID',
    pagination: 'Pagination',
    sort: 'Sorting',
    search: 'Site search',
    language: 'Language',
    filter: 'Filter / other',
  };
  return `<div class="card"><div class="ai-res-h"><h4>URL parameters</h4><span class="muted small">${list.length} parameters on crawled internal URLs. Indexable parameter URLs are where duplicates and wasted crawling come from.</span><div class="spacer"></div><button class="btn small" data-x="params">Export CSV</button></div>
    <table class="tbl tech-params"><thead><tr><th>Parameter</th><th>Kind</th><th class="r">URLs</th><th class="r">Values</th><th class="r">Indexable</th><th class="r">Canonicalised</th><th class="r">Errors</th><th>What to do</th></tr></thead><tbody>${list
      .map(
        p => `<tr><td><code>${esc(p.name)}</code> <span class="vchip ${p.risk === 'high' ? 'bad' : p.risk === 'medium' ? 'warn' : ''}">${p.risk}</span><div class="u small">${lnk(p.example)}</div></td>
        <td>${kinds[p.kind] || p.kind}</td><td class="r">${p.urls.toLocaleString()}</td><td class="r">${p.values.toLocaleString()}</td>
        <td class="r ${p.indexable ? 'bad-t' : ''}">${p.indexable.toLocaleString()}</td><td class="r">${p.canonicalised.toLocaleString()}</td><td class="r">${p.errors ? `<span class="bad-t">${p.errors}</span>` : 0}</td>
        <td class="small">${esc(p.advice)}</td></tr>`,
      )
      .join('')}</tbody></table></div>`;
}

function techProducts(t) {
  const P = t.products || {};
  if (!P.products)
    return '<div class="card muted">No product pages found (pages with Product structured data, or a price or availability).</div>';
  const table = (title, rows, advice) =>
    rows.length
      ? `<div class="card"><h4>${title} <span class="muted small">${rows.length}</span></h4><p class="muted small">${advice}</p><table class="tbl"><thead><tr><th>Product</th><th class="r">Price</th><th>Availability</th><th>Indexable</th><th class="r">Inlinks</th><th class="r">Clicks</th></tr></thead><tbody>${rows
          .slice(0, 500)
          .map(
            r =>
              `<tr class="click" data-url="${esc(r.url)}"><td class="u">${lnkDrill(r.url, r.title || r.url)}</td><td class="r">${esc(r.price)} ${esc(r.currency)}</td><td>${esc(r.availability || '–')}</td><td>${r.indexable ? 'yes' : '<span class="muted">no</span>'}</td><td class="r">${r.inlinks}</td><td class="r">${r.clicks ?? '–'}</td></tr>`,
          )
          .join(
            '',
          )}</tbody></table>${rows.length > 500 ? `<div class="muted small">…and ${rows.length - 500} more (export for all)</div>` : ''}</div>`
      : '';
  return `<div class="kpis k4"><div class="kpi"><div class="kv">${P.products.toLocaleString()}</div><div class="kl">Product pages</div></div>
    <div class="kpi"><div class="kv good-t">${(P.inStock || 0).toLocaleString()}</div><div class="kl">In stock</div></div>
    <div class="kpi"><div class="kv ${P.outOfStock.length ? 'warn-t' : ''}">${P.outOfStock.length.toLocaleString()}</div><div class="kl">Out of stock</div></div>
    <div class="kpi"><div class="kv ${P.discontinued.length ? 'bad-t' : ''}">${P.discontinued.length.toLocaleString()}</div><div class="kl">Discontinued</div></div></div>
    <div class="btnrow"><button class="btn small" data-x="products">Export products CSV</button></div>
    ${table('Out of stock', P.outOfStock, 'Keep these live if the product comes back: say when, link alternatives and offer a back-in-stock alert. Pages with clicks are worth keeping even if it does not return; otherwise redirect to the closest product or category.')}
    ${table('Discontinued', P.discontinued, 'Redirect (301) each one to its replacement or category, or return 410. Keep it only if it still earns links or traffic.')}
    ${table('No availability in structured data', P.noAvailability, 'Add offers.availability so Google can show stock status.')}`;
}

function techFeed() {
  const F = TECH.state && TECH.state.feed;
  const kpi = (n, l, bad) =>
    `<div class="kpi"><div class="kv ${n && bad ? 'bad-t' : ''}">${(n || 0).toLocaleString()}</div><div class="kl">${l}</div></div>`;
  const head = `<div class="card"><h4>Product feed check</h4><p class="muted">Compare your Google Merchant Center feed with the crawled pages: products whose page was not crawled, is broken or not indexable, or shows another price or availability than the feed. Use the XML feed (with <code>g:</code> fields) or a CSV / TSV with a link column.</p>
    <div class="btnrow"><button class="btn primary" data-act="feed-file" ${S.result ? '' : 'disabled'}>Choose feed file…</button>${S.result ? '' : '<span class="muted small">Crawl the site first.</span>'}</div></div>`;
  if (!F) return head;
  const bad = F.rows.filter(r => r.problems.length);
  return `${head}<div class="kpis">${kpi(F.items, 'Products in the feed')}${kpi(F.ok, 'Match their page')}${kpi(F.notCrawled, 'Page not crawled', 1)}${kpi(F.broken, 'Page broken', 1)}${kpi(F.notIndexable, 'Not indexable', 1)}${kpi(F.priceMismatch, 'Price differs', 1)}${kpi(F.availabilityMismatch, 'Availability differs', 1)}</div>
    <div class="card"><div class="ai-res-h"><h4>Products with problems <span class="muted small">${bad.length}</span></h4><span class="muted small">${esc(F.name)} · ${new Date(F.checkedAt).toLocaleString()}</span><div class="spacer"></div><button class="btn small" data-x="feed">Export CSV</button></div>
    ${
      bad.length
        ? `<table class="tbl"><thead><tr><th>Product</th><th>Feed</th><th>Page</th><th>Problems</th></tr></thead><tbody>${bad
            .slice(0, 400)
            .map(
              r =>
                `<tr><td class="u"><b>${esc(r.title || r.id)}</b><div class="small">${lnk(r.link)}</div></td><td class="small">${esc(r.feedPrice)}<br>${esc(r.feedAvailability)}</td><td class="small">${esc(r.pagePrice || '–')}<br>${esc(r.pageAvailability || '–')}</td><td class="small bad-t">${r.problems.map(esc).join('<br>')}</td></tr>`,
            )
            .join(
              '',
            )}</tbody></table>${bad.length > 400 ? `<div class="muted small">…and ${bad.length - 400} more (export for all)</div>` : ''}`
        : '<p class="good-t">Every product in the feed matches its page.</p>'
    }</div>`;
}

function techRedirects() {
  const R = TECH.state && TECH.state.redirects;
  const run = TECH.prog;
  const head = `<div class="card"><h4>Redirect map check (site migration)</h4><p class="muted">Paste or load your redirect map: one <code>old URL, new URL</code> pair per line (CSV, TSV or “old -> new”; the new URL is optional). Each old URL is followed hop by hop, the way the crawl requests pages, and checked: it must redirect with 301 / 308, in one hop, to the URL in the map, which must return 200.</p>
    <textarea id="techMap" class="tech-map" spellcheck="false" placeholder="https://old.example.com/about, https://www.example.com/about-us&#10;https://old.example.com/contact, https://www.example.com/contact"></textarea>
    <div class="btnrow">${
      run
        ? `<span class="spin"></span><span>Checked ${run.done.toLocaleString()} of ${run.total.toLocaleString()}</span><button class="btn small" data-act="red-stop">Stop</button>`
        : '<button class="btn primary" data-act="red-run">Check redirects</button><button class="btn" data-act="red-file">Load a file…</button>'
    }</div></div>`;
  if (!R) return head;
  const s = R.summary;
  const kpi = (n, l, bad) =>
    `<div class="kpi"><div class="kv ${n && bad === 1 ? 'bad-t' : n && bad === 0 ? 'good-t' : ''}">${(n || 0).toLocaleString()}</div><div class="kl">${l}</div></div>`;
  const bad = R.results.filter(r => !r.ok);
  return `${head}<div class="kpis">${kpi(s.total, 'URLs checked')}${kpi(s.ok, 'Correct', 0)}${kpi(s.noRedirect, 'Do not redirect', 1)}${kpi(s.wrongTarget, 'Wrong target', 1)}${kpi(s.chains, 'Chains', 1)}${kpi(s.temporary, 'Temporary (302/307)', 1)}${kpi(s.brokenTarget, 'Broken target', 1)}${kpi(s.loops, 'Loops', 1)}</div>
    <div class="card"><div class="ai-res-h"><h4>Redirects with problems <span class="muted small">${bad.length}</span></h4><span class="muted small">${R.stopped ? 'Stopped early · ' : ''}${new Date(R.checkedAt).toLocaleString()}</span><div class="spacer"></div><button class="btn small" data-x="redirects">Export CSV</button></div>
    ${
      bad.length
        ? `<table class="tbl"><thead><tr><th>Old URL</th><th>Ends on</th><th>Chain</th><th>Problems</th></tr></thead><tbody>${bad
            .slice(0, 500)
            .map(
              r =>
                `<tr><td class="u">${lnk(r.from)}${r.expected ? `<div class="small muted">expected ${esc(r.expected)}</div>` : ''}</td><td class="u">${lnk(r.final)} <b class="${r.finalStatus === 200 ? 'good-t' : 'bad-t'}">${r.finalStatus || '–'}</b></td><td class="small">${r.chain.map(c => c.status || '×').join(' → ')}</td><td class="small bad-t">${r.problems.map(esc).join('<br>')}</td></tr>`,
            )
            .join(
              '',
            )}</tbody></table>${bad.length > 500 ? `<div class="muted small">…and ${bad.length - 500} more (export for all)</div>` : ''}`
        : '<p class="good-t">Every URL redirects correctly.</p>'
    }</div>`;
}

Views.tech = async function (el) {
  TECH.state = await cs.techState();
  if (TECH.state.running && !TECH.prog) TECH.prog = TECH.state.running;
  if (S.tab !== 'tech') return;
  const t = (S.result && S.result.technical) || null;
  const needCrawl = ['overview', 'params', 'products'].includes(TECH.sec) && !t;
  const body = needCrawl
    ? '<div class="card muted">Crawl a website (or open a saved crawl) to see these checks. The redirect map check works without a crawl.</div>'
    : {
        overview: () => techOverview(t),
        params: () => techParams(t),
        products: () => techProducts(t),
        feed: techFeed,
        redirects: techRedirects,
      }[TECH.sec]();
  const keep = el.querySelector('#techMap') ? el.querySelector('#techMap').value : TECH.mapText || '';
  el.innerHTML = `<div class="dash"><div class="cu-pills tech-pills">${TECH_SECTIONS.map(([k, l]) => `<button class="cu-pill ${TECH.sec === k ? 'on' : ''}" data-sec="${k}">${l}</button>`).join('')}</div>${body}</div>`;
  const map = el.querySelector('#techMap');
  if (map) {
    map.value = keep;
    map.oninput = () => (TECH.mapText = map.value);
  }
  const on = (sel, fn) => el.querySelectorAll(sel).forEach(b => (b.onclick = e => (e.preventDefault(), fn(b))));
  on('[data-sec]', b => {
    TECH.sec = b.dataset.sec;
    Views.tech(el);
  });
  on('[data-iss]', b => b.dataset.iss && App.openIssue(b.dataset.iss));
  on('[data-act="feed-file"]', async () => {
    const f = await cs.techPick({ kind: 'feed' });
    if (!f.ok) return App.toast(f.error, 'bad');
    if (!f.file) return;
    App.toast('Checking the feed…');
    const r = await cs.techFeed({ name: f.file.name, text: f.file.text });
    if (!r.ok) return App.toast(r.error, 'bad');
    App.toast(`Checked ${r.report.items.toLocaleString()} products`, 'good');
    Views.tech(el);
  });
  on('[data-act="red-file"]', async () => {
    const f = await cs.techPick({ kind: 'redirects' });
    if (!f.ok) return App.toast(f.error, 'bad');
    if (!f.file) return;
    TECH.mapText = f.file.text;
    TECH.mapName = f.file.name;
    el.querySelector('#techMap').value = f.file.text;
  });
  on('[data-act="red-run"]', async () => {
    const text = el.querySelector('#techMap').value;
    TECH.mapText = text;
    const r = await cs.techRedirectsStart({ text, name: TECH.mapName || 'pasted map' });
    if (!r.ok) return App.toast(r.error, 'bad');
    TECH.prog = { done: 0, total: r.total };
    Views.tech(el);
  });
  on('[data-act="red-stop"]', () => cs.techRedirectsStop());
  on('[data-url]', b => {
    const r = S.rows.find(x => x.url === b.dataset.url);
    if (r && typeof Explorer !== 'undefined') Explorer.open(r.id);
  });
  on('[data-x]', b => {
    const k = b.dataset.x;
    if (k === 'params')
      techExport('url-parameters.csv', [
        ['parameter', 'kind', 'risk', 'urls', 'values', 'paths', 'indexable', 'canonicalised', 'noindex', 'errors', 'example', 'advice'],
        ...t.params.map(p => [
          p.name,
          p.kind,
          p.risk,
          p.urls,
          p.values,
          p.paths,
          p.indexable,
          p.canonicalised,
          p.noindex,
          p.errors,
          p.example,
          p.advice,
        ]),
      ]);
    if (k === 'products') {
      const P = t.products;
      const rows = [
        ...P.outOfStock.map(r => ['out of stock', r]),
        ...P.discontinued.map(r => ['discontinued', r]),
        ...P.noAvailability.map(r => ['no availability', r]),
      ];
      techExport('products-availability.csv', [
        ['group', 'url', 'title', 'price', 'currency', 'availability', 'indexable', 'inlinks', 'clicks', 'impressions'],
        ...rows.map(([g, r]) => [g, r.url, r.title, r.price, r.currency, r.availability, r.indexable, r.inlinks, r.clicks, r.impressions]),
      ]);
    }
    if (k === 'feed') {
      const F = TECH.state.feed;
      techExport('feed-check.csv', [
        [
          'id',
          'title',
          'feed link',
          'feed price',
          'feed availability',
          'page url',
          'status',
          'page price',
          'page availability',
          'problems',
        ],
        ...F.rows.map(r => [
          r.id,
          r.title,
          r.link,
          r.feedPrice,
          r.feedAvailability,
          r.pageUrl,
          r.status,
          r.pagePrice,
          r.pageAvailability,
          r.problems.join('; '),
        ]),
      ]);
    }
    if (k === 'redirects') {
      const R = TECH.state.redirects;
      techExport('redirect-check.csv', [
        ['old url', 'expected', 'final url', 'final status', 'hops', 'chain', 'ok', 'problems'],
        ...R.results.map(r => [
          r.from,
          r.expected,
          r.final,
          r.finalStatus,
          r.hops,
          r.chain.map(c => `${c.status} ${c.url}`).join(' -> '),
          r.ok,
          r.problems.join('; '),
        ]),
      ]);
    }
  });
};

cs.onTechRedirectsProgress(p => {
  TECH.prog = p;
  const box = document.querySelector('#customView .tech-map + .btnrow span:nth-child(2)');
  if (box) box.textContent = `Checked ${p.done.toLocaleString()} of ${p.total.toLocaleString()}`;
});
cs.onTechRedirectsDone(r => {
  TECH.prog = null;
  if (r.error) App.toast('Redirect check failed: ' + r.error, 'bad');
  else
    App.toast(
      `Redirect check done: ${r.report.summary.ok.toLocaleString()} of ${r.report.summary.total.toLocaleString()} correct`,
      r.report.summary.ok === r.report.summary.total ? 'good' : 'bad',
    );
  if (S.tab === 'tech') Views.tech(document.querySelector('#customView'));
});
window.TECH = TECH;
window.techGo = sec => {
  TECH.sec = sec;
  setTab('tech');
};
