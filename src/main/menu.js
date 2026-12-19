'use strict';
/** The application menu. Most items just tell the renderer which action to run. */
const { app, Menu } = require('electron');
const { send } = require('./state');

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const act = action => () => send('menu', action);
  const sep = { type: 'separator' };
  const template = [
    ...(isMac
      ? [{ label: app.name, submenu: [{ role: 'about' }, sep, { role: 'hide' }, { role: 'hideOthers' }, sep, { role: 'quit' }] }]
      : []),
    {
      label: 'File',
      submenu: [
        { label: 'New Crawl', accelerator: 'CmdOrCtrl+N', click: act('clear') },
        { label: 'Open Crawl…', accelerator: 'CmdOrCtrl+O', click: act('open') },
        { label: 'Save Crawl…', accelerator: 'CmdOrCtrl+S', click: act('save') },
        sep,
        { label: 'Export Current Tab (CSV)…', accelerator: 'CmdOrCtrl+E', click: act('export-tab') },
        sep,
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        sep,
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
        sep,
        { label: 'Find in Tab', accelerator: 'CmdOrCtrl+F', click: act('find') },
      ],
    },
    {
      label: 'Crawl',
      submenu: [
        { label: 'Start', accelerator: 'CmdOrCtrl+Return', click: act('start') },
        { label: 'Pause / Resume', accelerator: 'CmdOrCtrl+P', click: act('pause') },
        { label: 'Stop', accelerator: 'CmdOrCtrl+.', click: act('stop') },
        { label: 'Re-run Analysis', accelerator: 'CmdOrCtrl+R', click: act('analyze') },
        sep,
        { label: 'Configuration…', accelerator: 'CmdOrCtrl+,', click: act('config') },
      ],
    },
    {
      label: 'Reports',
      submenu: [
        { label: 'AI Executive Summary (Claude / ChatGPT)', click: act('ai-summary') },
        { label: 'Trust & Compliance Audit (fact check, sources, legal)', click: act('trust') },
        { label: 'Content & YMYL Rating (Your Money or Your Life)', click: act('ymyl') },
        { label: 'Spelling & Grammar Check…', click: act('grammar') },
        { label: 'Bulk Lighthouse (PageSpeed)…', click: act('lighthouse') },
        { label: 'Import Server Logs…', click: act('logs') },
        { label: 'Compare Crawls / Staging vs Production…', click: act('compare') },
        { label: 'Scheduled Crawls & Alerts…', click: act('schedules') },
        { label: 'Progress History (PostgreSQL)', click: act('progress') },
        { label: 'Save This Crawl to History', click: act('db-save') },
        { label: 'Search Performance (Search Console · Analytics)', click: act('search') },
        { label: 'Keyword Tracking', click: act('keywords') },
        { label: 'Import SEO Data Files (GSC / GA CSV, sitemaps, keywords)…', accelerator: 'CmdOrCtrl+I', click: act('import') },
        { label: 'Connect Google Search Console & Analytics…', click: act('google') },
        { label: 'SEO & AI Audit Report (PDF)…', accelerator: 'CmdOrCtrl+Shift+P', click: act('pdf') },
        { label: 'SEO & AI Audit Report (HTML)…', click: act('report') },
        { label: 'All Issues (CSV)…', click: act('export-issues') },
        { label: 'Excel Workbook (URLs, Issues, Links)…', click: act('export-xlsx') },
        { label: 'Google Sheets (URLs, Issues, Links)…', click: act('export-sheets') },
        { label: 'All Data (CSV)…', click: act('export-all') },
        { label: 'All Links (CSV)…', click: act('export-links') },
        sep,
        { label: 'Generate XML Sitemap…', click: act('sitemap') },
        { label: 'Generate llms.txt…', click: act('llms') },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'toggleDevTools' },
        sep,
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        sep,
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

module.exports = { buildMenu };
