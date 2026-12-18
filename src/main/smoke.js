'use strict';
/**
 * Hooks for the automated app test (`npm run smoke`): the app is launched with --smoke=<url>,
 * crawls it, optionally exercises AI / database / import / PDF features, saves screenshots and
 * diagnostics, and quits. Only loaded when --smoke is given.
 *
 * Flags: --shot=<path prefix> --tabs=a,b --render --maxUrls=N --rate=N --scroll=px --pdf=<file>
 *        --ai=tasks --review=N --trust=N --trustWeb=off --trustUrl=text --db=host:port:db:user:pass
 *        --import=files --keywords=a;b --brandTest --restart=<url> --doubleStart=ms --stopAfter=ms
 *        --auth=user:pass (basic auth for the crawled site)
 *        --crashAfter=ms (exit without cleanup) --recover (restore the checkpoint instead of crawling)
 */
const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const { ctx, events, send, args } = require('./state');
const { buildReport, renderPdf } = require('./reports');

const wait = ms => new Promise(r => setTimeout(r, ms));
const js = code => ctx.win.webContents.executeJavaScript(code);
const out = typeof args.shot === 'string' ? args.shot : path.join(process.cwd(), 'screenshot');
const writeJson = (suffix, data) =>
  fs.writeFileSync(`${out}-${suffix}.json`, typeof data === 'string' ? data : JSON.stringify(data, null, 2));

/** Called once the window exists: starts the scripted run when the page has loaded. */
function attach(win) {
  const onLoad = fn => win.webContents.once('did-finish-load', fn);
  if (args.recover) {
    onLoad(async () => {
      const restored = await js(`(async () => {
        const info = await cs.recoveryInfo();
        const r = await cs.recoveryRestore();
        await new Promise(r => setTimeout(r, 500));
        const state = S.state;
        if (state === 'paused') await cs.resume();
        return { info, restore: { ok: r.ok, error: r.error, state: r.state, crawled: r.crawled, queued: r.queued }, uiState: state, rowsAfterRestore: S.rows.length };
      })()`);
      writeJson('recover', restored);
      // a checkpoint of a crawl that had already finished has nothing left to run
      if (!restored.restore.ok || restored.uiState !== 'paused') finish();
    });
  } else {
    onLoad(() =>
      send('smoke:start', {
        url: args.smoke,
        renderJs: !!args.render,
        maxUrls: Number(args.maxUrls) || 0,
        rate: Number(args.rate) || 0,
        auth: args.auth ? String(args.auth).split(':') : null,
      }),
    );
  }
  if (args.doubleStart) onLoad(() => setTimeout(() => js("S.state = 'idle'; start()"), Number(args.doubleStart)));
  if (args.stopAfter) onLoad(() => setTimeout(() => ctx.crawler && ctx.crawler.stop(), Number(args.stopAfter)));
  if (args.crashAfter) onLoad(() => setTimeout(() => app.exit(1), Number(args.crashAfter)));
  events.on('crawl-done', () => setTimeout(finish, 1200));
}

let finished = false;
async function finish() {
  if (finished) return;
  finished = true;
  try {
    await run();
  } catch (e) {
    console.error('SMOKE FAILED', e);
  }
  app.quit();
}

async function run() {
  if (args.ai) writeJson('ai', await js(`window.__smokeAI(${JSON.stringify(String(args.ai).split(','))})`));
  if (args.review) writeJson('review', await runReview());
  if (args.db) writeJson('db', await runDb());
  if (args.import) writeJson('import', await runImport());
  if (args.trust) writeJson('trust', await runTrust());
  if (args.brandTest) await js(BRAND_TEST);
  if (args.pdf) fs.writeFileSync(String(args.pdf), await renderPdf(buildReport({ pdf: true })));
  await screenshots();
  writeJson('diag', await js(DIAGNOSTICS));
  const errors = await js('JSON.stringify(window.__errors || [])');
  if (args.restart) writeJson('restart', await runRestart());
  writeJson('errors', errors);
}

async function screenshots() {
  const tabs = String(args.tabs || 'dashboard,internal,ai,aiready,issues,structure').split(',');
  for (const tab of tabs) {
    await js(`window.__smoke && window.__smoke(${JSON.stringify(tab)})`);
    await wait(700);
    if (args.scroll) {
      await js(`(() => { const v = document.querySelector('#customView'); if (v) v.scrollTop = ${Number(args.scroll)}; })()`);
      await wait(300);
    }
    ctx.win.webContents.invalidate();
    await wait(500);
    const img = await ctx.win.webContents.capturePage();
    fs.writeFileSync(`${out}-${tab.replace(/[^\w-]+/g, '_')}.png`, img.toPNG());
  }
}

function runReview() {
  return js(`(async () => {
    S.cfg.aiReviewMax = ${Number(args.review)}; S.cfg.aiConcurrency = 2;
    if (!AIUI.ready()) await AIUI.refreshProviders();
    await AIUI.startReview();
    const t0 = Date.now();
    while (!(AIS.review && AIS.review.finished) && Date.now() - t0 < 1200000) await new Promise(r => setTimeout(r, 1000));
    return { review: AIS.review, list: await cs.reviewsList(), secs: Math.round((Date.now() - t0) / 1000) };
  })()`);
}

function runDb() {
  const [host, port, database, user, password] = String(args.db).split(':');
  const conn = { host, port: Number(port), database, user, password, ssl: 'disable', schema: 'crawlscope' };
  return js(
    `(async () => { const c = await cs.dbConnect(${JSON.stringify(conn)}); if (!c.ok) return c; const s = await cs.dbSave({}); return { c, s }; })()`,
  );
}

async function runImport() {
  const keywords = args.keywords ? `S.cfg.keywords = ${JSON.stringify(String(args.keywords).replace(/;/g, '\n'))}; saveCfg();` : '';
  const r = await js(
    `(async () => { ${keywords} const r = await cs.dataImport({ paths: ${JSON.stringify(String(args.import).split(','))} }); await new Promise(r => setTimeout(r, 1500)); return r; })()`,
  );
  return { added: r.added, error: r.error, summary: r.state && r.state.summary };
}

function runTrust() {
  const max = Number(args.trust);
  const ids = args.trustUrl
    ? `S.rows.filter(r => r.url.includes(${JSON.stringify(String(args.trustUrl))})).slice(0, ${max}).map(r => r.id)`
    : 'null';
  return js(`(async () => {
    S.cfg.trustMax = ${max}; S.cfg.aiConcurrency = 2; S.cfg.trustWeb = ${args.trustWeb === 'off' ? 'false' : 'true'};
    ${args.trustUrl ? "S.cfg.trustScope = 'all';" : ''}
    if (!AIUI.ready()) await AIUI.refreshProviders();
    const ids = ${ids};
    await TrustUI.start(ids && ids.length ? ids : null);
    const t0 = Date.now();
    await new Promise(r => setTimeout(r, 1500));
    while (TS.job && TS.job.running && Date.now() - t0 < 1800000) await new Promise(r => setTimeout(r, 1000));
    return { job: TS.job, list: await cs.trustList(), secs: Math.round((Date.now() - t0) / 1000) };
  })()`);
}

/** Starts a second crawl from the UI after the first has finished, and records what the UI went through. */
function runRestart() {
  return js(`(async () => {
    const before = { state: S.state, rows: S.rows.length };
    document.querySelector('#url').value = ${JSON.stringify(String(args.restart))};
    const btn = document.querySelector('#btnStart'); before.disabled = btn.disabled; let err = null; try { await start(); } catch (e) { err = e.message + ' | ' + (e.stack || '').split('\\n').slice(0, 4).join(' / '); } before.err = err;
    const seen = []; for (let k = 0; k < 450; k++) { const v = S.state + ':' + S.rows.length; if (seen[seen.length - 1] !== v) seen.push(v); await new Promise(r => setTimeout(r, 100)); } before.seen = seen; before.startUrl = S.rows[0] && S.rows.map(r => r.url).slice(0, 3);
    return { before, after: { state: S.state, rows: S.rows.length, first: S.rows[0] && S.rows[0].url }, errors: window.__errors || [] };
  })()`);
}

const BRAND_TEST = `S.cfg.brandName = 'Acme Digital'; S.cfg.brandWebsite = 'acme.example'; S.cfg.brandClient = 'Example Client'; S.cfg.brandColor = '#7c3aed'; S.cfg.brandLogo = 'data:image/svg+xml;base64,' + btoa('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="60"><rect width="60" height="60" rx="12" fill="#7c3aed"/><text x="74" y="40" font-family="Helvetica" font-size="28" font-weight="700" fill="#1e1b4b">Acme Digital</text></svg>'); syncBrand(); true`;

const DIAGNOSTICS = `JSON.stringify({
  state: S.state,
  status: getComputedStyle(document.querySelector('#status')).display,
  statusHtml: document.querySelector('#status').outerHTML.slice(0, 300),
  rows: document.querySelectorAll('.g-row').length,
  crawled: S.rows.length,
  tab: document.querySelector('.tab.active') && document.querySelector('.tab.active').textContent,
  issues: S.result ? S.result.issues.map(i => i.id) : [],
  appPage: (() => { const r = S.rows.find(x => x.url.endsWith('/app')); return r && { rendered: r.rendered, renderTime: r.renderTime, wordCount: r.wordCount, rawWordCount: r.rawWordCount, jsDependency: r.jsDependency, h1: r.h1, title: r.title, geo: r.ai && r.ai.geo }; })(),
  jsRedirect: (() => { const r = S.rows.find(x => x.url.endsWith('/js-redirect')); return r && { jsRedirectUrl: r.jsRedirectUrl, rendered: r.rendered, title: r.title, issues: r.issues }; })(),
  members: (() => { const r = S.rows.find(x => x.url.endsWith('/members/')); return r && { status: r.status, rendered: r.rendered, title: r.title, wordCount: r.wordCount }; })(),
})`;

module.exports = { attach };
