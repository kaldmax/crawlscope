'use strict';
/* Competitors tab: comparisons of your pages with competitors' pages for a keyword. Each run crawls
   the pages, scores them on measurable factors (no AI needed), maps their keywords, and, with an AI
   connected, adds its reading. Runs are kept, so the tab shows who leads and how that changes.
   Global: COMP */
/* global cs, Views, App, S, AIUI, esc, lnk */

const COMP = { sets: [], cur: null, edit: null, runs: [], trend: null, run: null, prog: null, sec: 'board', database: false };
const COMP_COLORS = ['#38bdf8', '#f59e0b', '#a78bfa', '#f472b6', '#34d399', '#fb7185', '#facc15', '#60a5fa'];
const compSiteColor = (site, sites) => {
  const s = sites.find(x => x.site === site);
  if (s && s.mine) return 'var(--accent)';
  const others = sites.filter(x => !x.mine).map(x => x.site);
  return COMP_COLORS[Math.max(0, others.indexOf(site)) % COMP_COLORS.length];
};
const compDate = d => new Date(d).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const compShort = u => {
  try {
    const x = new URL(u);
    let path = x.pathname;
    try {
      path = decodeURIComponent(path);
    } catch {}
    return x.hostname.replace(/^www\./, '') + (path.length > 1 ? path.slice(0, 28) + (path.length > 28 ? '…' : '') : '');
  } catch {
    return u;
  }
};
const fmtVal = (f, v) => {
  if (v == null) return '<span class="muted">–</span>';
  if (v === true) return '✓';
  if (v === false) return '<span class="muted">✗</span>';
  if (f.k === 'keyword') return v + '/100';
  return Number(v).toLocaleString();
};

function compEditor() {
  const e = COMP.edit;
  return `<div class="card comp-edit"><h4>${e.id ? 'Edit comparison' : 'New comparison'}</h4>
    <p class="muted small">Add the pages that compete for the same search: your page(s) and competitors' pages, one URL per line, up to ${COMP.maxUrls || 30}. Pages from your site are marked as yours.</p>
    <div class="comp-form">
      <label>Name<input id="cpName" value="${esc(e.name || '')}" placeholder="e.g. Running shoes guide"></label>
      <label>Target keyword <span class="muted">(optional)</span><input id="cpKw" value="${esc(e.keyword || '')}" placeholder="e.g. best running shoes"></label>
      <label>Your site<input id="cpMine" value="${esc(e.mySite || (S.cfg && S.cfg.startUrl) || '')}" placeholder="example.com"></label>
    </div>
    <label class="comp-urls">Pages<textarea id="cpUrls" rows="7" class="tech-map" placeholder="https://www.yoursite.com/running-shoes&#10;https://www.competitor-a.com/best-running-shoes&#10;https://www.competitor-b.com/guide/running-shoes">${esc((e.urls || []).join('\n'))}</textarea></label>
    <label class="chk"><input type="checkbox" id="cpJs" ${e.renderJs ? 'checked' : ''}> Render JavaScript (for sites built with React, Vue…)</label>
    <div class="row-btns"><button class="btn primary" data-act="save-run">Save and compare</button><button class="btn" data-act="save">Save</button><button class="btn ghost" data-act="cancel">Cancel</button>${e.id ? '<button class="btn ghost danger" data-act="del-set">Delete comparison</button>' : ''}</div></div>`;
}

function compHead(set) {
  const aiOn = AIUI.ready();
  const busy = COMP.prog && COMP.prog.setId === set.id;
  const runsSel = COMP.runs.length
    ? `<select id="cpRun">${COMP.runs.map(r => `<option value="${r.id}" ${COMP.run && String(COMP.run.id) === String(r.id) ? 'selected' : ''}>${esc(compDate(r.run_at))}${r.has_ai ? ' · ✦ AI' : ''}</option>`).join('')}</select>`
    : '';
  return `<div class="card comp-head"><div><h3 dir="auto">${esc(set.name)}</h3><div class="muted small">${set.keyword ? `Keyword <b>“<bdi>${esc(set.keyword)}</bdi>”</b> · ` : ''}${set.urls.length} pages · your site ${esc(set.mySite)}</div>
    <div class="muted small">${aiOn ? `✦ ${esc(AIUI.name())} adds its reading to each run.` : `Runs without AI (measured factors and keywords). ${AIUI.connectLink('Connect an AI for keyword intent, gaps and advice →')}`}</div></div>
    <div class="comp-head-r">${runsSel}${
      busy
        ? `<span class="comp-busy">${COMP.prog.step === 'ai' ? `✦ ${esc(AIUI.name())} is comparing…` : `Crawling ${COMP.prog.done || 0} of ${COMP.prog.total}…`}</span><button class="btn" data-act="stop">Stop</button>`
        : `<button class="btn primary" data-act="run">${COMP.runs.length ? 'Compare again' : 'Compare now'}</button>`
    }${COMP.run ? '<button class="btn" data-act="report-pdf" title="The full competitor audit as a PDF">Audit report (PDF)</button><button class="btn ghost" data-act="report-html" title="The full competitor audit as an HTML page">HTML</button>' : ''}<button class="btn ghost" data-act="edit">Edit</button></div></div>`;
}

function compLeader(res, trend) {
  const L = res.leader;
  const me = res.sites.find(s => s.mine);
  const last = trend && trend.changes.length ? trend.changes[trend.changes.length - 1] : null;
  const prev = COMP.runs.length > 1 && COMP.run ? COMP.runs[COMP.runs.findIndex(r => String(r.id) === String(COMP.run.id)) + 1] : null;
  const prevMe = prev && (prev.summary.sites || []).find(s => s.mine);
  const delta = me && prevMe ? me.score - prevMe.score : null;
  return `<div class="comp-leader ${L && L.mine ? 'you' : ''}">
    <div class="comp-crown">${L && L.mine ? '🏆' : '⚑'}</div>
    <div><div class="muted small">${res.keyword ? `Leading for “<bdi>${esc(res.keyword)}</bdi>”` : 'Leading this comparison'}</div>
      <div class="comp-lead-site">${L ? esc(L.site) + (L.mine ? ' <span class="chip good">you</span>' : '') : '–'}</div>
      <div class="muted small">${L ? `Best page ${lnk(L.url)} · score ${L.score}/100` : ''}</div></div>
    <div class="comp-me">${
      me
        ? `<div class="muted small">Your position</div><div class="comp-rank">#${me.rank}<span>of ${res.sites.length}</span></div><div class="small">score ${me.score}${delta != null ? ` <b class="${delta >= 0 ? 'good-t' : 'bad-t'}">${delta >= 0 ? '+' : ''}${delta}</b> since last run` : ''}</div>`
        : '<div class="muted small">None of the pages is on your site.</div>'
    }</div>
    ${last ? `<div class="comp-change small">Lead changed ${esc(compDate(last.at))}: ${esc(last.from)} → <b>${esc(last.to)}</b></div>` : ''}
  </div>`;
}

function compBoard(res) {
  const max = 100;
  return `<div class="card"><h4>Scoreboard</h4><p class="muted small">Each site is scored by its best page (0–100, relative to the best page on each factor). “Wins” are the factors where the site's page does best.</p>
    <div class="comp-board">${res.sites
      .map(
        s =>
          `<div class="comp-bar ${s.mine ? 'mine' : ''}"><span class="cb-rank">#${s.rank}</span><span class="cb-site">${esc(s.site)}${s.mine ? ' <span class="chip good">you</span>' : ''}</span><span class="cb-track"><span class="cb-fill" style="width:${(s.score / max) * 100}%;background:${compSiteColor(s.site, res.sites)}"></span></span><span class="cb-score">${s.score}</span><span class="cb-wins muted small">${s.wins} wins</span></div>`,
      )
      .join('')}</div></div>`;
}

function compTrendChart(trend) {
  if (!trend || trend.runs.length < 2)
    return `<div class="card"><h4>Who leads over time</h4><p class="muted">Run this comparison again later (after you change your page, or next week) to see the lead and the scores move.</p></div>`;
  const W = 900;
  const H = 220;
  const P = 28;
  const n = trend.runs.length;
  const xs = i => P + (i * (W - 2 * P)) / Math.max(1, n - 1);
  const ys = v => H - P - (v / 100) * (H - 2 * P);
  const sites = trend.series.map(s => ({ site: s.site, mine: s.mine }));
  const lines = trend.series
    .map(s => {
      const col = compSiteColor(s.site, sites);
      const pts = s.points
        .map((p, i) => (p ? `${xs(i)},${ys(p.score)}` : null))
        .filter(Boolean)
        .join(' ');
      return `<polyline points="${pts}" fill="none" stroke="${col}" stroke-width="${s.mine ? 3.5 : 2}" vector-effect="non-scaling-stroke"/>${s.points.map((p, i) => (p ? `<circle cx="${xs(i)}" cy="${ys(p.score)}" r="3.5" fill="${col}"><title>${esc(s.site)} · ${esc(compDate(p.at))}: ${p.score} (#${p.rank})</title></circle>` : '')).join('')}`;
    })
    .join('');
  const legend = trend.series
    .map(s => `<span class="lg"><i style="background:${compSiteColor(s.site, sites)}"></i>${esc(s.site)}${s.mine ? ' (you)' : ''}</span>`)
    .join('');
  const leaders = trend.runs
    .slice()
    .reverse()
    .slice(0, 12)
    .map(
      r =>
        `<tr><td class="small">${esc(compDate(r.at))}</td><td>${r.leader ? esc(r.leader.site) + (r.leader.mine ? ' <span class="chip good">you</span>' : '') : '–'}</td><td class="r">${r.leader ? r.leader.score : ''}</td><td class="r">${r.myRank ? '#' + r.myRank : '–'}</td></tr>`,
    )
    .join('');
  return `<div class="card"><h4>Who leads over time</h4><div class="comp-legend">${legend}</div>
    <svg class="lchart tall" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${[0, 50, 100].map(v => `<line x1="${P}" x2="${W - P}" y1="${ys(v)}" y2="${ys(v)}" class="gl"/>`).join('')}${lines}<text x="${P}" y="${H - 8}" class="lt">${esc(compDate(trend.runs[0].at))}</text><text x="${W - P}" y="${H - 8}" text-anchor="end" class="lt">${esc(compDate(trend.runs[n - 1].at))}</text></svg>
    ${trend.changes.length ? `<p class="small">${trend.changes.map(c => `${esc(compDate(c.at))}: lead went from ${esc(c.from)} to <b>${esc(c.to)}</b>`).join('<br>')}</p>` : '<p class="muted small">The lead has not changed between runs.</p>'}
    <table class="tbl"><thead><tr><th>Run</th><th>Leader</th><th class="r">Score</th><th class="r">You</th></tr></thead><tbody>${leaders}</tbody></table></div>`;
}

function compFactors(res) {
  const pages = res.pages;
  const head = pages
    .map(
      p =>
        `<th class="comp-col ${p.mine ? 'mine' : ''}" title="${esc(p.url)}">${esc(compShort(p.url))}${p.mine ? '<div class="chip good">you</div>' : ''}<div class="small muted">#${p.rank} · ${p.score}</div>${
          p.ok
            ? `<select class="comp-type" data-type-url="${esc(p.url)}" title="${esc((p.typeWhy || []).length ? 'Detected from: ' + p.typeWhy.join(', ') : 'What kind of page this is')}"><option value="article" ${p.type !== 'listing' ? 'selected' : ''}>Article</option><option value="listing" ${p.type === 'listing' ? 'selected' : ''}>Listing page</option></select>`
            : ''
        }</th>`,
    )
    .join('');
  let group = '';
  const rows = res.factors
    .map(f => {
      const g = f.group !== group ? `<tr class="comp-group"><td colspan="${pages.length + 1}">${esc(f.group)}</td></tr>` : '';
      group = f.group;
      const cells = pages
        .map(
          p =>
            `<td class="r ${p.mine ? 'mine' : ''} ${f.leaders.includes(p.url) ? 'lead' : ''} ${p.ok && p.norm && p.norm[f.k] == null && f.types ? 'na' : ''}" ${p.ok && p.norm && p.norm[f.k] == null && f.types ? `title="Not scored for ${p.type === 'listing' ? 'a listing page' : 'an article'}"` : ''}>${p.ok && p.values[f.k] !== undefined ? fmtVal(f, p.values[f.k]) : ''}</td>`,
        )
        .join('');
      return `${g}<tr><td>${esc(f.label)} <span class="muted small">${f.better === 'low' ? '(lower is better)' : ''}</span></td>${cells}</tr>`;
    })
    .join('');
  const errs = pages.filter(p => !p.ok);
  return `<div class="card"><div class="comp-card-h"><h4>Page by page</h4><button class="btn small" data-act="csv">Export CSV</button></div><p class="muted small">The best value on each factor is highlighted; your pages are tinted. Each page is scored as the kind of page it is: articles on depth, facts and sources, listing pages on the items they link to, their intro text and collection structured data. Greyed values are not scored for that page. Change a page's type under its name if it was detected wrong.</p>
    ${errs.length ? `<p class="bad-t small">Not compared: ${errs.map(p => `${esc(compShort(p.url))} (${esc(p.error)})`).join(', ')}</p>` : ''}
    <div class="comp-scroll"><table class="tbl comp-tbl"><thead><tr><th>Factor</th>${head}</tr></thead><tbody>${rows}</tbody></table></div></div>`;
}

function compKeywords(res, ai) {
  const K = res.keywords;
  const pages = res.pages.filter(p => p.ok);
  const aiPage = u => ((ai && ai.pages) || []).find(x => x.url === u) || null;
  const tick = v => (v ? '<b class="good-t">✓</b>' : '<span class="muted">✗</span>');
  const target = res.keyword
    ? `<div class="card"><h4>Where each page uses “<bdi>${esc(res.keyword)}</bdi>”</h4><div class="comp-scroll"><table class="tbl"><thead><tr><th>Page</th><th>Title</th><th>H1</th><th>First 100 words</th><th>URL</th><th>Description</th><th class="r">H2s</th><th class="r">Times</th><th class="r">per 1,000 words</th><th class="r">Score</th></tr></thead><tbody>${pages
        .map(p => {
          const k = p.kw || {};
          return `<tr class="${p.mine ? 'mine' : ''}"><td class="u">${lnk(p.url)}</td><td>${tick(k.title)}</td><td>${tick(k.h1)}</td><td>${tick(k.intro)}</td><td>${tick(k.url)}</td><td>${tick(k.description)}</td><td class="r">${k.subheadings || 0}</td><td class="r">${k.count || 0}</td><td class="r ${k.stuffed ? 'bad-t' : ''}">${k.density || 0}</td><td class="r"><b>${k.score || 0}</b></td></tr>`;
        })
        .join('')}</tbody></table></div></div>`
    : '<div class="card muted small">Add a target keyword to the comparison to see where each page uses it.</div>';
  const perPage = `<div class="card"><h4>What each page targets</h4><p class="muted small">${ai ? `Primary keyword and intent from ${esc(ai.provider || 'the AI')}; top terms from the page's title, headings and text (weighted).` : 'Top terms from each page’s title, headings and text (weighted). Connect an AI to also get each page’s primary keyword and search intent.'}</p>
    <table class="tbl"><tbody>${pages
      .map(p => {
        const a = aiPage(p.url);
        return `<tr class="${p.mine ? 'mine' : ''}"><td class="u" style="width:30%">${lnk(p.url)}${p.mine ? ' <span class="chip good">you</span>' : ''}</td><td>${a && a.primaryKeyword ? `<div><b>${esc(a.primaryKeyword)}</b>${a.intent ? ` <span class="chip">${esc(a.intent)}</span>` : ''}</div>${a.secondaryKeywords.length ? `<div class="small muted">${a.secondaryKeywords.map(esc).join(' · ')}</div>` : ''}` : ''}<div class="comp-terms">${(K.perPage[p.url] || []).map(t => `<span class="tchip">${esc(t)}</span>`).join('')}</div></td></tr>`;
      })
      .join('')}</tbody></table></div>`;
  const chips = (list, cls) =>
    list
      .map(
        x =>
          `<span class="tchip ${cls}" title="${esc((x.sites || []).join(', '))}">${esc(x.term || x)}${x.count ? `<b>${x.count}</b>` : ''}</span>`,
      )
      .join('');
  const gap = `<div class="card"><h4>Keyword gap</h4><p class="muted small">Terms competitors' pages focus on that your pages don't use in their title, headings or main terms. The number is how many competitor sites use it.</p>
    ${K.gap.length ? `<div class="comp-terms">${chips(K.gap, 'gap')}</div>` : '<p class="good-t small">No clear gap: your pages cover what the competitors focus on.</p>'}
    ${K.shared.length ? `<h5>Shared with competitors</h5><div class="comp-terms">${chips(K.shared, '')}</div>` : ''}
    ${K.onlyYou.length ? `<h5>Only on your pages</h5><div class="comp-terms">${chips(K.onlyYou, 'you')}</div>` : ''}</div>`;
  return target + perPage + gap;
}

/** The audit report inside the app: the same HTML as the export, in a shadow root so its styles stay apart. */
async function compMountReport(host) {
  if (!host) return;
  const id = COMP.run.id;
  const key =
    id +
    '|' +
    JSON.stringify(COMP.run.result.pages.map(p => p.type)) +
    '|' +
    (S.cfg.brandName || '') +
    (S.cfg.brandColor || '') +
    (S.cfg.brandLogo || '').length;
  if (!COMP.report || COMP.report.key !== key) {
    const r = await cs.compReportHtml({ id });
    if (!r.ok) return (host.innerHTML = `<p class="bad-t">${esc(r.error)}</p>`);
    COMP.report = { key, html: r.html };
  }
  if (!host.isConnected || !COMP.run || COMP.run.id !== id) return;
  const doc = new DOMParser().parseFromString(COMP.report.html, 'text/html');
  const css = [...doc.querySelectorAll('style')]
    .map(x => x.textContent)
    .join('\n')
    .replace(/:root\s*\{/g, ':host{')
    .replace(/(^|[}\s])body\s*\{/g, '$1.page{');
  host.innerHTML = '';
  const root = host.attachShadow ? host.shadowRoot || host.attachShadow({ mode: 'open' }) : host;
  root.innerHTML = `<style>${css}</style><div class="page">${doc.body.innerHTML}</div>`;
  // links open in the browser, not in the app
  root.addEventListener('click', e => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a) return;
    e.preventDefault();
    if (/^https?:\/\//.test(a.getAttribute('href'))) cs.openExternal(a.getAttribute('href'));
  });
}

const compNum = v => (v == null ? '–' : v === true ? '✓' : v === false ? '✗' : Number(v).toLocaleString());
function compBeat(res, ai) {
  const B = res.beat;
  if (!B) return '<div class="card muted">Compare again to see where competitors beat you.</div>';
  const pri = p => `<span class="chip ${p === 'high' ? 'bad' : p === 'medium' ? 'warn' : ''}">${p}</span>`;
  const cnt = p => B.losses.filter(l => l.priority === p).length;
  const head = `<div class="comp-beat-sum"><div><b class="bad-t">${B.losses.length}</b><span>factors where a competitor does better</span></div><div><b>${cnt('high')}</b><span>high priority</span></div><div><b>${cnt('medium')}</b><span>medium</span></div><div><b class="good-t">${B.wins.length}</b><span>factors you lead or share</span></div></div>`;
  const rows = B.losses
    .map(
      l =>
        `<tr><td>${pri(l.priority)}</td><td><b>${esc(l.label)}</b><div class="small muted">${esc(l.group)}${l.better === 'low' ? ' · lower is better' : ''}</div></td><td class="r">${compNum(l.mine)}</td><td class="r"><b>${compNum(l.best)}</b><div class="small muted">${esc(l.bestSite)}</div></td><td class="r">${l.beatenBy}</td><td class="small" dir="auto">${esc(l.fix)}</td></tr>`,
    )
    .join('');
  const table = B.losses.length
    ? `<div class="card"><h4>Where competitors beat you, and what to do</h4><p class="muted small">Every factor where at least one competitor page does better than your best page, most important first (how far behind × how much the factor weighs).</p><div class="comp-scroll"><table class="tbl comp-beat"><thead><tr><th>Priority</th><th>Factor</th><th class="r">You</th><th class="r">Best competitor</th><th class="r">Sites ahead</th><th>What to do</th></tr></thead><tbody>${rows}</tbody></table></div></div>`
    : '<div class="card good-t">No competitor does better than your page on any measured factor.</div>';
  const aiOf = site => ((ai && ai.pages) || []).find(p => (p.url || '').includes(site));
  const bySite = B.bySite.length
    ? `<div class="card"><h4>What each competitor does better than you</h4><div class="comp-sites">${B.bySite
        .map(x => {
          const a = aiOf(x.site);
          return `<div class="comp-site"><div class="cs-h"><b>${esc(x.site)}</b><span class="muted small">better on ${x.factors.length}</span></div><div class="comp-terms">${x.factors.map(f => `<span class="tchip gap">${esc(f)}</span>`).join('')}</div>${a && a.strengths.length ? `<div class="small muted" dir="auto">✦ ${a.strengths.map(esc).join(' · ')}</div>` : ''}</div>`;
        })
        .join('')}</div></div>`
    : '';
  const tm = res.typeMix;
  const mixNote =
    tm && tm.total
      ? `<div class="card comp-mix ${tm.mismatch ? 'warn' : ''}"><b>Your page is ${tm.mine === 'listing' ? 'a listing page' : 'an article'}.</b> The competing pages: ${tm.counts.article} article${tm.counts.article === 1 ? '' : 's'}, ${tm.counts.listing} listing page${tm.counts.listing === 1 ? '' : 's'}. ${
          tm.mismatch
            ? tm.mine === 'listing'
              ? 'Google mostly shows single articles for this search, so a listing page competes at a disadvantage: keep it as the hub and give the keyword its own full article, linked both ways.'
              : 'Most competing pages are listing pages: searchers may want a choice of items. Consider a listing page linking to your articles.'
            : 'Each page is compared with pages of its own kind on the measures that only fit one kind.'
        }</div>`
      : '';
  const std =
    B.standard && B.standard.length
      ? `<div class="card"><h4>What a strong listing page has, and yours doesn't yet</h4><p class="muted small">Measured against what a good listing page needs, because few or none of the competitors are listing pages.</p><table class="tbl comp-beat"><tbody>${B.standard
          .map(
            g =>
              `<tr><td>${pri(g.priority)}</td><td><b>${esc(g.label)}</b></td><td class="r">${compNum(g.mine)}${g.target && g.target !== true ? `<div class="small muted">aim ${g.target}+</div>` : ''}</td><td class="small" dir="auto">${esc(g.fix)}</td></tr>`,
          )
          .join('')}</tbody></table></div>`
      : '';
  const wins = `<div class="card"><h4>Where you are strong</h4>${B.wins.length ? `<div class="comp-terms">${B.wins.map(w => `<span class="tchip you">${esc(w.label)}${w.lead ? ' · you lead' : ''}</span>`).join('')}</div>` : '<p class="muted small">No factor where your page is ahead of every competitor yet.</p>'}</div>`;
  return mixNote + head + table + std + bySite + wins;
}

function compAdvice(res, ai) {
  const pri = p => `<span class="chip ${p === 'high' ? 'bad' : p === 'medium' ? 'warn' : ''}">${p}</span>`;
  const aiCard = ai
    ? `<div class="card comp-ai"><h4>✦ ${esc(ai.provider ? ai.provider.charAt(0).toUpperCase() + ai.provider.slice(1) : 'AI')}'s reading${ai.model ? ` <span class="muted small">${esc(ai.model)}</span>` : ''}</h4>
      ${ai.summary ? `<p>${esc(ai.summary)}</p>` : ''}
      ${ai.leader && ai.leader.why ? `<p><b>Why ${esc(compShort(ai.leader.url))} leads:</b> ${esc(ai.leader.why)}</p>` : ''}
      ${ai.recommendations.length ? `<h5>What to change</h5><table class="tbl">${ai.recommendations.map(r => `<tr><td style="width:80px">${pri(r.priority)}</td><td><b>${esc(r.title)}</b><div class="small">${esc(r.detail)}</div></td></tr>`).join('')}</table>` : ''}
      ${ai.gaps.length ? `<h5>Content gaps</h5><ul>${ai.gaps.map(g => `<li>${esc(g)}</li>`).join('')}</ul>` : ''}
      ${ai.keywordIdeas.length ? `<h5>Keywords and questions to target</h5><div class="comp-terms">${ai.keywordIdeas.map(k => `<span class="tchip gap">${esc(k)}</span>`).join('')}</div>` : ''}
      ${ai.pages.some(p => p.strengths.length || p.weaknesses.length) ? `<h5>Strengths and weaknesses</h5><table class="tbl">${ai.pages.map(p => `<tr><td class="u" style="width:30%">${lnk(p.url)}</td><td class="small"><span class="good-t">${p.strengths.map(esc).join('<br>')}</span></td><td class="small"><span class="bad-t">${p.weaknesses.map(esc).join('<br>')}</span></td></tr>`).join('')}</table>` : ''}</div>`
    : `<div class="card comp-ai muted"><h4>✦ AI reading</h4><p>${AIUI.ready() ? 'This run was made without AI. Compare again to add it.' : AIUI.connectLink('Connect Claude or ChatGPT in Configuration → Integrations →')} The AI adds each page's primary keyword and intent, the content gaps, why the leader leads and what to change.</p></div>`;
  const recs = res.recommendations.length
    ? `<div class="card"><h4>Recommendations (measured)</h4><table class="tbl">${res.recommendations.map(r => `<tr><td style="width:80px">${pri(r.priority)}</td><td>${esc(r.text)}${res.pages.filter(p => p.mine).length > 1 ? `<div class="small muted">${esc(compShort(r.url))}</div>` : ''}</td></tr>`).join('')}</table></div>`
    : '';
  return aiCard + recs;
}

async function compLoad(setId) {
  COMP.cur = setId;
  COMP.run = null;
  const r = await cs.compRuns(setId);
  COMP.runs = r.runs || [];
  COMP.trend = r.trend || null;
  COMP.database = !!r.database;
  if (COMP.runs[0]) {
    const one = await cs.compRun(COMP.runs[0].id);
    if (one.ok) COMP.run = one.run;
  }
}

Views.competitors = async function (el) {
  const st = await cs.compSets();
  COMP.sets = st.sets;
  COMP.maxUrls = st.maxUrls;
  if (st.running && !COMP.prog) COMP.prog = { setId: st.running, step: 'crawl', done: 0, total: 0 };
  if (COMP.cur && !COMP.sets.some(s => s.id === COMP.cur)) COMP.cur = null;
  if (!COMP.cur && COMP.sets[0] && !COMP.edit) await compLoad(COMP.sets[0].id);
  if (S.tab !== 'competitors') return;
  const set = COMP.sets.find(s => s.id === COMP.cur);
  const pills = `<div class="cu-pills">${COMP.sets.map(s => `<button class="cu-pill ${s.id === COMP.cur && !COMP.edit ? 'on' : ''}" data-set="${esc(s.id)}"><bdi>${esc(s.name)}</bdi></button>`).join('')}<button class="cu-pill add" data-act="new">+ New comparison</button></div>`;
  let body;
  if (COMP.edit) body = compEditor();
  else if (!set)
    body = `<div class="card comp-empty"><h3>Compare your pages with competitors</h3><p>Pick a keyword and add your page and the pages that rank for it. CrawlScope crawls just those pages, scores them on content, keyword use, AI-search readiness, technical and trust factors, shows who leads and which keywords you're missing, and keeps every run so you can follow the lead over time.</p><p class="muted small">Works without AI. With Claude or ChatGPT connected it also explains the gaps and what to change.</p><button class="btn primary" data-act="new">New comparison</button></div>`;
  else {
    const res = COMP.run ? COMP.run.result : null;
    const ai = COMP.run ? COMP.run.ai : null;
    const secs = [
      ['board', 'Who leads'],
      ['beat', `Where they beat you${res && res.beat && res.beat.losses.length ? ` · ${res.beat.losses.length}` : ''}`],
      ['pages', 'Page by page'],
      ['keywords', 'Keywords'],
      ['advice', ai ? '✦ Advice' : 'Advice'],
      ['report', 'Audit report'],
    ];
    body =
      compHead(set) +
      (!res
        ? '<div class="card muted">Not compared yet. Press “Compare now”.</div>'
        : compLeader(res, COMP.trend) +
          `<div class="cu-pills comp-secs">${secs.map(([k, l]) => `<button class="cu-pill ${COMP.sec === k ? 'on' : ''}" data-sec="${k}">${l}</button>`).join('')}</div>` +
          (
            {
              board: () => compBoard(res) + compTrendChart(COMP.trend),
              beat: () => compBeat(res, ai),
              pages: () => compFactors(res),
              keywords: () => compKeywords(res, ai),
              advice: () => compAdvice(res, ai),
              report: () =>
                `<div class="card comp-report-bar"><div><h4>Audit report</h4><span class="muted small">The full competitor audit, as it prints. Export it to share.</span></div><div class="btnrow"><button class="btn primary" data-act="report-pdf">Export PDF</button><button class="btn" data-act="report-html">Export HTML</button></div></div><div class="comp-paper" id="compReport"><p class="muted">Building the report…</p></div>`,
            }[COMP.sec] || (() => '')
          )()) +
      (COMP.database
        ? ''
        : '<p class="muted small">The server can\'t be reached, so only the last 10 runs of each comparison are kept on this computer for now.</p>');
  }
  el.innerHTML = `<div class="dash comp">${pills}${body}</div>`;
  const on = (sel, fn) => el.querySelectorAll(sel).forEach(b => (b.onclick = e => (e.preventDefault(), fn(b))));
  const val = id => (el.querySelector('#' + id) || {}).value || '';
  on('[data-set]', async b => {
    COMP.edit = null;
    await compLoad(b.dataset.set);
    Views.competitors(el);
  });
  on('[data-sec]', b => {
    COMP.sec = b.dataset.sec;
    Views.competitors(el);
  });
  on('[data-act="new"]', () => {
    COMP.edit = { urls: [] };
    Views.competitors(el);
  });
  on('[data-act="edit"]', () => {
    COMP.edit = { ...set };
    Views.competitors(el);
  });
  on('[data-act="cancel"]', () => {
    COMP.edit = null;
    Views.competitors(el);
  });
  const save = async runAfter => {
    const r = await cs.compSaveSet({
      id: COMP.edit.id,
      name: val('cpName'),
      keyword: val('cpKw'),
      mySite: val('cpMine'),
      urls: val('cpUrls'),
      renderJs: el.querySelector('#cpJs').checked,
    });
    if (!r.ok) return App.toast(r.error, 'bad');
    COMP.edit = null;
    await compLoad(r.set.id);
    if (runAfter) await compRun(r.set.id);
    Views.competitors(el);
  };
  on('[data-act="save"]', () => save(false));
  on('[data-act="save-run"]', () => save(true));
  on('[data-act="del-set"]', async () => {
    if (!confirm(`Delete “${COMP.edit.name}” and its saved runs on this computer?`)) return;
    await cs.compDeleteSet(COMP.edit.id);
    COMP.edit = null;
    COMP.cur = null;
    Views.competitors(el);
  });
  on('[data-act="run"]', async () => {
    await compRun(set.id);
    Views.competitors(el);
  });
  on('[data-act="stop"]', () => cs.compStop());
  on('[data-act="csv"]', () => compCsv());
  const report = async format => {
    App.toast(format === 'pdf' ? 'Building the PDF report…' : 'Building the report…');
    const r = await cs.compReport({ id: COMP.run.id, format });
    if (!r.ok) return App.toast(r.error, 'bad');
    if (r.path) App.toast('Saved ' + r.path, 'good');
  };
  on('[data-act="report-pdf"]', () => report('pdf'));
  if (COMP.sec === 'report' && COMP.run) compMountReport(el.querySelector('#compReport'));
  el.querySelectorAll('[data-type-url]').forEach(
    sel =>
      (sel.onchange = async () => {
        const r = await cs.compSetType({ setId: COMP.cur, url: sel.dataset.typeUrl, type: sel.value });
        if (!r.ok) return App.toast(r.error, 'bad');
        const i = COMP.sets.findIndex(x => x.id === r.set.id);
        if (i >= 0) COMP.sets[i] = r.set;
        // the run is scored again with the new type
        const rr = await cs.compRun(COMP.run.id);
        if (rr.ok) COMP.run = rr.run;
        App.toast(`Scored as ${sel.value === 'listing' ? 'a listing page' : 'an article'}`, 'good');
        Views.competitors(el);
      }),
  );
  on('[data-act="report-html"]', () => report('html'));
  const sel = el.querySelector('#cpRun');
  if (sel)
    sel.onchange = async () => {
      const one = await cs.compRun(sel.value);
      if (!one.ok) return App.toast(one.error, 'bad');
      COMP.run = one.run;
      Views.competitors(el);
    };
};

async function compRun(setId) {
  const r = await cs.compStart({
    setId,
    provider: AIUI.ready() ? AIUI.providerId() : '',
    model: (S.cfg && S.cfg.aiModel) || '',
    language: (S.cfg && S.cfg.aiLanguage) || 'English',
    useAi: AIUI.ready(),
  });
  if (!r.ok) return App.toast(r.error, 'bad');
  const n = (COMP.sets.find(s => s.id === setId) || { urls: [] }).urls.length;
  COMP.prog = { setId, step: 'crawl', done: 0, total: n };
}

function compCsv() {
  const res = COMP.run && COMP.run.result;
  if (!res) return;
  const cell = v => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const rows = [
    ['factor', ...res.pages.map(p => p.url)],
    ['mine', ...res.pages.map(p => (p.mine ? 'yes' : ''))],
    ['score', ...res.pages.map(p => p.score)],
    ['rank', ...res.pages.map(p => p.rank)],
    ...res.factors.map(f => [f.label, ...res.pages.map(p => (p.values[f.k] == null ? '' : p.values[f.k]))]),
    ['top terms', ...res.pages.map(p => (res.keywords.perPage[p.url] || []).join('; '))],
  ];
  cs.exportCsv({ name: 'competitor-comparison.csv', csv: rows.map(r => r.map(cell).join(',')).join('\n') }).then(
    p => p && App.toast('Exported ' + p, 'good'),
  );
}

const compRefresh = () => {
  if (S.tab === 'competitors') Views.competitors(document.getElementById('customView'));
};
cs.onCompProgress(p => {
  COMP.prog = { ...(COMP.prog || {}), ...p };
  if (S.tab === 'competitors') {
    const b = document.querySelector('.comp-busy');
    if (b) b.textContent = p.step === 'ai' ? `✦ ${AIUI.name()} is comparing…` : `Crawling ${p.done || 0} of ${p.total}…`;
    else compRefresh();
  }
});
cs.onCompDone(async d => {
  COMP.prog = null;
  if (!d.ok) App.toast(d.error, 'bad');
  else {
    App.toast(d.aiError ? `Compared without AI (${d.aiError})` : 'Comparison done', d.aiError ? 'bad' : 'good');
    if (COMP.cur === d.setId) {
      await compLoad(d.setId);
      COMP.sec = 'board';
    }
  }
  compRefresh();
});
window.compGo = (sec, setId) => {
  if (sec) COMP.sec = sec;
  if (setId) COMP.cur = setId;
  compRefresh();
};
