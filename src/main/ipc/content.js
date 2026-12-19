'use strict';
/** IPC for content checks that need the network: grammar (LanguageTool) and spelling suggestions. */
const { ipcMain } = require('electron');
const { ctx, send } = require('../state');
const session = require('../crawl-session');
const grammar = require('../grammar');
const { contentBlocks } = require('../../core/analyzer');
const spelling = require('../../core/spelling');

let job = null;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function candidates(fresh) {
  const c = ctx.crawler;
  return c.records
    .filter(r => r.state === 'done' && r.internal && r.kind === 'html' && r.status === 200 && r.indexable && (fresh || !r.grammarChecked))
    .sort((a, b) => (b.gscClicks || 0) - (a.gscClicks || 0) || (b.inlinks || 0) - (a.inlinks || 0));
}

function apply(rec, out, cut) {
  const ms = out.matches;
  rec.grammarChecked = true;
  rec.grammarLanguage = out.language;
  rec.grammarTruncated = !!cut;
  rec.grammarMatches = ms.filter(m => m.kind !== 'spelling').slice(0, 60);
  rec.grammarErrors = ms.filter(m => m.kind === 'grammar').length;
  rec.styleIssues = ms.filter(m => m.kind === 'style' || m.kind === 'punctuation').length;
  // non-English pages: LanguageTool is the spell checker
  if (!rec.spellingChecked || rec.spellingSource === 'LanguageTool') {
    const by = new Map();
    for (const m of ms.filter(x => x.kind === 'spelling' && x.word && !/[A-Z]/.test(x.word[0]))) {
      const k = m.word.toLowerCase();
      if (by.has(k)) by.get(k).count++;
      else by.set(k, { word: m.word, count: 1, context: m.context, suggestions: m.replacements });
    }
    rec.spellingChecked = true;
    rec.spellingSource = 'LanguageTool';
    rec.spellingWords = [...by.values()].sort((a, b) => b.count - a.count).slice(0, 40);
    rec.spellingErrors = rec.spellingWords.reduce((n, w) => n + w.count, 0);
  }
}

async function run({ max = 25, fresh = false } = {}) {
  const c = ctx.crawler;
  if (!c) return { ok: false, error: 'Crawl a site first.' };
  if (job && job.running) return { ok: false, error: 'A grammar check is already running.' };
  const recs = candidates(fresh).slice(0, Math.max(1, Math.min(1000, Number(max) || 25)));
  if (!recs.length) return { ok: false, error: 'Every indexable page has been checked already. Tick “Check again” to recheck.' };
  const ep = grammar.endpoint();
  job = {
    running: true,
    total: recs.length,
    done: 0,
    errors: 0,
    failed: 0,
    error: '',
    via: ep.own ? 'your server' : ep.premium ? 'Premium' : 'free API',
    cancel: false,
  };
  send('grammar:progress', job);
  for (const rec of recs) {
    if (job.cancel || c !== ctx.crawler) break;
    try {
      const res = await session.fetchPage(c, rec.url);
      const html = await res.text();
      const { lang, blocks } = contentBlocks(html);
      const { text, cut } = grammar.joinBlocks(blocks);
      if (text.length >= 40) {
        let out;
        try {
          out = await grammar.check(text, lang || rec.lang);
        } catch (e) {
          if (!e.retry) throw e;
          job.note = 'Waiting a minute for LanguageTool’s free limit…';
          send('grammar:progress', job);
          await sleep(61000);
          job.note = '';
          out = await grammar.check(text, lang || rec.lang);
        }
        apply(rec, out, cut);
        job.errors += rec.grammarErrors;
        ctx.pending.set(rec.id, rec);
      }
    } catch (e) {
      job.failed++;
      job.error = e.message;
      if (/rejected|limit/.test(e.message)) break;
    }
    job.done++;
    session.flush();
    send('grammar:progress', job);
    if (ep.delayMs) await sleep(ep.delayMs);
  }
  job.running = false;
  session.runFinalize();
  send('grammar:progress', job);
  return { ok: true, ...job };
}

function register() {
  ipcMain.handle('grammar:run', (e, o) => run(o || {}));
  ipcMain.handle('grammar:cancel', () => {
    if (job) job.cancel = true;
    return true;
  });
  ipcMain.handle('grammar:state', () => job);
  ipcMain.handle('spell:suggest', (e, { words } = {}) =>
    Object.fromEntries((words || []).slice(0, 300).map(w => [w, spelling.suggest(String(w))])),
  );
}

module.exports = { register };
