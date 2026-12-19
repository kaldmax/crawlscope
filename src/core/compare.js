'use strict';
/**
 * Crawl comparison: what changed between two crawls of the same site (regressions), or between
 * two sites (staging vs production) with URL mapping. Works on compact snapshots so a scheduled
 * run only needs to keep the previous snapshot, not the whole crawl.
 */

/** A compact copy of a finished crawl: per-page SEO fields, issue counts, scores. */
function snapshot(crawler, result, label = '') {
  const pages = {};
  for (const r of crawler.records) {
    if (r.state !== 'done' || !r.internal || (r.kind && r.kind !== 'html')) continue;
    pages[r.url] = {
      s: r.status || 0,
      i: !!r.indexable,
      ix: r.indexabilityStatus || '',
      t: r.title || '',
      d: r.metaDescription || '',
      h: (r.h1 && r.h1[0]) || '',
      c: r.canonical || '',
      r: r.metaRobots || '',
      w: r.wordCount || 0,
      rt: r.responseTime || 0,
      in: r.inlinks || 0,
      sc: (r.schemaTypes || []).slice(0, 12),
      is: (r.issues || []).slice(),
      to: r.redirectUrl || '',
    };
  }
  return {
    app: 'CrawlScope',
    kind: 'snapshot',
    version: 1,
    label,
    at: Date.now(),
    startUrl: crawler.site.startUrl || crawler.config.startUrl || '',
    host: crawler.site.host || '',
    health: result.health,
    summary: result.summary,
    issues: result.issues.map(i => ({
      id: i.id,
      name: i.name,
      priority: i.priority,
      type: i.type,
      cat: i.cat,
      count: i.count,
      siteWide: !!i.siteWide,
    })),
    pages,
  };
}

/**
 * URL mapping from crawl A to crawl B. Rules, one per line: "from => to". "from" is a URL prefix,
 * or a regular expression when written as /…/. With no rules and different hosts, A's origin is
 * replaced by B's.
 */
function urlMapper(rulesText, aStart, bStart) {
  const rules = [];
  const errors = [];
  for (const line of String(rulesText || '').split('\n')) {
    const l = line.trim();
    if (!l || l.startsWith('#')) continue;
    const m = l.split(/\s*=>\s*/);
    if (m.length !== 2) {
      errors.push(`Not "from => to": ${l}`);
      continue;
    }
    const re = /^\/(.+)\/([i]*)$/.exec(m[0]);
    if (re) {
      try {
        rules.push({ re: new RegExp(re[1], re[2]), to: m[1] });
      } catch (e) {
        errors.push(`${l}: ${e.message}`);
      }
    } else rules.push({ prefix: m[0], to: m[1] });
  }
  let aOrigin = '',
    bOrigin = '';
  try {
    aOrigin = new URL(aStart).origin;
    bOrigin = new URL(bStart).origin;
  } catch {}
  const map = u => {
    for (const r of rules) {
      if (r.re && r.re.test(u)) return u.replace(r.re, r.to);
      if (r.prefix && u.startsWith(r.prefix)) return r.to + u.slice(r.prefix.length);
    }
    if (aOrigin && bOrigin && aOrigin !== bOrigin && u.startsWith(aOrigin)) return bOrigin + u.slice(aOrigin.length);
    return u;
  };
  map.errors = errors;
  map.rules = rules.length;
  return map;
}

const PRI = { high: 3, medium: 2, low: 1 };
const pctChange = (a, b) => (a ? Math.round(((b - a) / a) * 1000) / 10 : b ? 100 : 0);

/** Compares snapshot A (before / staging) with snapshot B (after / production). */
function compareSnapshots(A, B, { mapRules = '', max = 500 } = {}) {
  const map = urlMapper(mapRules, A.startUrl, B.startUrl);
  const mapped = new Map(); // B url -> A page
  for (const [u, p] of Object.entries(A.pages)) mapped.set(map(u), { url: u, ...p });
  const P = {
    added: [],
    removed: [],
    statusChanged: [],
    newErrors: [],
    becameNonIndexable: [],
    becameIndexable: [],
    titleChanged: [],
    descriptionChanged: [],
    h1Changed: [],
    canonicalChanged: [],
    robotsChanged: [],
    contentDropped: [],
    slower: [],
    schemaLost: [],
    inlinksDropped: [],
    newIssues: [],
    fixedIssues: [],
  };
  const same = (x, y) => (x || '').trim() === (y || '').trim();
  for (const [u, b] of Object.entries(B.pages)) {
    const a = mapped.get(u);
    if (!a) {
      P.added.push({ url: u, status: b.s, title: b.t });
      continue;
    }
    mapped.delete(u);
    const row = extra => ({ url: u, before: extra[0], after: extra[1], from: a.url !== u ? a.url : undefined });
    if (a.s !== b.s) {
      P.statusChanged.push(row([a.s, b.s]));
      if (b.s >= 400 && !(a.s >= 400)) P.newErrors.push(row([a.s, b.s]));
    }
    if (a.s === 200 && b.s === 200) {
      if (a.i && !b.i) P.becameNonIndexable.push(row([a.ix || 'Indexable', b.ix || 'Non-indexable']));
      if (!a.i && b.i) P.becameIndexable.push(row([a.ix || 'Non-indexable', 'Indexable']));
      if (!same(a.t, b.t)) P.titleChanged.push(row([a.t, b.t]));
      if (!same(a.d, b.d)) P.descriptionChanged.push(row([a.d, b.d]));
      if (!same(a.h, b.h)) P.h1Changed.push(row([a.h, b.h]));
      // canonicals are compared after mapping, so staging → production canonicals line up
      const ac = a.c ? map(a.c) : '';
      if (ac !== (b.c || '') && !(ac === a.url && b.c === u) && !(ac === '' && b.c === u) && !(b.c === '' && ac === u))
        P.canonicalChanged.push(row([a.c, b.c]));
      if (!same(a.r, b.r)) P.robotsChanged.push(row([a.r || '(none)', b.r || '(none)']));
      if (a.w >= 100 && b.w < a.w * 0.7) P.contentDropped.push(row([a.w, b.w]));
      if (b.rt > 500 && b.rt > a.rt * 1.5 && b.rt - a.rt > 300) P.slower.push(row([a.rt, b.rt]));
      const lost = (a.sc || []).filter(t => !(b.sc || []).includes(t));
      if (lost.length) P.schemaLost.push(row([(a.sc || []).join(', '), (b.sc || []).join(', ') || '(none)']));
      if (a.in >= 5 && b.in < a.in * 0.5) P.inlinksDropped.push(row([a.in, b.in]));
    }
    const ai = new Set(a.is || []),
      bi = new Set(b.is || []);
    const came = [...bi].filter(x => !ai.has(x)),
      gone = [...ai].filter(x => !bi.has(x));
    if (came.length) P.newIssues.push({ url: u, issues: came });
    if (gone.length) P.fixedIssues.push({ url: u, issues: gone });
  }
  for (const a of mapped.values())
    P.removed.push({ url: a.url, mappedTo: map(a.url) !== a.url ? map(a.url) : undefined, status: a.s, title: a.t });

  // issue types
  const IA = new Map(A.issues.map(i => [i.id, i]));
  const IB = new Map(B.issues.map(i => [i.id, i]));
  const issues = [];
  for (const [id, b] of IB) {
    const a = IA.get(id);
    const before = a ? a.count : 0;
    issues.push({ ...b, before, after: b.count, change: !a ? 'new' : b.count > before ? 'worse' : b.count < before ? 'better' : 'same' });
  }
  for (const [id, a] of IA) if (!IB.has(id)) issues.push({ ...a, before: a.count, after: 0, change: 'fixed' });
  const order = { new: 0, worse: 1, same: 3, better: 2, fixed: 4 };
  issues.sort((x, y) => order[x.change] - order[y.change] || PRI[y.priority] - PRI[x.priority] || y.after - x.after);

  const sa = A.summary || {},
    sb = B.summary || {};
  const st = (s, k) => (s.status && s.status[k]) || 0;
  const metrics = [
    ['Health score', A.health, B.health],
    ['HTML pages', sa.htmlPages, sb.htmlPages],
    ['Indexable pages', sa.indexable, sb.indexable],
    ['Redirects (3xx)', st(sa, '3xx'), st(sb, '3xx')],
    ['Client errors (4xx)', st(sa, '4xx'), st(sb, '4xx')],
    ['Server errors (5xx)', st(sa, '5xx'), st(sb, '5xx')],
    ['Avg response (ms)', sa.avgResponse, sb.avgResponse],
    ['Avg words', sa.avgWords, sb.avgWords],
    ['Issue types', A.issues.length, B.issues.length],
  ].map(([label, a, b]) => ({ label, a: a || 0, b: b || 0, delta: (b || 0) - (a || 0), pct: pctChange(a || 0, b || 0) }));

  const counts = Object.fromEntries(Object.entries(P).map(([k, v]) => [k, v.length]));
  for (const k of Object.keys(P)) P[k] = P[k].slice(0, max);
  return {
    a: { label: A.label, at: A.at, startUrl: A.startUrl, host: A.host, health: A.health },
    b: { label: B.label, at: B.at, startUrl: B.startUrl, host: B.host, health: B.health },
    mapping: { rules: map.rules, errors: map.errors, crossSite: A.host.replace(/^www\./, '') !== B.host.replace(/^www\./, '') },
    metrics,
    issues,
    pages: P,
    counts,
  };
}

module.exports = { snapshot, compareSnapshots, urlMapper };
