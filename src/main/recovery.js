'use strict';
/**
 * Crash recovery. While a crawl runs, a checkpoint of it is written to the user-data folder
 * every minute (and once more when it finishes). If CrawlScope crashes, is force-quit, or is
 * closed mid-crawl, the next launch offers to restore it and carry on from where it stopped.
 * A clean quit with nothing in progress removes the checkpoint.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { promisify } = require('util');
const { app, ipcMain } = require('electron');
const { ctx, events, args } = require('./state');
const session = require('./crawl-session');

const fsp = fs.promises;
const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

const INTERVAL_MS = Number(args.checkpointMs) || 60000;
// One checkpoint per project (recovery-p<id>.*), so a project never sees another project's crawl.
const base = id => path.join(app.getPath('userData'), id ? `recovery-p${id}` : 'recovery');
const dataFile = () => base((projectNow() || {}).id) + '.cscrawl';
const metaFile = () => base((projectNow() || {}).id) + '.json';
const tmpFile = () => dataFile() + '.tmp';

let timer = null;
let writing = false;
// Bumped by discard(), so a write that is still in flight does not bring the checkpoint back.
let generation = 0;

const inProgress = c => !!c && (c.state === 'running' || c.state === 'paused');
// The open project, if any. Each checkpoint belongs to the project its crawl was made in.
const accounts = () => require('./accounts');
const projectNow = () => {
  try {
    return accounts().current().project;
  } catch {
    return null;
  }
};
const hostOf = u => {
  try {
    return new URL(/^https?:/i.test(u) ? u : 'https://' + u).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};

/** The small summary shown in the "restore?" prompt, kept beside the checkpoint so it can be read without unpacking it. */
function metaOf(c) {
  const s = c.stats();
  return {
    host: c.site.host || '',
    startUrl: c.site.startUrl || '',
    state: c.state,
    crawled: s.crawled,
    queued: s.queued,
    total: s.total,
    savedAt: Date.now(),
  };
}

function removeFiles() {
  for (const f of [dataFile(), metaFile(), tmpFile()]) {
    try {
      fs.rmSync(f, { force: true });
    } catch {}
  }
}

/** Writes a checkpoint of the current crawl. Resolves true when one was written. */
async function write() {
  const c = ctx.crawler;
  if (!c || writing || !c.records.length) return false;
  writing = true;
  const gen = generation;
  // the paths of the project the crawl belongs to, fixed for the whole write
  const [data, metaPath, tmp] = [dataFile(), metaFile(), tmpFile()];
  try {
    // Serialize in one synchronous step so the snapshot is consistent; compress and write without blocking.
    const json = JSON.stringify(c.serialize());
    const meta = JSON.stringify(metaOf(c));
    const packed = await gzip(json);
    await fsp.writeFile(tmp, packed, { mode: 0o600 });
    if (gen !== generation) {
      await fsp.rm(tmp, { force: true });
      return false;
    }
    await fsp.rename(tmp, data);
    await fsp.writeFile(metaPath, meta, { mode: 0o600 });
    if (gen !== generation) {
      removeFiles();
      return false;
    }
    return true;
  } catch (e) {
    console.error('Crawl checkpoint failed:', e.message);
    return false;
  } finally {
    writing = false;
  }
}

function writeSync(c) {
  try {
    fs.writeFileSync(dataFile(), zlib.gzipSync(JSON.stringify(c.serialize())), { mode: 0o600 });
    fs.writeFileSync(metaFile(), JSON.stringify(metaOf(c)), { mode: 0o600 });
  } catch (e) {
    console.error('Crawl checkpoint failed:', e.message);
  }
}

function start() {
  stop();
  timer = setInterval(write, INTERVAL_MS);
}

function stop() {
  clearInterval(timer);
  timer = null;
}

function discard() {
  stop();
  generation++;
  removeFiles();
}

/**
 * Checkpoints written before they were kept per project: hand one to the project for the same site,
 * the first time that project is opened.
 */
function adoptOld() {
  const p = projectNow();
  if (!p) return;
  const oldData = base(null) + '.cscrawl';
  const oldMeta = base(null) + '.json';
  try {
    if (!fs.existsSync(oldData) || fs.existsSync(dataFile())) return;
    const meta = JSON.parse(fs.readFileSync(oldMeta, 'utf8'));
    const h = hostOf(meta.host || meta.startUrl || '');
    if (!h || h !== hostOf(p.website || '')) return;
    fs.renameSync(oldData, dataFile());
    fs.renameSync(oldMeta, metaFile());
  } catch {}
}

/** The open project's checkpoint left by the last session, or null. Test runs ignore it unless they ask for it. */
function info() {
  if (args.smoke && !args.recover) return null;
  adoptOld();
  try {
    if (!fs.existsSync(dataFile())) return null;
    return JSON.parse(fs.readFileSync(metaFile(), 'utf8'));
  } catch {
    return null;
  }
}

async function load() {
  return JSON.parse((await gunzip(await fsp.readFile(dataFile()))).toString('utf8'));
}

/** Opens the checkpoint. An unfinished crawl comes back paused; resuming it carries on crawling. */
async function restore() {
  const meta = info();
  if (!meta) return { ok: false, error: 'There is no unsaved crawl for this project.' };
  let data;
  try {
    data = await load();
  } catch (e) {
    discard(); // unreadable: do not offer it again
    return { ok: false, error: 'The saved crawl could not be read: ' + e.message };
  }
  try {
    const c = session.openCrawlData(data, { resumable: true });
    return { ok: true, state: c.state, config: data.config, crawled: c.stats().crawled, queued: c.stats().queued };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/** On quit: keep a crawl that is still in progress, drop the checkpoint otherwise. */
function onQuit() {
  stop();
  if (inProgress(ctx.crawler)) writeSync(ctx.crawler);
  else discard();
}

function register() {
  ipcMain.handle('recovery:info', () => info());
  ipcMain.handle('recovery:restore', () => restore());
  ipcMain.handle('recovery:discard', () => {
    discard();
    return true;
  });
  events.on('crawl-done', () => {
    stop();
    if (projectNow()) discard();
    else write();
  });
  events.on('crawl-changed', c => {
    if (projectNow() && !inProgress(c)) return;
    write();
  });
  app.on('before-quit', onQuit);
}

module.exports = { register, start, stop, discard, write, info };
