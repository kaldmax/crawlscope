'use strict';
/**
 * Bulk Lighthouse: runs Google PageSpeed Insights on many crawled pages and keeps the four scores,
 * the lab metrics and real-user Core Web Vitals on each page. Only page URLs are sent to Google.
 */
const { ipcMain } = require('electron');
const { ctx, send } = require('../state');
const session = require('../crawl-session');
const integrations = require('../integrations');
const { runPageSpeed } = require('./crawl');

let job = null;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const num = s => {
  const n = parseFloat(String(s || '').replace(/[^\d.]/g, ''));
  return Number.isFinite(n) ? n : null;
};

function candidates(fresh, strategy) {
  return ctx.crawler.records
    .filter(
      r =>
        r.state === 'done' &&
        r.internal &&
        r.kind === 'html' &&
        r.status === 200 &&
        r.indexable &&
        (fresh || !(r.lighthouse && r.lighthouse.strategy === strategy)),
    )
    .sort((a, b) => (b.gscClicks || 0) - (a.gscClicks || 0) || (b.linkScore || 0) - (a.linkScore || 0));
}

function apply(rec, res, strategy) {
  const lab = res.lab || {};
  const f = res.field || {};
  const p75 = k => (f[k] ? f[k].p75 : null);
  rec.lighthouse = {
    strategy,
    at: Date.now(),
    performance: res.cats.performance,
    accessibility: res.cats.accessibility,
    bestPractices: res.cats['best-practices'],
    seo: res.cats.seo,
    lcp: num(lab.LCP), // seconds
    fcp: num(lab.FCP),
    tbt: num(lab.TBT), // ms
    cls: num(lab.CLS),
    si: num(lab.SI),
    fieldLcp: p75('LARGEST_CONTENTFUL_PAINT_MS'),
    fieldInp: p75('INTERACTION_TO_NEXT_PAINT'),
    fieldCls: p75('CUMULATIVE_LAYOUT_SHIFT_SCORE') != null ? p75('CUMULATIVE_LAYOUT_SHIFT_SCORE') / 100 : null,
    fieldOverall: res.overall || '',
    opps: (res.opps || []).slice(0, 6),
  };
  rec.lhPerformance = res.cats.performance;
}

async function run({ max = 20, strategy = 'mobile', fresh = false } = {}) {
  const c = ctx.crawler;
  if (!c) return { ok: false, error: 'Crawl a site first.' };
  if (job && job.running) return { ok: false, error: 'A Lighthouse run is already going.' };
  const recs = candidates(fresh, strategy).slice(0, Math.max(1, Math.min(2000, Number(max) || 20)));
  if (!recs.length) return { ok: false, error: 'Every indexable page has been tested already. Tick “Test again” to retest.' };
  const hasKey = !!integrations.get('google_api').key;
  job = { running: true, total: recs.length, done: 0, failed: 0, error: '', cancel: false, strategy, hasKey };
  send('lighthouse:progress', job);
  // with an API key: 3 at a time; without: one at a time with a pause (the shared quota is small)
  const parallel = hasKey ? 3 : 1;
  let next = 0;
  const worker = async () => {
    while (!job.cancel && c === ctx.crawler && next < recs.length) {
      const rec = recs[next++];
      const res = await runPageSpeed({ url: rec.url, strategy });
      if (res.ok) {
        apply(rec, res, strategy);
        ctx.pending.set(rec.id, rec);
      } else {
        job.failed++;
        job.error =
          !hasKey && /quota/i.test(res.error || '')
            ? 'Google’s shared PageSpeed quota is used up for today. Add your own free Google API key in Integrations (with the PageSpeed Insights API enabled) and run it again.'
            : res.error;
        if (/quota|rate|API key/i.test(res.error || '')) job.cancel = true;
      }
      job.done++;
      session.flush();
      send('lighthouse:progress', job);
      if (!hasKey) await sleep(4000);
    }
  };
  await Promise.all(Array.from({ length: parallel }, worker));
  job.running = false;
  session.runFinalize();
  send('lighthouse:progress', job);
  return { ok: true, ...job };
}

function register() {
  ipcMain.handle('lighthouse:run', (e, o) => run(o || {}));
  ipcMain.handle('lighthouse:cancel', () => {
    if (job) job.cancel = true;
    return true;
  });
}

module.exports = { register };
