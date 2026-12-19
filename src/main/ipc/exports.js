'use strict';
/** IPC: CSV / sitemap / llms.txt exports, HTML and PDF reports, and saving and opening crawl files. */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { app, ipcMain, dialog, shell } = require('electron');
const { generateLlmsTxt } = require('../../core/ai');
const { recordsToCsv, issuesToCsv, linksToCsv, crawlToXlsx, crawlSheets, buildSitemapXml } = require('../../core/export');
const google = require('../google');
const { ctx, send } = require('../state');
const session = require('../crawl-session');
const recovery = require('../recovery');
const { buildReport, renderPdf } = require('../reports');

const CSV = [{ name: 'CSV', extensions: ['csv'] }];
const BOM = '\uFEFF'; // lets Excel recognise the CSV as UTF-8
const LOGO_DATA_URL = /^data:image\/(png|jpe?g|svg\+xml|webp);base64,/;

const hostSlug = () => (ctx.crawler ? (ctx.crawler.site.host || 'crawl').replace(/[^a-z0-9.-]/gi, '_') : 'crawl');
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
const inDocuments = name => path.join(app.getPath('documents'), name);

/** Asks where to save, writes the file, and returns its path (null when cancelled). */
async function saveText(defaultName, content, filters) {
  const r = await dialog.showSaveDialog(ctx.win, { defaultPath: inDocuments(defaultName), filters });
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, content);
  return r.filePath;
}

/** Reads a .cscrawl file (gzipped JSON; plain JSON is accepted too). */
function readCrawlFile(file) {
  let buf = fs.readFileSync(file);
  if (buf[0] === 0x1f && buf[1] === 0x8b) buf = zlib.gunzipSync(buf);
  return JSON.parse(buf.toString('utf8'));
}

function loadCrawlFile(file) {
  const data = readCrawlFile(file);
  session.openCrawlData(data);
  recovery.discard();
  return { file, config: data.config };
}

function register() {
  ipcMain.handle('export:csv', (e, { name, csv }) => saveText(name || `${hostSlug()}-${stamp()}.csv`, BOM + csv, CSV));
  ipcMain.handle('export:all', () => {
    const c = ctx.crawler;
    return c && saveText(`${hostSlug()}-all-${stamp()}.csv`, recordsToCsv(c.records.filter(r => r.state === 'done')), CSV);
  });
  ipcMain.handle('export:issues', () => {
    const c = ctx.crawler;
    if (!c) return null;
    return saveText(`${hostSlug()}-issues-${stamp()}.csv`, issuesToCsv(session.ensureResult().issues, c.records), CSV);
  });
  ipcMain.handle('export:xlsx', async () => {
    const c = ctx.crawler;
    if (!c) return null;
    const r = await dialog.showSaveDialog(ctx.win, {
      defaultPath: inDocuments(`${hostSlug()}-crawl-${stamp()}.xlsx`),
      filters: [{ name: 'Excel', extensions: ['xlsx'] }],
    });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, crawlToXlsx(c.records, session.ensureResult().issues, c.links));
    return r.filePath;
  });
  ipcMain.handle('export:sheets', async (e, opts = {}) => {
    const c = ctx.crawler;
    if (!c) return { ok: false, error: 'Crawl a website first.' };
    try {
      const sheets = crawlSheets(c.records, session.ensureResult().issues, opts.links ? c.links : null, 100000);
      const cells = sheets.reduce((n, s) => n + s.rows.length * ((s.rows[0] || []).length || 1), 0);
      if (cells > 9500000)
        return {
          ok: false,
          error: `This crawl is too large for Google Sheets (${Math.round(cells / 1e6)} million cells; the limit is 10 million). Use the Excel export instead.`,
        };
      const title = `${c.site.host || 'crawl'} crawl ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`;
      const r = await google.createSpreadsheet(title, sheets, (done, total) => send('sheets:progress', { done, total }));
      shell.openExternal(r.url);
      return { ok: true, url: r.url, title };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('export:links', () => {
    const c = ctx.crawler;
    return c && saveText(`${hostSlug()}-all-links-${stamp()}.csv`, linksToCsv(c.links, c.records), CSV);
  });
  ipcMain.handle('export:sitemap', (e, opts) => {
    const c = ctx.crawler;
    return c && saveText('sitemap.xml', buildSitemapXml(c.records, opts || {}), [{ name: 'XML', extensions: ['xml'] }]);
  });
  ipcMain.handle('export:llms', () => {
    const c = ctx.crawler;
    return c && saveText('llms.txt', generateLlmsTxt(c.site, c.records), [{ name: 'Text', extensions: ['txt'] }]);
  });
  ipcMain.handle('llms:preview', () => (ctx.crawler ? generateLlmsTxt(ctx.crawler.site, ctx.crawler.records) : ''));

  ipcMain.handle('brand:set', (e, b) => {
    ctx.brand = b && typeof b === 'object' ? { ...b, logo: LOGO_DATA_URL.test(b.logo || '') ? b.logo : '' } : {};
    return true;
  });

  ipcMain.handle('export:report', async () => {
    if (!ctx.crawler) return null;
    const file = await saveText(`${hostSlug()}-seo-ai-audit-${stamp()}.html`, buildReport(), [{ name: 'HTML', extensions: ['html'] }]);
    if (file) shell.openPath(file);
    return file;
  });

  ipcMain.handle('export:pdf', async (e, opts = {}) => {
    if (!ctx.crawler) return null;
    const pdf = await renderPdf(buildReport({ pdf: true, maxReviewPages: opts.maxReviewPages || 30 }));
    // opts.path is used by the smoke test; the UI always asks the user where to save
    let target = opts.path || null;
    const asked = !target;
    if (asked) {
      const r = await dialog.showSaveDialog(ctx.win, {
        defaultPath: inDocuments(`${hostSlug()}-seo-ai-audit-${stamp()}.pdf`),
        filters: [{ name: 'PDF', extensions: ['pdf'] }],
      });
      target = r.filePath;
    }
    if (!target) return null;
    fs.writeFileSync(target, pdf);
    if (asked) shell.openPath(target);
    return target;
  });

  ipcMain.handle('crawl:save', async () => {
    const c = ctx.crawler;
    if (!c) return null;
    const r = await dialog.showSaveDialog(ctx.win, {
      defaultPath: inDocuments(`${hostSlug()}-${stamp()}.cscrawl`),
      filters: [{ name: 'CrawlScope crawl', extensions: ['cscrawl'] }],
    });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, zlib.gzipSync(JSON.stringify(c.serialize())));
    return r.filePath;
  });

  ipcMain.handle('crawl:open', async () => {
    const r = await dialog.showOpenDialog(ctx.win, {
      properties: ['openFile'],
      filters: [{ name: 'CrawlScope crawl', extensions: ['cscrawl', 'json'] }],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    return loadCrawlFile(r.filePaths[0]);
  });

  ipcMain.handle('file:openText', async () => {
    const r = await dialog.showOpenDialog(ctx.win, {
      properties: ['openFile'],
      filters: [{ name: 'Text / CSV', extensions: ['txt', 'csv', 'tsv'] }],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    return fs.readFileSync(r.filePaths[0], 'utf8');
  });

  ipcMain.handle('ai:save-md', (e, { name, md }) => saveText(name, md, [{ name: 'Markdown', extensions: ['md'] }]));
  ipcMain.handle('ai:save-llms', () => {
    const insights = ctx.crawler && ctx.crawler.site.aiInsights;
    return insights && insights.llms ? saveText('llms.txt', insights.llms.text, [{ name: 'Text', extensions: ['txt'] }]) : null;
  });
}

module.exports = { register, loadCrawlFile };
