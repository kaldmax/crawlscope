'use strict';
/* Project dashboard: what opens when a project is chosen. One view over all its crawl sessions:
   the latest numbers with the change since the crawl before, since the first crawl, scores and
   problems over time, what the last crawl fixed and broke, the competitor comparisons and the
   sessions to open. Global: PD */
/* global cs, Views, App, S, PG, ProgressUI, Gate, esc, fdate, ago, chg, tcls, trendChart, sessionsCard, setTab, openConfig */

const PD = { comp: null, logo: {} };

const pdNum = v => (v == null ? '–' : Number(v).toLocaleString());
function pdDelta(a, b, invert) {
  if (a == null || b == null) return '';
  const d = b - a;
  if (!d) return '<span class="pd-d same">no change</span>';
  const good = invert ? d < 0 : d > 0;
  return `<span class="pd-d ${good ? 'up' : 'down'}">${d > 0 ? '▲' : '▼'} ${Math.abs(d).toLocaleString()}</span>`;
}

async function pdCompetitors() {
  try {
    const st = await cs.compSets();
    if (!st.sets.length) return { sets: [], latest: {} };
    const r = await cs.compRuns(null);
    const latest = {};
    const prev = {};
    for (const run of r.runs || []) {
      if (!latest[run.set_id]) latest[run.set_id] = run;
      else if (!prev[run.set_id]) prev[run.set_id] = run;
    }
    return { sets: st.sets, latest, prev };
  } catch {
    return { sets: [], latest: {} };
  }
}

function pdCompCard(c) {
  if (!c || !c.sets.length)
    return `<div class="card pd-comp"><h4>Competitors</h4><p class="muted small">Compare your pages with competitors' pages for your main keywords and follow who leads.</p><button class="btn" data-pd="comp-new">Add a comparison</button></div>`;
  const rows = c.sets
    .map(s => {
      const run = c.latest[s.id];
      const sum = run && run.summary;
      const me = sum && (sum.sites || []).find(x => x.mine);
      const pm = c.prev[s.id] && (c.prev[s.id].summary.sites || []).find(x => x.mine);
      return `<tr class="click" data-pd-set="${esc(s.id)}"><td><b>${esc(s.name)}</b>${s.keyword ? `<div class="small muted">“${esc(s.keyword)}”</div>` : ''}</td>
        <td>${sum && sum.leader ? `${sum.leader.mine ? '🏆 ' : ''}${esc(sum.leader.site)}` : '<span class="muted">not compared yet</span>'}</td>
        <td class="r">${me ? `<b>#${me.rank}</b> <span class="muted small">of ${sum.sites.length}</span>` : '–'}</td>
        <td class="r">${me ? `${me.score} ${pm ? pdDelta(pm.score, me.score) : ''}` : '–'}</td>
        <td class="r muted small">${run ? esc(ago(run.run_at)) : ''}</td></tr>`;
    })
    .join('');
  return `<div class="card pd-comp"><div class="ai-res-h"><h4>Competitors</h4><div class="spacer"></div><button class="btn small" data-pd="comp">Open Competitors</button></div>
    <table class="tbl"><thead><tr><th>Comparison</th><th>Leader</th><th class="r">You</th><th class="r">Your score</th><th class="r">Last run</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

Views.project = async function (el) {
  const proj = typeof Gate !== 'undefined' && Gate.st && Gate.st.project;
  if (!PG.status) el.innerHTML = '<div class="dash"><div class="card muted">Loading the project…</div></div>';
  await ProgressUI.load();
  PD.comp = await pdCompetitors();
  if (S.tab !== 'project') return;
  const crawls = PG.crawls || [];
  const last = crawls[crawls.length - 1];
  const prev = crawls[crawls.length - 2];
  const first = crawls[0];
  const st = last && (PG.steps || {})[last.id];
  const name = proj ? proj.name : PG.site || 'This website';
  const site = (proj && proj.website) || PG.site || '';
  const logo = PD.logo[site];
  const initial = esc((name || '?').trim().charAt(0).toUpperCase());

  const hero = `<div class="pd-hero">
    <div class="pd-logo">${logo ? `<img src="${esc(logo)}" alt="">` : `<span>${initial}</span>`}</div>
    <div class="pd-id"><div class="pd-kicker">Project</div><h2>${esc(name)}</h2><div class="pd-site">${esc(site)}${last ? ` · last crawl ${esc(ago(last.finished_at))}` : ''} · ${crawls.length} session${crawls.length === 1 ? '' : 's'}</div></div>
    <div class="pd-ring">${last && last.health != null ? `<svg viewBox="0 0 44 44"><circle class="t" cx="22" cy="22" r="19"/><circle class="v ${tcls(last.health)}" cx="22" cy="22" r="19" style="stroke-dasharray:${(last.health / 100) * 119.4} 119.4"/></svg><b>${last.health}</b><span>SEO health</span>` : '<b>–</b><span>SEO health</span>'}</div>
    <div class="pd-acts"><button class="btn primary" data-pd="crawl">▶ Crawl now</button>${last && last.has_data && PG.openId !== last.id ? `<button class="btn" data-pd-open="${last.id}">Open latest session</button>` : ''}${PG.openId ? '<button class="btn" data-pd="dashboard">View the open session</button>' : ''}</div>
  </div>`;

  if (!PG.status || !PG.status.connected) {
    el.innerHTML = `<div class="dash pd">${hero}<div class="card muted">The project history is not available: the database is not connected.</div></div>`;
    return pdBind(el, site);
  }
  if (!crawls.length) {
    el.innerHTML = `<div class="dash pd">${hero}<div class="card pd-empty"><h3>No crawls yet</h3><p>Crawl ${esc(site || 'the website')} to get its first SEO health score. Every crawl is saved here, so each new one shows what improved, what is new and how the scores move.</p><button class="btn primary" data-pd="crawl">▶ Crawl ${esc(site || 'now')}</button></div>${pdCompCard(PD.comp)}</div>`;
    return pdBind(el, site);
  }

  const kpi = (
    label,
    k,
    invert,
    fmt,
  ) => `<div class="pd-kpi"><div class="pd-kl">${label}</div><div class="pd-kv">${fmt ? fmt(last) : pdNum(last[k])}</div>
    <div class="pd-kd">${prev ? `${pdDelta(prev[k], last[k], invert)} <span class="muted">vs last crawl</span>` : '<span class="muted">first crawl</span>'}</div>
    ${crawls.length > 2 ? `<div class="pd-kd small">${pdDelta(first[k], last[k], invert)} <span class="muted">since ${esc(new Date(first.finished_at).toLocaleDateString())}</span></div>` : ''}</div>`;
  const kpis = `<div class="pd-kpis">${kpi('SEO health', 'health')}${kpi('URLs crawled', 'urls')}${kpi('High-priority issue types', 'high_issues', true)}${kpi('URLs with issues', 'issue_urls', true)}${kpi('GEO · AEO · AIO', 'geo', false, l => `${pdNum(l.geo)} · ${pdNum(l.aeo)} · ${pdNum(l.aio)}`)}${last.gsc_clicks != null ? kpi('Google clicks', 'gsc_clicks') : kpi('Indexable pages', 'indexable')}</div>`;

  const since = st
    ? `<div class="card pd-since"><h4>Since the crawl before</h4><div class="pd-since-g">
        <div><b class="good-t">${st.fixed || 0}</b><span>issue types fixed${st.fixedHigh ? ` (${st.fixedHigh} high)` : ''}</span></div>
        <div><b class="${st.added ? 'bad-t' : ''}">${st.added || 0}</b><span>new issue types${st.addedHigh ? ` (${st.addedHigh} high)` : ''}</span></div>
        <div><b class="good-t">${pdNum(st.urlsFixed)}</b><span>URLs got better</span></div>
        <div><b class="${st.urlsAdded ? 'bad-t' : ''}">${pdNum(st.urlsAdded)}</b><span>URLs got new issues</span></div></div>
        <button class="btn small" data-pd="progress">See what changed →</button></div>`
    : `<div class="card pd-since"><h4>Since the crawl before</h4><p class="muted small">This is the first crawl of the project. Crawl again after making changes to see what got fixed.</p></div>`;

  const charts = `<div class="cards2"><div class="card"><h4>Scores over time</h4>${trendChart(crawls, [
    ['health', '#2dd4bf', 100, 'SEO health'],
    ['geo', '#a78bfa', 100, 'GEO'],
    ['aeo', '#f472b6', 100, 'AEO'],
    ['aio', '#fbbf24', 100, 'AIO'],
  ])}</div><div class="card"><h4>Problems over time</h4>${trendChart(crawls, [
    ['issue_urls', '#f87171', 0, 'URLs with issues'],
    ['high_issues', '#fb923c', 0, 'High-priority issue types'],
  ])}</div></div>`;

  el.innerHTML = `<div class="dash pd">${hero}${kpis}<div class="pd-row">${since}${pdCompCard(PD.comp)}</div>${charts}${sessionsCard(crawls)}</div>`;
  pdBind(el, site);
};

function pdBind(el, site) {
  const on = (sel, fn) => el.querySelectorAll(sel).forEach(b => (b.onclick = e => (e.preventDefault(), fn(b))));
  on('[data-pd="crawl"]', () => {
    const btn = document.getElementById('btnStart');
    if (btn && !btn.disabled) btn.click();
  });
  on('[data-pd="dashboard"]', () => setTab('dashboard'));
  on('[data-pd="progress"]', () => setTab('progress'));
  on('[data-pd="comp"]', () => setTab('competitors'));
  on('[data-pd="comp-new"]', () => {
    if (typeof COMP !== 'undefined') COMP.edit = { urls: [] };
    setTab('competitors');
  });
  on('[data-pd-set]', b => {
    if (typeof COMP !== 'undefined') {
      COMP.cur = b.dataset.pdSet;
      COMP.edit = null;
      COMP.run = null;
      COMP.runs = [];
    }
    setTab('competitors');
  });
  on('[data-pd-open]', b => ProgressUI.open(Number(b.dataset.pdOpen)));
  on('[data-open]', b => ProgressUI.open(Number(b.dataset.open)));
  on('[data-del]', async b => {
    if (!confirm('Delete this crawl session from the project history? This cannot be undone.')) return;
    const r = await cs.dbRemove(Number(b.dataset.del));
    if (!r.ok) return App.toast(r.error, 'bad');
    PG.crawls = null;
    Views.project(el);
  });
  // the site's logo (cached by the main process)
  if (site && PD.logo[site] === undefined) {
    PD.logo[site] = null;
    cs.projectsLogo({ website: site })
      .then(r => {
        const url = r && r.logo && r.logo.dataUrl;
        if (url) {
          PD.logo[site] = url;
          const box = el.querySelector('.pd-logo');
          if (box) box.innerHTML = `<img src="${esc(url)}" alt="">`;
        }
      })
      .catch(() => {});
  }
}
window.pdRefresh = () => S.tab === 'project' && Views.project(document.getElementById('customView'));
