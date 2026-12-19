'use strict';
/**
 * The competitor audit report: one comparison run as a self-contained, print-ready HTML document
 * (also printed to PDF). Sections: summary, scoreboard, where competitors beat you (with fixes),
 * what each competitor does better, your strengths, page-by-page factors, keyword placement,
 * keyword gap, the AI's reading, the action plan, method. Right-to-left text is kept readable.
 */
const { htmlEscape: h } = require('./utils');
const { beatBreakdown } = require('./competitors');

const num = v => (v == null ? '–' : typeof v === 'boolean' ? (v ? '✓' : '✗') : Number(v).toLocaleString('en-US'));
const bdi = s => `<bdi>${h(s)}</bdi>`;
const shortUrl = u => {
  try {
    const x = new URL(u);
    let p = x.pathname;
    try {
      p = decodeURIComponent(p);
    } catch {}
    return x.hostname.replace(/^www\./, '') + (p.length > 1 ? (p.length > 48 ? p.slice(0, 48) + '…' : p) : '');
  } catch {
    return u;
  }
};
const link = u => `<a href="${h(u)}" dir="auto">${h(shortUrl(u))}</a>`;
const typeName = t => (t === 'listing' ? 'listing page' : 'article');
const pri = p => `<span class="pri ${p}">${p}</span>`;

function competitorReportHtml(run, opts = {}) {
  const res = run.result;
  const ai = run.ai || null;
  const beat = res.beat || beatBreakdown(res);
  const b = opts.brand || {};
  const accent = /^#[0-9a-f]{6}$/i.test(b.color || '') ? b.color : '#0d9488';
  const logo = /^data:image\//.test(b.logo || '') ? `<img class="logo" src="${b.logo}" alt="">` : '';
  const when = new Date(run.run_at || Date.now());
  const me = res.sites.find(s => s.mine);
  const myPages = res.pages.filter(p => p.mine);
  const title = `Competitor audit: ${run.name || res.keyword || 'comparison'}`;
  const counts = { high: 0, medium: 0, low: 0 };
  beat.losses.forEach(l => counts[l.priority]++);

  const scoreboard = `<table><thead><tr><th>#</th><th>Site</th><th class="r">Score</th><th class="r">Factors led</th><th>Best page</th></tr></thead><tbody>${res.sites
    .map(
      s =>
        `<tr class="${s.mine ? 'mine' : ''}"><td>${s.rank}</td><td><b>${h(s.site)}</b>${s.mine ? ' <span class="tag">you</span>' : ''}</td><td class="r"><span class="bar"><i style="width:${s.score}%"></i></span> <b>${s.score}</b></td><td class="r">${s.wins}</td><td>${link(s.bestUrl)} <span class="muted">· ${typeName((res.pages.find(p => p.url === s.bestUrl) || {}).type)}</span></td></tr>`,
    )
    .join('')}</tbody></table>`;

  const losses = beat.losses.length
    ? `<table class="beat"><thead><tr><th>Priority</th><th>Factor</th><th class="r">You</th><th class="r">Best competitor</th><th class="r">Ahead of you</th><th>What to do</th></tr></thead><tbody>${beat.losses
        .map(
          l =>
            `<tr><td>${pri(l.priority)}</td><td><b>${h(l.label)}</b><div class="muted">${h(l.group)}${l.better === 'low' ? ' · lower is better' : ''}</div></td><td class="r">${num(l.mine)}</td><td class="r"><b>${num(l.best)}</b><div class="muted">${h(l.bestSite)}</div></td><td class="r">${l.beatenBy} site${l.beatenBy === 1 ? '' : 's'}</td><td dir="auto">${h(l.fix)}</td></tr>`,
        )
        .join('')}</tbody></table>`
    : '<p class="good">No competitor does better than your page on any measured factor.</p>';

  const bySite = beat.bySite.length
    ? `<div class="grid2">${beat.bySite
        .map(
          x =>
            `<div class="box"><h4>${h(x.site)} <span class="muted">· better on ${x.factors.length}</span></h4><ul>${x.factors.map(f => `<li>${h(f)}</li>`).join('')}</ul>${(() => {
              const a = ai && ai.pages ? ai.pages.find(p => shortUrl(p.url).startsWith(x.site) || (p.url || '').includes(x.site)) : null;
              return a && a.strengths.length ? `<div class="muted">AI: ${a.strengths.map(s => bdi(s)).join(' · ')}</div>` : '';
            })()}</div>`,
        )
        .join('')}</div>`
    : '';

  const strengths = beat.wins.length
    ? `<ul class="chips">${beat.wins.map(w => `<li>${h(w.label)}${w.lead ? ' <b>· you lead</b>' : ''}</li>`).join('')}</ul>`
    : '<p class="muted">No factor where your page is ahead of every competitor yet.</p>';

  const factors = `<div class="wide"><table class="factors"><thead><tr><th>Factor</th>${res.pages
    .map(
      p =>
        `<th class="r ${p.mine ? 'mine' : ''}">${h(shortUrl(p.url))}<div class="muted">#${p.rank} · ${p.score} · ${typeName(p.type)}</div></th>`,
    )
    .join('')}</tr></thead><tbody>${res.factors
    .map(
      f =>
        `<tr><td>${h(f.label)}</td>${res.pages.map(p => `<td class="r ${p.mine ? 'mine' : ''} ${f.leaders.includes(p.url) ? 'lead' : ''} ${p.ok && f.types && p.norm && p.norm[f.k] == null ? 'na' : ''}">${p.ok && p.values[f.k] !== undefined ? num(p.values[f.k]) : ''}</td>`).join('')}</tr>`,
    )
    .join('')}</tbody></table></div>`;

  const tick = v => (v ? '<span class="good">✓</span>' : '<span class="bad">✗</span>');
  const kwTable = res.keyword
    ? `<table><thead><tr><th>Page</th><th>Title</th><th>H1</th><th>Intro</th><th>URL</th><th>Description</th><th class="r">H2s</th><th class="r">Times</th><th class="r">Score</th></tr></thead><tbody>${res.pages
        .filter(p => p.ok)
        .map(p => {
          const k = p.kw || {};
          return `<tr class="${p.mine ? 'mine' : ''}"><td>${link(p.url)}</td><td>${tick(k.title)}</td><td>${tick(k.h1)}</td><td>${tick(k.intro)}</td><td>${tick(k.url)}</td><td>${tick(k.description)}</td><td class="r">${k.subheadings || 0}</td><td class="r">${k.count || 0}</td><td class="r"><b>${k.score || 0}</b></td></tr>`;
        })
        .join('')}</tbody></table>`
    : '<p class="muted">No target keyword was set for this comparison.</p>';

  const K = res.keywords;
  const aiPage = u => ((ai && ai.pages) || []).find(x => x.url === u);
  const targets = `<table><tbody>${res.pages
    .filter(p => p.ok)
    .map(p => {
      const a = aiPage(p.url);
      return `<tr class="${p.mine ? 'mine' : ''}"><td style="width:34%">${link(p.url)}</td><td>${a && a.primaryKeyword ? `<b>${bdi(a.primaryKeyword)}</b>${a.intent ? ` <span class="tag">${h(a.intent)}</span>` : ''}<br>` : ''}<span class="muted" dir="auto">${(K.perPage[p.url] || []).map(h).join(' · ')}</span></td></tr>`;
    })
    .join('')}</tbody></table>`;
  const gap = K.gap.length
    ? `<ul class="chips">${K.gap.map(g => `<li>${bdi(g.term)} <b>${g.count}</b></li>`).join('')}</ul>`
    : '<p class="muted">No clear keyword gap.</p>';

  const aiSection = ai
    ? `<h2>The AI's reading <span class="muted">(${h(ai.provider || 'AI')}${ai.model ? ' · ' + h(ai.model) : ''})</span></h2>
      ${ai.summary ? `<p class="lead" dir="auto">${h(ai.summary)}</p>` : ''}
      ${ai.leader && ai.leader.why ? `<p dir="auto"><b>Why ${h(shortUrl(ai.leader.url))} leads:</b> ${h(ai.leader.why)}</p>` : ''}
      ${ai.gaps.length ? `<h3>Content gaps</h3><ul dir="auto">${ai.gaps.map(g => `<li>${h(g)}</li>`).join('')}</ul>` : ''}
      ${ai.keywordIdeas.length ? `<h3>Keywords and questions to target</h3><ul class="chips">${ai.keywordIdeas.map(k => `<li>${bdi(k)}</li>`).join('')}</ul>` : ''}
      ${ai.pages.some(p => p.strengths.length || p.weaknesses.length) ? `<h3>Strengths and weaknesses</h3><table><thead><tr><th>Page</th><th>Strengths</th><th>Weaknesses</th></tr></thead><tbody>${ai.pages.map(p => `<tr><td>${link(p.url)}</td><td class="good" dir="auto">${p.strengths.map(h).join('<br>')}</td><td class="bad" dir="auto">${p.weaknesses.map(h).join('<br>')}</td></tr>`).join('')}</tbody></table>` : ''}`
    : '<h2>The AI\'s reading</h2><p class="muted">This run was made without AI. Connect Claude or ChatGPT in CrawlScope and compare again to add the primary keyword and intent of each page, content gaps and the AI\'s recommendations.</p>';

  // the action plan: AI recommendations first, then the measured fixes not already covered
  const plan = [
    ...((ai && ai.recommendations) || []).map(r => ({ priority: r.priority, title: r.title, detail: r.detail, src: 'AI' })),
    ...beat.losses.filter(l => l.priority !== 'low').map(l => ({ priority: l.priority, title: l.label, detail: l.fix, src: 'Measured' })),
    ...(beat.standard || []).map(g => ({ priority: g.priority, title: g.label, detail: g.fix, src: 'Listing page' })),
    // measured advice on factors the breakdown already covers is left out
    ...res.recommendations
      .filter(r => !r.k || !beat.losses.some(l => l.k === r.k && l.priority !== 'low'))
      .map(r => ({ priority: r.priority, title: '', detail: r.text, src: 'Measured' })),
  ];
  const seen = new Set();
  const order = { high: 0, medium: 1, low: 2 };
  const planRows = plan
    .filter(x => {
      const key = (x.title + x.detail).slice(0, 80);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => order[a.priority] - order[b.priority])
    .map(
      (x, i) =>
        `<tr><td>${i + 1}</td><td>${pri(x.priority)}</td><td dir="auto">${x.title ? `<b>${h(x.title)}</b><br>` : ''}${h(x.detail)}</td><td class="muted">${x.src}</td></tr>`,
    )
    .join('');

  const tm = res.typeMix;
  const mix =
    tm && tm.total
      ? `<h2>What kind of page competes</h2><p>Your page is ${tm.mine === 'listing' ? 'a <b>listing page</b> (a hub that links to many items)' : 'an <b>article</b>'}. The competing pages are ${tm.counts.article} article${tm.counts.article === 1 ? '' : 's'} and ${tm.counts.listing} listing page${tm.counts.listing === 1 ? '' : 's'}. Each page is scored as the kind of page it is: articles on depth, facts, author and sources; listing pages on the items they link to, item cards, intro text and collection structured data. Shared measures (keyword, structure, AI search, technical) count for both.</p>${
          tm.mismatch
            ? `<p class="callout">${
                tm.mine === 'listing'
                  ? `Google mostly shows single articles for this search${tm.topOther ? ', and the best-scoring competitor is one' : ''}. A listing page competes here at a disadvantage, however good it is. Keep it as the hub, and give the keyword its own full article, linked from the hub and back.`
                  : 'Most competing pages are listing pages: searchers may want a choice of items. Consider a listing page that links to your articles.'
              }</p>`
            : ''
        }`
      : '';
  const std = (beat.standard || []).length
    ? `<h3>What a strong listing page has, and yours doesn't yet</h3><table><thead><tr><th>Priority</th><th>Measure</th><th class="r">Yours</th><th>What to do</th></tr></thead><tbody>${beat.standard
        .map(
          g =>
            `<tr><td>${pri(g.priority)}</td><td><b>${h(g.label)}</b></td><td class="r">${num(g.mine)}${g.target && g.target !== true ? `<div class="muted">aim ${g.target}+</div>` : ''}</td><td dir="auto">${h(g.fix)}</td></tr>`,
        )
        .join('')}</tbody></table>`
    : '';
  const errors = res.pages.filter(p => !p.ok);
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${h(title)}</title><style>
:root{--ink:#0f172a;--muted:#64748b;--line:#e2e8f0;--bg:#f8fafc;--accent:${accent}}
@page{size:A4;margin:14mm 12mm 16mm}
*{box-sizing:border-box}body{font:13px/1.55 -apple-system,"Segoe UI",Tahoma,"Geeza Pro",sans-serif;color:var(--ink);margin:0;padding:28px 34px;max-width:1180px}
h1{font-size:28px;margin:0 0 6px;letter-spacing:-.02em}h2{font-size:19px;margin:34px 0 10px;padding-bottom:6px;border-bottom:2px solid ${accent}33;break-after:avoid}h3{font-size:14px;margin:18px 0 8px}h4{margin:0 0 6px;font-size:13px}
.muted{color:var(--muted);font-size:12px}.good{color:#059669}.bad{color:#dc2626}.lead{font-size:14px}
.logo{max-height:52px;max-width:220px;object-fit:contain}.brandbar{display:flex;justify-content:space-between;align-items:center;margin-bottom:22px}
.hero{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:18px 0}.kpi{border:1px solid var(--line);border-radius:12px;padding:12px 14px;background:var(--bg)}.kpi b{display:block;font-size:24px}.kpi.acc{border-color:${accent};background:${accent}11}
table{width:100%;border-collapse:collapse;margin:8px 0 6px;font-size:12px}th,td{padding:7px 8px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}th{font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);font-weight:600}
.r{text-align:right}tr{break-inside:avoid}tr.mine td,td.mine,th.mine{background:${accent}12}td.lead{font-weight:700;color:#b45309}
.tag{display:inline-block;font-size:10px;padding:1px 7px;border-radius:99px;border:1px solid ${accent};color:${accent};text-transform:uppercase;letter-spacing:.04em}
.pri{display:inline-block;font-size:10px;font-weight:700;padding:2px 8px;border-radius:99px;text-transform:uppercase}.pri.high{background:#fee2e2;color:#b91c1c}.pri.medium{background:#fef3c7;color:#92400e}.pri.low{background:#e0f2fe;color:#075985}
.bar{display:inline-block;width:90px;height:7px;background:var(--line);border-radius:4px;vertical-align:middle;overflow:hidden}.bar i{display:block;height:100%;background:${accent}}
.chips{list-style:none;padding:0;display:flex;flex-wrap:wrap;gap:6px}.chips li{border:1px solid var(--line);border-radius:99px;padding:3px 10px;font-size:12px;background:var(--bg)}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:12px}.box{border:1px solid var(--line);border-radius:10px;padding:12px;break-inside:avoid}.box ul{margin:4px 0 6px;padding-left:18px}
.wide{overflow-x:auto}.factors{font-size:11px}.factors th{text-transform:none;letter-spacing:0}
a{color:${accent};text-decoration:none}td.na{color:#94a3b8;opacity:.6}.callout{border-left:3px solid #f59e0b;background:#fffbeb;padding:10px 14px;border-radius:6px}bdi{unicode-bidi:isolate}
.cover{border-radius:16px;padding:22px 24px;background:linear-gradient(120deg,${accent}18,transparent 70%);border:1px solid var(--line)}
</style></head><body>
<div class="brandbar">${logo || (b.name ? `<b>${h(b.name)}</b>` : '<b>CrawlScope</b>')}<span class="muted">${h(b.website || '')}</span></div>
<div class="cover"><div class="muted">${h(b.title || 'Competitor audit')}${b.client ? ' · prepared for ' + h(b.client) : ''}</div>
<h1 dir="auto">${h(run.name || res.keyword || 'Competitor comparison')}</h1>
<div class="muted">${res.keyword ? `Target keyword “${bdi(res.keyword)}” · ` : ''}${res.pages.length} pages from ${res.sites.length} sites · ${h(when.toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short' }))}</div>
<div class="hero">
<div class="kpi acc"><span class="muted">Leader</span><b>${h(res.leader ? res.leader.site : '–')}</b><span class="muted">score ${res.leader ? res.leader.score : '–'}/100</span></div>
<div class="kpi"><span class="muted">Your position</span><b>${me ? '#' + me.rank + ' of ' + res.sites.length : '–'}</b><span class="muted">score ${me ? me.score : '–'}/100</span></div>
<div class="kpi"><span class="muted">Factors where competitors beat you</span><b>${beat.losses.length}</b><span class="muted">${counts.high} high · ${counts.medium} medium · ${counts.low} low</span></div>
<div class="kpi"><span class="muted">Factors you lead or share</span><b>${beat.wins.length}</b><span class="muted">of ${res.factors.length} measured</span></div>
</div>
${ai && ai.summary ? `<p class="lead" dir="auto">${h(ai.summary)}</p>` : ''}
<p class="muted">Your page${myPages.length > 1 ? 's' : ''}: ${myPages.map(p => link(p.url)).join(', ') || 'none in this comparison'}</p></div>

${mix}

<h2>Scoreboard</h2><p class="muted">Each site is scored by its best page, 0–100, relative to the best page on each factor (weighted). Pages that cannot be indexed count half.</p>${scoreboard}

<h2>Where competitors beat you</h2><p class="muted">Every measured factor where at least one competitor page of the same kind does better than your best page, most important first, with what to do about it.</p>${losses}
${std}

${bySite ? `<h2>What each competitor does better</h2>${bySite}` : ''}

<h2>Where you are strong</h2>${strengths}

<h2>Action plan</h2><table><thead><tr><th>#</th><th>Priority</th><th>Change</th><th>Source</th></tr></thead><tbody>${planRows}</tbody></table>

${aiSection}

<h2>Keywords</h2><h3>Where each page uses the target keyword</h3>${kwTable}
<h3>What each page targets</h3>${targets}
<h3>Keyword gap <span class="muted">(terms competitors focus on that your pages don't; the number is how many competitor sites use it)</span></h3>${gap}
${K.onlyYou.length ? `<h3>Only on your pages</h3><ul class="chips">${K.onlyYou.map(t => `<li>${bdi(t)}</li>`).join('')}</ul>` : ''}

<h2>Page by page</h2><p class="muted">The best value on each factor is highlighted; your pages are tinted; greyed values are not scored for that kind of page.</p>${factors}
${errors.length ? `<p class="bad">Not compared: ${errors.map(p => `${h(shortUrl(p.url))} (${h(p.error)})`).join(', ')}</p>` : ''}

<h2>Method</h2><p class="muted">CrawlScope fetched each page once (following redirects), like a search engine crawler, and measured on-page factors: target keyword placement, content depth and structure, facts, media, readability, AI-search readiness (GEO / AEO / AIO), structured data, title and description, server response time, author, freshness and cited sources. Scores compare pages with each other, not with Google's ranking; links to the pages, domain authority and user signals are not measured. ${ai ? 'The AI read the start of each page (as data) and gave its own assessment.' : ''}</p>
</body></html>`;
}

module.exports = { competitorReportHtml };
