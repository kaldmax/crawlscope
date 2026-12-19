'use strict';
/**
 * Technical checks that look across the whole crawl: soft 404s, crawl traps, the URL parameter
 * inventory, pagination, infinite scroll, out-of-stock products, a product feed compared with the
 * pages, and a redirect map checked for a site migration. Plain Node: used by the app and the CLI.
 */

const isPage = r => r.internal && r.kind === 'html' && r.status === 200;

/* ---------------- soft 404 ---------------- */

// Words a "not found" page uses in its title or main heading (several languages).
const NOT_FOUND_RE =
  /\b(404|not found|page (?:does ?n[o']t|doesn't|cannot be|can't be) (?:exist|found)|page (?:is )?(?:no longer )?(?:available|unavailable)|nothing (?:was )?found|no (?:results|products) found|seite nicht gefunden|page introuvable|página no encontrada|pagina non trovata|niet gevonden)\b|الصفحة غير موجودة|لم يتم العثور|غير موجودة/i;

/** Whether a 200 page reads like an error page. */
function looksNotFound(r) {
  const text = [r.title || '', ...(r.h1 || [])].join(' ');
  return NOT_FOUND_RE.test(text);
}

/* ---------------- pagination ---------------- */

/** The page number in a paginated URL (?page=3, /page/3/, ?p=3, ?paged=3), or null. */
function pageNumber(url) {
  const m =
    /[?&](?:page|paged|pg|p|pagina|seite)=(\d{1,5})(?:&|$|#)/i.exec(url) || /\/(?:page|pagina|seite)\/(\d{1,5})\/?(?:[?#]|$)/i.exec(url);
  return m ? Number(m[1]) : null;
}

/** The URL of page 1 of a paginated series. */
function firstPageOf(url) {
  return url
    .replace(/([?&])(?:page|paged|pg|p|pagina|seite)=\d{1,5}(&|$)/i, (m, a, b) => (b ? a : ''))
    .replace(/[?&]$/, '')
    .replace(/\/(?:page|pagina|seite)\/\d{1,5}(\/?)(?=[?#]|$)/i, '$1');
}

/* ---------------- crawl traps ---------------- */

/** Why a URL looks like part of an endless URL space, or ''. */
function trapReason(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return '';
  }
  const segs = u.pathname.split('/').filter(Boolean);
  const counts = new Map();
  for (const s of segs) counts.set(s, (counts.get(s) || 0) + 1);
  const rep = [...counts].find(([, n]) => n >= 3);
  if (rep) return `the path repeats "${rep[0]}" ${rep[1]} times`;
  for (let len = 1; len <= 3; len++)
    for (let i = 0; i + 2 * len <= segs.length; i++)
      if (segs.slice(i, i + len).join('/') === segs.slice(i + len, i + 2 * len).join('/') && segs.slice(i, i + len).join('').length > 1)
        return `the path repeats "${segs.slice(i, i + len).join('/')}/"`;
  if (segs.length > 10) return `the path is ${segs.length} folders deep`;
  const params = [...u.searchParams.keys()];
  if (params.length >= 5) return `${params.length} parameters`;
  if (new Set(params).size < params.length) return 'the same parameter appears twice';
  if (/(?:^|[?&])(?:date|day|month|year|week|calendar|cal)=/i.test(u.search)) return 'a calendar date in the parameters';
  if (/\/(?:19|20)\d{2}\/(?:0?[1-9]|1[0-2])\/(?:0?[1-9]|[12]\d|3[01])\/?$/.test(u.pathname) && /calendar|events?|agenda/i.test(u.pathname))
    return 'a calendar day page';
  return '';
}

/* ---------------- URL parameters ---------------- */

const PARAM_KINDS = [
  [
    'tracking',
    /^(utm_\w+|gclid|gbraid|wbraid|fbclid|msclkid|dclid|yclid|mc_cid|mc_eid|_ga|_gl|ref|referrer|source|campaign|affiliate|aff|partner|clickid)$/i,
  ],
  ['session', /^(sid|sessionid|session_id|phpsessid|jsessionid|aspsessionid|token|cid)$/i],
  ['pagination', /^(page|paged|pg|p|offset|start|from|pagina|seite|limit|per_page|perpage|show)$/i],
  ['sort', /^(sort|sortby|sort_by|order|orderby|order_by|dir|direction)$/i],
  ['search', /^(q|s|query|search|keyword|keywords|term|k)$/i],
  ['language', /^(lang|language|locale|hl|lng|currency|country|region)$/i],
];
const KIND_ADVICE = {
  tracking: 'Should never be crawled: strip it from internal links and canonicalise to the URL without it.',
  session: 'Session IDs in URLs create endless duplicates: keep sessions in cookies and strip the parameter.',
  pagination: 'Keep paginated pages indexable with self-referencing canonicals, and link them with plain <a href> links.',
  sort: 'Sort orders duplicate the same list: canonicalise to the unsorted URL, and consider blocking the parameter in robots.txt.',
  search: 'Internal search results should be noindex (or blocked in robots.txt) unless they are curated landing pages.',
  language: 'Prefer separate URLs per language (folders or subdomains) with hreflang over a parameter.',
  filter: 'Decide which filters deserve indexable landing pages; canonicalise or block the rest so they do not multiply.',
};
const kindOf = name => (PARAM_KINDS.find(([, re]) => re.test(name)) || ['filter'])[0];

/** Every query parameter found on crawled internal URLs, with how many URLs it creates and what to do. */
function paramInventory(records) {
  const by = new Map();
  for (const r of records) {
    if (!r.internal || r.state !== 'done' || !r.url.includes('?')) continue;
    let u;
    try {
      u = new URL(r.url);
    } catch {
      continue;
    }
    for (const [k, v] of u.searchParams) {
      const name = k.toLowerCase();
      if (!by.has(name))
        by.set(name, {
          name,
          kind: kindOf(name),
          urls: 0,
          values: new Set(),
          indexable: 0,
          canonicalised: 0,
          noindex: 0,
          errors: 0,
          inlinks: 0,
          example: r.url,
          paths: new Set(),
        });
      const p = by.get(name);
      p.urls++;
      if (p.values.size < 1000) p.values.add(v);
      p.paths.add(u.pathname);
      p.inlinks += r.inlinks || 0;
      if (r.status >= 400 || !r.status) p.errors++;
      else if (r.kind === 'html' && r.status === 200) {
        if (r.indexable) p.indexable++;
        else if (r.canonical && r.canonical !== r.url) p.canonicalised++;
        else if (r.noindex) p.noindex++;
      }
    }
  }
  return [...by.values()]
    .map(p => ({
      name: p.name,
      kind: p.kind,
      urls: p.urls,
      values: p.values.size,
      paths: p.paths.size,
      indexable: p.indexable,
      canonicalised: p.canonicalised,
      noindex: p.noindex,
      errors: p.errors,
      inlinks: p.inlinks,
      example: p.example,
      advice: KIND_ADVICE[p.kind],
      // indexable parameter URLs are where duplicates and wasted crawling come from
      risk:
        p.indexable >= 10 || (p.kind !== 'pagination' && p.indexable > 0 && p.kind !== 'language')
          ? 'high'
          : p.urls >= 50
            ? 'medium'
            : 'low',
    }))
    .sort((a, b) => b.urls - a.urls);
}

/** Paths that produce many URLs through parameter combinations (faceted navigation, calendars, sorting). */
function paramExplosions(records, min = 25) {
  const by = new Map();
  for (const r of records) {
    if (!r.internal || r.state !== 'done' || !r.url.includes('?')) continue;
    let u;
    try {
      u = new URL(r.url);
    } catch {
      continue;
    }
    const key = u.origin + u.pathname;
    if (!by.has(key)) by.set(key, []);
    by.get(key).push(r.id);
  }
  return [...by]
    .filter(([, ids]) => ids.length >= min)
    .map(([path, ids]) => ({ path, count: ids.length, ids }))
    .sort((a, b) => b.count - a.count);
}

/* ---------------- products ---------------- */

const availabilityOf = r => String(r.productAvailability || '').replace(/^https?:\/\/schema\.org\//i, '');
const OUT_RE = /OutOfStock|SoldOut|out[\s_-]?of[\s_-]?stock|sold[\s_-]?out|unavailable/i;
const GONE_RE = /Discontinued/i;
const isProduct = r => isPage(r) && ((r.schemaTypes || []).includes('Product') || !!r.productPrice || !!r.productAvailability);

/** Product pages by availability, with what to do for each. */
function productReport(records) {
  const products = records.filter(isProduct);
  const row = r => ({
    id: r.id,
    url: r.url,
    title: r.title || '',
    price: r.productPrice || '',
    currency: r.productCurrency || '',
    availability: availabilityOf(r),
    indexable: !!r.indexable,
    inlinks: r.inlinks || 0,
    clicks: r.gscClicks ?? null,
    impressions: r.gscImpr ?? null,
  });
  const out = products.filter(r => OUT_RE.test(availabilityOf(r)) && !GONE_RE.test(availabilityOf(r))).map(row);
  const gone = products.filter(r => GONE_RE.test(availabilityOf(r))).map(row);
  const unknown = products.filter(r => !availabilityOf(r)).map(row);
  return {
    products: products.length,
    inStock: products.filter(r => /InStock|LimitedAvailability|OnlineOnly|InStoreOnly|PreOrder|BackOrder/i.test(availabilityOf(r))).length,
    outOfStock: out,
    discontinued: gone,
    noAvailability: unknown,
  };
}

/* ---------------- product feed ---------------- */

const unxml = s =>
  String(s || '')
    .replace(/^<!\[CDATA\[|\]\]>$/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();

/** Splits one CSV / TSV line, honouring quotes. */
function splitLine(line, sep) {
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map(s => s.trim());
}

/**
 * Reads a Google Merchant Center product feed: RSS / Atom XML with g: fields, or a CSV / TSV with
 * id, title, link, price and availability columns. Returns [{ id, title, link, price, currency, availability }].
 */
function parseFeed(text) {
  const t = String(text || '').replace(/^\uFEFF/, '');
  if (/^\s*</.test(t)) {
    const items = [];
    const re = /<(item|entry)\b[\s\S]*?<\/\1>/gi;
    let m;
    while ((m = re.exec(t))) {
      const x = m[0];
      const f = name => {
        const mm = new RegExp(`<(?:g:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:g:)?${name}>`, 'i').exec(x);
        return mm ? unxml(mm[1]) : '';
      };
      const atomLink = /<link\b[^>]*href="([^"]+)"/i.exec(x);
      items.push(
        priceSplit({
          id: f('id'),
          title: f('title'),
          link: f('link') || (atomLink ? unxml(atomLink[1]) : ''),
          price: f('sale_price') || f('price'),
          availability: f('availability'),
        }),
      );
    }
    return items.filter(i => i.link);
  }
  const lines = t.split(/\r?\n/).filter(l => l.trim());
  if (lines.length < 2) return [];
  const sep = lines[0].includes('\t') ? '\t' : lines[0].split(';').length > lines[0].split(',').length ? ';' : ',';
  const head = splitLine(lines[0], sep).map(h => h.toLowerCase().replace(/^g:/, '').trim());
  const col = (...names) => head.findIndex(h => names.includes(h));
  const ci = {
    id: col('id', 'sku', 'item id'),
    title: col('title', 'name'),
    link: col('link', 'url', 'product url', 'landing page'),
    price: col('sale_price', 'sale price', 'price'),
    availability: col('availability', 'stock'),
  };
  if (ci.link < 0) return [];
  return lines
    .slice(1)
    .map(l => splitLine(l, sep))
    .map(c =>
      priceSplit({
        id: c[ci.id] || '',
        title: c[ci.title] || '',
        link: c[ci.link] || '',
        price: c[ci.price] || '',
        availability: c[ci.availability] || '',
      }),
    )
    .filter(i => /^https?:\/\//i.test(i.link));
}

function priceSplit(i) {
  const m = /([\d.,]+)\s*([A-Z]{3})?/.exec(i.price || '');
  const cur = /\b([A-Z]{3})\b/.exec(i.price || '');
  return { ...i, priceValue: m ? toNumber(m[1]) : null, currency: cur ? cur[1] : '' };
}

/** "1.299,00" / "1,299.00" / "1299" → 1299 */
function toNumber(s) {
  let v = String(s || '').replace(/[^\d.,]/g, '');
  if (!v) return null;
  const lastDot = v.lastIndexOf('.');
  const lastComma = v.lastIndexOf(',');
  if (lastComma > lastDot) v = v.replace(/\./g, '').replace(',', '.');
  else v = v.replace(/,/g, '');
  const n = Number(v);
  return isNaN(n) ? null : n;
}

const normAvail = a => {
  const s = String(a || '')
    .toLowerCase()
    .replace(/^https?:\/\/schema\.org\//, '')
    .replace(/[\s_-]/g, '');
  if (!s) return '';
  if (/outofstock|soldout|unavailable/.test(s)) return 'out of stock';
  if (/discontinued/.test(s)) return 'discontinued';
  if (/preorder/.test(s)) return 'preorder';
  if (/backorder/.test(s)) return 'backorder';
  if (/instock|limitedavailability|onlineonly|instoreonly|available/.test(s)) return 'in stock';
  return s;
};
const urlKey = u => {
  try {
    const x = new URL(u);
    return (x.hostname.replace(/^www\./, '') + x.pathname.replace(/\/$/, '') + x.search).toLowerCase();
  } catch {
    return String(u || '').toLowerCase();
  }
};

/**
 * Compares feed items with the crawled pages: items whose page was not crawled, does not return 200,
 * is not indexable, or shows another price or availability than the feed.
 */
function compareFeed(items, records) {
  const byKey = new Map();
  for (const r of records) if (r.state === 'done') byKey.set(urlKey(r.url), r);
  const rows = items.map(it => {
    let r = byKey.get(urlKey(it.link));
    // a feed link that redirects: follow to the page it ends on
    let hops = 0;
    while (r && r.redirectUrl && hops++ < 5) r = byKey.get(urlKey(r.redirectUrl)) || r;
    const problems = [];
    if (!r) problems.push('not crawled (not linked from the site, or outside the crawl)');
    else {
      if (r.url !== it.link && urlKey(r.url) !== urlKey(it.link)) problems.push('the feed link redirects');
      if (r.status !== 200) problems.push(`page returns ${r.status || 'no response'}`);
      else if (!r.indexable) problems.push(`page is not indexable (${r.indexabilityStatus || 'noindex or canonicalised'})`);
      const pagePrice = toNumber(r.productPrice);
      if (it.priceValue != null && pagePrice != null && Math.abs(pagePrice - it.priceValue) > 0.009)
        problems.push(`price differs: feed ${it.priceValue}, page ${pagePrice}`);
      const fa = normAvail(it.availability);
      const pa = normAvail(r.productAvailability);
      if (fa && pa && fa !== pa) problems.push(`availability differs: feed ${fa}, page ${pa}`);
      if (r.status === 200 && !r.productPrice && !(r.schemaTypes || []).includes('Product'))
        problems.push('no Product structured data on the page');
    }
    return {
      id: it.id,
      title: it.title,
      link: it.link,
      feedPrice: it.price,
      feedAvailability: it.availability,
      pageUrl: r ? r.url : '',
      status: r ? r.status : null,
      pagePrice: r ? r.productPrice || '' : '',
      pageAvailability: r ? availabilityOf(r) : '',
      problems,
    };
  });
  const count = re => rows.filter(x => x.problems.some(p => re.test(p))).length;
  return {
    items: rows.length,
    ok: rows.filter(x => !x.problems.length).length,
    notCrawled: count(/^not crawled/),
    broken: count(/^page returns/),
    notIndexable: count(/not indexable/),
    priceMismatch: count(/^price differs/),
    availabilityMismatch: count(/^availability differs/),
    noSchema: count(/no Product structured data/),
    rows,
  };
}

/* ---------------- redirect map (migrations) ---------------- */

/**
 * Reads a redirect map: one "old URL, new URL" pair per line (CSV, TSV, or two URLs separated by
 * spaces or "->"). A header line is skipped. Relative new URLs are resolved against the old URL.
 */
function parseRedirectMap(text) {
  const rows = [];
  for (const raw of String(text || '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.includes('\t')
      ? splitLine(line, '\t')
      : line.includes(',')
        ? splitLine(line, ',')
        : line.split(/\s*(?:->|=>|\s)\s*/);
    const [from, to] = parts.filter(Boolean);
    if (!from || !/^https?:\/\//i.test(from)) continue;
    let target = to || '';
    try {
      if (target) target = new URL(target, from).href;
    } catch {
      target = '';
    }
    rows.push({ from: new URL(from).href, to: target });
  }
  return rows;
}

const sameUrl = (a, b) => {
  try {
    const x = new URL(a);
    const y = new URL(b);
    return (
      x.host.toLowerCase() === y.host.toLowerCase() &&
      x.protocol === y.protocol &&
      x.pathname.replace(/\/$/, '') === y.pathname.replace(/\/$/, '') &&
      x.search === y.search
    );
  } catch {
    return a === b;
  }
};

/**
 * Follows each old URL hop by hop and checks it ends where the map says.
 * `fetchHop(url)` resolves { status, location } for one request without following redirects.
 */
async function checkRedirects(rows, fetchHop, { concurrency = 5, maxHops = 10, onProgress } = {}) {
  const out = new Array(rows.length);
  let next = 0;
  let done = 0;
  const one = async (row, index) => {
    const chain = [];
    let url = row.from;
    let error = '';
    for (let i = 0; i <= maxHops; i++) {
      let res;
      try {
        res = await fetchHop(url);
      } catch (e) {
        error = e.message || String(e);
        break;
      }
      chain.push({ url, status: res.status });
      if (res.status >= 300 && res.status < 400 && res.location) {
        const nextUrl = new URL(res.location, url).href;
        if (chain.some(c => c.url === nextUrl)) {
          error = 'redirect loop';
          chain.push({ url: nextUrl, status: 0 });
          break;
        }
        url = nextUrl;
        continue;
      }
      break;
    }
    const last = chain[chain.length - 1] || { url: row.from, status: 0 };
    const hops = chain.length - 1;
    const first = chain[0] || {};
    const problems = [];
    if (error) problems.push(error);
    if (!error && hops > maxHops) problems.push(`more than ${maxHops} redirects`);
    if (first.status === 200) problems.push('the old URL does not redirect (returns 200)');
    else if (first.status >= 400) problems.push(`the old URL returns ${first.status} instead of redirecting`);
    if (hops && chain.slice(0, -1).some(c => c.status !== 301 && c.status !== 308))
      problems.push('uses a temporary redirect (302 / 303 / 307): use 301 or 308');
    if (hops > 1) problems.push(`${hops} redirects in a chain: redirect straight to the final URL`);
    if (hops && last.status !== 200 && !error) problems.push(`the final URL returns ${last.status || 'no response'}`);
    if (row.to && hops && !sameUrl(last.url, row.to)) problems.push('ends on a different URL than the map says');
    out[index] = {
      from: row.from,
      expected: row.to,
      final: last.url,
      finalStatus: last.status,
      hops,
      chain,
      ok: !problems.length,
      problems,
    };
  };
  const worker = async () => {
    while (next < rows.length) {
      const index = next++;
      await one(rows[index], index);
      done++;
      if (onProgress) onProgress(done, rows.length);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, rows.length)) }, worker));
  return out;
}

/** Totals for a redirect check. */
function redirectSummary(results) {
  const has = re => results.filter(r => r.problems.some(p => re.test(p))).length;
  return {
    total: results.length,
    ok: results.filter(r => r.ok).length,
    noRedirect: has(/does not redirect|instead of redirecting/),
    wrongTarget: has(/different URL/),
    chains: has(/in a chain/),
    temporary: has(/temporary redirect/),
    brokenTarget: has(/final URL returns/),
    loops: has(/loop/),
  };
}

module.exports = {
  looksNotFound,
  pageNumber,
  firstPageOf,
  trapReason,
  paramInventory,
  paramExplosions,
  productReport,
  parseFeed,
  compareFeed,
  parseRedirectMap,
  checkRedirects,
  redirectSummary,
  toNumber,
  KIND_ADVICE,
};
