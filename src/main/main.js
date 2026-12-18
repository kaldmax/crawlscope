'use strict';
/** Electron entry point: creates the window and registers the IPC modules. */
const os = require('os');
const path = require('path');
const { app, BrowserWindow, shell, session } = require('electron');
const { ctx, send, args } = require('./state');

// Automated test runs get their own settings folder so they never touch the user's config, sign-ins or database settings.
if (args.smoke) app.setPath('userData', path.join(os.tmpdir(), 'crawlscope-smoke-profile'));

const { buildMenu } = require('./menu');
const recovery = require('./recovery');
const updater = require('./updater');
const exportsIpc = require('./ipc/exports');
const ipcModules = [
  require('./ipc/crawl'),
  exportsIpc,
  require('./ipc/search-data'),
  require('./ipc/history'),
  require('./ipc/ai'),
  recovery,
];

function createWindow() {
  const macChrome = process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 14, y: 17 } } : {};
  const win = (ctx.win = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1100,
    minHeight: 680,
    title: 'CrawlScope – SEO & AI Search Crawler',
    backgroundColor: '#0b1220',
    show: false,
    ...macChrome,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  }));
  win.loadFile(path.join(__dirname, '../renderer/index.html'));
  win.once('ready-to-show', () => {
    if (args.smoke) win.showInactive();
    else if (!args.hidden) win.show();
  });
  // The window only ever shows the app itself: links open in the browser, navigation is blocked.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', e => e.preventDefault());
  if (args.smoke) require('./smoke').attach(win);
  if (args.open) {
    win.webContents.once('did-finish-load', () => {
      try {
        exportsIpc.loadCrawlFile(args.open);
      } catch (e) {
        send('crawl:error', { message: e.message });
      }
    });
  }
}

app.setName('CrawlScope');
app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(perm === 'clipboard-sanitized-write'));
  session.defaultSession.setPermissionCheckHandler((wc, perm) => perm === 'clipboard-sanitized-write');
  for (const m of ipcModules) m.register();
  buildMenu();
  createWindow();
  updater.init();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' || args.smoke) app.quit();
});
