'use strict';
/**
 * The current crawl: wiring a Crawler to the window, streaming rows to the renderer,
 * running the post-crawl analysis, and opening saved or recovered crawls.
 */
const { Crawler } = require('../core/crawler');
const { finalize, recordIssues } = require('../core/issues');
const { errorMessage } = require('../core/utils');
const history = require('./history');
const { createRenderer } = require('./js-renderer');
const { ctx, events, send } = require('./state');
const { scopeSearchData, configHost } = require('./search-scope');

const FLUSH_MS = 350;

/** Fields the grid does not need; the detail pane fetches the full record on demand. */
const HEAVY = new Set([
  'headers',
  'jsonLd',
  'schemaProblems',
  'headings',
  'images',
  'questionHeadingList',
  'directives',
  'jsonLdErrors',
  'redirectChain',
  'twitter',
  'microdataTypes',
  'references',
  'studyMentionSamples',
]);

function slim(r) {
  const o = {};
  for (const k in r) if (!HEAVY.has(k)) o[k] = r[k];
  if (r.ai) o.ai = { geo: r.ai.geo, aeo: r.ai.aeo, aio: r.ai.aio };
  if (r.hreflang) o.hreflang = r.hreflang.map(h => h.lang);
  if (r.og) o.og = { title: r.og.title || '', description: r.og.description || '', image: r.og.image || '', type: r.og.type || '' };
  o.twitterCard = r.twitter ? r.twitter.card || '' : '';
  const headers = r.headers || {};
  o.hsts = !!headers['strict-transport-security'];
  o.csp = !!headers['content-security-policy'];
  o.xcto = !!headers['x-content-type-options'];
  o.xfo = !!headers['x-frame-options'];
  o.cacheControl = headers['cache-control'] || '';
  o.redirectChain = r.redirectChain;
  return o;
}

/** Sends the records that changed since the last flush. */
function flush() {
  const c = ctx.crawler;
  if (!c) return;
  const rows = [...ctx.pending.values()].map(slim);
  ctx.pending.clear();
  send('crawl:rows', { rows, stats: c.stats() });
}

function startFlushing() {
  clearInterval(ctx.flushTimer);
  ctx.flushTimer = setInterval(flush, FLUSH_MS);
}

function stopFlushing() {
  clearInterval(ctx.flushTimer);
  ctx.flushTimer = null;
}

/** Marks a record as changed and sends it straight away (used after AI jobs and URL inspection). */
function pushRecord(rec) {
  ctx.pending.set(rec.id, rec);
  flush();
}

function siteInfo(c) {
  const s = c.site;
  return {
    robots: s.robotsInfo || null,
    robotsTxt: (s.robotsTxt || '').slice(0, 100000),
    sitemaps: s.sitemaps || [],
    sitemapSource: s.sitemapSource || '',
    sitemapUrlCount: (s.sitemapUrls || []).length,
    llmsTxt: s.llmsTxt ? { found: s.llmsTxt.found, url: s.llmsTxt.url } : null,
  };
}

function resultPayload() {
  const { crawler: c, result } = ctx;
  if (!result || !c) return null;
  const site = { ...c.site, sitemapUrls: undefined, sitemapUrlCount: (c.site.sitemapUrls || []).length };
  return {
    siteFiles: siteInfo(c),
    issues: result.issues,
    siteAI: result.siteAI,
    health: result.health,
    summary: result.summary,
    site,
    config: c.config,
  };
}

/** Runs the post-crawl analysis and sends the whole crawl to the renderer. */
function runFinalize() {
  const c = ctx.crawler;
  if (!c) return;
  c.site.searchData = ctx.sdata;
  ctx.result = finalize(c);
  send('crawl:refresh', { rows: c.records.filter(r => r.state === 'done').map(slim), stats: c.stats(), result: resultPayload() });
}

/** The analysis of the current crawl, computed on first use. */
function ensureResult() {
  if (!ctx.result) runFinalize();
  return ctx.result;
}

function wireCrawler(c) {
  const hasSitemap = () => (c.site.sitemapUrls || []).length > 0;
  // Ignore late events from a crawl that has been replaced by a newer one.
  const current = () => c === ctx.crawler;
  c.on('record', r => {
    if (!current()) return;
    r.issues = recordIssues(r, c.config, hasSitemap());
    ctx.pending.set(r.id, r);
  });
  c.on('state', s => {
    if (!current()) return;
    flush();
    send('crawl:state', { state: s, stats: c.stats() });
  });
  c.on('error', e => {
    if (current()) send('crawl:error', { message: e.message });
  });
  c.on('site', () => {
    if (current()) send('crawl:site', siteInfo(c));
  });
  c.on('done', () => {
    if (!current()) return;
    stopFlushing();
    flush();
    runFinalize();
    send('crawl:state', { state: c.state, stats: c.stats() });
    saveToHistory(c);
    events.emit('crawl-done', c);
  });
}

/** Saves a finished crawl to the PostgreSQL history when auto-save is on. */
function saveToHistory(c) {
  const db = history.status();
  if (!db.connected || !db.autoSave || c.state !== 'finished' || c.savedId || !ctx.result) return;
  history
    .saveCrawl(c, ctx.result)
    .then(r => {
      c.savedId = r.id;
      send('db:saved', { id: r.id, site: r.site });
    })
    .catch(e => send('db:saved', { error: errorMessage(e) }));
}

/** Detaches the current crawl (stopping it if it is still running) and clears its analysis. */
function dropCrawler() {
  const old = ctx.crawler;
  ctx.crawler = null; // first, so the old crawl's last events are ignored
  if (old) old.stop();
  ctx.result = null;
  ctx.pending.clear();
  stopFlushing();
}

/** The JS-rendering hook for a crawl config (the Chromium pool is created on first use). */
function crawlerOpts(config) {
  if (!config || !config.renderJs) return { renderPage: null };
  if (!ctx.jsRenderer) ctx.jsRenderer = createRenderer(Math.min(4, config.concurrency || 2));
  return { renderPage: ctx.jsRenderer };
}

/* ---------------- starting and opening crawls ---------------- */
function startCrawl(config) {
  dropCrawler();
  scopeSearchData(configHost(config));
  const c = new Crawler(config, crawlerOpts(config));
  ctx.crawler = c;
  wireCrawler(c);
  startFlushing();
  c.start();
  return c;
}

/**
 * Opens serialized crawl data (a saved .cscrawl file or a recovery checkpoint).
 * With `resumable`, a crawl that was interrupted comes back paused and can be resumed.
 */
function openCrawlData(data, { resumable = false } = {}) {
  if (!data || data.app !== 'CrawlScope') throw new Error('Not a CrawlScope crawl file');
  dropCrawler();
  const site = data.site || {};
  scopeSearchData(site.host);
  if (site.searchData) ctx.sdata = site.searchData;
  const c = Crawler.restore(data, resumable ? crawlerOpts(data.config) : {}, { resumable });
  ctx.crawler = c;
  if (c.state === 'paused') wireCrawler(c);
  runFinalize();
  // Only a resumable crawl announces its state: 'finished' would trigger the "crawl complete" flow in the UI.
  if (c.state === 'paused') send('crawl:state', { state: c.state, stats: c.stats() });
  return c;
}

/** Fetches a page of the crawled site the way the crawler does: same user-agent, custom headers and basic auth. */
function fetchPage(c, url, timeoutMs = 20000) {
  return fetch(url, { headers: { 'User-Agent': c.ua, ...c.extraHeaders(url) }, signal: AbortSignal.timeout(timeoutMs) });
}

module.exports = {
  slim,
  flush,
  startFlushing,
  stopFlushing,
  pushRecord,
  siteInfo,
  runFinalize,
  ensureResult,
  dropCrawler,
  startCrawl,
  openCrawlData,
  fetchPage,
};
