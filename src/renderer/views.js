'use strict';
/* Non-grid views: dashboard, AI readiness, site structure, crawl graph + chart helpers. Global: Views */

const PALETTE = { good: '#10b981', warn: '#f59e0b', bad: '#ef4444', info: '#3b82f6', muted: '#94a3b8', violet: '#8b5cf6', teal: '#14b8a6' };
const STATUS_COLORS = {
  '2xx': PALETTE.good,
  '3xx': PALETTE.info,
  '4xx': PALETTE.bad,
  '5xx': '#b91c1c',
  Blocked: PALETTE.violet,
  'No response': PALETTE.muted,
};

const Charts = {
  /** A 0–100 score ring. A null score (not worked out yet) shows an empty ring with a dash, not a red 0. */
  ring(score, label, sub) {
    const none = score == null;
    const s = score || 0;
    const c = s >= 80 ? PALETTE.good : s >= 50 ? PALETTE.warn : PALETTE.bad;
    const len = none ? 0 : (s / 100) * 251.3;
    return `<div class="ring"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" class="ring-bg"/>${none ? '' : `<circle cx="50" cy="50" r="40" fill="none" stroke="${c}" stroke-width="9" stroke-linecap="round" stroke-dasharray="${len} 251.3" transform="rotate(-90 50 50)"/>`}<text x="50" y="57" text-anchor="middle">${none ? '–' : s}</text></svg><div class="ring-l">${esc(label)}</div>${sub ? `<div class="ring-s">${esc(sub)}</div>` : ''}</div>`;
  },
  donut(entries) {
    const total = entries.reduce((a, e) => a + e[1], 0) || 1;
    let acc = 0;
    let arcs = '';
    for (const [, v, col] of entries) {
      if (!v) continue;
      const a0 = (acc / total) * Math.PI * 2 - Math.PI / 2;
      acc += v;
      const a1 = (acc / total) * Math.PI * 2 - Math.PI / 2;
      const large = a1 - a0 > Math.PI ? 1 : 0;
      const p = (a, r) => [50 + r * Math.cos(a), 50 + r * Math.sin(a)];
      const [x0, y0] = p(a0, 42),
        [x1, y1] = p(a1, 42),
        [x2, y2] = p(a1, 26),
        [x3, y3] = p(a0, 26);
      arcs +=
        v === total
          ? `<circle cx="50" cy="50" r="34" fill="none" stroke="${col}" stroke-width="16"/>`
          : `<path d="M${x0},${y0} A42,42 0 ${large} 1 ${x1},${y1} L${x2},${y2} A26,26 0 ${large} 0 ${x3},${y3} Z" fill="${col}"/>`;
    }
    const legend = entries.map(([l, v, col]) => `<div class="lg"><i style="background:${col}"></i>${esc(l)}<b>${v}</b></div>`).join('');
    return `<div class="donut"><svg viewBox="0 0 100 100">${arcs || '<circle cx="50" cy="50" r="34" fill="none" class="ring-bg" stroke-width="16"/>'}<text x="50" y="54" text-anchor="middle" class="donut-t">${total === 1 && !acc ? 0 : total}</text></svg><div class="legend">${legend}</div></div>`;
  },
  bars(entries, color) {
    const max = Math.max(1, ...entries.map(e => e[1]));
    return (
      '<div class="hbars">' +
      entries
        .map(
          ([l, v, col]) =>
            `<div class="hb"><span class="hb-l">${esc(l)}</span><span class="hb-t"><span class="hb-f" style="width:${(v / max) * 100}%;background:${col || color || PALETTE.teal}"></span></span><span class="hb-v">${v}</span></div>`,
        )
        .join('') +
      '</div>'
    );
  },
};

const Views = {
  dashboard(el, S) {
    const res = S.result;
    const rows = S.rows;
    const internal = rows.filter(r => r.internal);
    const html = internal.filter(r => r.kind === 'html');
    const status = {};
    for (const r of internal) {
      const k = r.blockedByRobots ? 'Blocked' : !r.status ? 'No response' : Math.floor(r.status / 100) + 'xx';
      status[k] = (status[k] || 0) + 1;
    }
    const depth = {};
    for (const r of html)
      if (r.status === 200) {
        const d = r.depth == null ? 'Orphan' : r.depth > 9 ? '10+' : String(r.depth);
        depth[d] = (depth[d] || 0) + 1;
      }
    const kinds = {};
    for (const r of internal) kinds[r.kind || 'other'] = (kinds[r.kind || 'other'] || 0) + 1;
    const idx = html.filter(r => r.indexable).length;
    const rt = html.filter(r => r.status === 200).map(r => r.responseTime || 0);
    const avgRt = rt.length ? Math.round(rt.reduce((a, b) => a + b, 0) / rt.length) : 0;
    const resp = { '<250ms': 0, '250–500ms': 0, '0.5–1s': 0, '1–2s': 0, '>2s': 0 };
    rt.forEach(t => resp[t < 250 ? '<250ms' : t < 500 ? '250–500ms' : t < 1000 ? '0.5–1s' : t < 2000 ? '1–2s' : '>2s']++);
    const issues = res ? res.issues : [];
    const hi = issues.filter(i => i.priority === 'high' && i.type === 'issue');
    const ai = res ? res.siteAI : null;
    const empty = !rows.length;

    el.innerHTML = `<div class="dash">
      ${
        empty
          ? `<div class="hero"><h2>Crawl a website to begin</h2><p>Enter a URL above and press <b>Start</b>. CrawlScope audits technical SEO, on-page content, links, structured data and AI-search readiness (GEO, AEO and AI Overviews).</p>
        <div class="hero-grid"><div><b>Spider</b><span>Follow links from a start URL, plus XML sitemaps</span></div><div><b>List</b><span>Audit a pasted or uploaded list of URLs</span></div><div><b>Sitemap</b><span>Audit every URL in an XML sitemap</span></div><div><b>JS rendering</b><span>Render pages in Chromium to compare raw vs rendered</span></div></div></div>`
          : ''
      }
      <div class="kpis">
        <div class="kpi"><div class="kv">${internal.length.toLocaleString()}</div><div class="kl">Internal URLs</div></div>
        <div class="kpi"><div class="kv">${html.length.toLocaleString()}</div><div class="kl">HTML pages</div></div>
        <div class="kpi"><div class="kv good-t">${idx.toLocaleString()}</div><div class="kl">Indexable</div></div>
        <div class="kpi"><div class="kv warn-t">${(html.length - idx).toLocaleString()}</div><div class="kl">Non-indexable</div></div>
        <div class="kpi"><div class="kv bad-t">${hi.reduce((a, i) => a + i.count, 0).toLocaleString()}</div><div class="kl">High-priority issues</div></div>
        <div class="kpi"><div class="kv">${avgRt} <small>ms</small></div><div class="kl">Avg response</div></div>
      </div>
      <div class="rings card">${Charts.ring(res ? res.health : null, 'SEO Health', res ? '' : 'after the crawl')}${Charts.ring(ai ? ai.avgGeo : null, 'GEO', ai ? 'Generative engines' : 'after the crawl')}${Charts.ring(ai ? ai.avgAeo : null, 'AEO', ai ? 'Answer engines' : 'after the crawl')}${Charts.ring(ai ? ai.avgAio : null, 'AIO', ai ? 'AI Overviews' : 'after the crawl')}</div>
      ${siteFilesCard(S)}
      ${window.AIUI ? AIUI.dashCard() : ''}
      <div class="cards3">
        <div class="card"><h4>Status codes</h4>${Charts.donut(
          Object.entries(status)
            .sort()
            .map(([k, v]) => [k, v, STATUS_COLORS[k] || PALETTE.muted]),
        )}</div>
        <div class="card"><h4>Crawl depth</h4>${Charts.bars(
          Object.entries(depth).sort((a, b) => (a[0] === 'Orphan') - (b[0] === 'Orphan') || parseInt(a[0]) - parseInt(b[0])),
          PALETTE.teal,
        )}</div>
        <div class="card"><h4>Response time</h4>${Charts.bars(Object.entries(resp), PALETTE.info)}</div>
      </div>
      <div class="cards2">
        <div class="card"><h4>Top issues ${res ? '' : '<small>(full analysis runs when the crawl ends)</small>'}</h4>
          <div class="toplist">${
            issues
              .slice(0, 12)
              .map(
                i =>
                  `<div class="ti" data-issue="${i.id}"><span class="pri ${i.priority}">${i.priority}</span><span class="ti-n">${esc(i.name)}</span><span class="ti-t ${i.type}">${i.type}</span><b>${i.count}</b></div>`,
              )
              .join('') || '<div class="muted">No issues yet.</div>'
          }</div></div>
        <div class="card"><h4>Content types</h4>${Charts.donut(Object.entries(kinds).map(([k, v], i) => [k.toUpperCase(), v, [PALETTE.teal, PALETTE.info, PALETTE.violet, PALETTE.warn, PALETTE.good, PALETTE.muted, PALETTE.bad][i % 7]]))}
          ${
            res
              ? `<h4 style="margin-top:14px">Site files</h4><div class="checks">
            ${check(res.site.robotsStatus === 200, 'robots.txt', res.site.robotsStatus === 200 ? 'found' : 'HTTP ' + (res.site.robotsStatus || 'error'))}
            ${check(
              res.site.sitemaps.some(s => s.status === 200 && !s.error),
              'XML sitemap',
              `${res.site.sitemaps.length} file(s), ${res.site.sitemapUrlCount} URLs`,
            )}
            ${check(res.site.llmsTxt && res.site.llmsTxt.found, 'llms.txt', res.site.llmsTxt && res.site.llmsTxt.found ? 'found' : 'missing')}
          </div>`
              : ''
          }</div>
      </div></div>`;
    el.querySelectorAll('[data-issue]').forEach(n => n.addEventListener('click', () => App.openIssue(n.dataset.issue)));
    if (window.AIUI) AIUI.bind(el);
    const vr = el.querySelector('[data-act="view-robots"]');
    if (vr) vr.onclick = () => App.modal('robots.txt', `<pre class="code robots-pre">${esc(S.site.robotsTxt || '(empty)')}</pre>`);
    el.querySelectorAll('[data-goto]').forEach(
      b =>
        (b.onclick = e => {
          e.preventDefault();
          setTab(b.dataset.goto);
        }),
    );
    el.querySelectorAll('.sf a[data-url]').forEach(a => (a.onclick = () => cs.openExternal(a.dataset.url)));
  },

  aiready(el, S) {
    const res = S.result;
    if (!res) {
      el.innerHTML =
        '<div class="dash"><div class="hero"><h2>AI Search Readiness</h2><p>Run a crawl to see how visible this site is to ChatGPT, Claude, Perplexity, Gemini, Copilot and Google AI Overviews. The site-level analysis runs when the crawl finishes (or use Crawl › Re-run Analysis).</p></div></div>';
      return;
    }
    const ai = res.siteAI;
    const l = ai.llmsTxt;
    const pct = n => (ai.pagesAnalysed ? Math.round((n / ai.pagesAnalysed) * 100) + '%' : '–');
    const distRow = (k, label) =>
      Charts.bars(
        ['0–19', '20–39', '40–59', '60–79', '80–100'].map((b, i) => [
          b,
          ai.distribution[k][i],
          [PALETTE.bad, '#f97316', PALETTE.warn, '#84cc16', PALETTE.good][i],
        ]),
      );
    el.innerHTML = `<div class="dash">
      <div class="rings card">${Charts.ring(ai.avgGeo, 'GEO', 'Cited by generative engines')}${Charts.ring(ai.avgAeo, 'AEO', 'Featured snippets & voice')}${Charts.ring(ai.avgAio, 'AIO', 'Google AI Overviews')}
        <div class="ring-note"><b>${ai.pagesAnalysed}</b> indexable-candidate pages analysed.<br>${ai.criticalBlocked.length ? `<span class="bad-t">⚠ Key AI search bots blocked: ${ai.criticalBlocked.join(', ')}</span>` : '<span class="good-t">✓ Key AI search bots can crawl the site</span>'}</div></div>
      <div class="cards2">
        <div class="card"><h4>AI crawler access (robots.txt)</h4>
          <table class="tbl"><thead><tr><th>Bot</th><th>Owner</th><th>Used for</th><th>Status</th><th class="r">Pages</th></tr></thead><tbody>
          ${ai.bots.map(b => `<tr><td><b>${esc(b.token)}</b>${b.critical ? ' <span class="chip">key</span>' : ''}</td><td>${esc(b.owner)}</td><td class="muted">${esc(b.purpose)}</td><td><span class="st ${b.status === 'Allowed' ? 'good-t' : b.status === 'Blocked' ? 'bad-t' : 'warn-t'}">${b.status}</span>${b.named ? ' <span class="chip">named</span>' : ''}</td><td class="r">${b.pagesAllowedPct}%</td></tr>`).join('')}
          </tbody></table></div>
        <div>
          <div class="card"><h4>llms.txt</h4>
            <div class="checks">${check(l.found, '/llms.txt', l.found ? `${l.links} links, ${l.sections} sections` : 'Not found')}
            ${l.found ? (l.notes.length ? l.notes.map(n => check(false, n, '')).join('') : check(true, 'Valid structure', 'H1, summary, sections and links')) : ''}
            ${check(ai.llmsFullTxt.found, '/llms-full.txt', ai.llmsFullTxt.found ? 'found' : 'optional')}</div>
            <div class="btnrow"><button class="btn" id="llmsPreview">Preview generated llms.txt</button><button class="btn primary" id="llmsSave">Save llms.txt…</button></div></div>
          <div class="card"><h4>Site-wide AI signals</h4><div class="checks">
            ${check(ai.orgSchema, 'Organization / LocalBusiness schema', ai.orgSchema ? 'entity defined' : 'missing — brand entity unclear')}
            ${check(ai.websiteSchema, 'WebSite schema', ai.websiteSchema ? 'present' : 'missing')}
            ${check(ai.faqPages > 0, 'FAQ / QA schema pages', `${ai.faqPages} pages`)}
            ${check(ai.questionPages > 0, 'Pages with question headings', `${ai.questionPages} (${pct(ai.questionPages)})`)}
            ${check(ai.authoredPages / Math.max(1, ai.pagesAnalysed) >= 0.5, 'Pages with author', `${ai.authoredPages} (${pct(ai.authoredPages)})`)}
            ${check(ai.datedPages / Math.max(1, ai.pagesAnalysed) >= 0.5, 'Pages with dates', `${ai.datedPages} (${pct(ai.datedPages)})`)}
            ${check(ai.jsDependentPages === 0, 'JavaScript-dependent pages', `${ai.jsDependentPages}`)}
            ${check(ai.snippetRestricted === 0, 'Snippet-restricted pages', `${ai.snippetRestricted}`)}
          </div><div class="muted small">Schema types found: ${esc(ai.schemaTypes.join(', ') || 'none')}</div></div>
        </div>
      </div>
      <div class="cards3">
        <div class="card"><h4>GEO score distribution</h4>${distRow('geo')}</div>
        <div class="card"><h4>AEO score distribution</h4>${distRow('aeo')}</div>
        <div class="card"><h4>AIO score distribution</h4>${distRow('aio')}</div>
      </div>
      <div class="card"><h4>Top recommendations (by total impact)</h4>
        <table class="tbl"><thead><tr><th>Area</th><th>Signal</th><th>Recommendation</th><th class="r">Pages</th></tr></thead><tbody>
        ${ai.topRecommendations.map(r => `<tr><td><span class="chip ${r.group}">${r.group.toUpperCase()}</span></td><td><b>${esc(r.label)}</b></td><td>${esc(r.tip)}</td><td class="r">${r.pages}</td></tr>`).join('') || '<tr><td colspan=4>Nothing to recommend 🎉</td></tr>'}
        </tbody></table></div>
      <div class="cards2">
        <div class="card"><h4>Most AI-ready pages</h4>${pageList(ai.best)}</div>
        <div class="card"><h4>Least AI-ready pages</h4>${pageList(ai.worst)}</div>
      </div></div>`;
    el.querySelectorAll('[data-rid]').forEach(n => n.addEventListener('click', () => App.goToRecord(Number(n.dataset.rid), 'ai')));
    el.querySelector('#llmsSave').onclick = () => cs.exportLlms().then(p => p && App.toast('Saved ' + p));
    el.querySelector('#llmsPreview').onclick = async () => {
      const t = await cs.llmsPreview();
      App.modal('Generated llms.txt', `<pre class="code">${esc(t)}</pre>`);
    };
  },

  structure(el, S) {
    const pages = S.rows.filter(r => r.internal && r.kind === 'html');
    if (!pages.length) {
      el.innerHTML =
        '<div class="dash"><div class="hero"><h2>Site Structure</h2><p>The directory tree appears here as URLs are crawled.</p></div></div>';
      return;
    }
    const root = { name: '/', children: new Map(), pages: [], total: 0, ok: 0, issues: 0, geo: 0, geoN: 0 };
    for (const p of pages) {
      let u;
      try {
        u = new URL(p.url);
      } catch {
        continue;
      }
      const parts = [u.host, ...u.pathname.split('/').filter(Boolean)];
      let node = root;
      for (let i = 0; i < parts.length; i++) {
        node.total++;
        if (p.status === 200) node.ok++;
        node.issues += (p.issues || []).length;
        if (p.ai) {
          node.geo += p.ai.geo;
          node.geoN++;
        }
        if (!node.children.has(parts[i]))
          node.children.set(parts[i], { name: parts[i], children: new Map(), pages: [], total: 0, ok: 0, issues: 0, geo: 0, geoN: 0 });
        node = node.children.get(parts[i]);
      }
      node.total++;
      if (p.status === 200) node.ok++;
      node.issues += (p.issues || []).length;
      if (p.ai) {
        node.geo += p.ai.geo;
        node.geoN++;
      }
      node.pages.push(p);
    }
    const max = root.total;
    const render = (n, depth) => {
      const kids = [...n.children.values()].sort((a, b) => b.total - a.total);
      const self = n.pages
        .map(
          p =>
            `<div class="tp" data-rid="${p.id}"><span class="pill ${p.status === 200 ? 'good' : p.status < 400 ? 'warn' : 'bad'}">${p.status}</span> ${esc(p.title || p.url)}</div>`,
        )
        .join('');
      const g = n.geoN ? Math.round(n.geo / n.geoN) : null;
      const head = `<span class="tn">${esc(n.name)}</span><span class="tbar"><i style="width:${(n.total / max) * 100}%"></i></span><span class="tc">${n.total}</span><span class="tc muted">${n.issues} issues</span>${g != null ? `<span class="score ${scoreClass(g)}">${g}</span>` : ''}`;
      if (!kids.length) return `<div class="tleaf"><div class="trow">${head}</div>${self}</div>`;
      return `<details ${depth < 2 ? 'open' : ''}><summary>${head}</summary><div class="tkids">${self}${kids.map(k => render(k, depth + 1)).join('')}</div></details>`;
    };
    el.innerHTML = `<div class="dash"><div class="card"><h4>Directory tree <small>(pages · issues · avg GEO score)</small></h4><div class="tree">${[...root.children.values()].map(c => render(c, 0)).join('')}</div></div></div>`;
    el.querySelectorAll('[data-rid]').forEach(n =>
      n.addEventListener('click', e => {
        e.stopPropagation();
        App.goToRecord(Number(n.dataset.rid), 'internal');
      }),
    );
  },

  topics(el, S) {
    const t = S.result && S.result.site && S.result.site.topics;
    if (!t || !t.clusters) {
      el.innerHTML = `<div class="dash"><div class="hero"><h2>Topics</h2><p>${S.state === 'running' ? 'Topics are worked out when the crawl finishes.' : 'Crawl a site to group its pages by topic.'}</p></div></div>`;
      return;
    }
    const by = id => S.byId.get(id);
    const n = v => (v == null ? '–' : Number(v).toLocaleString());
    const link = id => {
      const r = by(id);
      return r ? `<a href="#" data-rid="${r.id}" title="${esc(r.url)}">${esc(r.title || prettyUrl(r.url))}</a>` : '';
    };
    const hasGsc = t.clusters.some(c => c.impressions);
    el.innerHTML = `<div class="dash">
      <div class="card"><h4>Topic clusters <small>${n(t.clusters.length)} clusters · ${n(t.pages)} indexable pages · ${n(t.unclustered)} on a topic of their own</small></h4>
      <p class="muted small">Pages grouped by what their titles, headings and text are about. Each cluster should have one strong main page (the hub) that links to the others.</p>
      <table class="seg-t"><thead><tr><th>Topic</th><th>Pages</th><th>Main page (most link equity)</th><th>Avg words</th><th>Avg inlinks</th>${hasGsc ? '<th>Clicks</th><th>Impressions</th>' : ''}</tr></thead><tbody>${t.clusters
        .slice(0, 150)
        .map(
          c =>
            `<tr data-cl="${c.id}"><td><b>${esc(c.label)}</b></td><td>${n(c.size)}</td><td class="u">${link(c.hub)}</td><td>${n(c.avgWords)}</td><td${c.avgInlinks < 2 ? ' class="warnc"' : ''}>${c.avgInlinks}</td>${hasGsc ? `<td>${n(c.clicks)}</td><td>${n(c.impressions)}</td>` : ''}</tr><tr class="cl-pages" data-clp="${c.id}" hidden><td colspan="7">${c.sample.map(link).join('<br>')}${c.size > c.sample.length ? `<br><span class="muted">…and ${c.size - c.sample.length} more</span>` : ''}</td></tr>`,
        )
        .join('')}</tbody></table></div>
      <div class="card"><h4>Pages competing for the same topic <small>${n(t.pairs.length)} pairs</small></h4>
      ${
        t.pairs.length
          ? `<table class="seg-t"><thead><tr><th>Page</th><th>Competes with</th><th>Overlap</th></tr></thead><tbody>${t.pairs
              .slice(0, 50)
              .map(p => `<tr><td class="u">${link(p.a)}</td><td class="u">${link(p.b)}</td><td>${p.sim}%</td></tr>`)
              .join(
                '',
              )}</tbody></table>${t.pairs.length > 50 ? '<p class="muted small">See all in Issues › Pages competing for the same topic.</p>' : ''}`
          : '<p class="muted">No two pages cover nearly the same topic.</p>'
      }</div>
      <div class="card"><h4>Internal link opportunities <small>${n(t.opportunities.length)} suggested links</small></h4>
      <p class="muted small">Related pages that don’t link to weakly linked pages yet. Adding these links passes authority to the pages that need it and helps visitors find them.</p>
      ${
        t.opportunities.length
          ? `<table class="seg-t"><thead><tr><th>Add a link on</th><th>Linking to</th><th>Relatedness</th></tr></thead><tbody>${t.opportunities
              .slice(0, 50)
              .map(o => `<tr><td class="u">${link(o.from)}</td><td class="u">${link(o.to)}</td><td>${o.sim}%</td></tr>`)
              .join(
                '',
              )}</tbody></table>${t.opportunities.length > 50 ? '<p class="muted small">See all, with suggested link text, in Issues › Internal link opportunities.</p>' : ''}`
          : '<p class="muted">Related pages already link to each other.</p>'
      }</div></div>`;
    el.querySelectorAll('[data-rid]').forEach(a =>
      a.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();
        Explorer.open(Number(a.dataset.rid));
      }),
    );
    el.querySelectorAll('[data-cl]').forEach(tr =>
      tr.addEventListener('click', () => {
        const p = el.querySelector(`[data-clp="${tr.dataset.cl}"]`);
        p.hidden = !p.hidden;
      }),
    );
  },

  logs(el, S) {
    const L = S.result && S.result.site && S.result.site.logSummary;
    if (!L || L.error) {
      el.innerHTML = `<div class="dash"><div class="hero"><h2>Server logs</h2>
        <p>See what Googlebot, Bingbot and AI crawlers (GPTBot, ClaudeBot, PerplexityBot…) really request: which pages they visit and how often, the errors they get, crawl budget spent on redirects and junk URLs, pages they never visit, and fake bots.</p>
        <p>${L && L.error ? `<span class="bad">${esc(L.error)}</span>` : ''}<button class="btn primary" id="lgImport">Import access logs…</button></p>
        <p class="muted small">Nginx and Apache access logs, IIS and CloudFront (W3C), Cloudflare, Fastly and Vercel (JSON lines) and CSV exports, plain or .gz. Several files at once. Logs are read on this computer; only bot visits are kept, and only as totals. To check bots are real, CrawlScope downloads the IP lists Google, Bing, OpenAI and Perplexity publish and looks up bot IPs in DNS.</p>
        ${S.rows.length ? '' : '<p class="muted small">Crawl the site too, so log visits can be matched to its pages.</p>'}</div></div>`;
      const b = el.querySelector('#lgImport');
      if (b) b.onclick = () => App.importLogs();
      return;
    }
    const n = v => (v == null ? '–' : Number(v).toLocaleString());
    const pct = (a, b) => (b ? Math.round((a / b) * 100) + '%' : '–');
    const link = (url, id) =>
      id != null && S.byId.get(id)
        ? `<a href="#" data-rid="${id}" title="${esc(url)}">${esc(prettyUrl(url))}</a>`
        : `<span title="${esc(url)}">${esc(prettyUrl(url))}</span> <a href="#" class="muted small" data-ext="${esc(url)}">↗</a>`;
    const statusSum = st => {
      const g = { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 };
      for (const [k, v] of Object.entries(st)) if (g[k[0] + 'xx'] !== undefined) g[k[0] + 'xx'] += v;
      return g;
    };
    const bots = L.bots.filter(b => b.hits);
    // daily hits for the main bot families
    const days = new Set();
    for (const b of bots) for (const d of Object.keys(b.days)) if (d !== 'unknown') days.add(d);
    const dayList = [...days].sort();
    const fam = [
      ['Google', b => b.family === 'Google' && b.search, '#4f8cff'],
      ['Bing', b => b.family === 'Bing', '#2bb3a3'],
      ['AI bots', b => b.ai, '#d9a441'],
    ];
    const series = fam.map(([name, f, color]) => ({
      name,
      color,
      v: dayList.map(d => bots.filter(f).reduce((s, b) => s + (b.days[d] || 0) - 0, 0)),
    }));
    const maxDay = Math.max(1, ...series.flatMap(s => s.v));
    const W = 900,
      H = 140;
    const chart = dayList.length
      ? `<svg viewBox="0 0 ${W} ${H + 18}" class="lg-chart" preserveAspectRatio="none">${series
          .map(s => {
            const pts = s.v
              .map((v, i) => `${dayList.length === 1 ? W / 2 : (i / (dayList.length - 1)) * W},${H - (v / maxDay) * (H - 6)}`)
              .join(' ');
            return `<polyline fill="none" stroke="${s.color}" stroke-width="2" points="${pts}"/>`;
          })
          .join(
            '',
          )}<text x="0" y="${H + 14}" class="ax">${esc(dayList[0])}</text><text x="${W}" y="${H + 14}" class="ax" text-anchor="end">${esc(dayList[dayList.length - 1])}</text></svg><div class="lg-legend"><span class="muted">Peak ${n(maxDay)} requests a day</span>${series.map(s => `<span><i style="background:${s.color}"></i>${s.name}</span>`).join('')}</div>`
      : '<p class="muted">The logs have no dates.</p>';
    const c = L.categories;
    const catRows = [
      ['Indexable pages', c.indexable, ''],
      ['Not found by the crawl', c.notInCrawl, 'warn'],
      ['Non-indexable (noindex, canonicalised)', c.nonIndexable, 'bad'],
      ['Redirects', c.redirect, 'bad'],
      ['Client errors (4xx)', c.clientError, 'bad'],
      ['Server errors (5xx)', c.serverError, 'bad'],
      ['Parameter URLs', c.parameters, 'bad'],
      ['Files (CSS, JS, images…)', c.resources, ''],
    ];
    const catTotal = catRows.reduce((s, r) => s + r[1], 0);
    el.innerHTML = `<div class="dash">
      <div class="card"><h4>Server logs <small>${esc(L.from || '?')} → ${esc(L.to || '?')} · ${n(L.days)} day${L.days === 1 ? '' : 's'} · ${n(L.lines)} lines · ${L.files.length} file${L.files.length === 1 ? '' : 's'}</small>
        <span class="right"><button class="btn small" id="lgImport">Add log files…</button> <button class="btn small" id="lgReverify">Check bots again</button> <button class="btn small" id="lgClear">Remove logs</button></span></h4>
      ${L.truncated ? '<p class="warn-t small">The logs have more than 150,000 distinct URLs visited by bots; the rest are counted in the totals but not listed.</p>' : ''}
      ${L.otherHosts.length ? `<p class="muted small">Also in the logs, not counted here: ${L.otherHosts.map(([h, v]) => `${esc(h)} (${n(v)})`).join(', ')}.</p>` : ''}
      <div class="kpis">
        <div class="kpi"><div class="kv">${n(L.googlePerDay)}</div><div class="kl">Googlebot requests / day</div></div>
        <div class="kpi"><div class="kv${L.pagesTotal && L.pagesGoogle / L.pagesTotal < 0.7 ? ' warn-t' : ''}">${pct(L.pagesGoogle, L.pagesTotal)}</div><div class="kl">Indexable pages Googlebot visited (${n(L.pagesGoogle)} of ${n(L.pagesTotal)})</div></div>
        <div class="kpi"><div class="kv">${pct(L.pagesAi, L.pagesTotal)}</div><div class="kl">Pages visited by AI bots</div></div>
        <div class="kpi"><div class="kv${L.wastePct >= 20 ? ' bad-t' : L.wastePct >= 10 ? ' warn-t' : ' good-t'}">${L.wastePct}%</div><div class="kl">Crawl waste</div></div>
        <div class="kpi"><div class="kv${L.logOnlyCount ? ' warn-t' : ''}">${n(L.logOnlyCount)}</div><div class="kl">URLs not found by the crawl</div></div>
        <div class="kpi"><div class="kv${L.fakeHits ? ' bad-t' : ''}">${n(L.fakeHits)}</div><div class="kl">Requests from fake bots</div></div>
      </div>
      ${S.rows.length ? '' : '<p class="warn-t small">No crawl is open: crawl the site to match these visits to its pages.</p>'}
      </div>
      <div class="card"><h4>Bot requests per day</h4>${chart}</div>
      <div class="card"><h4>Bots <small>${n(L.botHits)} bot requests · ${n(L.humanHits)} other requests</small></h4>
      <table class="seg-t"><thead><tr><th>Bot</th><th>Owner</th><th>Requests</th><th>URLs</th><th>2xx</th><th>3xx</th><th>4xx</th><th>5xx</th><th>Verified</th><th>Fake</th><th>Not checked</th></tr></thead><tbody>${bots
        .map(b => {
          const s = statusSum(b.statuses);
          return `<tr><td><b>${esc(b.name)}</b>${b.ai ? ' <span class="pill">AI</span>' : ''}</td><td>${esc(b.family)}</td><td>${n(b.hits)}</td><td>${n(b.urls)}</td><td>${n(s['2xx'])}</td><td${s['3xx'] / b.hits > 0.1 ? ' class="warnc"' : ''}>${n(s['3xx'])}</td><td${s['4xx'] / b.hits > 0.05 ? ' class="warnc"' : ''}>${n(s['4xx'])}</td><td${s['5xx'] ? ' class="warnc"' : ''}>${n(s['5xx'])}</td><td>${b.verifiable ? n(b.verified) : '<span class="muted small">no IP list</span>'}</td><td${b.fake ? ' class="warnc"' : ''}>${b.verifiable ? n(b.fake) : ''}</td><td>${b.verifiable ? n(b.unknown) : n(b.hits)}</td></tr>`;
        })
        .join('')}</tbody></table>
      <p class="muted small">Verified: the IP belongs to the company (from its published IP list or a DNS check). Anthropic and some others publish no IP list, so their visits cannot be checked.</p></div>
      <div class="card"><h4>Where bot requests go <small>crawl budget</small></h4>
      <table class="seg-t"><tbody>${catRows
        .map(
          ([l, v, cls]) =>
            `<tr><td>${l}</td><td>${n(v)}</td><td>${pct(v, catTotal)}</td><td style="width:45%"><span class="tbar ${cls}"><i style="width:${catTotal ? (v / catTotal) * 100 : 0}%"></i></span></td></tr>`,
        )
        .join('')}</tbody></table></div>
      <div class="card"><h4>Crawl waste <small>${n(L.waste.length)} URLs</small></h4>
      ${
        L.waste.length
          ? `<table class="seg-t"><thead><tr><th>URL</th><th>Bot requests</th><th>Googlebot</th><th>Status</th><th>Why it is waste</th></tr></thead><tbody>${L.waste
              .slice(0, 60)
              .map(
                w =>
                  `<tr><td class="u">${link(w.url, w.id)}</td><td>${n(w.hits)}</td><td>${n(w.google)}</td><td>${w.status || ''}</td><td>${esc({ redirect: 'Redirect', clientError: 'Error (4xx)', serverError: 'Server error (5xx)', nonIndexable: 'Not indexable' + (w.reason ? ': ' + w.reason : ''), parameters: 'Parameter URL not in the crawl' }[w.why] || w.why)}</td></tr>`,
              )
              .join('')}</tbody></table>`
          : '<p class="muted">Bots only request indexable pages and files. No waste.</p>'
      }</div>
      <div class="card"><h4>Not found by the crawl <small>${n(L.logOnlyCount)} URLs that answer 200 to bots</small></h4>
      <p class="muted small">Orphan pages, old URLs or sections without internal links. Link to the ones that matter; redirect or remove the rest.</p>
      ${
        L.logOnly.length
          ? `<table class="seg-t"><thead><tr><th>URL</th><th>Bot requests</th><th>Googlebot</th><th>Last visit</th></tr></thead><tbody>${L.logOnly
              .slice(0, 60)
              .map(
                u => `<tr><td class="u">${link(u.url, null)}</td><td>${n(u.hits)}</td><td>${n(u.google)}</td><td>${esc(u.last)}</td></tr>`,
              )
              .join('')}</tbody></table>`
          : `<p class="muted">${S.rows.length ? 'Every URL bots visit was found by the crawl.' : 'Crawl the site to compare.'}</p>`
      }</div>
      ${
        L.googleErrors.length
          ? `<div class="card"><h4>Errors Googlebot gets <small>${n(L.googleErrors.length)} URLs</small></h4><table class="seg-t"><thead><tr><th>URL</th><th>Googlebot requests</th><th>Status</th></tr></thead><tbody>${L.googleErrors
              .slice(0, 60)
              .map(u => `<tr><td class="u">${link(u.url, u.id)}</td><td>${n(u.google)}</td><td>${u.status}</td></tr>`)
              .join('')}</tbody></table></div>`
          : ''
      }
      ${
        L.fakeIps.length
          ? `<div class="card"><h4>Fake bots <small>${n(L.fakeIps.length)} IPs</small></h4><p class="muted small">These IPs call themselves a search or AI bot but are not that company’s. Block or rate-limit them; never whitelist bots by user agent alone.</p><table class="seg-t"><thead><tr><th>IP</th><th>Pretends to be</th><th>Requests</th></tr></thead><tbody>${L.fakeIps
              .slice(0, 60)
              .map(f => `<tr><td class="mono">${esc(f.ip)}</td><td>${esc(f.bot)}</td><td>${n(f.hits)}</td></tr>`)
              .join('')}</tbody></table></div>`
          : ''
      }
      <div class="card"><h4>Files</h4><table class="seg-t"><thead><tr><th>File</th><th>Format</th><th>Lines</th><th>Bot requests</th></tr></thead><tbody>${L.files
        .map(
          f =>
            `<tr><td>${esc(f.name)}</td><td${f.format === 'not recognised' ? ' class="warnc"' : ''}>${esc(f.format)}</td><td>${n(f.lines)}</td><td>${n(f.botHits)}</td></tr>`,
        )
        .join('')}</tbody></table></div>
    </div>`;
    el.querySelector('#lgImport').onclick = () => App.importLogs();
    el.querySelector('#lgReverify').onclick = () => App.importLogs('reverify');
    el.querySelector('#lgClear').onclick = () => cs.logsClear();
    el.querySelectorAll('[data-rid]').forEach(a =>
      a.addEventListener('click', e => {
        e.preventDefault();
        Explorer.open(Number(a.dataset.rid));
      }),
    );
    el.querySelectorAll('[data-ext]').forEach(a =>
      a.addEventListener('click', e => {
        e.preventDefault();
        cs.openExternal(a.dataset.ext);
      }),
    );
  },

  compare(el, S) {
    const C = Compare.state;
    const saved = Compare.settings();
    const n = v => (v == null ? '–' : Number(v).toLocaleString());
    const ids = new Map(S.rows.map(r => [r.url, r.id]));
    const link = url =>
      ids.has(url)
        ? `<a href="#" data-rid="${ids.get(url)}" title="${esc(url)}">${esc(prettyUrl(url))}</a>`
        : `<span title="${esc(url)}">${esc(prettyUrl(url))}</span> <a href="#" class="muted small" data-ext="${esc(url)}">↗</a>`;
    const setup = `<div class="card cmp-setup">
      <h3>Compare this crawl</h3>
      <p class="muted">See what changed since an earlier crawl (regressions after a release), or compare two sites, such as staging against production. The other crawl is the reference (“before”); the crawl open now is “after”.</p>
      <div class="cmp-row">
        <button class="btn" id="cmpFile">Compare with a saved crawl…</button>
        <span class="muted">or crawl another site:</span>
        <input id="cmpUrl" placeholder="https://www.example.com/" value="${esc(saved.url || '')}" spellcheck="false">
        <button class="btn primary" id="cmpCrawl">${C.running ? 'Stop' : 'Crawl & compare'}</button>
      </div>
      ${C.running ? `<p class="muted small" id="cmpProg">Crawling ${esc(C.running)}…</p>` : ''}
      <details ${saved.map ? 'open' : ''}><summary>URL mapping (for comparing two sites)</summary>
        <p class="muted small">One rule per line: <code>from =&gt; to</code>, mapping the reference crawl’s URLs to this crawl’s. Use a URL prefix, or a regular expression between slashes. With no rules, the reference site’s address is swapped for this one’s, so <code>https://www.example.com/a</code> is matched with <code>https://staging.example.com/a</code>.</p>
        <textarea id="cmpMap" rows="3" spellcheck="false" placeholder="https://www.example.com/blog/ => https://staging.example.com/news/&#10;/\\/p\\/(\\d+)$/ => https://staging.example.com/product/$1">${esc(saved.map || '')}</textarea></details>
      <details><summary>Alert rules</summary>
        <p class="muted small">A check fails when its rule is true. One per line: metric, operator, number. Also <code>issue:&lt;id&gt; &gt; N</code> (pages with an issue) and <code>new:&lt;id&gt; &gt; N</code> (increase). Scheduled crawls and the command line use the same rules.</p>
        <textarea id="cmpRules" rows="8" spellcheck="false">${esc(saved.rules != null ? saved.rules : Compare.defaults.rules || '')}</textarea>
        <p class="muted small">Metrics: ${(Compare.defaults.metrics || []).map(m => `<code title="${esc(m.label)}">${m.key}</code>`).join(' ')}</p></details>
      <div class="cmp-row">${C.result ? '<button class="btn" id="cmpRerun">Apply mapping and rules</button><button class="btn" id="cmpReport">Save HTML report…</button>' : ''}<button class="btn" id="cmpSnap" title="A small file with this crawl’s results, for later comparisons and for the command line’s --baseline">Save as baseline…</button></div>
    </div>`;
    let out = setup;
    const R = C.result;
    if (R && R.error) out += `<div class="card"><p class="bad-t">${esc(R.error)}</p></div>`;
    else if (R) {
      const { cmp, verdict } = R;
      const failed = verdict.failed;
      out += `<div class="card"><h3>${cmp.mapping.crossSite ? 'Site comparison' : 'Crawl comparison'}</h3>
        <p class="muted small">Before: ${cmp.a.label && cmp.a.label !== cmp.a.startUrl ? esc(cmp.a.label) + ' · ' : ''}${esc(cmp.a.startUrl)} · ${new Date(cmp.a.at).toLocaleString()}<br>After: this crawl · ${esc(cmp.b.startUrl)}</p>
        ${cmp.mapping.errors.length ? `<p class="bad-t small">${cmp.mapping.errors.map(esc).join('<br>')}</p>` : ''}
        ${verdict.errors.length ? `<p class="bad-t small">${verdict.errors.map(esc).join('<br>')}</p>` : ''}
        ${verdict.results.length ? `<div class="cmp-banner ${failed.length ? 'bad-t' : 'good-t'}">${failed.length ? `${failed.length} check${failed.length === 1 ? '' : 's'} failed` : 'All checks passed'}</div>` : ''}
        <div class="cmp-grid"><table class="seg-t"><thead><tr><th>Summary</th><th>Before</th><th>After</th><th>Change</th></tr></thead><tbody>${cmp.metrics
          .map(
            m =>
              `<tr><td>${esc(m.label)}</td><td>${n(m.a)}</td><td>${n(m.b)}</td><td class="${m.delta ? 'strong' : 'muted'}">${m.delta > 0 ? '+' : ''}${n(m.delta)}</td></tr>`,
          )
          .join('')}</tbody></table>
        <table class="seg-t"><thead><tr><th>Check</th><th>Value</th><th></th></tr></thead><tbody>${verdict.results
          .map(
            r =>
              `<tr><td title="${esc(r.text)}">${esc(r.label)} <code class="muted small">${esc(r.op + ' ' + r.value)}</code></td><td>${r.skipped ? '–' : n(r.actual)}</td><td>${r.skipped ? '<span class="muted small">needs an earlier crawl</span>' : r.failed ? '<b class="bad-t">Failed</b>' : '<span class="good-t">Passed</span>'}</td></tr>`,
          )
          .join('')}</tbody></table></div></div>`;
      const changed = cmp.issues.filter(i => i.change !== 'same');
      out += `<div class="card"><h3>Issues that changed <span class="muted">${changed.length}</span></h3>${
        changed.length
          ? `<table class="seg-t"><thead><tr><th>Issue</th><th>Priority</th><th>Before</th><th>After</th><th>Change</th></tr></thead><tbody>${changed
              .map(
                i =>
                  `<tr><td><a href="#" data-issue="${esc(i.id)}">${esc(i.name)}</a></td><td>${esc(i.priority)}</td><td>${n(i.before)}</td><td>${n(i.after)}</td><td class="${i.change === 'new' || i.change === 'worse' ? 'bad-t' : 'good-t'}">${esc(i.change)}</td></tr>`,
              )
              .join('')}</tbody></table>`
          : '<p class="muted">No issue got better or worse.</p>'
      }</div>`;
      const sections = Compare.SECTIONS.filter(([k]) => cmp.counts[k]);
      out += `<div class="card"><h3>Page changes</h3>${
        sections.length
          ? sections
              .map(([k, label, cols]) => {
                const list = cmp.pages[k];
                const rows = list
                  .map(p =>
                    cols
                      ? `<tr><td>${link(p.url)}${p.from ? `<div class="muted small">was ${esc(p.from)}</div>` : ''}</td><td class="cmp-v">${esc(p.before)}</td><td class="cmp-v">${esc(p.after)}</td></tr>`
                      : `<tr><td>${k === 'removed' ? `<span title="${esc(p.url)}">${esc(prettyUrl(p.url))}</span> <a href="#" class="muted small" data-ext="${esc(p.mappedTo || p.url)}">↗</a>${p.mappedTo ? `<div class="muted small">expected at ${esc(p.mappedTo)}</div>` : ''}` : link(p.url)}</td><td>${esc(p.status)}</td><td class="cmp-v">${esc(p.title)}</td></tr>`,
                  )
                  .join('');
                return `<details class="cmp-sec"><summary><b>${esc(label)}</b> <span class="muted">${n(cmp.counts[k])}</span></summary><table class="seg-t"><thead><tr><th>URL</th><th>${cols ? esc(cols[0]) : 'Status'}</th><th>${cols ? esc(cols[1]) : 'Title'}</th></tr></thead><tbody>${rows}</tbody></table>${cmp.counts[k] > list.length ? `<p class="muted small">Showing ${n(list.length)} of ${n(cmp.counts[k])}. The HTML report has the same list.</p>` : ''}</details>`;
              })
              .join('')
          : '<p class="muted">No page-level changes.</p>'
      }</div>`;
    } else if (!S.rows.length) out += '<div class="card"><p class="muted">Crawl or open a site first, then compare it here.</p></div>';
    el.innerHTML = `<div class="dash cmp">${out}</div>`;
    const q = s => el.querySelector(s);
    const opts = () => {
      const o = { url: q('#cmpUrl').value.trim(), mapRules: q('#cmpMap').value, rules: q('#cmpRules').value };
      Compare.save({ url: o.url, map: o.mapRules, rules: o.rules });
      return o;
    };
    ['#cmpUrl', '#cmpMap', '#cmpRules'].forEach(s => q(s).addEventListener('input', opts));
    q('#cmpFile').onclick = () => Compare.run('file', opts());
    q('#cmpCrawl').onclick = () => (C.running ? cs.compareCancel() : Compare.run('crawl', opts()));
    q('#cmpSnap').onclick = () =>
      cs
        .compareSaveSnapshot()
        .then(r => r && (r.ok ? App.toast('Baseline saved: ' + r.path, 'good') : r.error && App.toast(r.error, 'bad')));
    if (q('#cmpRerun')) q('#cmpRerun').onclick = () => Compare.run('rerun', opts());
    if (q('#cmpReport')) q('#cmpReport').onclick = () => cs.compareReport();
    el.querySelectorAll('[data-issue]').forEach(a =>
      a.addEventListener('click', e => {
        e.preventDefault();
        App.openIssue && App.openIssue(a.dataset.issue);
      }),
    );
    el.querySelectorAll('[data-rid]').forEach(a =>
      a.addEventListener('click', e => {
        e.preventDefault();
        Explorer.open(Number(a.dataset.rid));
      }),
    );
    el.querySelectorAll('[data-ext]').forEach(a =>
      a.addEventListener('click', e => {
        e.preventDefault();
        cs.openExternal(a.dataset.ext);
      }),
    );
  },

  segments(el, S) {
    const list = Segments.summarize(S.rows, segOf).filter(s => s.name !== 'External');
    if (!list.length) {
      el.innerHTML =
        '<div class="dash"><div class="hero"><h2>Segments</h2><p>Sections of the site appear here as pages are crawled.</p></div></div>';
      return;
    }
    const custom = !!(S.cfg.segmentsText || '').trim();
    const n = v => (v == null ? '–' : Number(v).toLocaleString());
    const max = Math.max(...list.map(s => s.pages));
    const bad = (v, lim) => (v >= lim ? ' class="warnc"' : '');
    const hasGsc = list.some(s => s.impressions);
    el.innerHTML = `<div class="dash"><div class="card"><h4>Site sections <small>${custom ? 'from your segment rules' : 'grouped by folder · set your own in Configuration › Segments'}</small></h4>
      <p class="muted small">Click a segment to see only its URLs in every tab. The list next to the filter does the same.</p>
      <table class="seg-t"><thead><tr><th>Segment</th><th>Pages</th><th>Indexable</th><th>Errors</th><th>Pages with issues</th><th>Issues / page</th><th>Avg words</th><th>Avg response</th><th>Avg inlinks</th><th>Avg Link Score</th>${hasGsc ? '<th>GSC clicks</th><th>Impressions</th>' : ''}<th>Avg GEO</th></tr></thead><tbody>${list
        .map(
          s =>
            `<tr data-seg="${esc(s.name)}" class="${S.segment === s.name ? 'active' : ''}"><td><b>${esc(s.name)}</b><span class="tbar"><i style="width:${(s.pages / max) * 100}%"></i></span></td><td>${n(s.pages)}</td><td${s.indexablePct < 50 ? ' class="warnc"' : ''}>${s.indexablePct}%</td><td${bad(s.errors, 1)}>${n(s.errors)}</td><td>${n(s.withIssues)}</td><td>${s.issuesPerPage}</td><td${s.avgWords < 200 ? ' class="warnc"' : ''}>${n(s.avgWords)}</td><td${bad(s.avgResponse || 0, 1000)}>${s.avgResponse == null ? '–' : n(s.avgResponse) + ' ms'}</td><td${s.avgInlinks < 2 ? ' class="warnc"' : ''}>${s.avgInlinks}</td><td>${s.avgLinkScore}</td>${hasGsc ? `<td>${n(s.clicks)}</td><td>${n(s.impressions)}</td>` : ''}<td>${s.avgGeo == null ? '–' : `<span class="score ${scoreClass(s.avgGeo)}">${s.avgGeo}</span>`}</td></tr>`,
        )
        .join(
          '',
        )}</tbody></table>${S.segment ? `<p><button class="btn small" id="segClear">Show all segments</button></p>` : ''}</div></div>`;
    el.querySelectorAll('[data-seg]').forEach(tr =>
      tr.addEventListener('click', () => {
        App.setSegment(tr.dataset.seg);
        App.setTab('internal');
      }),
    );
    const c = el.querySelector('#segClear');
    if (c) c.onclick = () => App.setSegment('');
  },

  async graph(el, S) {
    el.innerHTML = `<div class="graphwrap"><canvas></canvas><div class="graphbar"><label>Colour by <select id="gcolor"><option value="status">Status / indexability</option><option value="geo">GEO score</option><option value="depth">Crawl depth</option></select></label><span class="muted" id="ginfo"></span><span class="lg"><i style="background:${PALETTE.good}"></i>Indexable</span><span class="lg"><i style="background:${PALETTE.warn}"></i>Non-indexable</span><span class="lg"><i style="background:${PALETTE.info}"></i>Redirect</span><span class="lg"><i style="background:${PALETTE.bad}"></i>Error</span></div><div class="gtip"></div></div>`;
    const g = await cs.graph({ limit: 700 });
    if (!g.nodes.length) {
      el.querySelector('#ginfo').textContent = 'No pages crawled yet.';
      return;
    }
    el.querySelector('#ginfo').textContent =
      `${g.nodes.length} pages · ${g.edges.length} links (scroll to zoom, drag to pan, click a node to select)`;
    const canvas = el.querySelector('canvas');
    const ctx = canvas.getContext('2d');
    const tip = el.querySelector('.gtip');
    const byId = new Map();
    const N = g.nodes;
    N.forEach((n, i) => {
      const a = i * 2.399;
      const r = 12 * Math.sqrt(i);
      n.x = Math.cos(a) * r;
      n.y = Math.sin(a) * r;
      n.vx = 0;
      n.vy = 0;
      n.r = 3 + Math.min(14, Math.sqrt(n.inlinks) * 1.6);
      byId.set(n.id, n);
    });
    const E = g.edges.map(([a, b]) => [byId.get(a), byId.get(b)]).filter(e => e[0] && e[1]);
    let view = { x: 0, y: 0, k: 1 };
    let alpha = 1;
    let hover = null;
    let colorBy = 'status';
    const color = n => {
      if (colorBy === 'geo') return n.geo == null ? PALETTE.muted : n.geo >= 80 ? PALETTE.good : n.geo >= 50 ? PALETTE.warn : PALETTE.bad;
      if (colorBy === 'depth') {
        const d = n.depth == null ? 9 : n.depth;
        return `hsl(${170 + d * 25},70%,${55 - Math.min(d, 6) * 3}%)`;
      }
      if (n.status >= 400 || n.status === 0) return PALETTE.bad;
      if (n.status >= 300) return PALETTE.info;
      return n.indexable ? PALETTE.good : PALETTE.warn;
    };
    el.querySelector('#gcolor').onchange = e => {
      colorBy = e.target.value;
      draw();
    };
    function resize() {
      const b = canvas.parentElement.getBoundingClientRect();
      canvas.width = b.width * devicePixelRatio;
      canvas.height = b.height * devicePixelRatio;
      canvas.style.width = b.width + 'px';
      canvas.style.height = b.height + 'px';
      draw();
    }
    function step() {
      const n = N.length;
      for (let i = 0; i < n; i++)
        for (let j = i + 1; j < n; j++) {
          const a = N[i],
            b = N[j];
          let dx = a.x - b.x,
            dy = a.y - b.y;
          let d2 = dx * dx + dy * dy || 0.01;
          if (d2 > 90000) continue;
          const f = (220 * alpha) / d2;
          dx *= f;
          dy *= f;
          a.vx += dx;
          a.vy += dy;
          b.vx -= dx;
          b.vy -= dy;
        }
      for (const [a, b] of E) {
        const dx = b.x - a.x,
          dy = b.y - a.y;
        const d = Math.sqrt(dx * dx + dy * dy) || 1;
        const f = ((d - 40) / d) * 0.04 * alpha;
        a.vx += dx * f;
        a.vy += dy * f;
        b.vx -= dx * f;
        b.vy -= dy * f;
      }
      for (const p of N) {
        p.vx -= p.x * 0.004 * alpha;
        p.vy -= p.y * 0.004 * alpha;
        p.x += p.vx;
        p.y += p.vy;
        p.vx *= 0.55;
        p.vy *= 0.55;
      }
      alpha *= 0.985;
    }
    function draw() {
      const w = canvas.width,
        h = canvas.height,
        dpr = devicePixelRatio;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.setTransform(view.k * dpr, 0, 0, view.k * dpr, w / 2 + view.x * dpr, h / 2 + view.y * dpr);
      ctx.strokeStyle = getComputedStyle(document.body).getPropertyValue('--graph-edge') || 'rgba(148,163,184,.25)';
      ctx.lineWidth = 0.6 / view.k;
      ctx.beginPath();
      for (const [a, b] of E) {
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }
      ctx.stroke();
      for (const n of N) {
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.r, 0, 6.283);
        ctx.fillStyle = color(n);
        ctx.fill();
        if (n === hover || n.id === S.selectedId) {
          ctx.lineWidth = 2 / view.k;
          ctx.strokeStyle = '#fff';
          ctx.stroke();
        }
      }
    }
    let raf;
    const loop = () => {
      if (!canvas.isConnected) return;
      if (alpha > 0.02) {
        step();
        step();
      }
      draw();
      raf = requestAnimationFrame(loop);
    };
    const toWorld = (cx, cy) => {
      const b = canvas.getBoundingClientRect();
      return [(cx - b.left - b.width / 2 - view.x) / view.k, (cy - b.top - b.height / 2 - view.y) / view.k];
    };
    const pick = (cx, cy) => {
      const [x, y] = toWorld(cx, cy);
      let best = null,
        bd = 1e9;
      for (const n of N) {
        const d = (n.x - x) ** 2 + (n.y - y) ** 2;
        if (d < bd && d < (n.r + 4) ** 2) {
          bd = d;
          best = n;
        }
      }
      return best;
    };
    let drag = null;
    canvas.onmousedown = e => {
      drag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false };
    };
    canvas.onmouseup = e => {
      if (drag && !drag.moved) {
        const n = pick(e.clientX, e.clientY);
        if (n) App.selectRecord(n.id);
      }
      drag = null;
    };
    canvas.onmouseleave = () => {
      drag = null;
      tip.style.display = 'none';
    };
    canvas.onmousemove = e => {
      if (drag) {
        const dx = e.clientX - drag.x,
          dy = e.clientY - drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
        view.x = drag.vx + dx;
        view.y = drag.vy + dy;
        return;
      }
      hover = pick(e.clientX, e.clientY);
      if (hover) {
        const b = canvas.getBoundingClientRect();
        tip.style.display = 'block';
        tip.style.left = e.clientX - b.left + 12 + 'px';
        tip.style.top = e.clientY - b.top + 12 + 'px';
        tip.innerHTML = `<b>${esc(hover.url)}</b><br>Status ${hover.status} · depth ${hover.depth ?? '–'} · ${hover.inlinks} inlinks${hover.geo != null ? ' · GEO ' + hover.geo : ''}`;
      } else tip.style.display = 'none';
    };
    canvas.onwheel = e => {
      e.preventDefault();
      const f = Math.exp(-e.deltaY * 0.0015);
      view.k = Math.max(0.1, Math.min(8, view.k * f));
    };
    new ResizeObserver(resize).observe(canvas.parentElement);
    resize();
    cancelAnimationFrame(raf);
    loop();
  },
};

function check(ok, label, detail) {
  return `<div class="chk"><span class="${ok ? 'good-t' : 'bad-t'}">${ok ? '✓' : '✗'}</span><span>${esc(label)}</span><span class="muted">${esc(detail || '')}</span></div>`;
}
function pageList(list) {
  return `<table class="tbl"><thead><tr><th>URL</th><th class="r">GEO</th><th class="r">AEO</th><th class="r">AIO</th></tr></thead><tbody>${list.map(p => `<tr class="click" data-rid="${p.id}"><td class="u">${lnkDrill(p.url, p.url)}</td><td class="r"><span class="score ${scoreClass(p.geo)}">${p.geo}</span></td><td class="r"><span class="score ${scoreClass(p.aeo)}">${p.aeo}</span></td><td class="r"><span class="score ${scoreClass(p.aio)}">${p.aio}</span></td></tr>`).join('')}</tbody></table>`;
}

function siteFilesCard(S) {
  const f = S.site;
  if (!f)
    return S.state === 'running'
      ? '<div class="card sitefiles"><h4>Site files</h4><div class="muted">Reading robots.txt and sitemaps…</div></div>'
      : '';
  const rb = f.robots;
  const dot = c => `<span class="pdot ${c}"></span>`;
  const robotsLine = !rb
    ? `${dot('half')}<div><b>robots.txt</b><span class="muted">Checking…</span></div>`
    : rb.found
      ? `${dot(rb.blocksAll ? 'off' : 'on')}<div><b>robots.txt</b><span>${rb.blocksAll ? '<b class="bad-t">Blocks the whole site for this crawler</b> · ' : 'Found · '}${rb.userAgents.length} user-agent group(s), ${rb.disallowRules} disallow rule(s), ${rb.declaredSitemaps.length} sitemap(s) declared</span></div><button class="btn small" data-act="view-robots">View</button>`
      : `${dot('off')}<div><b>robots.txt</b><span>${rb.status ? 'Not found (HTTP ' + rb.status + ')' : 'Could not be fetched'} — every URL is treated as allowed</span></div>`;
  const ok = (f.sitemaps || []).filter(s => !s.error);
  const bad = (f.sitemaps || []).filter(s => s.error);
  const smLine = !(f.sitemaps || []).length
    ? `${dot('half')}<div><b>XML sitemap</b><span class="muted">${S.state === 'running' ? 'Looking for sitemaps…' : 'Sitemap discovery is off (Configuration › Spider)'}</span></div>`
    : `${dot(ok.length ? (bad.length ? 'half' : 'on') : 'off')}<div><b>XML sitemap</b><span>${ok.length ? `${ok.length} sitemap file(s), <b>${(f.sitemapUrlCount || 0).toLocaleString()}</b> URLs ${f.sitemapSource === 'robots.txt' ? '— found via robots.txt' : f.sitemapSource === 'auto-discovered' ? '— auto-discovered' : ''}` : esc(bad[0].error)}${bad.length && ok.length ? ` · <span class="bad-t">${bad.length} failed</span>` : ''}</span>
      <span class="smlist">${(f.sitemaps || [])
        .slice(0, 4)
        .map(
          s =>
            `${lnk(s.url, s.url)}${s.error ? ` <span class="bad-t">${esc(s.error)}</span>` : ` <span class="muted">${s.type === 'index' ? 'index · ' + s.urlCount + ' sitemaps' : s.urlCount + ' URLs'}</span>`}`,
        )
        .join(
          '<br>',
        )}${f.sitemaps.length > 4 ? `<br><span class="muted">+${f.sitemaps.length - 4} more</span>` : ''}</span></div><button class="btn small" data-goto="sitemaps">Sitemaps tab</button>`;
  const ll = f.llmsTxt;
  const llLine = `${dot(ll ? (ll.found ? 'on' : 'off') : 'half')}<div><b>llms.txt</b><span>${ll ? (ll.found ? 'Found' : 'Not found — helps AI assistants understand your site') : 'Checking…'}</span></div>${ll && !ll.found ? '<button class="btn small" data-goto="aiready">Generate</button>' : ''}`;
  return `<div class="card sitefiles"><h4>Site files</h4><div class="sf-rows"><div class="sf">${robotsLine}</div><div class="sf">${smLine}</div><div class="sf">${llLine}</div></div></div>`;
}
