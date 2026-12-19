'use strict';
/* Content & YMYL: what each page is about, which pages are "Your Money or Your Life", how they rate, and what to fix. Global: YmylUI */
/* global cs, Views, App, S, esc, AIUI, Charts, tcls, setTab, openConfig, TrustUI, TS, lnk, lnkDrill, Explorer */

const YS = { page: null, data: {}, level: 'all', cat: '', q: '', busy: {} };
const YMYL_CATS = {
  health: 'Health & medical',
  finance: 'Money & finance',
  legal: 'Legal',
  safety: 'Safety',
  news: 'News & civics',
  shopping: 'Shopping & payments',
};
const LEVEL = { high: ['High impact', 'bad'], medium: ['Medium impact', 'warn'], low: ['Low impact', 'muted'], none: ['Not YMYL', 'good'] };
const TYPES = {
  article: 'Article',
  story: 'Story / fiction',
  product: 'Product',
  checkout: 'Checkout / payment',
  listing: 'Listing / category',
  homepage: 'Homepage',
  policy: 'Policy / legal page',
  about: 'About / contact',
  news: 'News',
  recipe: 'Recipe',
  faq: 'FAQ',
  tool: 'Tool / calculator',
  page: 'Other page',
};
const QUALITY = { highest: 'Highest', high: 'High', medium: 'Medium', low: 'Low', lowest: 'Lowest' };
const lvChip = l => `<span class="vchip ${(LEVEL[l] || LEVEL.none)[1]}">${(LEVEL[l] || LEVEL.none)[0]}</span>`;
const YMYL_AI_CHECKS = ['ymyl', 'facts', 'references', 'studies', 'freshness'];

const YmylUI = {
  reset() {
    Object.assign(YS, { page: null, data: {}, busy: {} });
  },
  async rateAll() {
    const n = S.rows.filter(r => r.ymylLevel && r.ymylLevel !== 'none').length;
    if (!n) return App.toast('No YMYL pages found in this crawl', 'bad');
    await TrustUI.start(null, false, { scope: 'ymyl', checks: YMYL_AI_CHECKS });
  },
  async rateOne(id) {
    YS.data[id] = undefined;
    await TrustUI.start([id], true, { checks: YMYL_AI_CHECKS });
  },
  onProgress(st) {
    if (st.finished) YS.data = {};
    if (S.tab === 'ymyl') Views.ymyl(document.querySelector('#customView'));
  },
};
window.YmylUI = YmylUI;

const pagesOf = () => S.rows.filter(r => r.internal && r.kind === 'html' && r.status === 200 && r.pageType);

function bars(entries, total, cls = '') {
  return `<div class="ym-bars">${entries
    .map(
      ([label, n, c]) =>
        `<div class="ym-bar"><span>${esc(label)}</span><div><i class="${c || cls}" style="width:${total ? Math.max(2, Math.round((n / total) * 100)) : 0}%"></i></div><b>${n}</b></div>`,
    )
    .join('')}</div>`;
}

function siteTopics(pages) {
  const f = new Map();
  for (const r of pages) for (const t of (r.contentTopics || []).slice(0, 4)) f.set(t, (f.get(t) || 0) + 1);
  return [...f]
    .filter(([, n]) => n > 1)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 18);
}

Views.ymyl = function (el) {
  if (YS.page != null) return renderYmylPage(el, YS.page);
  const pages = pagesOf();
  if (!pages.length) {
    el.innerHTML = `<div class="dash"><div class="card ai-empty"><h4>Content & YMYL</h4><p class="muted">Crawl a website and CrawlScope reads every page to work out what it is about and which pages are “Your Money or Your Life” — health, money, legal, safety, news or payment pages where wrong information can hurt people. Each one is rated against Google’s YMYL quality standards with recommendations for that article.</p></div></div>`;
    return;
  }
  const ym = pages.filter(r => r.ymylLevel && r.ymylLevel !== 'none');
  const cnt = l => ym.filter(r => r.ymylLevel === l).length;
  const rated = ym.filter(r => r.ymylScore != null);
  const avg = rated.length ? Math.round(rated.reduce((a, r) => a + r.ymylScore, 0) / rated.length) : null;
  const aiRated = ym.filter(r => r.aiTrust && r.aiTrust.ymyl && r.aiTrust.ymyl.rating != null);
  const types = Object.entries(pages.reduce((m, r) => ((m[r.pageType] = (m[r.pageType] || 0) + 1), m), {})).sort((a, b) => b[1] - a[1]);
  const cats = Object.entries(ym.reduce((m, r) => ((m[r.ymylCategory] = (m[r.ymylCategory] || 0) + 1), m), {})).sort((a, b) => b[1] - a[1]);
  const st = TS.job;
  const running = st && st.running;
  const lvOrder = { high: 3, medium: 2, low: 1 };
  const q = YS.q.trim().toLowerCase();
  const list = ym
    .filter(r => (YS.level === 'all' || r.ymylLevel === YS.level) && (!YS.cat || r.ymylCategory === YS.cat))
    .filter(r => !q || `${r.url} ${r.title} ${(r.contentTopics || []).join(' ')}`.toLowerCase().includes(q))
    .sort((a, b) => lvOrder[b.ymylLevel] - lvOrder[a.ymylLevel] || (a.ymylScore ?? 100) - (b.ymylScore ?? 100));
  const FAILED = {
    author: 'no author',
    credentials: 'expertise not shown',
    reviewed: 'not reviewed',
    dated: 'no date',
    fresh: 'outdated',
    sources: 'weak sources',
    claims_sourced: 'unsourced studies',
    safe_claims: 'risky claims',
    safety_advice: 'no “see a doctor”',
    disclaimer: 'no disclaimer',
    disclosure: 'affiliate not disclosed',
    depth: 'thin',
  };
  const topics = siteTopics(pages);
  el.innerHTML = `<div class="dash">
    <div class="card"><div class="ai-res-h"><h4>Content & YMYL</h4><span class="muted small">What each page is about, and whether wrong information on it could harm a reader’s health, money, rights or safety</span><div class="spacer"></div>
      ${running ? `<button class="btn" data-act="trust-stop">Stop AI rating</button>` : `<button class="btn primary" data-act="ymyl-ai" ${ym.length ? '' : 'disabled'}>Rate YMYL pages with ${esc(AIUI.name())} ✦</button>`}
      <button class="btn small" data-act="ai-settings">AI settings…</button></div>
      ${TrustUI.progress()}
      <p class="muted small">The rating below needs no AI: it checks each page against the YMYL standards in Google’s Search Quality Rater Guidelines — who wrote it and their expertise, expert review, sources, freshness, safe claims and disclaimers. The AI rating reads the article itself, checks its claims against expert consensus, scores E-E-A-T and writes recommendations that quote the article (up to ${S.cfg.trustMax || 10} page${(S.cfg.trustMax || 10) === 1 ? '' : 's'} per run, highest-impact pages first).</p>
    </div>
    <div class="kpis">
      <div class="kpi"><div class="kv">${pages.length}</div><div class="kl">Pages understood</div></div>
      <div class="kpi"><div class="kv">${ym.length}</div><div class="kl">YMYL pages</div></div>
      <div class="kpi"><div class="kv bad-t">${cnt('high')}</div><div class="kl">High impact</div></div>
      <div class="kpi"><div class="kv warn-t">${cnt('medium')}</div><div class="kl">Medium impact</div></div>
      <div class="kpi"><div class="kv ${avg == null ? '' : tcls(avg)}">${avg ?? '–'}</div><div class="kl">Average YMYL rating</div></div>
      <div class="kpi"><div class="kv">${aiRated.length}</div><div class="kl">Rated by AI ✦</div></div>
    </div>
    <div class="cards2">
      <div class="card"><h4>What kind of pages</h4>${bars(
        types.map(([t, n]) => [TYPES[t] || t, n]),
        pages.length,
        'acc',
      )}</div>
      <div class="card"><h4>YMYL topics</h4>${
        cats.length
          ? bars(
              cats.map(([c, n]) => [YMYL_CATS[c] || c, n, 'bad']),
              ym.length,
            )
          : '<p class="muted">No health, money, legal, safety, news or payment pages found — this site is not YMYL.</p>'
      }
        ${topics.length ? `<h4 class="ym-h">What the site talks about</h4><div class="ym-tags">${topics.map(([t, n]) => `<span title="${n} pages">${esc(t)} <b>${n}</b></span>`).join('')}</div>` : ''}</div>
    </div>
    ${
      ym.length
        ? `<div class="card"><div class="ym-filter"><div class="pg-tabs">${[
            ['all', 'All', ym.length],
            ['high', 'High impact', cnt('high')],
            ['medium', 'Medium', cnt('medium')],
            ['low', 'Low', cnt('low')],
          ]
            .map(([k, l, n]) => `<button class="${YS.level === k ? 'active' : ''}" data-lv="${k}">${l} <b>${n}</b></button>`)
            .join('')}</div><div class="spacer"></div>
            <select id="ymCat"><option value="">All topics</option>${cats.map(([c]) => `<option value="${c}" ${YS.cat === c ? 'selected' : ''}>${esc(YMYL_CATS[c] || c)}</option>`).join('')}</select>
            <input id="ymQ" placeholder="Filter pages…" value="${esc(YS.q)}"></div>
          <table class="tbl rv-t ym-t"><thead><tr><th>Page</th><th>Topic</th><th>Impact</th><th class="r">Rating</th><th class="r">AI ✦</th><th>Main gaps</th></tr></thead><tbody>
          ${list
            .slice(0, 400)
            .map(r => {
              const ai = r.aiTrust && r.aiTrust.ymyl;
              return `<tr class="click" data-ym="${r.id}"><td class="u"><div class="ex-title">${esc(r.title || r.h1 || '(no title)')}</div><div class="small muted">${lnkDrill(r.url)}</div></td>
              <td>${esc(YMYL_CATS[r.ymylCategory] || '')}<div class="small muted">${esc((r.ymylTerms || []).slice(0, 3).join(' · '))}</div></td>
              <td>${lvChip(r.ymylLevel)}</td><td class="r"><b class="${tcls(r.ymylScore)}">${r.ymylScore ?? '–'}</b><div class="small muted">${esc(r.ymylLabel || '')}</div></td>
              <td class="r">${ai && ai.rating != null ? `<b class="${tcls(ai.rating)}">${ai.rating}</b>` : '<span class="muted">–</span>'}</td>
              <td class="small">${(r.ymylFailed || [])
                .filter(f => FAILED[f])
                .slice(0, 4)
                .map(f => `<span class="ym-gap">${FAILED[f]}</span>`)
                .join('')}</td></tr>`;
            })
            .join(
              '',
            )}</tbody></table>${list.length > 400 ? `<div class="muted small pad">Showing 400 of ${list.length}. Use the filters.</div>` : ''}${list.length ? '' : '<div class="muted pad">No pages match.</div>'}</div>`
        : ''
    }
  </div>`;
  bindYmyl(el);
  const cat = el.querySelector('#ymCat');
  if (cat) cat.onchange = () => ((YS.cat = cat.value), Views.ymyl(el));
  const qi = el.querySelector('#ymQ');
  if (qi)
    qi.oninput = () => {
      YS.q = qi.value;
      clearTimeout(qi._t);
      qi._t = setTimeout(() => {
        Views.ymyl(el);
        const n = el.querySelector('#ymQ');
        n.focus();
        n.setSelectionRange(n.value.length, n.value.length);
      }, 250);
    };
};

function bindYmyl(el) {
  const on = (sel, fn) =>
    el.querySelectorAll(sel).forEach(
      b =>
        (b.onclick = e => {
          e.preventDefault();
          fn(b);
        }),
    );
  on('[data-act="ymyl-ai"]', () => YmylUI.rateAll());
  on('[data-act="trust-stop"]', () => cs.trustStop());
  on('[data-act="ai-settings"]', () => openConfig('ai'));
  on('[data-lv]', b => ((YS.level = b.dataset.lv), Views.ymyl(el)));
  on('[data-ym]', b => ((YS.page = Number(b.dataset.ym)), Views.ymyl(el)));
}

async function renderYmylPage(el, id) {
  const r = S.byId.get(id);
  if (!r) {
    YS.page = null;
    return Views.ymyl(el);
  }
  if (YS.data[id] === undefined) {
    el.innerHTML = '<div class="dash"><div class="card muted">Loading…</div></div>';
    YS.data[id] = (await cs.ymylPage(id)) || null;
    if (S.tab !== 'ymyl' || YS.page !== id) return;
  }
  const d = YS.data[id] || {};
  const rep = d.report;
  const ai = d.ai;
  const st = TS.job;
  const busy = st && st.running && (st.current || []).some(u => u === r.url);
  const groups = {};
  for (const c of (rep && rep.checks) || []) (groups[c.group] = groups[c.group] || []).push(c);
  const mark = p =>
    p === true ? '<span class="good-t">✓</span>' : p === false ? '<span class="bad-t">✗</span>' : '<span class="muted">–</span>';
  const bar = (l, v) =>
    `<div class="ym-bar"><span>${l}</span><div><i class="${v >= 70 ? 'acc' : v >= 50 ? 'warn' : 'bad'}" style="width:${v || 0}%"></i></div><b>${v ?? '–'}</b></div>`;
  el.innerHTML = `<div class="dash ym-page">
    <div class="card"><div class="ai-res-h"><button class="btn small" data-act="back">‹ All YMYL pages</button><div class="spacer"></div>
      <button class="btn small" data-act="explore">Explore page & section</button><button class="btn small" data-act="grid">Show in grid</button></div>
      <h3 class="ym-title">${esc(r.title || r.h1 || '(no title)')}</h3><div class="small">${lnk(r.url)}</div>
      <div class="ym-chips">${lvChip(r.ymylLevel)}${r.ymylCategory ? `<span class="vchip">${esc(YMYL_CATS[r.ymylCategory] || r.ymylCategory)}</span>` : ''}<span class="vchip muted">${esc(TYPES[r.pageType] || r.pageType || '')}</span><span class="vchip muted">${esc(r.contentPurpose || '')}</span></div>
      <div class="ym-about"><b>About:</b> ${esc((r.contentTopics || []).join(' · ') || '—')}${r.ymylTerms && r.ymylTerms.length ? `<br><b>YMYL terms found:</b> ${esc(r.ymylTerms.join(' · '))}` : ''}</div>
    </div>
    ${
      rep
        ? `<div class="cards2"><div class="card"><div class="rv-head">${Charts.ring(rep.score, 'YMYL rating', rep.label)}<div class="rv-sum"><div class="rv-verdict">${esc(rep.label)} quality for a ${esc((LEVEL[rep.level] || LEVEL.none)[0].toLowerCase())} ${esc(rep.categoryLabel.toLowerCase())} page</div>
            <p class="muted small">Rated without AI against the standards Google’s quality raters apply to YMYL pages. ${rep.recommendations.length} thing${rep.recommendations.length === 1 ? '' : 's'} to fix.</p></div></div>
          ${Object.entries(groups)
            .map(
              ([g, cs2]) =>
                `<h4 class="ym-h">${esc(g)}</h4><table class="tbl ym-checks">${cs2.map(c => `<tr><td class="ym-m">${mark(c.pass)}</td><td><b>${esc(c.label)}</b><div class="small muted">${esc(c.detail)}</div></td></tr>`).join('')}</table>`,
            )
            .join('')}</div>
        <div class="card"><h4>Recommendations for this article</h4>${
          rep.recommendations.length
            ? rep.recommendations
                .map(
                  x =>
                    `<div class="ym-rec"><span class="pri ${x.priority}">${x.priority}</span><div><div class="small muted">${esc(x.group)} · ${esc(x.issue)}</div><div>${esc(x.fix)}</div></div></div>`,
                )
                .join('')
            : '<p class="good-t">Meets every YMYL check we can test without AI.</p>'
        }</div></div>`
        : '<div class="card muted">This page is not YMYL, so it is not held to the YMYL standard. You can still rate it with AI.</div>'
    }
    <div class="card"><div class="ai-res-h"><h4>AI YMYL rating ✦</h4>${ai ? `<span class="muted small">${esc(d.aiProvider || '')} · ${d.aiAt ? new Date(d.aiAt).toLocaleString() : ''}</span>` : ''}<div class="spacer"></div>
      ${busy ? '<span class="spin"></span> <span class="muted">Rating…</span>' : `<button class="btn ${ai ? 'small' : 'primary'}" data-act="rate-one">${ai ? 'Rate again' : `Rate this article with ${esc(AIUI.name())}`}</button>`}</div>
      ${d.aiError ? `<div class="bad-t">${esc(d.aiError)}</div>` : ''}
      ${
        ai
          ? `<div class="cards2"><div><div class="rv-head">${Charts.ring(ai.rating || 0, 'AI rating', QUALITY[ai.quality] || '')}<div class="rv-sum"><div class="rv-verdict">${esc(ai.summary)}</div>
              <div class="ym-chips">${ai.isYmyl ? lvChip(ai.harm) : '<span class="vchip good">AI: not YMYL</span>'}${ai.category !== 'none' ? `<span class="vchip">${esc(YMYL_CATS[ai.category] || ai.category)}</span>` : ''}${ai.consensus !== 'not_applicable' ? `<span class="vchip ${ai.consensus === 'agrees' ? 'good' : ai.consensus === 'mixed' ? 'warn' : 'bad'}">Expert consensus: ${esc(ai.consensus)}</span>` : ''}</div></div></div>
              <h4 class="ym-h">E-E-A-T</h4><div class="ym-bars">${bar('Experience', ai.eeat.experience)}${bar('Expertise', ai.eeat.expertise)}${bar('Authoritativeness', ai.eeat.authoritativeness)}${bar('Trust', ai.eeat.trust)}</div>
              ${ai.strengths.length ? `<h4 class="ym-h">Already good</h4><ul class="ym-ul">${ai.strengths.map(s => `<li>${esc(s)}</li>`).join('')}</ul>` : ''}</div>
            <div><h4>AI recommendations</h4>${ai.recommendations
              .map(
                x =>
                  `<div class="ym-rec"><span class="pri ${x.priority}">${x.priority}</span><div><div class="small muted">${esc(x.area)} · ${esc(x.issue)}</div>${x.quote ? `<blockquote class="ym-q">${esc(x.quote)}</blockquote>` : ''}<div>${esc(x.fix)}</div></div></div>`,
              )
              .join('')}</div></div>`
          : busy
            ? ''
            : `<p class="muted">${esc(AIUI.name())} reads the article, decides how much harm wrong advice could cause, checks it against expert consensus${S.cfg.trustWeb ? ' (with web search)' : ''}, scores E-E-A-T and writes recommendations quoting the article. It also fact-checks claims and references; see them in Trust & Compliance.</p>`
      }
    </div>
  </div>`;
  const on = (sel, fn) => el.querySelectorAll(sel).forEach(b => (b.onclick = () => fn(b)));
  on('[data-act="back"]', () => ((YS.page = null), Views.ymyl(el)));
  on('[data-act="explore"]', () => Explorer.open(id));
  on('[data-act="grid"]', () => App.goToRecord(id, 'internal'));
  on('[data-act="rate-one"]', () => YmylUI.rateOne(id));
}
