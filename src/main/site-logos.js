'use strict';
/**
 * Site logos for the project picker. Fetched from the project's website (see core/site-logo.js) and
 * kept in the settings folder for a week, so the picker shows them at once and works offline.
 */
const fs = require('fs');
const path = require('path');
const { app, ipcMain } = require('electron');
const { findLogo } = require('../core/site-logo');

const WEEK = 7 * 864e5;
// raised when the way logos are chosen changes, so cached ones are looked up again
const VERSION = 2;
const DAY = 864e5;
const HOUR = 36e5;
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 CrawlScope';
const dir = () => path.join(app.getPath('userData'), 'logos');
const hostOf = w => {
  try {
    return new URL(/^https?:\/\//i.test(w) ? w : 'https://' + w).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
};
const fileOf = host => path.join(dir(), host.replace(/[^a-z0-9.-]/g, '_') + '.json');
const pending = new Map();

async function get(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: '*/*' }, redirect: 'follow', signal: AbortSignal.timeout(8000) });
  const len = Number(r.headers.get('content-length') || 0);
  if (len > 3 * 1024 * 1024) return { status: r.status, contentType: r.headers.get('content-type'), body: Buffer.alloc(0), url: r.url };
  return { status: r.status, contentType: r.headers.get('content-type'), body: Buffer.from(await r.arrayBuffer()), url: r.url };
}

/** The logo of a website as a data: URL, or null. `fresh` ignores the cached copy. */
async function logoFor(website, fresh = false) {
  const host = hostOf(website);
  if (!host) return null;
  const f = fileOf(host);
  if (!fresh) {
    try {
      const c = JSON.parse(fs.readFileSync(f, 'utf8'));
      // a fallback picked without reading the homepage (it was down or slow) is tried again soon
      const keep = !c.dataUrl ? DAY : c.homeOk === false ? HOUR : WEEK;
      if (c.v === VERSION && Date.now() - c.at < keep) return c.dataUrl || null;
    } catch {}
  }
  if (pending.has(host)) return pending.get(host);
  const p = findLogo(website, get)
    .catch(() => null)
    .then(r => {
      try {
        fs.mkdirSync(dir(), { recursive: true });
        fs.writeFileSync(
          f,
          JSON.stringify({
            v: VERSION,
            at: Date.now(),
            dataUrl: r ? r.dataUrl : null,
            source: r ? r.source : null,
            homeOk: r ? r.homeOk : false,
          }),
        );
      } catch {}
      pending.delete(host);
      return r ? r.dataUrl : null;
    });
  pending.set(host, p);
  return p;
}

function register() {
  ipcMain.handle('projects:logo', async (e, a) => {
    try {
      return { ok: true, logo: await logoFor(a && a.website, !!(a && a.fresh)) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
}

module.exports = { register, logoFor };
