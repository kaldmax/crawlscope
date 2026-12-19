'use strict';
/**
 * Crawling behind a login form: the user signs in to the site in a CrawlScope window, and the
 * crawl sends that session's cookies. The cookies live in memory only, in a session that is not
 * written to disk; they are never put in the settings, saved crawls or reports, and are gone when
 * CrawlScope quits or the user signs out here.
 */
const { BrowserWindow, ipcMain, session } = require('electron');
const { ctx } = require('./state');

const PARTITION = 'crawlscope-login'; // no "persist:" prefix: kept in memory only
let win = null;
let winHost = '';
let captured = false; // set when "I've signed in" already read the cookies
let login = null; // { host, cookies, at }

const domainOk = (host, d) => {
  const dom = String(d || '').replace(/^\./, '');
  return host === dom || host.endsWith('.' + dom);
};

/** Cookie header for a URL, as a browser would send it. */
function cookiesFor(url) {
  if (!login) return null;
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const now = Date.now() / 1000;
  const list = login.cookies.filter(
    c =>
      domainOk(u.hostname, c.domain) &&
      (c.hostOnly ? u.hostname === String(c.domain).replace(/^\./, '') : true) &&
      u.pathname.startsWith(c.path || '/') &&
      (!c.secure || u.protocol === 'https:') &&
      (!c.expirationDate || c.expirationDate > now),
  );
  return list.length ? list.map(c => `${c.name}=${c.value}`).join('; ') : null;
}

function status() {
  if (!login) return { signedIn: false, open: !!win };
  return {
    signedIn: true,
    open: !!win,
    host: login.host,
    count: login.cookies.length,
    names: login.cookies.map(c => c.name).slice(0, 12),
    at: login.at,
  };
}

async function capture(host) {
  const all = await session.fromPartition(PARTITION).cookies.get({});
  const root = host.split('.').slice(-2).join('.');
  const cookies = all.filter(c => domainOk(host, c.domain) || domainOk(String(c.domain).replace(/^\./, ''), root));
  login = cookies.length ? { host, cookies, at: Date.now() } : null;
  return status();
}

function register() {
  ipcMain.handle('login:open', async (e, { url } = {}) => {
    let u;
    try {
      u = new URL(String(url || '').trim());
      if (!/^https?:$/.test(u.protocol)) throw new Error();
    } catch {
      return { ok: false, error: 'Enter the full address of the login page, such as https://www.example.com/login' };
    }
    if (win) {
      win.focus();
      return { ok: true, ...status() };
    }
    win = new BrowserWindow({
      width: 1000,
      height: 760,
      parent: ctx.win || undefined,
      title: 'Sign in – CrawlScope',
      autoHideMenuBar: true,
      webPreferences: { partition: PARTITION, contextIsolation: true, sandbox: true, nodeIntegration: false },
    });
    const host = (winHost = u.hostname);
    captured = false;
    // pop-ups (e.g. "Sign in with Google") open in the same signed-in session
    win.webContents.setWindowOpenHandler(() => ({
      action: 'allow',
      overrideBrowserWindowOptions: { webPreferences: { partition: PARTITION, sandbox: true } },
    }));
    win.on('closed', async () => {
      win = null;
      if (!captured) await capture(host).catch(() => {});
      if (ctx.win && !ctx.win.isDestroyed()) ctx.win.webContents.send('login:update', status());
    });
    win.loadURL(u.href).catch(() => {});
    return { ok: true, ...status() };
  });
  // "I've signed in": read the cookies and close the window
  ipcMain.handle('login:done', async () => {
    if (!win) return status();
    await capture(winHost).catch(() => {});
    captured = true;
    win.close();
    return { ...status(), open: false };
  });
  ipcMain.handle('login:status', () => status());
  ipcMain.handle('login:clear', async () => {
    login = null;
    if (win) win.close();
    await session.fromPartition(PARTITION).clearStorageData();
    return status();
  });
}

module.exports = { register, cookiesFor, status, _set: v => (login = v) };
