'use strict';
/** IPC: Google Search Console / Analytics, imported SEO data files, and keyword tracking. */
const fs = require('fs');
const path = require('path');
const { ipcMain, dialog } = require('electron');
const searchData = require('../../core/searchdata');
const { errorMessage } = require('../../core/utils');
const google = require('../google');
const { ctx } = require('../state');
const session = require('../crawl-session');

const MAX_IMPORT_BYTES = 200e6;
const MAX_INSPECT_URLS = 100;
const IMPORT_FILTERS = [{ name: 'SEO data (CSV, ZIP, XML, TXT)', extensions: ['csv', 'tsv', 'zip', 'xml', 'gz', 'txt'] }];

/** Wraps a handler so it answers { ok: true, ... } or { ok: false, error } instead of throwing. */
const safe = fn => async (e, a) => {
  try {
    return { ok: true, ...(await fn(a)) };
  } catch (err) {
    return { ok: false, error: errorMessage(err) };
  }
};

const host = () => (ctx.crawler ? ctx.crawler.site.host || '' : '');

function dataState() {
  const { gsc, ga, imports } = ctx.sdata;
  const c = ctx.crawler;
  return {
    google: google.status(),
    gsc: gsc
      ? { property: gsc.property, range: gsc.range, fetchedAt: gsc.fetchedAt, pages: gsc.pages.length, queries: gsc.queries.length }
      : null,
    ga: ga ? { property: ga.property, name: ga.name, fetchedAt: ga.fetchedAt, pages: ga.pages.length } : null,
    imports: imports.map((i, n) => ({ n, name: i.name, kind: i.kind, count: i.count, at: i.at })),
    summary: (c && c.site.searchSummary) || null,
    host: host(),
  };
}

/** Re-joins the search data to the crawl (unless it is still running) and returns the new state. */
function refreshAfterData() {
  const c = ctx.crawler;
  if (c && c.state !== 'running') session.runFinalize();
  return dataState();
}

/** Data added while no crawl is open belongs to whichever site is crawled next. */
function dataAdded() {
  if (!ctx.crawler) ctx.dataSite = '';
}

async function importFiles(a) {
  let files = a && a.paths;
  if (!files) {
    const r = await dialog.showOpenDialog(ctx.win, { properties: ['openFile', 'multiSelections'], filters: IMPORT_FILTERS });
    if (r.canceled) return { state: dataState(), added: [] };
    files = r.filePaths;
  }
  const added = [];
  for (const f of files) {
    const name = path.basename(f);
    if (fs.statSync(f).size > MAX_IMPORT_BYTES) throw new Error(`${name} is larger than 200 MB.`);
    for (const x of [].concat(searchData.importFile(name, fs.readFileSync(f)))) {
      if (x.kind === 'unknown') {
        added.push({
          name: x.name,
          kind: 'unknown',
          error: `Could not recognise the columns (${(x.header || []).slice(0, 6).join(', ')})`,
        });
        continue;
      }
      x.at = Date.now();
      ctx.sdata.imports = ctx.sdata.imports.filter(i => i.name !== x.name).concat(x);
      let note;
      try {
        note = await require('../accounts').fileAdded(x);
      } catch (err) {
        note = `${x.name} could not be saved with the project: ${err.message}`;
      }
      added.push({ name: x.name, kind: x.kind, count: x.count, note });
    }
  }
  dataAdded();
  return { state: refreshAfterData(), added };
}

async function inspectUrls(a) {
  const c = ctx.crawler;
  const gsc = ctx.sdata.gsc;
  if (!c || !gsc) throw new Error('Fetch Search Console data first.');
  const results = [];
  for (const id of (a.ids || []).slice(0, MAX_INSPECT_URLS)) {
    const r = c.records[id];
    if (!r) continue;
    let quotaHit = false;
    try {
      r.gscIndex = await google.inspect(gsc.property, r.url);
    } catch (err) {
      r.gscIndex = { error: err.message };
      quotaHit = /quota|rate/i.test(err.message);
    }
    if (quotaHit) break;
    results.push({ id, ...r.gscIndex });
    session.pushRecord(r);
  }
  return { results };
}

function register() {
  ipcMain.handle('data:state', () => dataState());

  ipcMain.handle(
    'google:connect',
    safe(async a => ({ status: await google.connect(a || {}) })),
  );
  ipcMain.handle('google:disconnect', () => {
    google.disconnect();
    ctx.sdata.gsc = null;
    ctx.sdata.ga = null;
    return refreshAfterData();
  });

  ipcMain.handle(
    'gsc:sites',
    safe(async () => {
      const sites = await google.gscSites();
      return { sites, suggested: google.matchProperty(sites, host()) };
    }),
  );
  ipcMain.handle(
    'gsc:fetch',
    safe(async a => {
      ctx.sdata.gsc = await google.gscFetch(a.property, Number(a.days) || 28);
      dataAdded();
      return { state: refreshAfterData() };
    }),
  );
  ipcMain.handle('gsc:inspect', safe(inspectUrls));
  ipcMain.handle('gsc:queries', (e, id) => {
    const c = ctx.crawler;
    const r = c && c.records[id];
    if (!r) return [];
    const key = searchData.urlKey(r.url);
    const { gsc, imports } = ctx.sdata;
    const queries = gsc ? gsc.queries : [].concat(...imports.filter(i => i.kind === 'gsc-page-queries').map(i => i.rows));
    return queries
      .filter(q => searchData.urlKey(q.url, c.site.startUrl) === key)
      .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
      .slice(0, 100);
  });

  ipcMain.handle(
    'ga:properties',
    safe(async () => ({ properties: await google.gaProperties() })),
  );
  ipcMain.handle(
    'ga:fetch',
    safe(async a => {
      ctx.sdata.ga = { ...(await google.gaFetch(a.property, Number(a.days) || 28)), name: a.name || '' };
      dataAdded();
      return { state: refreshAfterData() };
    }),
  );

  ipcMain.handle('data:import', safe(importFiles));
  ipcMain.handle('data:remove', (e, n) => {
    const [gone] = ctx.sdata.imports.splice(n, 1);
    if (gone)
      require('../accounts')
        .fileRemoved(gone.name)
        .catch(() => {});
    return refreshAfterData();
  });
  ipcMain.handle('data:clear-source', (e, k) => {
    if (k === 'gsc' || k === 'ga') ctx.sdata[k] = null;
    return refreshAfterData();
  });
  ipcMain.handle('data:urls', (e, n) => {
    const i = ctx.sdata.imports[n];
    return i && i.urls ? i.urls : [];
  });
  ipcMain.handle('data:not-crawled', () => {
    const summary = ctx.crawler && ctx.crawler.site.searchSummary;
    return summary ? { missing: summary.missing || [], notCrawled: summary.notCrawled || [] } : { missing: [], notCrawled: [] };
  });
  ipcMain.handle('keywords:report', (e, text) => {
    const c = ctx.crawler;
    return c ? searchData.keywordReport(c.records, c.site, searchData.parseKeywordList(text)) : [];
  });
}

module.exports = { register, safe };
