'use strict';
/** Building the HTML audit report and printing it to PDF. */
const fs = require('fs');
const path = require('path');
const { app, BrowserWindow } = require('electron');
const { buildHtmlReport } = require('../core/export');
const { htmlEscape } = require('../core/utils');
const { ctx } = require('./state');
const { ensureResult } = require('./crawl-session');

/** The audit report for the current crawl, as an HTML document. */
function buildReport(opts = {}) {
  const c = ctx.crawler;
  const result = ensureResult();
  return buildHtmlReport({ site: c.site, records: c.records, result, config: c.config }, { ...opts, brand: ctx.brand });
}

/** Prints an HTML document to an A4 PDF in a hidden, script-less window. */
async function renderPdf(html) {
  const tmp = path.join(app.getPath('temp'), `crawlscope-report-${Date.now()}.html`);
  fs.writeFileSync(tmp, html);
  const w = new BrowserWindow({
    show: false,
    width: 1100,
    height: 1400,
    webPreferences: { sandbox: true, contextIsolation: true, javascript: false },
  });
  const { brand, crawler } = ctx;
  const footer = htmlEscape([brand.name || 'CrawlScope', crawler ? crawler.site.host : '', brand.footer].filter(Boolean).join(' · '));
  try {
    await w.loadFile(tmp);
    await new Promise(r => setTimeout(r, 600));
    return await w.webContents.printToPDF({
      printBackground: true,
      pageSize: 'A4',
      preferCSSPageSize: true,
      displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate: `<div style="font-size:8px;width:100%;padding:0 12mm;color:#94a3b8;display:flex;justify-content:space-between;font-family:-apple-system,Segoe UI,sans-serif"><span>${footer}</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`,
    });
  } finally {
    w.destroy();
    fs.rmSync(tmp, { force: true });
  }
}

module.exports = { buildReport, renderPdf };
