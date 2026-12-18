'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const invoke = ch => arg => ipcRenderer.invoke(ch, arg);
const on = ch => fn => {
  const h = (e, d) => fn(d);
  ipcRenderer.on(ch, h);
  return () => ipcRenderer.removeListener(ch, h);
};

contextBridge.exposeInMainWorld('cs', {
  start: invoke('crawl:start'),
  pause: invoke('crawl:pause'),
  resume: invoke('crawl:resume'),
  stop: invoke('crawl:stop'),
  clear: invoke('crawl:clear'),
  analyze: invoke('crawl:analyze'),
  defaults: invoke('defaults:get'),
  record: invoke('record:get'),
  links: invoke('links:get'),
  graph: invoke('graph:get'),
  source: invoke('source:get'),
  psi: invoke('psi:run'),
  openExternal: invoke('shell:open'),
  exportCsv: invoke('export:csv'),
  exportAll: invoke('export:all'),
  exportIssues: invoke('export:issues'),
  exportLinks: invoke('export:links'),
  exportSitemap: invoke('export:sitemap'),
  exportLlms: invoke('export:llms'),
  llmsPreview: invoke('llms:preview'),
  exportReport: invoke('export:report'),
  save: invoke('crawl:save'),
  open: invoke('crawl:open'),
  openText: invoke('file:openText'),
  aiProviders: invoke('ai:providers'),
  aiSignIn: invoke('ai:signin'),
  aiCancel: invoke('ai:cancel'),
  aiRun: invoke('ai:run'),
  aiGet: invoke('ai:get'),
  aiPage: invoke('ai:page:get'),
  reviewStart: invoke('ai:review:start'),
  reviewStop: invoke('ai:review:stop'),
  reviewState: invoke('ai:review:state'),
  reviewGet: invoke('ai:review:get'),
  reviewsList: invoke('ai:reviews:list'),
  onReviewProgress: on('ai:review:progress'),
  exportPdf: invoke('export:pdf'),
  setBrand: invoke('brand:set'),
  dbStatus: invoke('db:status'),
  dbTest: invoke('db:test'),
  dbConnect: invoke('db:connect'),
  dbDisconnect: invoke('db:disconnect'),
  dbAutoSave: invoke('db:autosave'),
  dbSave: invoke('db:save'),
  dbSites: invoke('db:sites'),
  dbCrawls: invoke('db:crawls'),
  dbCompare: invoke('db:compare'),
  dbRemove: invoke('db:remove'),
  onDbSaved: on('db:saved'),
  dataState: invoke('data:state'),
  pathForFile: f => {
    try {
      return webUtils.getPathForFile(f);
    } catch {
      return '';
    }
  },
  googleConnect: invoke('google:connect'),
  googleDisconnect: invoke('google:disconnect'),
  gscSites: invoke('gsc:sites'),
  gscFetch: invoke('gsc:fetch'),
  gaProperties: invoke('ga:properties'),
  gaFetch: invoke('ga:fetch'),
  gscInspect: invoke('gsc:inspect'),
  gscQueries: invoke('gsc:queries'),
  dataImport: invoke('data:import'),
  dataRemove: invoke('data:remove'),
  dataClearSource: invoke('data:clear-source'),
  dataUrls: invoke('data:urls'),
  dataNotCrawled: invoke('data:not-crawled'),
  keywordsReport: invoke('keywords:report'),
  trustStart: invoke('ai:trust:start'),
  trustStop: invoke('ai:trust:stop'),
  trustState: invoke('ai:trust:state'),
  trustGet: invoke('ai:trust:get'),
  trustList: invoke('ai:trust:list'),
  trustPage: invoke('trust:page'),
  onTrustProgress: on('ai:trust:progress'),
  aiSaveLlms: invoke('ai:save-llms'),
  aiSaveMd: invoke('ai:save-md'),
  recoveryInfo: invoke('recovery:info'),
  recoveryRestore: invoke('recovery:restore'),
  recoveryDiscard: invoke('recovery:discard'),
  onRows: on('crawl:rows'),
  onSite: on('crawl:site'),
  onRefresh: on('crawl:refresh'),
  onState: on('crawl:state'),
  onError: on('crawl:error'),
  onMenu: on('menu'),
  onSmoke: on('smoke:start'),
});

window.addEventListener('DOMContentLoaded', () => document.body.classList.add('plat-' + process.platform));
