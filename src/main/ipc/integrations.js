'use strict';
/** IPC for Configuration → Integrations: saved keys, connection tests, model lists and third-party data. */
const { ipcMain } = require('electron');
const integrations = require('../integrations');
const aiApi = require('../ai-api');
const aiProviders = require('../ai-providers');
const seo = require('../seo-tools');
const { ctx, events, send } = require('../state');
const session = require('../crawl-session');

// Models offered for the subscription sign-ins (their CLIs accept these aliases).
const CLI_MODELS = {
  claude: [
    { id: '', name: 'Default (your plan’s default)' },
    { id: 'opus', name: 'Opus: most capable' },
    { id: 'sonnet', name: 'Sonnet: fast and capable' },
    { id: 'haiku', name: 'Haiku: fastest' },
  ],
  codex: [{ id: '', name: 'Default (your plan’s default)' }],
};

async function models(id, fresh) {
  if (CLI_MODELS[id]) return CLI_MODELS[id];
  if (id === 'ollama') {
    const p = await aiProviders.detect('ollama');
    return (p.models || []).map(m => ({ id: m, name: m }));
  }
  return aiApi.listModels(id, { fresh });
}

const pages = () =>
  (ctx.crawler ? ctx.crawler.records : []).filter(r => r.state === 'done' && r.internal && r.kind === 'html' && r.status === 200);

let linkJob = null;
async function fetchLinkMetrics({ provider, max = 50 }) {
  if (!ctx.crawler) return { ok: false, error: 'Crawl a site first.' };
  if (linkJob && linkJob.running) return { ok: false, error: 'Link metrics are already being fetched.' };
  const recs = pages()
    .sort((a, b) => (b.inlinks || 0) - (a.inlinks || 0))
    .slice(0, Math.max(1, Math.min(500, Number(max) || 50)));
  linkJob = { running: true, provider, total: recs.length, done: 0, error: '' };
  send('int:links:progress', linkJob);
  const byUrl = new Map(recs.map(r => [r.url, r]));
  try {
    for (let i = 0; i < recs.length; i += 10) {
      const batch = recs.slice(i, i + 10).map(r => r.url);
      const out = await seo.linkMetrics(provider, batch);
      for (const [u, m] of Object.entries(out)) {
        const rec = byUrl.get(u) || byUrl.get(u.replace(/\/$/, '')) || byUrl.get(u + '/');
        if (!rec) continue;
        rec.backlinks = m.backlinks;
        rec.refDomains = m.refDomains;
        rec.linkAuthority = m.authority;
        rec.linkAuthorityName = m.authorityName;
        rec.linkSource = integrations.DEFS[provider].name;
        ctx.pending.set(rec.id, rec);
      }
      linkJob.done = Math.min(recs.length, i + batch.length);
      session.flush();
      send('int:links:progress', linkJob);
    }
  } catch (e) {
    linkJob.error = e.message;
  }
  linkJob.running = false;
  send('int:links:progress', linkJob);
  return { ok: !linkJob.error, error: linkJob.error, done: linkJob.done };
}

/** Bing clicks and impressions for the crawled site, joined onto the pages. */
async function fetchBing({ site } = {}) {
  if (!ctx.crawler) return { ok: false, error: 'Crawl a site first.' };
  const host = new URL(ctx.crawler.site.startUrl).hostname.replace(/^www\./, '');
  const sites = await seo.bingSites();
  const pick = site || sites.find(s => new URL(s).hostname.replace(/^www\./, '') === host);
  if (!pick) return { ok: false, error: `${host} is not verified in your Bing Webmaster Tools account.`, sites };
  const [rows, queries] = await Promise.all([seo.bingPages(pick), seo.bingQueries(pick).catch(() => [])]);
  const norm = u =>
    String(u)
      .replace(/^https?:\/\/(www\.)?/, '')
      .replace(/\/$/, '');
  const byUrl = new Map(rows.map(r => [norm(r.url), r]));
  let matched = 0;
  for (const rec of pages()) {
    const b = byUrl.get(norm(rec.url));
    if (!b) continue;
    rec.bingClicks = b.clicks;
    rec.bingImpressions = b.impressions;
    rec.bingPosition = b.position;
    ctx.pending.set(rec.id, rec);
    matched++;
  }
  session.flush();
  return {
    ok: true,
    site: pick,
    pages: rows.length,
    matched,
    clicks: rows.reduce((a, r) => a + r.clicks, 0),
    impressions: rows.reduce((a, r) => a + r.impressions, 0),
    queries: queries.sort((a, b) => b.clicks - a.clicks).slice(0, 50),
  };
}

/** Crawl-finished alert to Slack / Teams, when the user turned it on. */
function onCrawlDone(c) {
  const s = integrations.get('slack');
  if (!s.key || s.alerts !== 'on' || !c || !ctx.result) return;
  const r = ctx.result;
  const iss = r.issues || [];
  const n = p => iss.filter(i => i.priority === p).reduce((a, i) => a + (i.count || 0), 0);
  const top = iss
    .filter(i => i.priority === 'high')
    .sort((a, b) => b.count - a.count)
    .slice(0, 5)
    .map(i => `• ${i.name}: ${i.count}`)
    .join('\n');
  const text = `CrawlScope finished ${c.site.startUrl}\n${(r.summary && r.summary.total) || c.records.length} URLs · health ${r.health ?? '–'}/100 · ${n('high')} high, ${n('medium')} medium, ${n('low')} low priority issues${top ? '\nTop issues:\n' + top : ''}`;
  seo.notify(text).catch(() => {});
}

/** How AI tools start CrawlScope's MCP server: this app's own runtime, run as plain Node. */
function mcpConfig() {
  const { app } = require('electron');
  const path = require('path');
  const command = process.execPath;
  const script = path.join(app.getAppPath(), 'src', 'mcp', 'server.js');
  const env = { ELECTRON_RUN_AS_NODE: '1' };
  const desktop = { mcpServers: { crawlscope: { command, args: [script], env } } };
  const q = s => (/[\s"']/.test(s) ? JSON.stringify(s) : s);
  return {
    desktopJson: JSON.stringify(desktop, null, 2),
    claudeCode: `claude mcp add crawlscope --scope user -e ELECTRON_RUN_AS_NODE=1 -- ${q(command)} ${q(script)}`,
    dataFolder: path.join(app.getPath('documents'), 'CrawlScope'),
  };
}

function register() {
  ipcMain.handle('mcp:config', () => mcpConfig());
  ipcMain.handle('int:list', () => integrations.summary());
  ipcMain.handle('int:save', (e, { id, values } = {}) => {
    return integrations.set(id, values || {});
  });
  ipcMain.handle('int:test', async (e, id) => {
    try {
      if (aiApi.API_IDS.includes(id)) return await aiApi.test(id);
      if (id === 'languagetool') {
        const out = await require('../grammar').check('This are a test sentence.', 'en-US');
        const ep = require('../grammar').endpoint();
        return {
          ok: true,
          detail: `${ep.own ? 'Your server' : ep.premium ? 'Premium' : 'Free API'} works · found ${out.matches.length} mistake${out.matches.length === 1 ? '' : 's'} in a test sentence.`,
        };
      }
      const start = ctx.crawler ? ctx.crawler.site.startUrl : '';
      // link tools cannot look up local addresses: test them on a public page instead
      return await seo.test(id, {
        url: /^https?:\/\/(localhost|127\.|\[::1\]|[^/]+\.(local|test))/.test(start) ? undefined : start || undefined,
      });
    } catch (err) {
      const name = integrations.DEFS[id] ? integrations.DEFS[id].name : id;
      const rejected =
        /^(401|403)\b|authentication|api key not valid|invalid (api )?key|invalid bearer|invalidapikey|api key does not appear/i.test(
          err.message,
        );
      if (id === 'smtp')
        return {
          ok: false,
          error: /auth|535|534/i.test(err.message)
            ? 'The email server refused the username or password. Gmail and Outlook need an app password.'
            : err.message,
        };
      return { ok: false, error: rejected ? `${name} rejected this key. Check it was copied in full and is active.` : err.message };
    }
  });
  ipcMain.handle('int:models', async (e, { id, fresh } = {}) => {
    try {
      return { ok: true, models: await models(id, fresh) };
    } catch (err) {
      return { ok: false, error: err.message, models: [] };
    }
  });
  ipcMain.handle('int:links', (e, o) => fetchLinkMetrics(o || {}));
  ipcMain.handle('int:links:state', () => linkJob);
  ipcMain.handle('int:bing', async (e, o) => {
    try {
      return await fetchBing(o || {});
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('int:crux', async (e, { url, formFactor } = {}) => {
    try {
      return { ok: true, ...(await seo.crux(url, formFactor)) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  events.on('crawl-done', onCrawlDone);
}

module.exports = { register };
