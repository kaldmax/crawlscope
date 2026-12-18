'use strict';
/** IPC: the PostgreSQL crawl history (connection, saving crawls, comparing them). */
const { ipcMain } = require('electron');
const history = require('../history');
const { ctx } = require('../state');
const { safe } = require('./search-data');

const currentSite = () => (ctx.crawler ? (ctx.crawler.site.host || '').replace(/^www\./, '').toLowerCase() : '');

function register() {
  ipcMain.handle('db:status', () => history.status());
  ipcMain.handle(
    'db:test',
    safe(async s => ({ info: await history.test(s) })),
  );
  ipcMain.handle(
    'db:connect',
    safe(async s => ({ info: await history.connect(s), status: history.status() })),
  );
  ipcMain.handle('db:disconnect', () => history.disconnect());
  ipcMain.handle('db:autosave', (e, v) => history.setAutoSave(v));
  ipcMain.handle(
    'db:save',
    safe(async a => {
      const c = ctx.crawler;
      if (!c || !ctx.result) throw new Error('Finish a crawl first.');
      if (c.savedId) throw new Error(`This crawl is already saved in the history (#${c.savedId}).`);
      const r = await history.saveCrawl(c, ctx.result, a && a.label);
      c.savedId = r.id;
      return r;
    }),
  );
  ipcMain.handle(
    'db:sites',
    safe(async () => ({ sites: await history.sites(), current: currentSite() })),
  );
  ipcMain.handle(
    'db:crawls',
    safe(async site => ({ crawls: await history.crawls(site) })),
  );
  ipcMain.handle(
    'db:compare',
    safe(async a => ({ diff: await history.compare(a.site, a.a, a.b) })),
  );
  ipcMain.handle(
    'db:remove',
    safe(async id => ({ ok2: await history.removeCrawl(id) })),
  );
}

module.exports = { register };
