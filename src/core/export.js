'use strict';
const { csvEscape, htmlEscape: h } = require('./utils');
const { renderMarkdown } = require('./markdown');
const { ymylReport } = require('./ymyl');
const { buildXlsx } = require('./xlsx');

const ALL_COLUMNS = [
  ['url', 'Address'],
  ['segment', 'Segment'],
  ['kind', 'Content Kind'],
  ['contentType', 'Content Type'],
  ['status', 'Status Code'],
  ['statusText', 'Status'],
  ['indexable', 'Indexable'],
  ['indexabilityStatus', 'Indexability Status'],
  ['internal', 'Internal'],
  ['depth', 'Crawl Depth'],
  ['title', 'Title 1'],
  ['titleLength', 'Title 1 Length'],
  ['titlePixels', 'Title 1 Pixel Width'],
  ['metaDescription', 'Meta Description 1'],
  ['metaDescLength', 'Meta Description 1 Length'],
  ['metaDescPixels', 'Meta Description 1 Pixel Width'],
  ['metaKeywords', 'Meta Keywords 1'],
  ['h1', 'H1'],
  ['h1Count', 'H1 Count'],
  ['h2', 'H2'],
  ['h2Count', 'H2 Count'],
  ['metaRobots', 'Meta Robots'],
  ['xRobotsTag', 'X-Robots-Tag'],
  ['canonical', 'Canonical Link Element'],
  ['relNext', 'rel="next"'],
  ['relPrev', 'rel="prev"'],
  ['size', 'Size (bytes)'],
  ['transferSize', 'Transferred (bytes)'],
  ['wordCount', 'Word Count'],
  ['textRatio', 'Text Ratio'],
  ['readability', 'Flesch Reading Ease'],
  ['inlinks', 'Unique Inlinks'],
  ['allInlinks', 'Inlinks'],
  ['outlinks', 'Unique Internal Outlinks'],
  ['externalOutlinks', 'Unique External Outlinks'],
  ['linkScore', 'Link Score'],
  ['responseTime', 'Response Time (ms)'],
  ['lastModified', 'Last Modified'],
  ['redirectUrl', 'Redirect URL'],
  ['jsRedirectUrl', 'JavaScript Redirect URL'],
  ['redirectHops', 'Redirect Hops'],
  ['finalUrl', 'Final URL'],
  ['lang', 'Language'],
  ['schemaTypes', 'Structured Data Types'],
  ['schemaErrors', 'Schema Errors'],
  ['schemaWarnings', 'Schema Warnings'],
  ['imageCount', 'Images'],
  ['imagesMissingAlt', 'Images Missing Alt'],
  ['inSitemap', 'In Sitemap'],
  ['contentHash', 'Hash'],
  ['closestSimilarity', 'Closest Similarity %'],
  ['nearDupOf', 'Closest Near Duplicate'],
  ['author', 'Author'],
  ['datePublished', 'Date Published'],
  ['dateModified', 'Date Modified'],
  ['questionHeadings', 'Question Headings'],
  ['conciseAnswers', 'Concise Answers'],
  ['statCount', 'Statistics'],
  ['externalContentLinks', 'Content Citations'],
  ['jsDependency', 'JS Dependency %'],
  ['aiBotsBlocked', 'AI Bots Blocked'],
  ['ai.geo', 'GEO Score'],
  ['ai.aeo', 'AEO Score'],
  ['ai.aio', 'AIO Score'],
  ['productPrice', 'Price'],
  ['productCurrency', 'Currency'],
  ['productSku', 'SKU'],
  ['productAvailability', 'Availability'],
  ['pageType', 'Page Type'],
  ['ymylLevel', 'YMYL Impact'],
  ['ymylCategory', 'YMYL Topic'],
  ['ymylScore', 'YMYL Rating'],
  ['backlinks', 'Backlinks'],
  ['refDomains', 'Linking Domains'],
  ['bingClicks', 'Bing Clicks'],
  ['issues', 'Issues'],
];

function get(r, key) {
  if (key.includes('.')) {
    const [a, b] = key.split('.');
    return r[a] ? r[a][b] : '';
  }
  return r[key];
}

/** Cell value for Excel: arrays joined, objects summarised, numbers kept as numbers. */
function cell(v) {
  if (v == null) return '';
  if (Array.isArray(v)) return v.map(x => (typeof x === 'object' && x ? x.text || x.url || JSON.stringify(x) : x)).join(' | ');
  if (typeof v === 'object') return JSON.stringify(v);
  return v;
}

/** Excel workbook: all URLs, issues, the URLs behind each issue, and all links. */
/** The crawl as sheets ({ name, rows, widths }): All URLs, Issues, Issue URLs and, optionally, Links. */
function crawlSheets(records, issues, links, maxLinks = 500000) {
  const done = records.filter(r => r.state === 'done');
  const sheets = [
    {
      name: 'All URLs',
      rows: [ALL_COLUMNS.map(c => c[1]), ...done.map(r => ALL_COLUMNS.map(c => cell(get(r, c[0]))))],
      widths: ALL_COLUMNS.map((c, i) => (i === 0 ? 60 : 16)),
    },
    {
      name: 'Issues',
      rows: [
        ['Issue', 'Category', 'Type', 'Priority', 'URLs', '% of pages', 'Description', 'How to fix'],
        ...issues.map(i => [i.name, i.cat, i.type, i.priority, i.count, i.pct, i.desc, i.fix]),
      ],
      widths: [40, 18, 10, 10, 8, 10, 60, 60],
    },
    {
      name: 'Issue URLs',
      rows: [
        ['Issue', 'Priority', 'Address'],
        ...issues.flatMap(i => i.urls.map(id => [i.name, i.priority, records[id] ? records[id].url : ''])),
      ],
      widths: [40, 10, 80],
    },
  ];
  if (links) {
    const rows = [];
    for (const l of links) {
      const f = records[l.from],
        t = records[l.to];
      if (!f || !t) continue;
      rows.push([l.type, f.url, t.url, l.anchor || '', l.alt || '', !l.nofollow, t.status, !!l.inContent]);
      if (rows.length >= maxLinks) break;
    }
    sheets.push({
      name: 'Links',
      rows: [['Type', 'Source', 'Destination', 'Anchor', 'Alt Text', 'Follow', 'Status Code', 'In Content'], ...rows],
      widths: [10, 60, 60, 30, 20, 8, 10, 10],
    });
  }
  return sheets;
}

function crawlToXlsx(records, issues, links) {
  return buildXlsx(crawlSheets(records, issues, links));
}

function recordsToCsv(records, columns = ALL_COLUMNS) {
  const lines = [columns.map(c => csvEscape(c[1])).join(',')];
  for (const r of records) lines.push(columns.map(c => csvEscape(get(r, c[0]))).join(','));
  return '﻿' + lines.join('\r\n');
}

function issuesToCsv(issues, records) {
  const lines = ['Issue,Category,Type,Priority,URLs,% of pages,Description,How to fix'];
  for (const i of issues) lines.push([i.name, i.cat, i.type, i.priority, i.count, i.pct, i.desc, i.fix].map(csvEscape).join(','));
  lines.push('', 'Issue,Address');
  for (const i of issues) for (const id of i.urls) lines.push([i.name, records[id].url].map(csvEscape).join(','));
  return '﻿' + lines.join('\r\n');
}

function linksToCsv(links, records) {
  const lines = ['Type,Source,Destination,Anchor,Alt Text,Follow,Status Code,In Content'];
  for (const l of links) {
    const f = records[l.from],
      t = records[l.to];
    if (!f || !t) continue;
    lines.push([l.type, f.url, t.url, l.anchor, l.alt, l.nofollow ? 'false' : 'true', t.status, l.inContent].map(csvEscape).join(','));
  }
  return '﻿' + lines.join('\r\n');
}

/**
 * XML sitemap of the indexable pages. Options: lastmod, priority (by depth), changefreq
 * ('auto' guesses from depth and page type, or a fixed value), images (adds image:image entries),
 * include / exclude (regex, one per line).
 */
function buildSitemapXml(records, opts = {}) {
  const rx = v =>
    String(v || '')
      .split('\n')
      .map(x => x.trim())
      .filter(Boolean)
      .map(x => {
        try {
          return new RegExp(x, 'i');
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  const inc = rx(opts.include);
  const exc = rx(opts.exclude);
  const pages = records
    .filter(r => r.internal && r.kind === 'html' && r.status === 200 && r.indexable)
    .filter(r => (!inc.length || inc.some(re => re.test(r.url))) && !exc.some(re => re.test(r.url)))
    .sort((a, b) => (a.depth || 0) - (b.depth || 0) || a.url.localeCompare(b.url));
  const esc = s =>
    String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/'/g, '&apos;').replace(/"/g, '&quot;');
  const FREQ = ['always', 'hourly', 'daily', 'weekly', 'monthly', 'yearly', 'never'];
  const freqOf = p => {
    if (FREQ.includes(opts.changefreq)) return opts.changefreq;
    if (opts.changefreq !== 'auto') return '';
    if (!p.depth) return 'daily';
    if (/^(news|listing)$/.test(p.pageType)) return 'daily';
    if (/^(policy|about)$/.test(p.pageType)) return 'yearly';
    return p.depth <= 1 ? 'weekly' : 'monthly';
  };
  const img = !!opts.images;
  let out = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"${img ? ' xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"' : ''}>\n`;
  for (const p of pages.slice(0, 50000)) {
    out += `  <url>\n    <loc>${esc(p.url)}</loc>\n`;
    const lm = p.dateModified || p.lastModified;
    const t = lm ? Date.parse(lm) : NaN;
    if (opts.lastmod !== false && !isNaN(t)) out += `    <lastmod>${new Date(t).toISOString().slice(0, 10)}</lastmod>\n`;
    const f = freqOf(p);
    if (f) out += `    <changefreq>${f}</changefreq>\n`;
    if (opts.priority) out += `    <priority>${Math.max(0.1, 1 - (p.depth || 0) * 0.2).toFixed(1)}</priority>\n`;
    if (img)
      [...new Set((p.images || []).map(i => i.url).filter(u => /^https?:\/\//.test(u) && !/\.svg(\?|$)/i.test(u)))]
        .slice(0, 1000)
        .forEach(u => (out += `    <image:image><image:loc>${esc(u)}</image:loc></image:image>\n`));
    out += '  </url>\n';
  }
  return out + '</urlset>\n';
}

function scoreColor(s) {
  return s >= 80 ? '#16a34a' : s >= 50 ? '#d97706' : '#dc2626';
}

function gauge(label, score) {
  return `<div class="gauge"><svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="50" fill="none" stroke="#e5e7eb" stroke-width="12"/>
  <circle cx="60" cy="60" r="50" fill="none" stroke="${scoreColor(score)}" stroke-width="12" stroke-linecap="round"
   stroke-dasharray="${(score / 100) * 314} 314" transform="rotate(-90 60 60)"/><text x="60" y="68" text-anchor="middle" font-size="28" font-weight="700" fill="#111">${score}</text></svg><div>${h(label)}</div></div>`;
}

function bars(obj) {
  const max = Math.max(1, ...Object.values(obj));
  return (
    '<table class="bars">' +
    Object.entries(obj)
      .map(([k, v]) => `<tr><td>${h(k)}</td><td><div class="bar" style="width:${(v / max) * 100}%"></div></td><td>${v}</td></tr>`)
      .join('') +
    '</table>'
  );
}

function du(u) {
  try {
    return decodeURI(u);
  } catch {
    return u;
  }
}
const PROV = { claude: 'Claude', codex: 'ChatGPT', ollama: 'Ollama' };
const AREA = {
  visual: 'Visual',
  ux: 'UX',
  mobile: 'Mobile',
  content: 'Content',
  seo: 'SEO',
  code: 'Code',
  accessibility: 'Accessibility',
  performance: 'Performance',
  geo: 'AI search',
  eeat: 'E-E-A-T',
  conversion: 'Conversion',
};

function aiReviewsSection(site, maxPages = 30) {
  const rv = site.aiInsights && site.aiInsights.reviews;
  if (!rv) return '';
  const list = Object.values(rv)
    .filter(x => !x.error && x.findings)
    .sort((a, b) => (a.score ?? 101) - (b.score ?? 101));
  if (!list.length) return '';
  const avg = Math.round(list.reduce((a, x) => a + (x.score || 0), 0) / list.length);
  const cell = v => `<td class="num" style="color:${v == null ? '#94a3b8' : scoreColor(v)}">${v ?? '–'}</td>`;
  const table = `<table><thead><tr><th>Page</th><th>AI score</th><th>Visual</th><th>Content</th><th>SEO</th><th>Code</th><th>AI search</th><th>High</th></tr></thead><tbody>${list.map(x => `<tr><td class="url">${h(du(x.url))}</td>${cell(x.score)}${cell(x.scores.visual)}${cell(x.scores.content)}${cell(x.scores.seo)}${cell(x.scores.code)}${cell(x.scores.aiSearch)}<td class="num">${x.findings.filter(f => f.severity === 'high').length}</td></tr>`).join('')}</tbody></table>`;
  const blocks = list
    .slice(0, maxPages)
    .map(x => {
      const s = x.screenshots || {};
      return `<div class="rv"><div class="rv-top"><div class="rv-h"><div class="rv-score" style="border-color:${scoreColor(x.score)};color:${scoreColor(x.score)}">${x.score ?? '–'}</div><div><div class="rv-url">${h(du(x.url))}</div><div class="rv-v">${h(x.verdict)}</div></div></div>
      ${s.desktop || s.mobile ? `<div class="rv-shots">${s.desktop ? `<img class="d" src="data:${s.desktop.mime};base64,${s.desktop.data}">` : ''}${s.mobile ? `<img class="m" src="data:${s.mobile.mime};base64,${s.mobile.data}">` : ''}</div>` : ''}
      </div>${x.strengths && x.strengths.length ? `<div class="muted"><b>Strengths:</b> ${x.strengths.map(h).join(' · ')}</div>` : ''}
      <table class="rvf"><thead><tr><th>Priority</th><th>Area</th><th>Finding</th><th>Fix</th></tr></thead><tbody>${x.findings
        .slice(0, 10)
        .map(
          f =>
            `<tr><td><span class="pri ${f.severity}">${f.severity}</span></td><td>${h(AREA[f.area] || f.area)}</td><td>${h(f.finding)}</td><td>${h(f.fix)}</td></tr>`,
        )
        .join('')}</tbody></table>
      ${x.suggestedTitle ? `<div class="muted"><b>Suggested title:</b> ${h(x.suggestedTitle)}<br><b>Suggested description:</b> ${h(x.suggestedDescription)}</div>` : ''}</div>`;
    })
    .join('');
  const p = list[0];
  return `<h2 class="pb">AI page review <span class="muted">(${h(PROV[p.provider] || p.provider)} · ${h(p.model || '')} · ${list.length} pages · average score ${avg})</span></h2>
    <p class="muted">Each page was reviewed from its screenshots, content and code. Pages are listed from lowest to highest score.</p>${table}${blocks}${list.length > maxPages ? `<p class="muted">${list.length - maxPages} more reviewed pages are in the table above.</p>` : ''}`;
}

const VERD = {
  verified: 'Verified',
  likely_true: 'Likely true',
  unverifiable: 'Unverifiable',
  outdated: 'Outdated',
  misleading: 'Misleading',
  disputed: 'Disputed',
  false: 'False',
  supports: 'Supports',
  partial: 'Partly supports',
  does_not_support: 'Does not support',
  broken: 'Broken',
  unreliable: 'Unreliable',
  irrelevant: 'Irrelevant',
  unchecked: 'Not checked',
  ok: 'OK',
  risk: 'Risk',
  missing: 'Missing',
};
const VCLS = {
  verified: 'ok',
  likely_true: 'ok',
  supports: 'ok',
  ok: 'ok',
  outdated: 'warn',
  misleading: 'warn',
  partial: 'warn',
  irrelevant: 'warn',
  missing: 'warn',
  disputed: 'bad',
  false: 'bad',
  does_not_support: 'bad',
  broken: 'bad',
  unreliable: 'bad',
  risk: 'bad',
};
const vtag = v => `<span class="st ${VCLS[v] || ''}">${h(VERD[v] || v)}</span>`;
/** Content & YMYL: which pages are "Your Money or Your Life", how they rate, and what to fix on the weakest ones. */
/** Report section comparing the site's URL segments (only when there are at least two). */
function segmentsSection(records) {
  const { summarize } = require('./segments');
  const seg = new Map(records.map(r => [r.url, r.segment || 'Other']));
  const rows = summarize(records, u => seg.get(u) || 'Other').filter(s => s.name !== 'External');
  if (rows.length < 2) return '';
  const fmt = v => (v == null ? '–' : Number(v).toLocaleString('en'));
  return `<h2 class="pb">Site sections (segments)</h2>
<p class="muted">Pages grouped by URL segment. Compare indexability, errors, issues and depth of content between sections.</p>
<table><thead><tr><th>Segment</th><th class="num">Pages</th><th class="num">Indexable</th><th class="num">Errors</th><th class="num">Pages with issues</th><th class="num">Issues / page</th><th class="num">Avg words</th><th class="num">Avg response (ms)</th><th class="num">Avg Link Score</th><th class="num">GSC clicks</th></tr></thead><tbody>${rows
    .slice(0, 40)
    .map(
      s =>
        `<tr><td>${h(s.name)}</td><td class="num">${fmt(s.pages)}</td><td class="num">${s.indexablePct}%</td><td class="num">${fmt(s.errors)}</td><td class="num">${fmt(s.withIssues)}</td><td class="num">${s.issuesPerPage}</td><td class="num">${fmt(s.avgWords)}</td><td class="num">${fmt(s.avgResponse)}</td><td class="num">${s.avgLinkScore}</td><td class="num">${fmt(s.clicks)}</td></tr>`,
    )
    .join('')}</tbody></table>`;
}

function ymylSection(site, records, result, maxPages = 15) {
  const pages = records.filter(r => r.internal && r.kind === 'html' && r.status === 200 && r.pageType);
  const ym = pages.filter(r => r.ymylLevel && r.ymylLevel !== 'none');
  if (!ym.length) return '';
  const CAT = {
    health: 'Health & medical',
    finance: 'Money & finance',
    legal: 'Legal',
    safety: 'Safety',
    news: 'News & civics',
    shopping: 'Shopping & payments',
  };
  const LV = { high: 'High', medium: 'Medium', low: 'Low' };
  const ai = (site.aiInsights && site.aiInsights.trust) || {};
  const rated = ym.filter(r => r.ymylScore != null);
  const avg = rated.length ? Math.round(rated.reduce((a, r) => a + r.ymylScore, 0) / rated.length) : 0;
  const byCat = Object.entries(ym.reduce((m, r) => ((m[r.ymylCategory] = (m[r.ymylCategory] || 0) + 1), m), {})).sort(
    (a, b) => b[1] - a[1],
  );
  const lv = { high: 3, medium: 2, low: 1 };
  const worst = ym
    .slice()
    .sort((a, b) => lv[b.ymylLevel] - lv[a.ymylLevel] || (a.ymylScore ?? 100) - (b.ymylScore ?? 100))
    .slice(0, maxPages);
  const issues = (result.issues || []).filter(i => i.cat === 'YMYL');
  const rows = worst
    .map(r => {
      const rep = ymylReport(r);
      const a = ai[r.id] && !ai[r.id].error && ai[r.id].ymyl;
      const recs = (a && a.recommendations.length ? a.recommendations : rep.recommendations).slice(0, 4);
      return `<tr><td class="url">${h(r.title || '')}<div>${h(du(r.url))}</div><div class="muted">${h(CAT[r.ymylCategory] || '')} · ${LV[r.ymylLevel]} impact</div></td>
        <td class="num" style="color:${scoreColor(rep.score)}"><b>${rep.score}</b><div class="muted">${h(rep.label)}</div>${a && a.rating != null ? `<div class="muted">AI ${a.rating}</div>` : ''}</td>
        <td>${recs.map(x => `<div class="fix"><span class="pri ${x.priority}">${x.priority}</span> ${h(x.fix)}</div>`).join('')}</td></tr>`;
    })
    .join('');
  return `<h2 class="pb">Content &amp; YMYL (Your Money or Your Life)</h2>
  <p class="muted">Pages where wrong information could harm a reader’s health, money, legal rights or safety are held to a higher standard by search engines. Each page is rated 0–100 against that standard: author and expertise, expert review, sources, freshness, safe claims and disclaimers.</p>
  <div class="grid2"><table><tbody>
    <tr><td>Pages analysed</td><td class="num">${pages.length}</td></tr>
    <tr><td>YMYL pages (high / medium / low impact)</td><td class="num">${ym.length} (${ym.filter(r => r.ymylLevel === 'high').length} / ${ym.filter(r => r.ymylLevel === 'medium').length} / ${ym.filter(r => r.ymylLevel === 'low').length})</td></tr>
    <tr><td>Average YMYL rating</td><td class="num" style="color:${scoreColor(avg)}"><b>${avg}</b></td></tr>
    <tr><td>Rated below 50</td><td class="num">${rated.filter(r => r.ymylScore < 50).length}</td></tr></tbody></table>
    <table><tbody>${byCat.map(([c, n]) => `<tr><td>${h(CAT[c] || c)}</td><td class="num">${n}</td></tr>`).join('')}</tbody></table></div>
  ${issues.length ? `<table><thead><tr><th>Priority</th><th>YMYL issue</th><th>URLs</th></tr></thead><tbody>${issues.map(i => `<tr><td><span class="pri ${i.priority}">${i.priority}</span></td><td><b>${h(i.name)}</b><div class="fix">Fix: ${h(i.fix)}</div></td><td class="num">${i.count}</td></tr>`).join('')}</tbody></table>` : ''}
  <h3>Pages to fix first</h3><table><thead><tr><th>Page</th><th>Rating</th><th>Recommendations</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function trustSection(site, records, result, maxPages = 20) {
  const pages = records.filter(r => r.internal && r.kind === 'html' && r.status === 200 && r.trust);
  const issues = (result.issues || []).filter(i => i.cat === 'Trust & Legal');
  const t = site.aiInsights && site.aiInsights.trust;
  const list = t
    ? Object.values(t)
        .filter(x => !x.error && x.claims)
        .sort((a, b) => (a.score ?? 101) - (b.score ?? 101))
    : [];
  if (!pages.length && !list.length) return '';
  const any = k => pages.some(r => r[k]);
  const yn = v => `<span class="st ${v ? 'ok' : 'bad'}">${v ? 'Yes' : 'No'}</span>`;
  const avg = pages.length ? Math.round(pages.reduce((a, r) => a + r.trust.score, 0) / pages.length) : 0;
  const sig = `<div class="grid2"><table><tbody>
    <tr><td>Trust signals score (average)</td><td class="num" style="color:${scoreColor(avg)}"><b>${avg}</b></td></tr>
    <tr><td>Privacy policy linked</td><td>${yn(any('privacyLink'))}</td></tr><tr><td>Terms of use linked</td><td>${yn(any('termsLink'))}</td></tr>
    <tr><td>Copyright notice</td><td>${h((pages.find(r => r.copyrightNotice) || {}).copyrightNotice || '') || yn(false)}</td></tr>
    <tr><td>Content licence</td><td>${h((pages.find(r => r.license) || {}).license || '') || yn(false)}</td></tr>
    <tr><td>Editorial / fact-check policy</td><td>${yn(any('editorialPolicyLink'))}</td></tr></tbody></table>
    <table><tbody><tr><td>Trackers</td><td>${h([...new Set(pages.flatMap(r => r.trackers || []))].join(', ')) || 'None'}</td></tr>
    <tr><td>Consent manager</td><td>${yn(any('consentManager'))}</td></tr>
    <tr><td>Children's content pages</td><td class="num">${pages.filter(r => r.kidsAudience).length}</td></tr>
    <tr><td>Pages citing sources (scholarly)</td><td class="num">${pages.filter(r => r.referenceCount).length} (${pages.filter(r => r.scholarlyReferences).length})</td></tr>
    <tr><td>Pages with unsourced research claims</td><td class="num">${pages.filter(r => r.unsourcedClaims).length}</td></tr>
    <tr><td>Affiliate pages without disclosure</td><td class="num">${pages.filter(r => r.affiliateLinks && !r.disclosure).length}</td></tr></tbody></table></div>`;
  const iss = issues.length
    ? `<table><thead><tr><th>Priority</th><th>Issue</th><th>URLs</th></tr></thead><tbody>${issues.map(i => `<tr><td><span class="pri ${i.priority}">${i.priority}</span></td><td><b>${h(i.name)}</b><div class="fix">Fix: ${h(i.fix)}</div></td><td class="num">${i.siteWide && !i.urls.length ? 'site' : i.count}</td></tr>`).join('')}</tbody></table>`
    : '';
  let ai = '';
  if (list.length) {
    const p = list[0];
    const cell = v => `<td class="num" style="color:${v == null ? '#94a3b8' : scoreColor(v)}">${v ?? '–'}</td>`;
    const bad = x => x.claims.filter(c => ['false', 'disputed', 'misleading', 'outdated'].includes(c.verdict)).length;
    ai = `<h3>AI fact & source audit <span class="muted">(${h(PROV[p.provider] || p.provider)} · ${h(p.model || '')} · ${list.length} pages${p.web ? ' · verified with web search' : ''})</span></h3>
    <table><thead><tr><th>Page</th><th>Trust</th><th>Accuracy</th><th>Sourcing</th><th>Legal</th><th>Originality</th><th>Bad claims</th></tr></thead><tbody>${list.map(x => `<tr><td class="url">${h(du(x.url))}</td>${cell(x.score)}${cell(x.scores.accuracy)}${cell(x.scores.sourcing)}${cell(x.scores.legal)}${cell(x.scores.originality)}<td class="num">${bad(x)}</td></tr>`).join('')}</tbody></table>
    ${list
      .slice(0, maxPages)
      .map(
        x => `<div class="rv"><div class="rv-top"><div class="rv-h"><div class="rv-score" style="border-color:${scoreColor(x.score)};color:${scoreColor(x.score)}">${x.score ?? '–'}</div><div><div class="rv-url">${h(du(x.url))}</div><div class="rv-v">${h(x.verdict)}</div></div></div></div>
      ${
        x.claims.length
          ? `<table class="rvf"><thead><tr><th>Verdict</th><th>Claim</th><th>Why</th><th>Fix</th></tr></thead><tbody>${x.claims
              .slice(0, 12)
              .map(
                c =>
                  `<tr><td>${vtag(c.verdict)}</td><td>“${h(c.claim)}”</td><td>${h(c.explanation)}${c.evidenceUrl ? `<div class="url muted">${h(c.evidenceUrl)}</div>` : ''}</td><td>${h(c.fix)}</td></tr>`,
              )
              .join('')}</tbody></table>`
          : ''
      }
      ${
        x.references.length
          ? `<table class="rvf"><thead><tr><th>Source</th><th>Verdict</th><th>Note</th></tr></thead><tbody>${x.references
              .slice(0, 12)
              .map(r => `<tr><td class="url">${h(du(r.url))}</td><td>${vtag(r.verdict)}</td><td>${h(r.note)}</td></tr>`)
              .join('')}</tbody></table>`
          : ''
      }
      ${x.compliance.length ? `<table class="rvf"><thead><tr><th>Area</th><th>Status</th><th>Note</th><th>Fix</th></tr></thead><tbody>${x.compliance.map(c => `<tr><td>${h(c.area)}</td><td>${vtag(c.status)}</td><td>${h(c.note)}</td><td>${h(c.fix)}</td></tr>`).join('')}</tbody></table>` : ''}
      ${x.findings.length ? `<table class="rvf"><thead><tr><th>Priority</th><th>Finding</th><th>Fix</th></tr></thead><tbody>${x.findings.map(f => `<tr><td><span class="pri ${f.severity}">${f.severity}</span></td><td>${h(f.finding)}</td><td>${h(f.fix)}</td></tr>`).join('')}</tbody></table>` : ''}</div>`,
      )
      .join('')}`;
  }
  return `<h2 class="pb">Trust, sources &amp; compliance</h2><p class="muted">Copyright, licences, privacy and consent, disclosures, cited sources and research claims found on the pages${list.length ? ', plus an AI fact-check of the most important pages' : ''}.</p>${sig}${iss ? `<h3>Trust &amp; legal issues</h3>${iss}` : ''}${ai}`;
}

function aiMetaSection(site) {
  const m = site.aiInsights && site.aiInsights.meta;
  if (!m || !m.rows || !m.rows.length) return '';
  return `<h2>AI title & description rewrites</h2><table><thead><tr><th>Page</th><th>Suggested title</th><th>Suggested description</th></tr></thead><tbody>${m.rows.map(r => `<tr><td class="url">${h(r.url)}<div class="muted">${h(r.problems)}</div></td><td>${h(r.title)}</td><td>${h(r.metaDescription)}</td></tr>`).join('')}</tbody></table>`;
}

function buildHtmlReport({ site, records, result, config }, opts = {}) {
  const pdf = !!opts.pdf;
  const b = opts.brand || {};
  const title = b.title || 'SEO & AI Search Audit';
  const accent = /^#[0-9a-f]{6}$/i.test(b.color || '') ? b.color : '#0f766e';
  const logo = /^data:image\//.test(b.logo || '') ? `<img class="logo" src="${b.logo}" alt="">` : '';
  const byline = [
    b.preparedFor ? `Prepared for ${h(b.preparedFor)}` : '',
    b.name ? `by ${h(b.name)}` : 'by CrawlScope',
    b.website ? h(b.website) : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const { issues, siteAI, health, summary } = result;
  const date = new Date().toLocaleString();
  const byType = t => issues.filter(i => i.type === t);
  const issueRows = issues
    .map(
      i =>
        `<tr><td><span class="pri ${i.priority}">${i.priority}</span></td><td><b>${h(i.name)}</b><div class="muted">${h(i.desc)}</div><div class="fix">Fix: ${h(i.fix)}</div></td><td>${h(i.cat)}</td><td>${h(i.type)}</td><td class="num">${i.count}</td></tr>`,
    )
    .join('');
  const issueDetails = issues
    .filter(i => i.urls.length)
    .map(i =>
      pdf
        ? `<div class="aff"><b>${h(i.name)}</b> <span class="muted">(${i.count})</span><ul>${i.urls
            .slice(0, 15)
            .map(id => `<li>${h(du(records[id].url))}</li>`)
            .join('')}${i.urls.length > 15 ? `<li class="muted">…and ${i.urls.length - 15} more</li>` : ''}</ul></div>`
        : `<details><summary>${h(i.name)} <span class="muted">(${i.count})</span></summary><ul>${i.urls
            .slice(0, 200)
            .map(id => `<li>${h(du(records[id].url))}</li>`)
            .join('')}${i.urls.length > 200 ? `<li class="muted">…and ${i.urls.length - 200} more</li>` : ''}</ul></details>`,
    )
    .join('');
  const bots = siteAI.bots
    .map(
      b =>
        `<tr><td><b>${h(b.token)}</b>${b.critical ? ' <span class="tag">key</span>' : ''}</td><td>${h(b.owner)}</td><td>${h(b.purpose)}</td><td><span class="st ${b.status === 'Allowed' ? 'ok' : b.status === 'Blocked' ? 'bad' : 'warn'}">${b.status}</span></td><td class="num">${b.pagesAllowedPct}%</td></tr>`,
    )
    .join('');
  const recs = siteAI.topRecommendations
    .map(
      r =>
        `<tr><td><span class="tag">${r.group.toUpperCase()}</span></td><td><b>${h(r.label)}</b><div class="muted">${h(r.tip)}</div></td><td class="num">${r.pages}</td></tr>`,
    )
    .join('');
  const pageScores = list =>
    list
      .map(
        p =>
          `<tr><td class="url">${h(du(p.url))}</td><td class="num" style="color:${scoreColor(p.geo)}">${p.geo}</td><td class="num" style="color:${scoreColor(p.aeo)}">${p.aeo}</td><td class="num" style="color:${scoreColor(p.aio)}">${p.aio}</td></tr>`,
      )
      .join('');
  const llms = siteAI.llmsTxt;

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${h(title)} – ${h(site.host)}</title>
<style>
:root{--ink:#0f172a;--muted:#64748b;--line:#e2e8f0;--bg:#f8fafc;--accent:${accent}}\n.logo{max-height:56px;max-width:240px;object-fit:contain}.brandbar{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:18px}.cover .logo{max-height:90px;max-width:320px;margin-bottom:28px}h2{border-bottom-color:${accent}33}
*{box-sizing:border-box}body{font:14px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Roboto,sans-serif;color:var(--ink);margin:0;background:var(--bg)}
.wrap{max-width:1100px;margin:0 auto;padding:40px 28px}
h1{font-size:28px;margin:0 0 4px}h2{font-size:20px;margin:40px 0 12px;padding-bottom:8px;border-bottom:2px solid var(--line)}
.muted{color:var(--muted);font-size:12.5px}.fix{font-size:12.5px;color:#0f766e;margin-top:2px}
.cards{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:20px 0}
.card{background:#fff;border:1px solid var(--line);border-radius:10px;padding:14px 16px}.card .v{font-size:24px;font-weight:700}.card .l{color:var(--muted);font-size:12px}
.gauges{display:flex;gap:28px;background:#fff;border:1px solid var(--line);border-radius:10px;padding:18px;justify-content:space-around}
.gauge{text-align:center;font-weight:600;font-size:13px}.gauge svg{width:110px;height:110px}
table{width:100%;border-collapse:collapse;background:#fff;border:1px solid var(--line);border-radius:10px;overflow:hidden}
th,td{padding:8px 10px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}th{background:#f1f5f9;font-size:12px;text-transform:uppercase;letter-spacing:.03em;color:var(--muted)}
td.num{text-align:right;font-variant-numeric:tabular-nums}
.pri{display:inline-block;padding:1px 8px;border-radius:99px;font-size:11px;font-weight:600;text-transform:uppercase}
.pri.high{background:#fee2e2;color:#991b1b}.pri.medium{background:#fef3c7;color:#92400e}.pri.low{background:#e0f2fe;color:#075985}
.st{font-weight:600}.st.ok{color:#16a34a}.st.bad{color:#dc2626}.st.warn{color:#d97706}
.tag{display:inline-block;background:#ecfeff;color:#155e75;border-radius:4px;padding:0 6px;font-size:11px;font-weight:600}
.bars td{border:none;padding:3px 8px}.bars{border:none}.bar{height:12px;background:var(--accent);border-radius:3px;min-width:2px}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:16px}
details{background:#fff;border:1px solid var(--line);border-radius:8px;margin:6px 0;padding:8px 12px}summary{cursor:pointer;font-weight:600}
details ul{margin:8px 0;padding-left:18px;font-size:12.5px;word-break:break-all}
.md{background:#fff;border:1px solid var(--line);border-radius:10px;padding:6px 22px 14px}.md h3{font-size:17px;margin:18px 0 8px}.md h4{margin:14px 0 6px}.md table{margin:8px 0}.md code{background:#f1f5f9;padding:1px 4px;border-radius:4px;font-size:12.5px}.md-code-h{display:none}
pre{background:#0f172a;color:#e2e8f0;padding:12px;border-radius:8px;overflow:auto;font-size:12px}
.url{word-break:break-all;font-size:12.5px}
.rv{background:#fff;border:1px solid var(--line);border-radius:10px;padding:14px 16px;margin:14px 0}.rv-top{break-inside:avoid}
.rv-h{display:flex;gap:14px;align-items:center;margin-bottom:10px}.rv-score{flex:0 0 52px;height:52px;border-radius:50%;border:4px solid;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:17px}
.rv-url{font-weight:700;word-break:break-all}.rv-v{font-size:13px;color:#334155}
.rv-shots{display:flex;gap:12px;margin:8px 0 10px;align-items:flex-start}.rv-shots img{border:1px solid var(--line);border-radius:6px;object-fit:cover;object-position:top}
.rv-shots img.d{width:72%;max-height:340px}.rv-shots img.m{width:22%;max-height:340px}
.rvf{margin:8px 0}.rvf td{font-size:12px}.aff{margin:8px 0;break-inside:avoid}.aff ul{margin:4px 0;padding-left:18px;font-size:12px;word-break:break-all}
.cover{display:none}
@media print{body{background:#fff}.grid2{grid-template-columns:1fr}.wrap{padding:0;max-width:none}details{break-inside:avoid}h2.pb{break-before:page}tr{break-inside:avoid}h2,h3{break-after:avoid}.rvf thead{display:table-header-group}.gauges,.cards{break-inside:avoid}
.cover{display:flex;flex-direction:column;justify-content:center;height:240mm;break-after:page}.cover h1{font-size:40px}.cover .site{font-size:20px;color:var(--accent);margin:12px 0}.cover .gauges{margin-top:40px}}
@page{size:A4;margin:14mm 12mm}
</style></head><body><div class="wrap">
${pdf ? `<div class="cover">${logo}<div class="muted">${b.name ? h(b.name) : 'CrawlScope'} report</div><h1>${h(title)}</h1><div class="site">${h(site.startUrl)}</div><div class="muted">${h(date)} · ${summary.total} URLs crawled${site.aiInsights && site.aiInsights.reviews ? ` · ${Object.keys(site.aiInsights.reviews).length} pages reviewed by AI` : ''}</div><div class="muted" style="margin-top:6px">${byline}</div><div class="gauges">${gauge('SEO Health', health)}${gauge('GEO', siteAI.avgGeo)}${gauge('AEO', siteAI.avgAeo)}${gauge('AIO', siteAI.avgAio)}</div></div><h2 style="margin-top:0">Summary</h2>` : ''}
${
  pdf
    ? ''
    : `${logo || b.name ? `<div class="brandbar">${logo || `<b>${h(b.name)}</b>`}<span class="muted">${h(b.website || '')}</span></div>` : ''}<h1>${h(title)}</h1>
<div class="muted">${h(site.startUrl)} · generated ${h(date)} ${byline} · ${summary.total} URLs crawled</div>

<div class="gauges">${gauge('SEO Health', health)}${gauge('GEO (Generative engines)', siteAI.avgGeo)}${gauge('AEO (Answer engines)', siteAI.avgAeo)}${gauge('AIO (AI Overviews)', siteAI.avgAio)}</div>`
}
<div class="cards">
<div class="card"><div class="v">${summary.htmlPages}</div><div class="l">Internal HTML pages</div></div>
<div class="card"><div class="v">${summary.indexable}</div><div class="l">Indexable pages</div></div>
<div class="card"><div class="v">${byType('issue').length}</div><div class="l">Issue types · ${byType('warning').length} warnings · ${byType('opportunity').length} opportunities</div></div>
<div class="card"><div class="v">${summary.avgResponse} ms</div><div class="l">Avg response time</div></div>
</div>

${site.aiInsights && site.aiInsights.summary ? `<h2>AI analysis <span class="muted">(${h(site.aiInsights.summary.provider === 'codex' ? 'ChatGPT' : site.aiInsights.summary.provider === 'claude' ? 'Claude' : site.aiInsights.summary.provider)} · ${h(site.aiInsights.summary.model || '')})</span></h2><div class="md">${renderMarkdown(site.aiInsights.summary.md)}</div>` : ''}

${aiMetaSection(site)}

<h2>Overview</h2>
<div class="grid2"><div><b>Status codes (internal)</b>${bars(summary.status)}</div><div><b>Crawl depth (200 pages)</b>${bars(summary.depth)}</div></div>

<h2>Issues</h2>
<table><thead><tr><th>Priority</th><th>Issue</th><th>Category</th><th>Type</th><th>URLs</th></tr></thead><tbody>${issueRows || '<tr><td colspan=5>No issues found 🎉</td></tr>'}</tbody></table>

<h2>AI Search Readiness (GEO · AEO · AIO)</h2>
<div class="cards">
<div class="card"><div class="v">${llms.found ? (llms.valid ? '✓ Valid' : '⚠ Found') : '✗ Missing'}</div><div class="l">llms.txt ${llms.notes && llms.notes.length ? '· ' + h(llms.notes.join('; ')) : ''}</div></div>
<div class="card"><div class="v">${siteAI.orgSchema ? '✓' : '✗'}</div><div class="l">Organization schema</div></div>
<div class="card"><div class="v">${siteAI.faqPages}</div><div class="l">Pages with FAQ/QA schema · ${siteAI.questionPages} with question headings</div></div>
<div class="card"><div class="v">${siteAI.jsDependentPages}</div><div class="l">JS-dependent pages (invisible to most AI crawlers)</div></div>
</div>
<h3>AI crawler access (robots.txt)</h3>
<table><thead><tr><th>Bot</th><th>Owner</th><th>Purpose</th><th>Status</th><th>Pages allowed</th></tr></thead><tbody>${bots}</tbody></table>
<h3>Top recommendations</h3>
<table><thead><tr><th>Area</th><th>Recommendation</th><th>Pages</th></tr></thead><tbody>${recs || '<tr><td colspan=3>None</td></tr>'}</tbody></table>
<div class="grid2" style="margin-top:16px"><div><h3>Most AI-ready pages</h3><table><tr><th>URL</th><th>GEO</th><th>AEO</th><th>AIO</th></tr>${pageScores(siteAI.best)}</table></div>
<div><h3>Least AI-ready pages</h3><table><tr><th>URL</th><th>GEO</th><th>AEO</th><th>AIO</th></tr>${pageScores(siteAI.worst)}</table></div></div>

${aiReviewsSection(site, opts.maxReviewPages || 30)}
${trustSection(site, records, result, opts.maxReviewPages || 20)}
${ymylSection(site, records, result, opts.maxReviewPages || 15)}
${segmentsSection(records)}

<h2 class="pb">Affected URLs by issue</h2>${issueDetails}

<h2>robots.txt</h2><pre>${h(site.robotsTxt || '(none found)')}</pre>
<h2>Sitemaps</h2><table><tr><th>Sitemap</th><th>Status</th><th>Type</th><th>URLs</th></tr>${site.sitemaps.map(s => `<tr><td>${h(s.url)}</td><td>${s.status || ''} ${h(s.error || '')}</td><td>${s.type}</td><td class="num">${s.urlCount}</td></tr>`).join('') || '<tr><td colspan=4>No sitemaps found</td></tr>'}</table>
<p class="muted" style="margin-top:40px">Crawl settings: mode ${h(config.mode)}, max URLs ${config.maxUrls}, depth ${config.maxDepth}, JS rendering ${config.renderJs ? 'on' : 'off'}, robots.txt ${config.respectRobots ? 'respected' : 'ignored'}.</p>
</div></body></html>`;
}

module.exports = { recordsToCsv, issuesToCsv, linksToCsv, crawlToXlsx, crawlSheets, buildSitemapXml, buildHtmlReport, ALL_COLUMNS };
