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
const dataFile = () => path.join(app.getPath('userData'), 'recovery.cscrawl');
const metaFile = () => path.join(app.getPath('userData'), 'recovery.json');
const tmpFile = () => dataFile() + '.tmp';

let timer = null;
let writing = false;
// Bumped by discard(), so a write that is still in flight does not bring the checkpoint back.
let generation = 0;

const inProgress = c => !!c && (c.state === 'running' || c.state === 'paused');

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
  try {
    // Serialize in one synchronous step so the snapshot is consistent; compress and write without blocking.
    const json = JSON.stringify(c.serialize());
    const meta = JSON.stringify(metaOf(c));
    const packed = await gzip(json);
    await fsp.writeFile(tmpFile(), packed, { mode: 0o600 });
    if (gen !== generation) {
      await fsp.rm(tmpFile(), { force: true });
      return false;
    }
    await fsp.rename(tmpFile(), dataFile());
    await fsp.writeFile(metaFile(), meta, { mode: 0o600 });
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

/** The checkpoint left by the last session, or null. Test runs ignore it unless they ask for it. */
function info() {
  if (args.smoke && !args.recover) return null;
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
    write();
  });
  events.on('crawl-changed', () => {
    write();
  });
  app.on('before-quit', onQuit);
}

module.exports = { register, start, stop, discard, write, info };
