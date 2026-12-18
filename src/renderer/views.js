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
  ring(score, label, sub) {
    const s = score || 0;
    const c = s >= 80 ? PALETTE.good : s >= 50 ? PALETTE.warn : PALETTE.bad;
    const len = (s / 100) * 251.3;
    return `<div class="ring"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" class="ring-bg"/><circle cx="50" cy="50" r="40" fill="none" stroke="${c}" stroke-width="9" stroke-linecap="round" stroke-dasharray="${len} 251.3" transform="rotate(-90 50 50)"/><text x="50" y="57" text-anchor="middle">${s}</text></svg><div class="ring-l">${esc(label)}</div>${sub ? `<div class="ring-s">${esc(sub)}</div>` : ''}</div>`;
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
      <div class="rings card">${Charts.ring(res ? res.health : 0, 'SEO Health', res ? '' : 'after crawl')}${Charts.ring(ai ? ai.avgGeo : 0, 'GEO', 'Generative engines')}${Charts.ring(ai ? ai.avgAeo : 0, 'AEO', 'Answer engines')}${Charts.ring(ai ? ai.avgAio : 0, 'AIO', 'AI Overviews')}</div>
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
  return `<table class="tbl"><thead><tr><th>URL</th><th class="r">GEO</th><th class="r">AEO</th><th class="r">AIO</th></tr></thead><tbody>${list.map(p => `<tr class="click" data-rid="${p.id}"><td class="u">${esc(p.url)}</td><td class="r"><span class="score ${scoreClass(p.geo)}">${p.geo}</span></td><td class="r"><span class="score ${scoreClass(p.aeo)}">${p.aeo}</span></td><td class="r"><span class="score ${scoreClass(p.aio)}">${p.aio}</span></td></tr>`).join('')}</tbody></table>`;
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
            `<a data-url="${esc(s.url)}" class="u">${esc(s.url)}</a>${s.error ? ` <span class="bad-t">${esc(s.error)}</span>` : ` <span class="muted">${s.type === 'index' ? 'index · ' + s.urlCount + ' sitemaps' : s.urlCount + ' URLs'}</span>`}`,
        )
        .join(
          '<br>',
        )}${f.sitemaps.length > 4 ? `<br><span class="muted">+${f.sitemaps.length - 4} more</span>` : ''}</span></div><button class="btn small" data-goto="sitemaps">Sitemaps tab</button>`;
  const ll = f.llmsTxt;
  const llLine = `${dot(ll ? (ll.found ? 'on' : 'off') : 'half')}<div><b>llms.txt</b><span>${ll ? (ll.found ? 'Found' : 'Not found — helps AI assistants understand your site') : 'Checking…'}</span></div>${ll && !ll.found ? '<button class="btn small" data-goto="aiready">Generate</button>' : ''}`;
  return `<div class="card sitefiles"><h4>Site files</h4><div class="sf-rows"><div class="sf">${robotsLine}</div><div class="sf">${smLine}</div><div class="sf">${llLine}</div></div></div>`;
}
