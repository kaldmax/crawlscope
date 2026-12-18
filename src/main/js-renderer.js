'use strict';
/** Headless JavaScript rendering using a pool of hidden Chromium windows. */
const { BrowserWindow, session } = require('electron');

function createRenderer(size = 2) {
  const ses = session.fromPartition('crawlscope-render');
  // The crawl that is rendering supplies its custom headers and basic auth (for its own site only).
  let headersFor = null;
  ses.webRequest.onBeforeRequest((details, cb) => cb({ cancel: ['image', 'media', 'font'].includes(details.resourceType) }));
  ses.webRequest.onBeforeSendHeaders((details, cb) => {
    let extra = null;
    try {
      extra = headersFor ? headersFor(details.url) : null;
    } catch {}
    cb({ requestHeaders: extra ? { ...details.requestHeaders, ...extra } : details.requestHeaders });
  });
  ses.setPermissionRequestHandler((wc, perm, cb) => cb(false));
  const idle = [];
  const waiters = [];
  let created = 0;

  function make() {
    created++;
    const w = new BrowserWindow({
      show: false,
      width: 1366,
      height: 900,
      webPreferences: {
        session: ses,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        images: false,
      },
    });
    w.webContents.setAudioMuted(true);
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    return w;
  }
  function acquire() {
    if (idle.length) return Promise.resolve(idle.pop());
    if (created < size) return Promise.resolve(make());
    return new Promise(r => waiters.push(r));
  }
  function release(w) {
    if (w.isDestroyed()) {
      created--;
      return;
    }
    const next = waiters.shift();
    if (next) next(w);
    else idle.push(w);
  }

  /**
   * Returns the rendered DOM plus two URLs: `loadedUrl` is where the first navigation landed
   * (after any server redirects) and `finalUrl` is where the page was once its scripts had run.
   * When they differ, JavaScript redirected the page.
   */
  return async function render(url, opts = {}) {
    const { userAgent, waitMs = 1500, timeoutMs = 20000 } = opts;
    const w = await acquire();
    const wc = w.webContents;
    let loadedUrl = '';
    const onNavigate = (e, navUrl) => {
      if (!loadedUrl) loadedUrl = navUrl;
    };
    wc.on('did-navigate', onNavigate);
    try {
      headersFor = opts.headersFor || null;
      if (userAgent) wc.setUserAgent(userAgent);
      await Promise.race([
        wc.loadURL(url).catch(e => {
          if (!/ERR_ABORTED/.test(e.message)) throw e;
        }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('Render timeout')), timeoutMs)),
      ]);
      await new Promise(r => setTimeout(r, waitMs));
      const html = await wc.executeJavaScript('"<!DOCTYPE html>" + document.documentElement.outerHTML');
      return { html, finalUrl: wc.getURL(), loadedUrl };
    } finally {
      wc.removeListener('did-navigate', onNavigate);
      try {
        wc.stop();
      } catch {}
      release(w);
    }
  };
}

module.exports = { createRenderer };
