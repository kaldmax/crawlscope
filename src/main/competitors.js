'use strict';
/**
 * Competitor comparisons. A comparison (keyword + pages from your site and competitors') is kept
 * per project in userData. Running it crawls just those pages in the background (the open crawl is
 * not touched), compares them without AI, adds the AI's reading when one is connected, and saves
 * the run: to the project's PostgreSQL history when connected, otherwise to the same file.
 */
const fs = require('fs');
const path = require('path');
const { app, ipcMain, dialog, shell } = require('electron');
const { competitorReportHtml } = require('../core/competitors-report');
const { Crawler } = require('../core/crawler');
const C = require('../core/competitors');
const aiProviders = require('./ai-providers');
const history = require('./history');
const { ctx, send } = require('./state');

const accounts = () => require('./accounts');
let job = null;

/* ---------- storage: comparisons (and runs when there is no database) ---------- */
const fileOf = () => {
  const id = accounts().projectId();
  return path.join(app.getPath('userData'), `competitors${id ? '-p' + id : ''}.json`);
};
function readStore() {
  try {
    const j = JSON.parse(fs.readFileSync(fileOf(), 'utf8'));
    return { sets: Array.isArray(j.sets) ? j.sets : [], runs: Array.isArray(j.runs) ? j.runs : [] };
  } catch {
    return { sets: [], runs: [] };
  }
}
function writeStore(s) {
  fs.mkdirSync(path.dirname(fileOf()), { recursive: true });
  fs.writeFileSync(fileOf(), JSON.stringify(s));
}
async function db() {
  try {
    const { pool, S } = await history.getPool();
    return { query: (q, p) => pool.query(q, p), S };
  } catch {
    return null;
  }
}

/* ---------- runs ---------- */
let nextLocalId = Date.now();
async function saveRun(set, result, ai) {
  const d = await db();
  const projectId = accounts().projectId();
  if (d) {
    const userId = (accounts().current().user || {}).id;
    const row = await C.saveRun(d, { projectId, userId, set, result, ai });
    return { id: row.id, run_at: row.run_at, stored: 'database' };
  }
  const s = readStore();
  const run = {
    id: 'l' + nextLocalId++,
    run_at: new Date().toISOString(),
    set_id: set.id,
    name: set.name,
    keyword: set.keyword,
    summary: C.runSummary(result),
    result,
    ai,
  };
  s.runs.unshift(run);
  // without a database only the last 10 runs of each comparison are kept
  const per = {};
  s.runs = s.runs.filter(r => (per[r.set_id] = (per[r.set_id] || 0) + 1) <= 10);
  writeStore(s);
  return { id: run.id, run_at: run.run_at, stored: 'file' };
}
async function listRuns(setId) {
  const d = await db();
  if (d) return C.listRuns(d, accounts().projectId(), setId);
  return readStore()
    .runs.filter(r => !setId || r.set_id === setId)
    .map(({ result, ai, ...r }) => ({ ...r, has_ai: !!ai }));
}
async function getRun(id) {
  if (String(id).startsWith('l')) {
    const r = readStore().runs.find(x => x.id === id);
    if (!r) throw new Error('That comparison run is no longer kept.');
    return r;
  }
  const d = await db();
  if (!d) throw new Error('Connect the database to open this run.');
  return C.getRun(d, accounts().projectId(), id);
}
async function deleteRun(id) {
  if (String(id).startsWith('l')) {
    const s = readStore();
    s.runs = s.runs.filter(x => x.id !== id);
    return writeStore(s);
  }
  const d = await db();
  if (d) await C.deleteRun(d, accounts().projectId(), id);
}

/** Runs saved by an older version get what the current one adds (tagged advice, the breakdown). */
function upgrade(run) {
  const r = run && run.result;
  if (!r || !r.pages) return run;
  // scored again with the page types now chosen for the comparison (and by the current rules)
  const set = readStore().sets.find(x => x.id === run.set_id);
  const types = (set && set.types) || {};
  const stale = !r.typeMix || r.pages.some(p => (types[p.url] || p.typeAuto || 'article') !== p.type);
  if (stale) run.result = C.rescore(r, types);
  else if (!r.beat) r.beat = C.beatBreakdown(r);
  return run;
}

/* ---------- running a comparison ---------- */
const progress = p => send('comp:progress', p);

/** Crawls the pages: list mode, no link following, never with the login cookies of your own site. */
async function crawlPages(set, onProgress) {
  const base = (ctx.crawler && ctx.crawler.config) || {};
  const config = {
    mode: 'list',
    listUrls: set.urls,
    userAgent: base.userAgent,
    respectRobots: base.respectRobots !== false,
    renderJs: !!set.renderJs,
    concurrency: 4,
    maxUrls: set.urls.length * 3,
    keepText: true,
    spellCheck: false,
    checkExternal: false,
    crawlImages: false,
  };
  const { renderPage } = require('./crawl-session').crawlerOpts(config);
  const c = new Crawler(config, { renderPage, cookiesFor: null });
  job.crawler = c;
  const timer = setInterval(() => onProgress(c.stats()), 700);
  try {
    await c.start();
  } finally {
    clearInterval(timer);
  }
  // redirected pages: follow the hop so the final page is compared
  const missing = c.records.filter(r => r.redirectUrl && !c.byUrl.get(r.redirectUrl)).map(r => r.redirectUrl);
  if (missing.length && !job.stop) {
    const c2 = new Crawler({ ...config, listUrls: [...new Set(missing)].slice(0, 30) }, { renderPage, cookiesFor: null });
    job.crawler = c2;
    await c2.start();
    return [...c.records, ...c2.records];
  }
  return c.records;
}

async function runAi(set, result, o) {
  const texts = {};
  for (const p of result.pages) if (p.ok) texts[p.url] = job.texts.get(p.finalUrl) || job.texts.get(p.url) || '';
  const prompt = C.buildAiPrompt(set, result, texts, o.language);
  const out = await aiProviders.complete(o.provider, { ...prompt, model: o.model, timeoutMs: 240000, group: 'competitors' });
  return { ...C.parseAi(out.text), provider: out.provider, model: out.model };
}

async function start(o = {}) {
  if (job) return { ok: false, error: 'A comparison is already running.' };
  const set = readStore().sets.find(s => s.id === o.setId);
  if (!set) return { ok: false, error: 'Choose or save a comparison first.' };
  job = { setId: set.id, stop: false, texts: new Map() };
  const mine = job;
  (async () => {
    let ai = null;
    let aiError = null;
    try {
      progress({ setId: set.id, step: 'crawl', done: 0, total: set.urls.length });
      const records = await crawlPages(set, s => progress({ setId: set.id, step: 'crawl', done: s.crawled, total: set.urls.length }));
      if (mine.stop) throw new Error('Stopped.');
      for (const r of records) if (r.contentText) mine.texts.set(r.url, r.contentText);
      const result = C.analyze(set, records);
      // the text was only needed for the keyword checks and the AI; it is not saved
      for (const r of records) delete r.contentText;
      if (o.useAi !== false && o.provider) {
        progress({ setId: set.id, step: 'ai' });
        try {
          ai = await runAi(set, result, o);
        } catch (e) {
          aiError = e.message;
        }
      }
      if (mine.stop) throw new Error('Stopped.');
      const saved = await saveRun(set, result, ai);
      send('comp:done', { ok: true, setId: set.id, runId: saved.id, stored: saved.stored, aiError });
    } catch (e) {
      send('comp:done', { ok: false, setId: set.id, error: e.message });
    } finally {
      job = null;
    }
  })();
  return { ok: true };
}

function register() {
  ipcMain.handle('comp:sets', () => ({ sets: readStore().sets, running: job ? job.setId : null, maxUrls: C.MAX_URLS }));
  ipcMain.handle('comp:saveSet', (e, raw) => {
    try {
      const set = C.cleanSet(raw);
      const s = readStore();
      const i = s.sets.findIndex(x => x.id === set.id);
      if (i >= 0) s.sets[i] = set;
      else s.sets.push(set);
      writeStore(s);
      return { ok: true, set };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  // the user says what kind of page a URL is: listing or article
  ipcMain.handle('comp:setType', (e, o = {}) => {
    const s = readStore();
    const set = s.sets.find(x => x.id === o.setId);
    if (!set) return { ok: false, error: 'That comparison no longer exists.' };
    if (!set.urls.includes(o.url)) return { ok: false, error: 'That page is not in the comparison.' };
    set.types = { ...(set.types || {}) };
    if (C.PAGE_TYPES[o.type]) set.types[o.url] = o.type;
    else delete set.types[o.url];
    writeStore(s);
    return { ok: true, set };
  });
  ipcMain.handle('comp:deleteSet', (e, id) => {
    const s = readStore();
    s.sets = s.sets.filter(x => x.id !== id);
    s.runs = s.runs.filter(x => x.set_id !== id);
    writeStore(s);
    return { ok: true };
  });
  ipcMain.handle('comp:start', (e, o) => start(o));
  ipcMain.handle('comp:stop', () => {
    if (job) {
      job.stop = true;
      if (job.crawler) job.crawler.stop();
    }
    return true;
  });
  ipcMain.handle('comp:runs', async (e, setId) => {
    try {
      const runs = await listRuns(setId);
      return { ok: true, runs, trend: C.trend(runs), database: !!(await db()) };
    } catch (err) {
      return { ok: false, error: err.message, runs: [] };
    }
  });
  ipcMain.handle('comp:run', async (e, id) => {
    try {
      return { ok: true, run: upgrade(await getRun(id)) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  // the full audit report of one run, as HTML or PDF
  // the audit report as HTML, to show in the app
  ipcMain.handle('comp:reportHtml', async (e, o = {}) => {
    try {
      return { ok: true, html: competitorReportHtml(upgrade(await getRun(o.id)), { brand: ctx.brand || {} }) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('comp:report', async (e, o = {}) => {
    try {
      const run = upgrade(await getRun(o.id));
      const html = competitorReportHtml(run, { brand: ctx.brand || {} });
      const pdf = o.format === 'pdf';
      const base = String(run.name || run.keyword || 'comparison')
        .replace(/[\\/:*?"<>|]+/g, ' ')
        .trim()
        .slice(0, 60);
      const r = await dialog.showSaveDialog(ctx.win, {
        defaultPath: path.join(app.getPath('documents'), `${base || 'comparison'} - competitor audit.${pdf ? 'pdf' : 'html'}`),
        filters: [pdf ? { name: 'PDF', extensions: ['pdf'] } : { name: 'HTML', extensions: ['html'] }],
      });
      if (r.canceled || !r.filePath) return { ok: true, canceled: true };
      fs.writeFileSync(r.filePath, pdf ? await require('./reports').renderPdf(html) : html);
      shell.openPath(r.filePath);
      return { ok: true, path: r.filePath };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('comp:deleteRun', async (e, id) => {
    try {
      await deleteRun(id);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
}

module.exports = { register };
