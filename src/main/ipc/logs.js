'use strict';
/** IPC: importing server access logs, verifying bots, and the Logs tab's data. */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const readline = require('readline');
const { ipcMain, dialog } = require('electron');
const { ctx, send } = require('../state');
const session = require('../crawl-session');
const logs = require('../../core/logs');
const { verifyIps } = require('../logs-verify');

const MAX_VERIFY = 3000;
let busy = false;

async function readFile(file, agg, onLines) {
  let stream = fs.createReadStream(file);
  const head = Buffer.alloc(2);
  const fd = fs.openSync(file, 'r');
  fs.readSync(fd, head, 0, 2, 0);
  fs.closeSync(fd);
  if (head[0] === 0x1f && head[1] === 0x8b) stream = stream.pipe(zlib.createGunzip());
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  let n = 0;
  for await (const line of rl) {
    if (line) agg.add(line);
    if (++n % 50000 === 0) onLines(n);
  }
  return agg.done();
}

async function verify(data) {
  const entries = [];
  for (const key of Object.keys(data.ips)) {
    const sp = key.indexOf(' ');
    const id = key.slice(0, sp);
    const bot = logs.BOT_BY_ID[id];
    if (!bot || !bot.verify || (data.verify && data.verify[key])) continue;
    entries.push({ key, ip: key.slice(sp + 1), verify: bot.verify, hits: data.ips[key] });
  }
  // most active IPs first: they matter most
  entries.sort((a, b) => b.hits - a.hits);
  const todo = entries.slice(0, MAX_VERIFY);
  send('logs:progress', { stage: 'verify', done: 0, total: todo.length });
  const { results, notes } = await verifyIps(todo, {
    onProgress: (done, total) => send('logs:progress', { stage: 'verify', done, total }),
  });
  data.verify = { ...(data.verify || {}), ...results };
  data.verifiedAt = Date.now();
  data.verifyNotes = notes;
  return { checked: todo.length, skipped: entries.length - todo.length, notes };
}

async function importLogs(a = {}) {
  if (busy) return { ok: false, error: 'A log import is already running.' };
  let files = a.paths;
  if (!files) {
    const r = await dialog.showOpenDialog(ctx.win, {
      title: 'Import server access logs',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: 'Access logs',
          extensions: ['log', 'gz', 'txt', 'json', 'jsonl', 'ndjson', 'csv', 'tsv', '1', '2', '3', '4', '5', '6', '7', '8', '9'],
        },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    if (r.canceled) return { ok: true, canceled: true };
    files = r.filePaths;
  }
  busy = true;
  try {
    const data = a.replace || !ctx.sdata.logs ? logs.emptyLogData() : ctx.sdata.logs;
    const added = [];
    let total = 0;
    for (const f of files) {
      const name = path.basename(f);
      const agg = logs.aggregator(data, name);
      send('logs:progress', { stage: 'read', file: name, lines: 0 });
      const file = await readFile(f, agg, n => send('logs:progress', { stage: 'read', file: name, lines: n }));
      total += file.lines;
      added.push(file);
    }
    let ver = null;
    if (a.verify !== false) ver = await verify(data);
    ctx.sdata.logs = data;
    if (!ctx.crawler) ctx.dataSite = '';
    if (ctx.crawler && ctx.crawler.state !== 'running') session.runFinalize();
    send('logs:progress', { stage: 'done' });
    return { ok: true, files: added, lines: total, botHits: data.botHits, verify: ver };
  } catch (e) {
    send('logs:progress', { stage: 'done' });
    return { ok: false, error: e.message };
  } finally {
    busy = false;
  }
}

function register() {
  ipcMain.handle('logs:import', (e, a) => importLogs(a || {}));
  ipcMain.handle('logs:clear', () => {
    ctx.sdata.logs = null;
    if (ctx.crawler && ctx.crawler.state !== 'running') session.runFinalize();
    return true;
  });
  ipcMain.handle('logs:reverify', async () => {
    const data = ctx.sdata.logs;
    if (!data) return { ok: false, error: 'Import logs first.' };
    data.verify = {};
    const v = await verify(data);
    if (ctx.crawler && ctx.crawler.state !== 'running') session.runFinalize();
    send('logs:progress', { stage: 'done' });
    return { ok: true, verify: v };
  });
}

module.exports = { register, importLogs };
