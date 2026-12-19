'use strict';
/**
 * Scheduled crawls. Each schedule crawls a site hourly, daily or weekly while CrawlScope is open,
 * saves the crawl under Documents/CrawlScope/scheduled/<host>/, compares it with the previous run,
 * checks the alert rules and tells the user (desktop notification, email, webhook).
 * Schedules hold crawl settings (which may include passwords for HTTP sign-in), so they are kept
 * encrypted like API keys.
 */
const fs = require('fs');
const path = require('path');
const { app, safeStorage, Notification, shell, ipcMain } = require('electron');
const { saveCrawlFile, snapshot } = require('../core/runner');
const { compareSnapshots } = require('../core/compare');
const { evaluate, DEFAULT_RULES, nextRun } = require('../core/rules');
const { compareReportHtml, compareSummaryText } = require('../core/compare-report');
const { buildHtmlReport } = require('../core/export');
const { finalize } = require('../core/issues');
const integrations = require('./integrations');
const seo = require('./seo-tools');
const history = require('./history');
const { ctx } = require('./state');

const KEEP_CRAWLS = 10; // crawl files kept per schedule (snapshots and reports are small)
const file = () => path.join(app.getPath('userData'), 'schedules.bin');
let list = null;
let timer = null;
let running = null; // { id, crawler }
const queue = [];

const send = (ch, p) => ctx.win && !ctx.win.isDestroyed() && ctx.win.webContents.send(ch, p);

function load() {
  if (list) return list;
  try {
    const buf = fs.readFileSync(file());
    list = JSON.parse(safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString());
  } catch {
    list = [];
  }
  return list;
}
function persist() {
  const data = JSON.stringify(list || []);
  fs.writeFileSync(file(), safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(data) : Buffer.from(data), { mode: 0o600 });
}

const folderFor = s => {
  let host = 'site';
  try {
    host = new URL(s.url).host;
  } catch {}
  return path.join(app.getPath('documents'), 'CrawlScope', 'scheduled', `${host}-${s.id}`.replace(/[^a-z0-9.-]/gi, '_'));
};

/** What the renderer sees: no crawl settings (they may hold passwords). */
function publicList() {
  const pid = require('./accounts').projectId();
  return load()
    .filter(s => !pid || s.projectId === pid)
    .map(s => ({
      id: s.id,
      name: s.name,
      url: s.url,
      every: s.every,
      time: s.time,
      weekday: s.weekday,
      enabled: s.enabled !== false,
      rules: s.rules,
      notifyWhen: s.notifyWhen,
      channels: s.channels,
      maxUrls: (s.config && s.config.maxUrls) || null,
      renderJs: !!(s.config && s.config.renderJs),
      nextRun: s.enabled === false ? null : s.nextRun,
      last: s.last || null,
      runs: (s.runs || []).slice(0, 10),
      folder: folderFor(s),
      running: !!(running && running.id === s.id),
      queued: queue.includes(s.id),
    }));
}
const changed = () => send('schedules:update', publicList());

function save(input) {
  const all = load();
  let url;
  try {
    url = new URL(String(input.url || '').trim()).href;
  } catch {
    throw new Error('Enter a full URL, such as https://www.example.com/');
  }
  const cur = all.find(s => s.id === input.id);
  const s = cur || {
    id: Math.random().toString(36).slice(2, 10),
    createdAt: Date.now(),
    runs: [],
    projectId: require('./accounts').projectId(),
  };
  Object.assign(s, {
    name: String(input.name || '').trim() || new URL(url).host,
    url,
    every: ['hourly', 'daily', 'weekly'].includes(input.every) ? input.every : 'daily',
    time: /^\d{1,2}:\d{2}$/.test(input.time || '') ? input.time : '06:00',
    weekday: Number(input.weekday ?? 1) % 7,
    enabled: input.enabled !== false,
    rules: input.rules == null ? DEFAULT_RULES : String(input.rules),
    notifyWhen: ['failed', 'always', 'never'].includes(input.notifyWhen) ? input.notifyWhen : 'failed',
    channels: { desktop: true, email: false, webhook: false, ...(input.channels || {}) },
  });
  // crawl settings: taken from the app's settings when the schedule is made or edited
  if (input.config) s.config = { ...input.config, mode: 'spider', startUrl: url, listUrls: [], sitemapUrl: '' };
  if (input.maxUrls) s.config = { ...(s.config || {}), maxUrls: Math.max(1, Number(input.maxUrls) || 500) };
  if (!s.config) s.config = { startUrl: url, maxUrls: 500 };
  s.config.startUrl = url;
  s.nextRun = nextRun(s);
  if (!cur) all.push(s);
  persist();
  changed();
  return publicList();
}

function remove(id) {
  list = load().filter(s => s.id !== id);
  persist();
  changed();
  return publicList();
}

function runNow(id) {
  if (!load().some(s => s.id === id)) throw new Error('No such schedule');
  if ((running && running.id === id) || queue.includes(id)) return publicList();
  queue.push(id);
  changed();
  pump();
  return publicList();
}

function cancel(id) {
  const i = queue.indexOf(id);
  if (i >= 0) queue.splice(i, 1);
  if (running && running.id === id) running.crawler.stop();
  changed();
  return publicList();
}

function tick() {
  const now = Date.now();
  for (const s of load()) {
    if (s.enabled === false || !s.nextRun || s.nextRun > now) continue;
    s.nextRun = nextRun(s, now); // a run missed while the app was closed happens once, now
    if (!queue.includes(s.id) && !(running && running.id === s.id)) queue.push(s.id);
  }
  persist();
  pump();
}

async function pump() {
  if (running || !queue.length) return;
  const s = load().find(x => x.id === queue.shift());
  if (!s) return pump();
  try {
    await runOne(s);
  } finally {
    running = null;
    changed();
    pump();
  }
}

async function runOne(s) {
  const started = Date.now();
  const dir = folderFor(s);
  fs.mkdirSync(dir, { recursive: true });
  const session = require('./crawl-session');
  const opts = session.crawlerOpts(s.config);
  let crawler;
  const entry = { at: started };
  try {
    const { Crawler } = require('../core/crawler');
    crawler = new Crawler(s.config, opts);
    running = { id: s.id, crawler };
    changed();
    const prog = setInterval(() => send('schedules:progress', { id: s.id, ...crawler.stats() }), 2000);
    try {
      await crawler.start();
    } finally {
      clearInterval(prog);
    }
    const first = crawler.records[0];
    if (!first || !first.status) throw new Error(`Could not crawl ${s.url}: ${(first && first.error) || 'no response'}`);
    const result = finalize(crawler);
    const snap = snapshot(crawler, result, new Date(started).toLocaleString());
    // local time, to the second: two runs in the same minute must not overwrite each other
    const d = new Date(started);
    const p2 = n => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
    const crawlFile = path.join(dir, `${stamp}.cscrawl`);
    saveCrawlFile(crawler, crawlFile);
    const prevFile = path.join(dir, 'latest-snapshot.json');
    let before = null;
    try {
      before = JSON.parse(fs.readFileSync(prevFile, 'utf8'));
    } catch {}
    const cmp = before ? compareSnapshots(before, snap) : null;
    const verdict = evaluate(s.rules, snap, cmp);
    fs.writeFileSync(prevFile, JSON.stringify(snap));
    const report = path.join(dir, `${stamp}-${cmp ? 'comparison' : 'audit'}.html`);
    fs.writeFileSync(
      report,
      cmp
        ? compareReportHtml(cmp, verdict, { title: `${s.name}: scheduled crawl` })
        : buildHtmlReport({ site: crawler.site, records: crawler.records, result, config: crawler.config }),
    );
    prune(dir);
    Object.assign(entry, {
      ok: true,
      urls: crawler.stats().crawled,
      health: result.health,
      failed: verdict.failed.map(f => ({ label: f.label, text: f.text, actual: f.actual })),
      ruleErrors: verdict.errors,
      compared: !!cmp,
      counts: cmp ? cmp.counts : null,
      healthBefore: cmp ? cmp.a.health : null,
      file: crawlFile,
      report,
      seconds: Math.round((Date.now() - started) / 1000),
    });
    // keep the PostgreSQL history up to date too, when it is connected
    const db = history.status();
    if (db.connected) await history.saveCrawl(crawler, result, undefined, s.projectId || null).catch(() => {});
    await alert(s, entry, cmp, verdict);
  } catch (err) {
    Object.assign(entry, { ok: false, error: err.message, seconds: Math.round((Date.now() - started) / 1000) });
    await alert(s, entry, null, null);
  }
  s.last = entry;
  s.runs = [entry, ...(s.runs || [])].slice(0, 30);
  persist();
}

function prune(dir) {
  const crawls = fs
    .readdirSync(dir)
    .filter(f => f.endsWith('.cscrawl'))
    .sort()
    .reverse();
  for (const f of crawls.slice(KEEP_CRAWLS)) {
    fs.rmSync(path.join(dir, f), { force: true });
    const base = f.replace(/\.cscrawl$/, '');
    for (const r of fs.readdirSync(dir)) if (r.startsWith(base + '-') && r.endsWith('.html')) fs.rmSync(path.join(dir, r), { force: true });
  }
}

async function alert(s, entry, cmp, verdict) {
  const failed = !entry.ok || entry.failed.length > 0 || (entry.ruleErrors || []).length > 0;
  if (s.notifyWhen === 'never' || (s.notifyWhen !== 'always' && !failed)) return;
  const host = (() => {
    try {
      return new URL(s.url).host;
    } catch {
      return s.url;
    }
  })();
  const title = !entry.ok
    ? `${s.name}: scheduled crawl failed`
    : entry.failed.length
      ? `${s.name}: ${entry.failed.length} check${entry.failed.length === 1 ? '' : 's'} failed`
      : `${s.name}: all checks passed`;
  const text = entry.ok
    ? compareSummaryText(cmp, verdict, host) +
      `\n${entry.urls} URLs · health ${entry.health}` +
      (entry.ruleErrors.length ? `\nRule problems: ${entry.ruleErrors.join('; ')}` : '')
    : entry.error;
  const ch = s.channels || {};
  const errors = [];
  if (ch.desktop !== false && Notification.isSupported()) {
    const n = new Notification({ title, body: text.split('\n').slice(0, 3).join('\n') });
    n.on('click', () => {
      if (entry.report) shell.openPath(entry.report);
      else if (ctx.win && !ctx.win.isDestroyed()) ctx.win.show();
    });
    n.show();
  }
  if (ch.email && integrations.get('smtp').host) {
    const html = cmp
      ? compareReportHtml(cmp, verdict, { title, maxRows: 50 })
      : `<p>${text.replace(/[<&]/g, c => (c === '<' ? '&lt;' : '&amp;'))}</p>`;
    await seo.sendEmail({ subject: `CrawlScope: ${title}`, text, html }).catch(e => errors.push('Email: ' + e.message));
  }
  if (ch.webhook && integrations.get('slack').key) {
    await seo.notify(`*${title}*\n${text}`).catch(e => errors.push('Webhook: ' + e.message));
  }
  if (errors.length) entry.alertErrors = errors;
}

function register() {
  const safe = fn => async (e, a) => {
    try {
      return { ok: true, list: await fn(a || {}) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  };
  ipcMain.handle(
    'schedules:list',
    safe(() => publicList()),
  );
  ipcMain.handle(
    'schedules:save',
    safe(a => save(a)),
  );
  ipcMain.handle(
    'schedules:delete',
    safe(a => remove(a.id)),
  );
  ipcMain.handle(
    'schedules:run',
    safe(a => runNow(a.id)),
  );
  ipcMain.handle(
    'schedules:cancel',
    safe(a => cancel(a.id)),
  );
  ipcMain.handle('schedules:open', (e, { path: p } = {}) => {
    // only files and folders this module wrote
    const root = path.join(app.getPath('documents'), 'CrawlScope', 'scheduled');
    if (p && path.resolve(p).startsWith(root)) shell.openPath(path.resolve(p));
    return true;
  });
  ipcMain.handle('schedules:login', (e, { value } = {}) => loginItem(value));
}

function start() {
  load();
  // the first check waits a little, so starting the app stays quick
  setTimeout(tick, 20000);
  timer = setInterval(tick, 60000);
}
function stop() {
  clearInterval(timer);
  if (running) running.crawler.stop();
}

/** "Open at login": only ever changed by the user, from the Scheduled crawls window. */
function loginItem(value) {
  if (typeof value === 'boolean' && (process.platform === 'darwin' || process.platform === 'win32'))
    app.setLoginItemSettings({ openAtLogin: value, openAsHidden: true });
  const s = app.getLoginItemSettings();
  return { supported: process.platform === 'darwin' || process.platform === 'win32', openAtLogin: !!s.openAtLogin };
}

module.exports = { register, start, stop, save, remove, runNow, cancel, publicList, loginItem, nextRun, runOne };
