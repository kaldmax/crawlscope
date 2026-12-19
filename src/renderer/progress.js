'use strict';
/* Progress: crawl history from PostgreSQL — trends, fixed / new / still-open issues between crawls. Global: ProgressUI */
/* global cs, Views, App, S, esc, setTab, openConfig, tcls, Explorer, Gate */

const PG = { status: null, sites: null, site: '', crawls: null, a: null, b: null, diff: null, busy: false, filter: 'open' };
const d0 = v => (v ? new Date(v) : null);
const fdate = v => {
  const d = d0(v);
  return d
    ? d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) +
        ' ' +
        d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : '';
};
const ago = v => {
  const d = d0(v);
  if (!d) return '';
  const days = Math.floor((Date.now() - d) / 864e5);
  return days < 1 ? 'today' : days === 1 ? '1 day' : days + ' days';
};
const chg = (a, b, invert) => {
  if (a == null || b == null) return '';
  const d = b - a;
  if (!d) return '<span class="muted dl">±0</span>';
  const good = invert ? d < 0 : d > 0;
  return `<span class="dl ${good ? 'good-t' : 'bad-t'}">${d > 0 ? '▲' : '▼'}${Math.abs(d).toLocaleString()}</span>`;
};

const ProgressUI = {
  async load(force) {
    PG.status = await cs.dbStatus();
    if (!PG.status.connected) return;
    if (!PG.sites || force) {
      const r = await cs.dbSites();
      if (!r.ok) {
        PG.error = r.error;
        return;
      }
      PG.error = null;
      PG.sites = r.sites;
      if (!PG.site || !r.sites.some(s => s.site === PG.site))
        PG.site = r.sites.some(s => s.site === r.current) ? r.current : (r.sites[0] || {}).site || '';
    }
    if (PG.site && (!PG.crawls || force)) {
      const r = await cs.dbCrawls(PG.site);
      PG.crawls = r.ok ? r.crawls : [];
      PG.steps = r.ok ? r.steps || {} : {};
      PG.openId = r.ok ? r.openId : null;
      const n = PG.crawls.length;
      PG.a = n >= 2 ? PG.crawls[n - 2].id : null;
      PG.b = n ? PG.crawls[n - 1].id : null;
      PG.diff = null;
    }
    if (PG.a && PG.b && !PG.diff) {
      const r = await cs.dbCompare({ site: PG.site, a: PG.a, b: PG.b });
      PG.diff = r.ok ? r.diff : null;
      if (!r.ok) App.toast(r.error, 'bad');
    }
  },
  /** Opens a saved crawl session in the window. */
  async open(id) {
    if (S.state === 'running' || S.state === 'paused') return App.toast('Stop the crawl that is running first', 'bad');
    App.toast('Opening the crawl…');
    const r = await cs.dbOpen({ id });
    if (!r.ok) return App.toast(r.error, 'bad');
    PG.openId = r.id;
    const c = (PG.crawls || []).find(x => x.id === r.id);
    App.toast(`Opened the crawl of ${c ? fdate(c.finished_at) : '#' + r.id}: ${(r.crawled || 0).toLocaleString()} URLs`, 'good');
    setTab('dashboard');
  },
  async save() {
    const r = await cs.dbSave({});
    if (!r.ok) return App.toast(r.error, 'bad');
    App.toast(`Crawl saved to the database (#${r.id})`, 'good');
    PG.site = r.site;
    PG.crawls = null;
    await ProgressUI.load(true);
    if (S.tab === 'progress') Views.progress(document.querySelector('#customView'));
  },
};
window.ProgressUI = ProgressUI;
cs.onDbSaved(r => {
  if (r.error) return App.toast('Could not save the crawl to the history: ' + r.error, 'bad');
  App.toast(`Crawl saved to history — see the Progress tab`, 'good');
  PG.crawls = null;
  PG.sites = null;
  PG.site = r.site;
  if (S.tab === 'progress') Views.progress(document.querySelector('#customView'));
  if (typeof pdRefresh === 'function') pdRefresh();
});

function trendChart(crawls, series) {
  if (crawls.length < 2) return '<div class="muted small">Trends appear after the second saved crawl.</div>';
  const W = 900,
    H = 170,
    P = 30;
  const xs = i => P + (i * (W - 2 * P)) / (crawls.length - 1);
  const lines = series
    .map(([k, color, max]) => {
      const vals = crawls.map(c => c[k]);
      const m = max || Math.max(1, ...vals.filter(v => v != null));
      const pts = vals
        .map((v, i) => (v == null ? null : `${xs(i)},${H - P - (v / m) * (H - 2 * P)}`))
        .filter(Boolean)
        .join(' ');
      return `<polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2.5" vector-effect="non-scaling-stroke"/>${vals.map((v, i) => (v == null ? '' : `<circle cx="${xs(i)}" cy="${H - P - (v / m) * (H - 2 * P)}" r="3.5" fill="${color}"><title>${esc(fdate(crawls[i].finished_at))}: ${v}</title></circle>`)).join('')}`;
    })
    .join('');
  return `<svg class="lchart tall" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${lines}<text x="${P}" y="${H - 8}" class="lt">${esc(fdate(crawls[0].finished_at))}</text><text x="${W - P}" y="${H - 8}" text-anchor="end" class="lt">${esc(fdate(crawls[crawls.length - 1].finished_at))}</text></svg>
    <div class="lleg">${series.map(([k, color, , label]) => `<span><i style="background:${color}"></i>${label}</span>`).join('')}</div>`;
}

/** Every saved crawl of the site, newest first, with what changed since the crawl before it. */
function sessionsCard(crawls) {
  if (!crawls.length) return '';
  const steps = PG.steps || {};
  const by = new Map(crawls.map(c => [c.id, c]));
  const n = v => (v == null ? '–' : Number(v).toLocaleString());
  const rows = crawls
    .slice()
    .reverse()
    .map(c => {
      const st = steps[c.id];
      const p = st ? by.get(st.prev) : null;
      const open = PG.openId === c.id;
      const diff = st
        ? `<td class="r">${st.fixed ? `<b class="good-t">${st.fixed}</b>${st.fixedHigh ? ` <span class="small muted">(${st.fixedHigh} high)</span>` : ''}` : '<span class="muted">0</span>'}</td>
           <td class="r">${st.added ? `<b class="bad-t">${st.added}</b>${st.addedHigh ? ` <span class="small muted">(${st.addedHigh} high)</span>` : ''}` : '<span class="muted">0</span>'}</td>`
        : '<td class="r muted" colspan="2">first crawl</td>';
      return `<tr class="${open ? 'pg-open' : ''}">
        <td>${esc(fdate(c.finished_at))}${c.label ? ` <span class="vchip">${esc(c.label)}</span>` : ''}${open ? ' <span class="vchip good">open now</span>' : ''}</td>
        <td class="r">${n(c.urls)}</td>
        <td class="r"><b class="${tcls(c.health)}">${n(c.health)}</b> ${p ? chg(p.health, c.health) : ''}</td>
        <td class="r">${n(c.high_issues)} ${p ? chg(p.high_issues, c.high_issues, true) : ''}</td>
        <td class="r">${n(c.issue_urls)} ${p ? chg(p.issue_urls, c.issue_urls, true) : ''}</td>
        ${diff}
        <td class="r">${n(c.geo)} · ${n(c.aeo)} · ${n(c.aio)}</td>
        <td class="r">${c.gsc_clicks != null ? n(c.gsc_clicks) + ' ' + (p ? chg(p.gsc_clicks, c.gsc_clicks) : '') : '–'}</td>
        <td class="r nowrap">${
          c.has_data
            ? open
              ? ''
              : `<button class="btn small primary" data-open="${c.id}">Open</button>`
            : '<span class="muted small" title="Saved before CrawlScope kept the full data of each crawl">summary only</span>'
        } <button class="btn small" data-del="${c.id}" title="Delete this crawl from the history">Delete</button></td></tr>`;
    })
    .join('');
  return `<div class="card"><div class="ai-res-h"><h4>Crawl sessions</h4><span class="muted small">${crawls.length} saved · each one keeps its full data. Open one to browse its pages, issues and reports as they were then.</span></div>
    <table class="tbl pg-sessions"><thead><tr><th>Crawled</th><th class="r">URLs</th><th class="r">SEO health</th><th class="r">High-priority</th><th class="r">Affected URLs</th><th class="r">Issue types fixed</th><th class="r">New issue types</th><th class="r">GEO · AEO · AIO</th><th class="r">Clicks</th><th></th></tr></thead><tbody>${rows}</tbody></table>
    <div class="muted small">Changes are against the crawl before it: ▲▼ arrows are green when things got better.</div></div>`;
}

Views.progress = async function (el) {
  if (!PG.status) el.innerHTML = '<div class="dash"><div class="card muted">Loading history…</div></div>';
  await ProgressUI.load();
  if (S.tab !== 'progress') return;
  const st = PG.status || {};
  if (!st.connected) {
    el.innerHTML = `<div class="dash"><div class="card ai-empty pg-cta"><h4>Crawl history is not available</h4><p class="muted">CrawlScope can't reach its server right now, so saved crawls can't be shown. Check your internet connection; this tab fills in again once the server is back.</p></div></div>`;
    return;
  }
  const crawls = PG.crawls || [];
  const last = crawls[crawls.length - 1],
    prev = crawls[crawls.length - 2];
  const D = PG.diff;
  const cnt = k => (D ? D.issues.filter(i => i.change === k).length : 0);
  const open = D ? D.issues.filter(i => i.change !== 'fixed') : [];
  const groups = {
    open: open,
    fixed: D ? D.issues.filter(i => i.change === 'fixed') : [],
    new: D ? D.issues.filter(i => i.change === 'new') : [],
    improved: D ? D.issues.filter(i => i.change === 'improved') : [],
    worse: D ? D.issues.filter(i => i.change === 'worse') : [],
  };
  const pr = { high: 3, medium: 2, low: 1 };
  const shown = (groups[PG.filter] || []).slice().sort((a, b) => pr[b.priority] - pr[a.priority] || b.after - a.after);
  const opt = c =>
    `<option value="${c.id}">${esc(fdate(c.finished_at))} · ${c.urls} URLs · health ${c.health ?? '–'}${c.label ? ' · ' + esc(c.label) : ''}</option>`;
  const kpi = (l, k, invert, fmtv) =>
    `<div class="kpi"><div class="kv">${last && last[k] != null ? (fmtv ? fmtv(last[k]) : last[k].toLocaleString()) : '–'} ${prev ? chg(prev[k], last ? last[k] : null, invert) : ''}</div><div class="kl">${l}</div></div>`;
  const pageList = (title, x, render) =>
    x && x.count
      ? `<div class="card"><h4>${title} <span class="muted small">${x.count}</span></h4><table class="tbl">${x.items.slice(0, 40).map(render).join('')}</table>${x.count > 40 ? `<div class="muted small">…and ${x.count - 40} more</div>` : ''}</div>`
      : '';
  const iname = id => {
    const m = (typeof ISSUE_META !== 'undefined' ? ISSUE_META : []).find(z => z.id === id);
    return m ? m.name : id;
  };
  el.innerHTML = `<div class="dash">
    <div class="card"><div class="ai-res-h"><h4>Progress between crawls</h4><span class="muted small">${typeof Gate !== 'undefined' && Gate.pid ? 'every crawl of this project is saved' : st.autoSave ? 'every finished crawl is saved automatically' : 'auto-save is off'}</span><div class="spacer"></div>
      <button class="btn" data-act="save" ${S.result && !PG.openId ? '' : 'disabled'}>Save current crawl</button></div>
      ${PG.error ? `<div class="bad-t">${esc(PG.error)}</div>` : ''}
      ${
        (PG.sites || []).length
          ? `<div class="g3 pg-pick"><label class="fl">Website<select id="pgSite">${PG.sites.map(s => `<option ${s.site === PG.site ? 'selected' : ''} value="${esc(s.site)}">${esc(s.site)} (${s.crawls} crawls)</option>`).join('')}</select></label>
        ${crawls.length >= 2 ? `<label class="fl">Compare from<select id="pgA">${crawls.map(opt).join('')}</select></label><label class="fl">to<select id="pgB">${crawls.map(opt).join('')}</select></label>` : ''}</div>`
          : `<p class="muted">No crawls saved yet. ${S.result ? 'Click <b>Save current crawl</b>, or finish a new crawl.' : 'Finish a crawl and it is saved here automatically.'}</p>`
      }
    </div>
    ${sessionsCard(crawls)}
    ${last ? `<div class="kpis">${kpi('SEO health', 'health')}${kpi('Issue types', 'issue_types', true)}${kpi('High-priority issues', 'high_issues', true)}${kpi('Affected URLs', 'issue_urls', true)}${kpi('Indexable pages', 'indexable')}${kpi('GEO · AEO · AIO', 'geo', false, () => `${last.geo ?? '–'} · ${last.aeo ?? '–'} · ${last.aio ?? '–'}`)}${last.trust != null ? kpi('Trust signals', 'trust') : ''}${last.gsc_clicks != null ? kpi('Google clicks', 'gsc_clicks') : ''}${last.ga_sessions != null ? kpi('GA4 sessions', 'ga_sessions') : ''}</div>` : ''}
    ${
      crawls.length
        ? `<div class="cards2"><div class="card"><h4>Scores over time</h4>${trendChart(crawls, [
            ['health', '#2dd4bf', 100, 'SEO health'],
            ['geo', '#a78bfa', 100, 'GEO'],
            ['aeo', '#f472b6', 100, 'AEO'],
            ['aio', '#fbbf24', 100, 'AIO'],
            ['trust', '#60a5fa', 100, 'Trust'],
          ])}</div>
      <div class="card"><h4>Problems over time</h4>${trendChart(crawls, [
        ['issue_urls', '#f87171', 0, 'Affected URLs'],
        ['high_issues', '#fb923c', 0, 'High-priority issue types'],
        ['issue_types', '#94a3b8', 0, 'Issue types'],
      ])}</div></div>`
        : ''
    }
    ${
      D
        ? `<div class="card"><div class="pg-tabs">${[
            ['open', 'Still open', open.length],
            ['fixed', 'Fixed ✓', cnt('fixed')],
            ['new', 'New', cnt('new')],
            ['improved', 'Improving', cnt('improved')],
            ['worse', 'Getting worse', cnt('worse')],
          ]
            .map(([k, l, n]) => `<button class="${PG.filter === k ? 'active' : ''}" data-f="${k}">${l} <b>${n}</b></button>`)
            .join('')}</div>
      ${shown.length ? `<table class="tbl pg-t"><thead><tr><th>Priority</th><th>Issue</th><th>Category</th><th class="r">Before</th><th class="r">Now</th><th class="r">Change</th>${PG.filter === 'open' ? '<th>Open for</th>' : ''}</tr></thead><tbody>${shown.map(i => `<tr class="click" data-iss="${esc(i.id)}"><td><span class="pri ${i.priority}">${i.priority}</span></td><td><b>${esc(i.name)}</b>${i.change === 'new' ? ' <span class="vchip bad">new</span>' : i.change === 'fixed' ? ' <span class="vchip good">fixed</span>' : ''}</td><td class="muted">${esc(i.category)}</td><td class="r">${i.before.toLocaleString()}</td><td class="r">${i.after.toLocaleString()}</td><td class="r">${chg(i.before, i.after, true)}</td>${PG.filter === 'open' ? `<td class="muted">${i.openSince ? `${ago(i.openSince)} <span class="small">(since ${esc(new Date(i.openSince).toLocaleDateString())})</span>` : ''}</td>` : ''}</tr>`).join('')}</tbody></table>` : '<div class="muted pad">Nothing here.</div>'}</div>
      <div class="cards2"><div>
        ${pageList('Pages where issues were fixed', D.pages.fixed, p => `<tr class="click" data-url="${esc(p.url)}"><td class="u">${lnkDrill(p.url)}<div class="small good-t">${p.issues.map(iname).map(esc).join(' · ')}</div></td></tr>`)}
        ${pageList('New pages', D.pages.added, p => `<tr class="click" data-url="${esc(p.url)}"><td class="u">${lnkDrill(p.url)}</td><td class="r">${p.status}</td></tr>`)}
      </div><div>
        ${pageList('Pages with new issues', D.pages.broke, p => `<tr class="click" data-url="${esc(p.url)}"><td class="u">${lnkDrill(p.url)}<div class="small bad-t">${p.issues.map(iname).map(esc).join(' · ')}</div></td></tr>`)}
        ${pageList('Status code changes', D.pages.statusChanged, p => `<tr class="click" data-url="${esc(p.url)}"><td class="u">${lnkDrill(p.url)}</td><td class="r">${p.before} → <b class="${p.after >= 400 || p.after === 0 ? 'bad-t' : 'good-t'}">${p.after}</b></td></tr>`)}
        ${pageList('Pages no longer found', D.pages.removed, p => `<tr><td class="u">${lnk(p.url)}</td><td class="r">${p.status}</td></tr>`)}
      </div></div>`
        : crawls.length === 1
          ? '<div class="card muted">One crawl saved. Crawl again after making changes to see what got fixed.</div>'
          : ''
    }
  </div>`;
  const on = (sel, fn) =>
    el.querySelectorAll(sel).forEach(
      b =>
        (b.onclick = e => {
          e.preventDefault();
          fn(b);
        }),
    );
  on('[data-act="save"]', () => ProgressUI.save());
  on('[data-f]', b => {
    PG.filter = b.dataset.f;
    Views.progress(el);
  });
  on('[data-iss]', b => {
    if (S.result && S.result.issues.some(i => i.id === b.dataset.iss)) App.openIssue(b.dataset.iss);
  });
  on('[data-url]', b => {
    const r = S.rows.find(x => x.url === b.dataset.url);
    if (r) Explorer.open(r.id);
    else cs.openExternal(b.dataset.url);
  });
  on('[data-open]', b => ProgressUI.open(Number(b.dataset.open)));
  on('[data-del]', async b => {
    if (!confirm('Delete this saved crawl from the database? This cannot be undone.')) return;
    const r = await cs.dbRemove(Number(b.dataset.del));
    if (!r.ok) return App.toast(r.error, 'bad');
    PG.crawls = null;
    PG.sites = null;
    Views.progress(el);
  });
  const ss = el.querySelector('#pgSite');
  if (ss)
    ss.onchange = () => {
      PG.site = ss.value;
      PG.crawls = null;
      Views.progress(el);
    };
  const sa = el.querySelector('#pgA'),
    sb = el.querySelector('#pgB');
  if (sa && sb) {
    sa.value = PG.a;
    sb.value = PG.b;
    sa.onchange = sb.onchange = () => {
      PG.a = Number(sa.value);
      PG.b = Number(sb.value);
      if (PG.a === PG.b) return App.toast('Choose two different crawls', 'bad');
      if (PG.a > PG.b) [PG.a, PG.b] = [PG.b, PG.a];
      PG.diff = null;
      Views.progress(el);
    };
  }
};

cs.dbStatus().then(s => {
  PG.status = s;
});
