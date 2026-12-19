'use strict';
/**
 * IPC for the Technical tab: a product feed compared with the crawled pages, and a redirect map
 * checked hop by hop for a site migration. The rest of the tab (parameters, products, soft 404s,
 * crawl traps) comes from the crawl analysis in core/issues.js.
 */
const fs = require('fs');
const { ipcMain, dialog } = require('electron');
const T = require('../core/technical');
const { ctx, send } = require('./state');

const MAX_FILE = 80 * 1024 * 1024;
const MAX_REDIRECTS = 20000;
const UA = 'Mozilla/5.0 (compatible; CrawlScope/1.0; redirect check)';
let job = null; // the redirect check that is running

const safe = fn => async (e, a) => {
  try {
    return { ok: true, ...(await fn(a)) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
};

/** Lets the user pick a feed or redirect map; returns its text (or null when cancelled). */
async function pickFile(kind) {
  const filters =
    kind === 'feed'
      ? [{ name: 'Product feed', extensions: ['xml', 'rss', 'atom', 'csv', 'tsv', 'txt'] }]
      : [{ name: 'Redirect map', extensions: ['csv', 'tsv', 'txt'] }];
  const r = await dialog.showOpenDialog(ctx.win, { properties: ['openFile'], filters });
  if (r.canceled || !r.filePaths[0]) return null;
  if (fs.statSync(r.filePaths[0]).size > MAX_FILE) throw new Error('That file is larger than 80 MB.');
  return { name: r.filePaths[0].split(/[\\/]/).pop(), text: fs.readFileSync(r.filePaths[0], 'utf8') };
}

/** One request without following redirects, sent like the crawl (its user-agent, headers and sign-in). */
function hop(url) {
  const c = ctx.crawler;
  const headers = c ? { 'User-Agent': c.ua, ...c.extraHeaders(url) } : { 'User-Agent': UA };
  return fetch(url, { method: 'GET', headers, redirect: 'manual', signal: AbortSignal.timeout(20000) }).then(res => {
    // the body is not needed: cancel it so the connection is freed
    if (res.body) res.body.cancel().catch(() => {});
    return { status: res.status, location: res.headers.get('location') || '' };
  });
}

function register() {
  ipcMain.handle(
    'tech:pick',
    safe(async a => ({ file: await pickFile(a && a.kind) })),
  );

  ipcMain.handle(
    'tech:feed',
    safe(async a => {
      const c = ctx.crawler;
      if (!c || !c.records.length) throw new Error('Crawl the site first: the feed is compared with the crawled pages.');
      const items = T.parseFeed(a && a.text);
      if (!items.length)
        throw new Error('No products found. Use a Merchant Center feed (XML with g: fields) or a CSV / TSV with a link column.');
      const report = T.compareFeed(items, c.records);
      c.site.feedCheck = { name: (a && a.name) || 'feed', checkedAt: Date.now(), ...report, rows: report.rows.slice(0, 50000) };
      return { report: c.site.feedCheck };
    }),
  );

  ipcMain.handle(
    'tech:redirects:start',
    safe(async a => {
      if (job) throw new Error('A redirect check is already running.');
      const rows = T.parseRedirectMap(a && a.text);
      if (!rows.length) throw new Error('No URLs found. Put one "old URL, new URL" pair on each line (the new URL is optional).');
      if (rows.length > MAX_REDIRECTS)
        throw new Error(`That map has ${rows.length.toLocaleString()} URLs; check up to ${MAX_REDIRECTS.toLocaleString()} at a time.`);
      const me = { stopped: false, done: 0, total: rows.length };
      job = me;
      const concurrency = Math.max(1, Math.min(10, Number(a.concurrency) || 4));
      const guardedHop = url => {
        if (me.stopped) return Promise.reject(new Error('stopped'));
        return hop(url);
      };
      T.checkRedirects(rows, guardedHop, {
        concurrency,
        onProgress: (done, total) => {
          me.done = done;
          send('tech:redirects:progress', { done, total });
        },
      })
        .then(results => {
          const kept = me.stopped ? results.filter(Boolean).filter(r => !r.problems.includes('stopped')) : results;
          const report = {
            name: a.name || 'redirect map',
            checkedAt: Date.now(),
            stopped: me.stopped,
            summary: T.redirectSummary(kept),
            results: kept,
          };
          if (ctx.crawler) ctx.crawler.site.redirectCheck = report;
          ctx.redirectCheck = report;
          send('tech:redirects:done', { report });
        })
        .catch(e => send('tech:redirects:done', { error: e.message }))
        .finally(() => {
          if (job === me) job = null;
        });
      return { total: rows.length };
    }),
  );
  ipcMain.handle('tech:redirects:stop', () => {
    if (job) job.stopped = true;
    return true;
  });
  ipcMain.handle('tech:state', () => ({
    running: job ? { done: job.done, total: job.total } : null,
    feed: ctx.crawler ? ctx.crawler.site.feedCheck || null : null,
    redirects: (ctx.crawler && ctx.crawler.site.redirectCheck) || ctx.redirectCheck || null,
  }));
}

module.exports = { register };
