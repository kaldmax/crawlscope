'use strict';
/**
 * IPC: compare the open crawl with a saved crawl, or with a crawl of another site run in the
 * background (staging vs production). The other crawl is the reference ("before"), the open
 * crawl is "after". Regression rules are checked against the result.
 */
const fs = require('fs');
const path = require('path');
const { app, ipcMain, dialog, shell } = require('electron');
const { Crawler } = require('../../core/crawler');
const { finalize } = require('../../core/issues');
const { snapshot, compareSnapshots } = require('../../core/compare');
const { evaluate, DEFAULT_RULES, METRICS } = require('../../core/rules');
const { compareReportHtml } = require('../../core/compare-report');
const { loadSnapshot } = require('../../core/runner');
const { ctx } = require('../state');
const session = require('../crawl-session');

let reference = null; // snapshot of the other crawl
let lastCmp = null;
let job = null; // background crawl of the other site

const send = (ch, p) => ctx.win && !ctx.win.isDestroyed() && ctx.win.webContents.send(ch, p);

function current() {
  const c = ctx.crawler;
  if (!c || !c.records.length) throw new Error('Crawl or open a site first');
  return snapshot(c, session.ensureResult(), 'This crawl');
}

function run({ mapRules = '', rules } = {}) {
  if (!reference) return { ok: false, error: 'Choose what to compare with first' };
  const B = current();
  const cmp = compareSnapshots(reference, B, { mapRules });
  const verdict = evaluate(rules == null ? DEFAULT_RULES : rules, B, cmp);
  lastCmp = { cmp, verdict };
  return { ok: true, cmp, verdict };
}

function register() {
  ipcMain.handle('compare:defaults', () => ({
    rules: DEFAULT_RULES,
    metrics: Object.entries(METRICS).map(([k, m]) => ({ key: k, label: m.label, needsCompare: !!m.cmp })),
    reference: reference && { label: reference.label, startUrl: reference.startUrl, at: reference.at },
    running: job ? { url: job.url } : null,
  }));

  ipcMain.handle('compare:file', async (e, opts = {}) => {
    const r = await dialog.showOpenDialog(ctx.win, {
      properties: ['openFile'],
      defaultPath: app.getPath('documents'),
      filters: [{ name: 'CrawlScope crawl or snapshot', extensions: ['cscrawl', 'json'] }],
    });
    if (r.canceled || !r.filePaths[0]) return { canceled: true };
    try {
      reference = loadSnapshot(r.filePaths[0]);
      reference.label = path.basename(r.filePaths[0]);
      return run(opts);
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // Crawls another site with the open crawl's settings, then compares
  ipcMain.handle('compare:crawl', async (e, opts = {}) => {
    if (job) return { ok: false, error: 'Already crawling ' + job.url };
    let url;
    try {
      url = new URL(String(opts.url || '').trim()).href;
    } catch {
      return { ok: false, error: 'Enter a full URL, such as https://www.example.com/' };
    }
    const base = ctx.crawler ? ctx.crawler.config : {};
    const config = { ...base, mode: 'spider', startUrl: url, listUrls: [], sitemapUrl: '' };
    const c = new Crawler(config, session.crawlerOpts(config));
    job = { url, crawler: c };
    const timer = setInterval(() => send('compare:progress', { url, ...c.stats() }), 1000);
    try {
      await c.start();
      if (!c.records[0] || !c.records[0].status)
        throw new Error(`Could not crawl ${url}: ${(c.records[0] && c.records[0].error) || 'no response'}`);
      reference = snapshot(c, finalize(c), url);
      return run(opts);
    } catch (err) {
      return { ok: false, error: err.message };
    } finally {
      clearInterval(timer);
      job = null;
      send('compare:progress', { done: true });
    }
  });

  ipcMain.handle('compare:cancel', () => {
    if (job) job.crawler.stop();
    return true;
  });

  // mapping or rules changed: compare again without crawling
  ipcMain.handle('compare:rerun', (e, opts = {}) => {
    try {
      return run(opts);
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('compare:report', async () => {
    if (!lastCmp) return null;
    const host = (ctx.crawler && ctx.crawler.site.host) || 'crawl';
    const r = await dialog.showSaveDialog(ctx.win, {
      defaultPath: path.join(app.getPath('documents'), `${host.replace(/[^a-z0-9.-]/gi, '_')}-comparison.html`),
      filters: [{ name: 'HTML', extensions: ['html'] }],
    });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, compareReportHtml(lastCmp.cmp, lastCmp.verdict));
    shell.openPath(r.filePath);
    return r.filePath;
  });

  // a small snapshot file is enough for later comparisons and for the command line's --baseline
  ipcMain.handle('compare:saveSnapshot', async () => {
    let snap;
    try {
      snap = current();
    } catch (err) {
      return { ok: false, error: err.message };
    }
    const r = await dialog.showSaveDialog(ctx.win, {
      defaultPath: path.join(app.getPath('documents'), `${(snap.host || 'crawl').replace(/[^a-z0-9.-]/gi, '_')}-baseline.json`),
      filters: [{ name: 'CrawlScope snapshot', extensions: ['json'] }],
    });
    if (r.canceled || !r.filePath) return { canceled: true };
    fs.writeFileSync(r.filePath, JSON.stringify(snap));
    return { ok: true, path: r.filePath };
  });
}

/** Used by the smoke test. */
function compareWith(ref, opts) {
  reference = ref;
  return run(opts);
}

module.exports = { register, compareWith };
