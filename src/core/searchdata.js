'use strict';
/**
 * Search data: merges Google Search Console / GA4 (API or uploaded CSV), uploaded SEO files
 * and target keywords into the crawl.
 */
const zlib = require('zlib');

/* ---------------- URL keys ---------------- */
function urlKey(u, base) {
  try {
    const x = new URL(u, base);
    let p = x.pathname;
    try {
      p = decodeURI(p);
    } catch {}
    if (p.length > 1) p = p.replace(/\/+$/, '');
    return x.hostname.replace(/^www\./, '').toLowerCase() + p + (x.search || '');
  } catch {
    return String(u || '').toLowerCase();
  }
}
function pathKey(host, p) {
  return urlKey('https://' + host + (p || '/'));
}

/* ---------------- CSV ---------------- */
function parseCsv(text) {
  text = String(text).replace(/^\uFEFF/, ''); // byte-order mark
  const lines = text.split(/\r?\n/);
  // GA4 exports start with "# ..." comment lines
  while (lines.length && (/^#/.test(lines[0]) || !lines[0].trim())) lines.shift();
  text = lines.join('\n');
  const head = text.slice(0, 2000);
  const delim = [',', ';', '\t']
    .map(d => [d, (head.split('\n')[0].match(new RegExp(d === '\t' ? '\t' : '\\' + d, 'g')) || []).length])
    .sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [];
  let f = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          f += '"';
          i++;
        } else q = false;
      } else f += c;
      continue;
    }
    if (c === '"') q = true;
    else if (c === delim) {
      row.push(f);
      f = '';
    } else if (c === '\n') {
      row.push(f);
      rows.push(row);
      row = [];
      f = '';
    } else if (c !== '\r') f += c;
  }
  if (f || row.length) {
    row.push(f);
    rows.push(row);
  }
  const clean = rows.filter(r => r.some(x => x.trim()));
  if (!clean.length) return { header: [], rows: [] };
  const header = clean[0].map(h => h.trim());
  return { header, rows: clean.slice(1).map(r => Object.fromEntries(header.map((h, i) => [h, (r[i] || '').trim()]))) };
}
const num = v => {
  if (v == null || v === '') return null;
  const n = Number(
    String(v)
      .replace(/[%\s,]/g, '')
      .replace(/^<\s*/, ''),
  );
  return isNaN(n) ? null : n;
};
const col = (header, ...names) =>
  header.find(h => names.some(n => (n instanceof RegExp ? n.test(h) : h.toLowerCase() === n.toLowerCase())));

/* ---------------- ZIP (GSC "Download CSV" exports) ---------------- */
function unzip(buf) {
  const files = {};
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('Not a valid ZIP file');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10),
      csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28),
      xlen = buf.readUInt16LE(p + 30),
      clen = buf.readUInt16LE(p + 32),
      off = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nlen).toString();
    const lh = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    const data = buf.slice(lh, lh + csize);
    if (!name.endsWith('/') && csize < 50e6) files[name] = method === 8 ? zlib.inflateRawSync(data) : data;
    p += 46 + nlen + xlen + clen;
  }
  return files;
}

/* ---------------- File import ---------------- */
function parseSitemapXml(text) {
  const urls = [...String(text).matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]]+?)\s*(?:\]\]>)?\s*<\/loc>/gi)].map(m =>
    m[1].replace(/&amp;/g, '&'),
  );
  return { isIndex: /<sitemapindex/i.test(text), urls };
}

/** Detects what a file is and turns it into an import record. */
function importFile(name, buf) {
  const lower = name.toLowerCase();
  if (lower.endsWith('.zip')) {
    const files = unzip(buf);
    const out = [];
    for (const [n, b] of Object.entries(files))
      if (/\.(csv|xml|txt|tsv)$/i.test(n)) {
        try {
          const r = importFile(n.split('/').pop(), b);
          if (r && r.kind !== 'unknown') out.push({ ...r, name: `${name} › ${n.split('/').pop()}` });
        } catch {}
      }
    if (!out.length) throw new Error('No supported CSV or XML files inside the ZIP.');
    return out;
  }
  const text = (buf[0] === 0x1f && buf[1] === 0x8b ? zlib.gunzipSync(buf) : buf).toString('utf8');
  if (/\.(xml|gz)$/.test(lower) || /^\s*<\?xml|<urlset|<sitemapindex/i.test(text.slice(0, 500))) {
    const sm = parseSitemapXml(text);
    if (!sm.urls.length) throw new Error('No <loc> URLs found in the XML file.');
    return { kind: sm.isIndex ? 'sitemap-index' : 'sitemap', name, urls: sm.urls, count: sm.urls.length };
  }
  if (lower.endsWith('.txt') && !/[,;\t]/.test(text.split('\n')[0])) {
    const urls = text
      .split(/\r?\n/)
      .map(s => s.trim())
      .filter(s => /^https?:\/\//i.test(s));
    if (urls.length) return { kind: 'urls', name, urls, count: urls.length };
    const kws = text
      .split(/\r?\n/)
      .map(s => s.trim())
      .filter(Boolean);
    return { kind: 'keywords', name, rows: kws.map(k => ({ keyword: k })), count: kws.length };
  }
  const { header, rows } = parseCsv(text);
  if (!header.length) throw new Error('The file is empty.');
  const H = (...n) => col(header, ...n);
  const clicks = H('Clicks', 'Url Clicks'),
    impr = H('Impressions'),
    ctr = H('CTR', 'URL CTR'),
    pos = H('Position', 'Average position', 'Avg. position', 'Current position', /^Position$/i);
  const pageCol = H(
    'Top pages',
    'Page',
    'Pages',
    'Landing page',
    'Landing Page',
    'URL',
    'Address',
    'Current URL',
    'Page path and screen class',
    'Page path',
    'Landing page + query string',
    'Page URL',
  );
  const queryCol = H('Top queries', 'Query', 'Queries', 'Keyword', 'Keywords', 'Search query', 'Search term');
  // Search Console
  if (clicks && impr && (pageCol || queryCol)) {
    const conv = r => ({
      clicks: num(r[clicks]) || 0,
      impressions: num(r[impr]) || 0,
      ctr: ctr ? num(r[ctr]) : null,
      position: pos ? num(r[pos]) : null,
    });
    if (pageCol && queryCol)
      return {
        kind: 'gsc-page-queries',
        name,
        rows: rows.map(r => ({ url: r[pageCol], query: r[queryCol], ...conv(r) })),
        count: rows.length,
      };
    if (pageCol) return { kind: 'gsc-pages', name, rows: rows.map(r => ({ url: r[pageCol], ...conv(r) })), count: rows.length };
    return { kind: 'gsc-queries', name, rows: rows.map(r => ({ query: r[queryCol], ...conv(r) })), count: rows.length };
  }
  // Google Analytics 4
  const sessions = H('Sessions'),
    users = H('Users', 'Total users', 'Active users'),
    views = H('Views', 'Screen page views', 'Pageviews', 'Page views');
  if (pageCol && (sessions || views || users) && !H('Volume', 'Search Volume')) {
    const eng = H('Engagement rate'),
      conv = H('Key events', 'Conversions'),
      bounce = H('Bounce rate'),
      dur = H('Average engagement time', 'Average session duration', 'Average engagement time per session');
    return {
      kind: 'ga-pages',
      name,
      count: rows.length,
      rows: rows.map(r => ({
        path: r[pageCol],
        sessions: num(r[sessions]) || 0,
        users: users ? num(r[users]) || 0 : null,
        views: views ? num(r[views]) || 0 : null,
        engagement: eng ? (v => (v != null && v <= 1 ? v * 100 : v))(num(r[eng])) : null,
        conversions: conv ? num(r[conv]) : null,
        bounce: bounce ? (v => (v != null && v <= 1 ? v * 100 : v))(num(r[bounce])) : null,
        avgDuration: dur ? num(r[dur]) : null,
      })),
    };
  }
  // keyword tools (Ahrefs, Semrush, Moz, Google Ads Keyword Planner)
  if (queryCol) {
    const vol = H('Volume', 'Search Volume', 'Avg. monthly searches', 'Monthly volume', 'SV'),
      kd = H('KD', 'Keyword Difficulty', 'Difficulty', 'Competition'),
      cpc = H('CPC', 'CPC (USD)', 'Top of page bid (high range)'),
      url = H('URL', 'Current URL', 'Ranking URL', 'Landing page'),
      traffic = H('Traffic', 'Organic traffic');
    return {
      kind: 'keywords',
      name,
      count: rows.length,
      rows: rows
        .map(r => ({
          keyword: r[queryCol],
          volume: vol ? num(r[vol]) : null,
          difficulty: kd ? num(r[kd]) : null,
          cpc: cpc ? num(r[cpc]) : null,
          position: pos ? num(r[pos]) : null,
          url: url ? r[url] : '',
          traffic: traffic ? num(r[traffic]) : null,
        }))
        .filter(x => x.keyword),
    };
  }
  // backlinks exports
  const refPage = H('Referring page URL', 'Source url', 'Source URL', 'Referring page'),
    target = H('Target URL', 'Target url', 'Link URL');
  if (refPage && target)
    return {
      kind: 'backlinks',
      name,
      count: rows.length,
      rows: rows.map(r => ({
        from: r[refPage],
        to: r[target],
        anchor: r[H('Anchor', 'Anchor text', 'Anchor and target URL') || ''] || '',
      })),
    };
  // any CSV with a URL column → custom columns
  if (pageCol) {
    const numeric = header
      .filter(
        h =>
          h !== pageCol &&
          rows
            .slice(0, 30)
            .filter(r => r[h] !== '')
            .every(r => num(r[h]) != null),
      )
      .slice(0, 12);
    const text = header.filter(h => h !== pageCol && !numeric.includes(h)).slice(0, 6);
    return {
      kind: 'url-data',
      name,
      columns: [...numeric, ...text],
      count: rows.length,
      rows: rows.map(r => ({
        url: r[pageCol],
        values: Object.fromEntries([...numeric.map(h => [h, num(r[h])]), ...text.map(h => [h, r[h]])]),
      })),
    };
  }
  const urlsAny = rows.map(r => Object.values(r).find(v => /^https?:\/\//i.test(v))).filter(Boolean);
  if (urlsAny.length) return { kind: 'urls', name, urls: urlsAny, count: urlsAny.length };
  return { kind: 'unknown', name, count: rows.length, header };
}

/* ---------------- merge into the crawl ---------------- */
const KEYS = [
  'gscClicks',
  'gscImpr',
  'gscCtr',
  'gscPos',
  'gscQuery',
  'gscQueries',
  'gscClicksPrev',
  'gscClicksDelta',
  'gaSessions',
  'gaUsers',
  'gaViews',
  'gaEngagement',
  'gaConversions',
  'gaBounce',
  'gaSessionsPrev',
  'gaSessionsDelta',
  'inUploadedSitemap',
  'backlinks',
  'imported',
  'kwTargets',
];

function sum(arr, k) {
  return arr.reduce((a, x) => a + (x[k] || 0), 0);
}
function weightedPos(arr) {
  const im = sum(arr, 'impressions');
  return im ? Math.round((arr.reduce((a, x) => a + (x.position || 0) * (x.impressions || 0), 0) / im) * 10) / 10 : null;
}

/**
 * Applies site.searchData { gsc, ga, imports[] } to the records. Returns a summary.
 */
function apply(records, site) {
  const sd = site.searchData || {};
  const host = (site.host || '').replace(/^www\./, '');
  const byKey = new Map();
  for (const r of records) {
    for (const k of KEYS) if (r[k] !== undefined) delete r[k];
    if (r.internal) byKey.set(urlKey(r.url), r);
  }
  const pages = r => r.internal && r.kind === 'html' && r.status === 200;
  const gscPages = [],
    gscPrev = [],
    gscQueries = [],
    gaPages = [],
    gaPrev = [],
    missing = new Map();
  const gsc = sd.gsc;
  if (gsc) {
    gscPages.push(...(gsc.pages || []));
    gscPrev.push(...(gsc.prevPages || []));
    gscQueries.push(...(gsc.queries || []));
  }
  if (sd.ga) {
    gaPages.push(...(sd.ga.pages || []));
    gaPrev.push(...(sd.ga.prevPages || []));
  }
  for (const imp of sd.imports || []) {
    if (imp.kind === 'gsc-pages' && !gsc) gscPages.push(...imp.rows);
    if (imp.kind === 'gsc-page-queries' && !gsc) gscQueries.push(...imp.rows);
    if (imp.kind === 'ga-pages' && !sd.ga) gaPages.push(...imp.rows);
  }
  const hasGsc = gscPages.length > 0 || gscQueries.length > 0;
  const hasGa = gaPages.length > 0;
  // GSC per page
  const agg = new Map();
  for (const p of gscPages) {
    const k = urlKey(p.url, site.startUrl);
    const a = agg.get(k) || [];
    a.push(p);
    agg.set(k, a);
  }
  if (!gscPages.length)
    for (const q of gscQueries) {
      const k = urlKey(q.url, site.startUrl);
      const a = agg.get(k) || [];
      a.push(q);
      agg.set(k, a);
    }
  for (const [k, arr] of agg) {
    const r = byKey.get(k);
    const clicks = sum(arr, 'clicks'),
      impr = sum(arr, 'impressions');
    if (!r) {
      if (clicks || impr > 20) missing.set(k, { url: arr[0].url, clicks, impressions: impr });
      continue;
    }
    r.gscClicks = clicks;
    r.gscImpr = impr;
    r.gscCtr = impr ? Math.round((clicks / impr) * 1000) / 10 : 0;
    r.gscPos = weightedPos(arr);
  }
  const prevAgg = new Map();
  for (const p of gscPrev) {
    const k = urlKey(p.url, site.startUrl);
    prevAgg.set(k, (prevAgg.get(k) || 0) + (p.clicks || 0));
  }
  const qBy = new Map();
  for (const q of gscQueries) {
    const k = urlKey(q.url, site.startUrl);
    const a = qBy.get(k) || [];
    a.push(q);
    qBy.set(k, a);
  }
  for (const r of records) {
    if (!pages(r)) continue;
    const k = urlKey(r.url);
    if (hasGsc) {
      if (r.gscImpr == null) {
        r.gscClicks = 0;
        r.gscImpr = 0;
        r.gscCtr = 0;
        r.gscPos = null;
      }
      const qs = (qBy.get(k) || []).sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions);
      if (qs.length) {
        r.gscQuery = qs[0].query;
        r.gscQueries = qs.length;
      }
      if (gscPrev.length) {
        r.gscClicksPrev = prevAgg.get(k) || 0;
        r.gscClicksDelta = r.gscClicks - r.gscClicksPrev;
      }
    }
  }
  // GA4 per page
  if (hasGa) {
    const gaAgg = new Map();
    for (const p of gaPages) {
      if (p.host && host && !p.host.replace(/^www\./, '').endsWith(host)) continue;
      const k = /^https?:/.test(p.path) ? urlKey(p.path) : pathKey(host, String(p.path).split('#')[0]);
      const a = gaAgg.get(k) || { sessions: 0, users: 0, views: 0, conversions: 0, engW: 0, bW: 0 };
      a.sessions += p.sessions || 0;
      a.users += p.users || 0;
      a.views += p.views || 0;
      a.conversions += p.conversions || 0;
      a.engW += (p.engagement || 0) * (p.sessions || 0);
      a.bW += (p.bounce || 0) * (p.sessions || 0);
      gaAgg.set(k, a);
    }
    const gaPrevAgg = new Map();
    for (const p of gaPrev) {
      const k = /^https?:/.test(p.path) ? urlKey(p.path) : pathKey(host, p.path);
      gaPrevAgg.set(k, (gaPrevAgg.get(k) || 0) + (p.sessions || 0));
    }
    for (const [k, a] of gaAgg) {
      const r = byKey.get(k);
      if (!r) {
        if (a.sessions >= 5 && !missing.has(k)) missing.set(k, { url: 'https://' + k, sessions: a.sessions });
        else if (missing.has(k)) missing.get(k).sessions = a.sessions;
        continue;
      }
      r.gaSessions = a.sessions;
      r.gaUsers = a.users;
      r.gaViews = a.views;
      r.gaConversions = a.conversions;
      r.gaEngagement = a.sessions ? Math.round((a.engW / a.sessions) * 10) / 10 : null;
      r.gaBounce = a.sessions ? Math.round((a.bW / a.sessions) * 10) / 10 : null;
      if (gaPrev.length) {
        r.gaSessionsPrev = gaPrevAgg.get(k) || 0;
        r.gaSessionsDelta = r.gaSessions - r.gaSessionsPrev;
      }
    }
    for (const r of records) if (pages(r) && r.gaSessions == null) r.gaSessions = 0;
  }
  // other imports
  const uploadedSitemap = new Set();
  for (const imp of sd.imports || []) {
    if (imp.kind === 'sitemap' || imp.kind === 'urls') for (const u of imp.urls) uploadedSitemap.add(urlKey(u));
    if (imp.kind === 'backlinks')
      for (const b of imp.rows) {
        const r = byKey.get(urlKey(b.to));
        if (r) r.backlinks = (r.backlinks || 0) + 1;
      }
    if (imp.kind === 'url-data')
      for (const row of imp.rows) {
        const r = byKey.get(urlKey(row.url, site.startUrl));
        if (r)
          r.imported = Object.assign(
            r.imported || {},
            Object.fromEntries(Object.entries(row.values).map(([k, v]) => [`${imp.name.replace(/\.[a-z]+$/i, '')}: ${k}`, v])),
          );
      }
  }
  let notCrawled = [];
  if (uploadedSitemap.size) {
    for (const r of records) if (r.internal && uploadedSitemap.has(urlKey(r.url))) r.inUploadedSitemap = true;
    const crawled = new Set(records.filter(r => r.internal).map(r => urlKey(r.url)));
    for (const imp of sd.imports)
      if (imp.kind === 'sitemap' || imp.kind === 'urls') for (const u of imp.urls) if (!crawled.has(urlKey(u))) notCrawled.push(u);
    notCrawled = [...new Set(notCrawled)];
  }
  const P = records.filter(pages);
  const totals = hasGsc
    ? {
        clicks: sum(gscPages.length ? gscPages : gscQueries, 'clicks'),
        impressions: sum(gscPages.length ? gscPages : gscQueries, 'impressions'),
      }
    : null;
  if (totals) {
    totals.ctr = totals.impressions ? Math.round((totals.clicks / totals.impressions) * 1000) / 10 : 0;
    totals.position = weightedPos(gscPages.length ? gscPages : gscQueries);
  }
  if (totals && gscPrev.length) {
    totals.clicksPrev = sum(gscPrev, 'clicks');
    totals.impressionsPrev = sum(gscPrev, 'impressions');
    totals.positionPrev = weightedPos(gscPrev);
  }
  const gaTotals = hasGa
    ? {
        sessions: sum(gaPages, 'sessions'),
        users: sum(gaPages, 'users'),
        views: sum(gaPages, 'views'),
        conversions: sum(gaPages, 'conversions'),
        sessionsPrev: gaPrev.length ? sum(gaPrev, 'sessions') : null,
      }
    : null;
  return {
    hasGsc,
    hasGa,
    gscTotals: totals,
    gaTotals,
    gscSource: gsc ? 'api' : hasGsc ? 'csv' : '',
    gaSource: sd.ga ? 'api' : hasGa ? 'csv' : '',
    gscRange: gsc ? gsc.range : null,
    daily: gsc ? gsc.daily || [] : [],
    missing: [...missing.values()].sort((a, b) => (b.clicks || 0) + (b.sessions || 0) - (a.clicks || 0) - (a.sessions || 0)).slice(0, 300),
    notCrawled: notCrawled.slice(0, 2000),
    notCrawledCount: notCrawled.length,
    pagesWithImpr: P.filter(r => r.gscImpr > 0).length,
    pagesNoImpr: hasGsc ? P.filter(r => r.indexable && !r.gscImpr).length : null,
    imports: (sd.imports || []).map(i => ({ name: i.name, kind: i.kind, count: i.count, at: i.at })),
    queries: gscQueries.length,
  };
}

/* ---------------- keywords ---------------- */
function norm(s) {
  return String(s || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ً-ْـ]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
function contains(hay, kw) {
  const h = ' ' + norm(hay) + ' ';
  return h.includes(' ' + kw + ' ');
}
function containsAllWords(hay, kw) {
  const h = ' ' + norm(hay) + ' ';
  return kw.split(' ').every(w => h.includes(' ' + w + ' '));
}
function parseKeywordList(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean)
    .map(l => {
      const [k, t] = l.split(/\s*\|\s*/);
      return { keyword: k.trim(), target: (t || '').trim() };
    })
    .filter(x => x.keyword);
}

function keywordReport(records, site, list) {
  const sd = site.searchData || {};
  const kwImports = new Map();
  for (const imp of sd.imports || []) if (imp.kind === 'keywords') for (const r of imp.rows) kwImports.set(norm(r.keyword), r);
  const queries = [];
  if (sd.gsc) queries.push(...(sd.gsc.queries || []));
  for (const imp of sd.imports || [])
    if (!sd.gsc && (imp.kind === 'gsc-page-queries' || imp.kind === 'gsc-queries')) queries.push(...imp.rows);
  const qIdx = new Map();
  for (const q of queries) {
    const k = norm(q.query);
    const a = qIdx.get(k) || [];
    a.push(q);
    qIdx.set(k, a);
  }
  const P = records.filter(r => r.internal && r.kind === 'html' && r.status === 200);
  const byKey = new Map(P.map(r => [urlKey(r.url), r]));
  // include keywords from imported keyword files when the user has not listed any
  const items = list.length ? list : [...kwImports.values()].slice(0, 200).map(r => ({ keyword: r.keyword, target: r.url || '' }));
  return items.map(({ keyword, target }) => {
    const kw = norm(keyword);
    const slug = kw.replace(/ /g, '-');
    const scorePage = r => {
      const urlTxt = (() => {
        try {
          return decodeURI(new URL(r.url).pathname);
        } catch {
          return r.url;
        }
      })();
      const c = {
        title: contains(r.title, kw),
        h1: (r.h1 || []).some(h => contains(h, kw)),
        meta: contains(r.metaDescription, kw),
        url: norm(urlTxt).includes(kw) || norm(urlTxt.replace(/[-_/]/g, ' ')).includes(kw) || urlTxt.toLowerCase().includes(slug),
        h2: (r.h2 || []).some(h => contains(h, kw)),
        partial: containsAllWords(r.title + ' ' + (r.h1 || []).join(' '), kw),
        content: r.kwCounts ? r.kwCounts[kw] || 0 : null,
      };
      const s =
        (c.title ? 3 : 0) +
        (c.h1 ? 3 : 0) +
        (c.url ? 2 : 0) +
        (c.meta ? 1 : 0) +
        (c.h2 ? 1 : 0) +
        (c.partial ? 1 : 0) +
        (c.content ? Math.min(2, c.content / 3) : 0);
      return { r, c, s };
    };
    const gq = qIdx.get(kw) || [];
    const rankAgg = new Map();
    for (const q of gq) {
      if (!q.url) continue;
      const k = urlKey(q.url, site.startUrl);
      const a = rankAgg.get(k) || { url: q.url, clicks: 0, impressions: 0, posW: 0 };
      a.clicks += q.clicks;
      a.impressions += q.impressions;
      a.posW += (q.position || 0) * q.impressions;
      rankAgg.set(k, a);
    }
    const ranking = [...rankAgg.values()]
      .map(a => ({
        url: a.url,
        clicks: a.clicks,
        impressions: a.impressions,
        position: a.impressions ? Math.round((a.posW / a.impressions) * 10) / 10 : null,
      }))
      .sort((a, b) => b.impressions - a.impressions);
    let tgt = null;
    if (target) {
      const t = byKey.get(urlKey(target, site.startUrl));
      if (t) tgt = scorePage(t);
    }
    const scored = P.map(scorePage)
      .filter(x => x.s > 0)
      .sort((a, b) => b.s - a.s);
    const best = tgt || scored[0] || null;
    const totalImpr = sum(gq, 'impressions'),
      totalClicks = sum(gq, 'clicks');
    const pos = weightedPos(gq);
    const imp = kwImports.get(kw) || {};
    const position = pos ?? imp.position ?? null;
    const competing = scored.filter(x => x.s >= 5 && (!best || x.r.id !== best.r.id)).length;
    const cannibal = ranking.filter(x => x.impressions >= Math.max(10, totalImpr * 0.15)).length > 1;
    const rankMismatch = best && ranking[0] && urlKey(ranking[0].url, site.startUrl) !== urlKey(best.r.url);
    const onPage = best ? Math.round(Math.min(10, best.s) * 10) : 0;
    let status;
    if (!best || best.s < 2) status = 'not-targeted';
    else if (cannibal) status = 'cannibalized';
    else if (position != null && position <= 3) status = 'top3';
    else if (position != null && position <= 20) status = 'striking';
    else if (onPage < 60) status = 'optimize';
    else status = position != null ? 'low-rank' : 'no-data';
    const todo = [];
    if (best) {
      if (!best.c.title) todo.push('Add the keyword to the title');
      if (!best.c.h1) todo.push('Use it in the H1');
      if (!best.c.meta) todo.push('Mention it in the meta description');
      if (!best.c.url) todo.push('Consider it in the URL slug (new pages only)');
      if (!best.c.h2) todo.push('Cover it in an H2 / question heading');
      if (best.c.content === 0) todo.push('Use it naturally in the body text');
    } else todo.push('Create or assign a page that targets this keyword');
    if (cannibal) todo.push(`${ranking.length} URLs compete in Google — consolidate or differentiate`);
    if (rankMismatch && target) todo.push('Google ranks a different URL than your target — strengthen internal links to the target');
    return {
      keyword,
      target,
      status,
      onPage,
      competing,
      cannibal,
      rankMismatch: !!rankMismatch,
      page: best ? { id: best.r.id, url: best.r.url, title: best.r.title, checks: best.c } : null,
      clicks: gq.length ? totalClicks : null,
      impressions: gq.length ? totalImpr : null,
      ctr: totalImpr ? Math.round((totalClicks / totalImpr) * 1000) / 10 : null,
      position,
      positionSource: pos != null ? 'gsc' : imp.position != null ? 'import' : '',
      volume: imp.volume ?? null,
      difficulty: imp.difficulty ?? null,
      ranking: ranking.slice(0, 5),
      todo,
    };
  });
}

/** Content counts for target keywords (called by the analyzer when keywords are configured). */
function keywordCounts(contentText, list) {
  const h = ' ' + norm(contentText) + ' ';
  const out = {};
  for (const { keyword } of list) {
    const kw = norm(keyword);
    if (!kw) continue;
    let n = 0,
      i = 0;
    while ((i = h.indexOf(' ' + kw + ' ', i)) !== -1) {
      n++;
      i += kw.length + 1;
    }
    out[kw] = n;
  }
  return out;
}

module.exports = { urlKey, parseCsv, unzip, importFile, apply, keywordReport, keywordCounts, parseKeywordList, norm };
