'use strict';
/** IPC: the PostgreSQL crawl history (connection, saving crawls, comparing them). */
const { ipcMain } = require('electron');
const history = require('../history');
const { ctx } = require('../state');
const { safe } = require('./search-data');

const currentSite = () => (ctx.crawler ? (ctx.crawler.site.host || '').replace(/^www\./, '').toLowerCase() : '');

function register() {
  ipcMain.handle('db:status', () => history.status());
  ipcMain.handle('db:autosave', (e, v) => history.setAutoSave(v));
  ipcMain.handle(
    'db:save',
    safe(async a => {
      const c = ctx.crawler;
      if (!c || !ctx.result) throw new Error('Finish a crawl first.');
      if (c.site.historyId) throw new Error(`This crawl is already saved in the history (#${c.site.historyId}).`);
      const r = await history.saveCrawl(c, ctx.result, a && a.label);
      c.site.historyId = r.id;
      return r;
    }),
  );
  ipcMain.handle(
    'db:sites',
    safe(async () => ({ sites: await history.sites(), current: currentSite() })),
  );
  ipcMain.handle(
    'db:crawls',
    safe(async site => ({
      crawls: await history.crawls(site),
      steps: await history.steps(site),
      openId: ctx.crawler ? ctx.crawler.site.historyId || null : null,
    })),
  );
  // opens a saved crawl session in the window, as if it had just been crawled
  ipcMain.handle(
    'db:open',
    safe(async a => {
      const c = ctx.crawler;
      if (c && (c.state === 'running' || c.state === 'paused')) throw new Error('Stop the crawl that is running first.');
      const id = Number(a && a.id);
      const data = await history.loadCrawlData(id);
      // keep the crawl that is open now as the project's last crawl before replacing it
      const session = require('../crawl-session');
      const opened = session.openCrawlData(data);
      opened.site.historyId = id;
      require('../recovery').discard();
      return { id, config: data.config, crawled: opened.stats().crawled };
    }),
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
