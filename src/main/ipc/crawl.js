'use strict';
/** IPC: crawl control, and reading records, links and the link graph of the current crawl. */
const { ipcMain, shell, clipboard } = require('electron');
const integrations = require('../integrations');
const { testRobots } = require('../../core/robots');
const { ISSUES, issueLinkRows } = require('../../core/issues');
const { assignSegments } = require('../../core/segments-node');
const { USER_AGENTS } = require('../../core/aibots');
const { ASSUME_OK_DOMAINS } = require('../../core/crawler');
const { ctx } = require('../state');
const session = require('../crawl-session');
const recovery = require('../recovery');
const { cancelAiJobs } = require('./ai');

const MAX_LINK_ROWS = 20000;
const MAX_GRAPH_EDGES = 8000;
const MAX_SOURCE_BYTES = 3 * 1024 * 1024;

function register() {
  ipcMain.handle('crawl:start', async (e, config) => {
    cancelAiJobs();
    recovery.discard();
    session.startCrawl(config);
    recovery.start();
    return { ok: true };
  });
  ipcMain.handle('crawl:pause', () => {
    if (ctx.crawler) ctx.crawler.pause();
    return true;
  });
  ipcMain.handle('crawl:resume', () => {
    const c = ctx.crawler;
    if (c && c.state === 'paused') {
      // a crawl restored from a checkpoint is paused with nothing running yet
      session.startFlushing();
      recovery.start();
      c.resume();
    }
    return true;
  });
  ipcMain.handle('crawl:stop', () => {
    if (ctx.crawler) ctx.crawler.stop();
    return true;
  });
  ipcMain.handle('crawl:clear', () => {
    session.dropCrawler();
    recovery.discard();
    return true;
  });
  ipcMain.handle('crawl:analyze', () => {
    session.flush();
    session.runFinalize();
    return true;
  });
  ipcMain.handle('defaults:get', () => ({
    userAgents: USER_AGENTS,
    issues: ISSUES.map(({ check, ...i }) => i),
    assumeOkDomains: ASSUME_OK_DOMAINS,
  }));

  ipcMain.handle('record:get', (e, id) => (ctx.crawler && ctx.crawler.records[id]) || null);

  ipcMain.handle('links:get', (e, { id, dir }) => {
    const c = ctx.crawler;
    if (!c) return [];
    const out = [];
    for (const l of c.links) {
      if (dir === 'in' ? l.to !== id : l.from !== id) continue;
      const other = c.records[dir === 'in' ? l.from : l.to];
      if (!other) continue;
      out.push({
        ...l,
        otherId: other.id,
        url: other.url,
        status: other.status,
        statusText: other.statusText,
        internal: other.internal,
        kind: other.kind,
        size: other.size,
      });
      if (out.length > MAX_LINK_ROWS) break;
    }
    return out;
  });

  ipcMain.handle('graph:get', (e, { limit = 600 } = {}) => {
    const c = ctx.crawler;
    if (!c) return { nodes: [], edges: [] };
    const pages = c.records
      .filter(r => r.internal && r.state === 'done' && (r.kind === 'html' || r.status >= 300))
      .sort((a, b) => (a.depth ?? 99) - (b.depth ?? 99))
      .slice(0, limit);
    const ids = new Set(pages.map(p => p.id));
    const edges = [];
    const seen = new Set();
    for (const l of c.links) {
      if ((l.type !== 'hyperlink' && l.type !== 'redirect') || l.from === l.to || !ids.has(l.from) || !ids.has(l.to)) continue;
      const key = l.from + '>' + l.to;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push([l.from, l.to]);
      if (edges.length > MAX_GRAPH_EDGES) break;
    }
    const nodes = pages.map(p => ({
      id: p.id,
      url: p.url,
      status: p.status,
      depth: p.depth,
      inlinks: p.inlinks || 0,
      indexable: p.indexable,
      geo: p.ai ? p.ai.geo : null,
    }));
    return { nodes, edges };
  });

  ipcMain.handle('source:get', async (e, url) => {
    try {
      const c = ctx.crawler;
      const res = c
        ? await session.fetchPage(c, url)
        : await fetch(url, { headers: { 'User-Agent': USER_AGENTS.crawlscope }, signal: AbortSignal.timeout(20000) });
      const text = await res.text();
      return { ok: true, status: res.status, text: text.slice(0, MAX_SOURCE_BYTES) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('psi:run', (e, opts) => runPageSpeed(opts));
  // URL segments changed in Configuration: re-tag the crawl so exports and reports use them
  ipcMain.handle('segments:set', (e, { text } = {}) => {
    const c = ctx.crawler;
    if (!c) return false;
    c.config.segmentsText = String(text || '');
    assignSegments(c.records, { ...c.config, startUrl: c.site.startUrl || c.config.startUrl });
    return true;
  });
  // the links behind a link issue: where each broken / redirected / bad link is and what it points to
  ipcMain.handle('issue:links', (e, issueId) => {
    const c = ctx.crawler;
    if (!c) return null;
    const issue = (session.ensureResult().issues || []).find(i => i.id === issueId);
    return issue ? issueLinkRows(issueId, c.records, c.links, issue.urls) : null;
  });
  ipcMain.handle('robots:test', async (e, { text, urls, agents, live } = {}) => {
    try {
      let body = text;
      if (live) {
        const origin = new URL(String((urls || [])[0] || '').trim()).origin;
        const res = await fetch(origin + '/robots.txt', { signal: AbortSignal.timeout(20000), redirect: 'follow' });
        body = res.ok ? await res.text() : '';
      }
      return { ok: true, text: body, rows: testRobots({ text: body, urls, agents }) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('shell:open', (e, url) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return true;
  });
  // copy a link; only plain text up to 8 KB
  ipcMain.handle('clipboard:write', (e, text) => {
    if (typeof text !== 'string' || text.length > 8192) return false;
    clipboard.writeText(text);
    return true;
  });
}

/** PageSpeed Insights (lab and field data) for one URL. */
async function runPageSpeed({ url, strategy, key }) {
  const q = new URLSearchParams({ url, strategy: strategy || 'mobile' });
  ['performance', 'accessibility', 'best-practices', 'seo'].forEach(c => q.append('category', c));
  // a key typed in the PageSpeed field wins; otherwise the one saved under Integrations
  const k = key || integrations.get('google_api').key || '';
  try {
    const res = await fetch('https://www.googleapis.com/pagespeedonline/v5/runPagespeed?' + q, {
      headers: k ? { 'x-goog-api-key': k } : {},
      signal: AbortSignal.timeout(90000),
    });
    const j = await res.json();
    if (j.error) return { ok: false, error: j.error.message };
    const lh = j.lighthouseResult || {};
    const cats = Object.fromEntries(Object.entries(lh.categories || {}).map(([k, v]) => [k, Math.round((v.score || 0) * 100)]));
    const audits = lh.audits || {};
    const pick = id => (audits[id] ? audits[id].displayValue || '' : '');
    const fieldMetrics = (j.loadingExperience && j.loadingExperience.metrics) || {};
    const field = Object.fromEntries(Object.entries(fieldMetrics).map(([k, v]) => [k, { p75: v.percentile, category: v.category }]));
    const opps = Object.values(audits)
      .filter(x => x.details && x.details.type === 'opportunity' && x.score != null && x.score < 0.9)
      .map(x => ({ title: x.title, savings: x.displayValue || '' }))
      .slice(0, 10);
    const lab = {
      LCP: pick('largest-contentful-paint'),
      FCP: pick('first-contentful-paint'),
      TBT: pick('total-blocking-time'),
      CLS: pick('cumulative-layout-shift'),
      SI: pick('speed-index'),
      TTI: pick('interactive'),
    };
    return { ok: true, cats, lab, field, overall: j.loadingExperience && j.loadingExperience.overall_category, opps };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

module.exports = { register, runPageSpeed };
