'use strict';
/**
 * Forced and optional updates from the CrawlScope update server (server-config `updateUrl`,
 * http://seo.nathre.com/ by default). The server hosts latest.json (see core/update-manifest)
 * next to the installers.
 *
 * - Older than `minVersion`: the window is blocked until the user updates.
 * - Older than `version`: a notice offers the update.
 * - Server unreachable: nothing is blocked, the app checks again later.
 *
 * The download is checked against the manifest's SHA-256, and the manifest against the release
 * public key when the build has one (server.json `updateKey`), so a changed file is never installed.
 * macOS: the new app replaces this one and reopens. Windows: the installer runs. Linux: the new
 * AppImage is shown in its folder.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { once } = require('events');
const { spawn, execFileSync } = require('child_process');
const { app, ipcMain, shell } = require('electron');
const M = require('../core/update-manifest');
const { serverConfig } = require('./server-config');
const { send, args } = require('./state');

const EVERY = 4 * 3600 * 1000;
let status = { state: 'unknown' };
let manifestUrl = '';
let busy = null;
let timer = null;

function manifestLocation(base) {
  if (!base) return '';
  if (/\.json([?#].*)?$/i.test(base)) return base;
  return new URL('latest.json', base.endsWith('/') ? base : base + '/').href;
}

async function check(o = {}) {
  const cfg = serverConfig();
  manifestUrl = manifestLocation(o.url || cfg.updateUrl);
  const current = o.current || app.getVersion();
  if (!manifestUrl) return (status = { state: 'off', current });
  try {
    const res = await fetch(manifestUrl + (manifestUrl.includes('?') ? '&' : '?') + 't=' + Date.now(), {
      signal: AbortSignal.timeout(10000),
      headers: { 'cache-control': 'no-cache', 'user-agent': `CrawlScope/${current}` },
    });
    if (!res.ok) throw new Error(`the update server answered ${res.status}`);
    const d = M.decide(await res.json(), current, { publicKey: o.key !== undefined ? o.key : cfg.updateKey });
    if (d.file) d.file.url = new URL(d.file.url, manifestUrl).href;
    d.insecure = manifestUrl.startsWith('http:');
    d.site = new URL('./', manifestUrl).href;
    if (d.state === 'invalid') console.error('Update check:', d.reason);
    status = d;
  } catch (e) {
    status = { state: 'offline', current, error: e.message };
  }
  send('update:status', status);
  return status;
}

/** Download the installer, verifying its size and SHA-256 on the way. */
async function download(f) {
  if (!f || !f.url) throw new Error('There is no download for this computer yet. Download CrawlScope from the website instead.');
  if (!/^[a-f0-9]{64}$/i.test(f.sha256 || ''))
    throw new Error('The update has no checksum, so it cannot be checked. Nothing was installed.');
  const dir = path.join(app.getPath('temp'), 'crawlscope-update');
  fs.mkdirSync(dir, { recursive: true });
  const name = (decodeURIComponent(new URL(f.url).pathname.split('/').pop()) || 'CrawlScope-update').replace(/[^\w.\- ]+/g, '_');
  const dest = path.join(dir, name);
  const res = await fetch(f.url, { signal: AbortSignal.timeout(60 * 60 * 1000) });
  if (!res.ok || !res.body) throw new Error(`The download failed (${res.status}).`);
  const total = Number(res.headers.get('content-length')) || f.size || 0;
  const hash = crypto.createHash('sha256');
  const out = fs.createWriteStream(dest + '.part');
  let got = 0;
  let last = 0;
  try {
    for await (const chunk of res.body) {
      hash.update(chunk);
      got += chunk.length;
      if (!out.write(chunk)) await once(out, 'drain');
      if (Date.now() - last > 200) {
        last = Date.now();
        send('update:progress', { got, total });
      }
    }
  } finally {
    await new Promise(r => out.end(r));
  }
  send('update:progress', { got, total: total || got });
  const sum = hash.digest('hex');
  if (sum !== f.sha256.toLowerCase() || (f.size && got !== f.size)) {
    fs.rmSync(dest + '.part', { force: true });
    throw new Error('The download is damaged or was changed on the way (its checksum does not match). Nothing was installed.');
  }
  fs.renameSync(dest + '.part', dest);
  return dest;
}

/** macOS: copy the app out of the disk image over this one once CrawlScope has quit, then reopen it. */
function installMac(dmg) {
  const bundle = path.resolve(process.execPath, '../../..');
  if (!bundle.endsWith('.app')) return false;
  try {
    fs.accessSync(path.dirname(bundle), fs.constants.W_OK);
  } catch {
    return false;
  }
  const mnt = fs.mkdtempSync(path.join(os.tmpdir(), 'crawlscope-mnt-'));
  execFileSync('hdiutil', ['attach', dmg, '-nobrowse', '-noautoopen', '-quiet', '-mountpoint', mnt]);
  const src = fs.readdirSync(mnt).find(n => n.endsWith('.app'));
  if (!src) {
    execFileSync('hdiutil', ['detach', mnt, '-quiet']);
    return false;
  }
  const q = s => `'${String(s).replace(/'/g, `'\\''`)}'`;
  const script = [
    `while kill -0 ${process.pid} 2>/dev/null; do sleep 0.3; done`,
    `rm -rf ${q(bundle + '.new')} ${q(bundle + '.old')}`,
    `if ditto ${q(path.join(mnt, src))} ${q(bundle + '.new')} && mv ${q(bundle)} ${q(bundle + '.old')} && mv ${q(bundle + '.new')} ${q(bundle)}; then rm -rf ${q(bundle + '.old')}; else rm -rf ${q(bundle + '.new')}; fi`,
    `hdiutil detach ${q(mnt)} -quiet`,
    `xattr -dr com.apple.quarantine ${q(bundle)} 2>/dev/null`,
    `open ${q(bundle)}`,
  ].join('\n');
  spawn('/bin/sh', ['-c', script], { detached: true, stdio: 'ignore' }).unref();
  return true;
}

async function install(o = {}) {
  if (busy) return busy;
  busy = (async () => {
    try {
      const file = await download(status.file);
      if (o.dryRun) return { ok: true, file, verified: true };
      if (!app.isPackaged) {
        shell.showItemInFolder(file);
        return { ok: true, file, how: 'shown' };
      }
      let how = 'shown';
      if (process.platform === 'darwin') {
        if (installMac(file)) how = 'replace';
        else {
          await shell.openPath(file);
          how = 'dmg';
        }
      } else if (process.platform === 'win32') {
        spawn(file, [], { detached: true, stdio: 'ignore' }).unref();
        how = 'installer';
      } else {
        fs.chmodSync(file, 0o755);
        shell.showItemInFolder(file);
      }
      // the new version takes over: close this one
      setTimeout(() => app.quit(), how === 'replace' || how === 'installer' ? 800 : 2500);
      return { ok: true, file, how };
    } catch (e) {
      return { ok: false, error: e.message };
    } finally {
      busy = null;
    }
  })();
  return busy;
}

function register() {
  ipcMain.handle('update:status', () => status);
  ipcMain.handle('update:check', () => check());
  ipcMain.handle('update:install', () => install());
  ipcMain.handle('update:site', () => {
    if (/^https?:\/\//.test(status.site || '')) shell.openExternal(status.site);
    return { ok: true };
  });
}

function init() {
  register();
  if (args.smoke) return; // smoke runs check their own test server
  setTimeout(() => check(), 1500);
  timer = setInterval(() => check(), EVERY);
  timer.unref && timer.unref();
}

module.exports = { init, check, install, download, manifestLocation, status: () => status };
