'use strict';
/**
 * IPC: the AI assistant. One-off tasks (summary, page audit, rewrites, questions, llms.txt) and
 * the two background jobs that work through many pages: AI page review and the trust audit.
 */
const { ipcMain } = require('electron');
const { generateLlmsTxt } = require('../../core/ai');
const { ISSUE_BY_ID } = require('../../core/issues');
const { renderMarkdown } = require('../../core/markdown');
const aiPrompts = require('../../core/ai-prompts');
const aiReview = require('../../core/ai-review');
const aiTrust = require('../../core/ai-trust');
const aiCustom = require('../../core/ai-custom');
const { ymylReport } = require('../../core/ymyl');
const aiProviders = require('../ai-providers');
const shots = require('../screenshotter');
const { ctx, events, send } = require('../state');
const session = require('../crawl-session');

const META_ISSUES = [
  'title_missing',
  'title_duplicate',
  'title_long',
  'title_short',
  'desc_missing',
  'desc_duplicate',
  'desc_long',
  'desc_short',
];
const MAX_META_PAGES = 40;
const MAX_QA_KEPT = 20;

/** Where a crawl keeps its AI output (saved with the crawl file). */
const insightsOf = c => c.site.aiInsights || (c.site.aiInsights = { pages: {}, qa: [] });
const currentInsights = () => (ctx.crawler && ctx.crawler.site.aiInsights) || null;
const withHtml = x => (x ? { ...x, html: renderMarkdown(x.md) } : null);

/** The page's HTML, fetched with the crawl's own headers and auth ('' when it cannot be fetched). */
async function pageHtml(c, url) {
  try {
    return await (await session.fetchPage(c, url)).text();
  } catch {
    return '';
  }
}

/* ------------------------------------------------------------------ */
/* One-off tasks                                                       */
/* ------------------------------------------------------------------ */
let taskBusy = false;

const TASKS = {
  async summary({ c, result, run, stampOf }) {
    const r = await run(aiPrompts.siteSummaryPrompt(c.site, result, c.records));
    insightsOf(c).summary = { md: r.text, ...stampOf(r) };
    return withHtml(insightsOf(c).summary);
  },

  async page({ c, run, stampOf, id }) {
    const rec = c.records[id];
    if (!rec) throw new Error('Select a page first.');
    const html = await pageHtml(c, rec.url);
    const r = await run(aiPrompts.pageAuditPrompt(rec, html ? aiPrompts.extractPageText(html) : '', ISSUE_BY_ID));
    insightsOf(c).pages[id] = { md: r.text, url: rec.url, ...stampOf(r) };
    return withHtml(insightsOf(c).pages[id]);
  },

  async meta({ c, run, stampOf }) {
    const pages = c.records
      .filter(
        r => r.internal && r.kind === 'html' && r.status === 200 && r.indexable && (r.issues || []).some(i => META_ISSUES.includes(i)),
      )
      .sort((a, b) => (b.linkScore || 0) - (a.linkScore || 0))
      .slice(0, MAX_META_PAGES)
      .map(r => ({ ...r, problems: r.issues.filter(i => META_ISSUES.includes(i)).map(i => ISSUE_BY_ID[i].name) }));
    if (!pages.length) return { rows: [], note: 'No indexable pages have title or meta description issues.' };
    const r = await run(aiPrompts.bulkMetaPrompt(pages));
    const byUrl = new Map(aiPrompts.parseJsonArray(r.text).map(x => [x.url, x]));
    const rows = pages.map(p => {
      const x = byUrl.get(p.url) || {};
      return {
        id: p.id,
        url: p.url,
        problems: p.problems.join(', '),
        oldTitle: p.title || '',
        title: x.title || '',
        titleLength: (x.title || '').length,
        oldDescription: p.metaDescription || '',
        metaDescription: x.metaDescription || '',
        descLength: (x.metaDescription || '').length,
      };
    });
    insightsOf(c).meta = { rows, ...stampOf(r) };
    return insightsOf(c).meta;
  },

  async ask({ c, result, run, stampOf, question }) {
    const q = (question || '').trim();
    if (!q) throw new Error('Type a question first.');
    const r = await run(aiPrompts.askPrompt(q, c.site, result, c.records));
    const item = { question: q, md: r.text, ...stampOf(r) };
    insightsOf(c).qa = [item, ...(insightsOf(c).qa || [])].slice(0, MAX_QA_KEPT);
    return withHtml(item);
  },

  async llms({ c, run, stampOf }) {
    const r = await run(aiPrompts.llmsTxtPrompt(generateLlmsTxt(c.site, c.records), c.site));
    insightsOf(c).llms = { text: r.text.replace(/^```\w*\n?|```\s*$/g, '').trim() + '\n', ...stampOf(r) };
    return insightsOf(c).llms;
  },
};

async function runTask({ task, provider, model, id, question }) {
  const c = ctx.crawler;
  if (!c) return { ok: false, error: 'Crawl a website first.' };
  if (taskBusy) return { ok: false, error: 'Another AI task is still running.' };
  taskBusy = true;
  try {
    const handler = TASKS[task];
    if (!handler) throw new Error('Unknown task');
    const result = session.ensureResult();
    const run = p => aiProviders.complete(provider, { ...p, model, group: 'task' });
    const stampOf = r => ({ provider: r.provider, model: r.model, ms: r.ms, at: Date.now() });
    return { ok: true, ...(await handler({ c, result, run, stampOf, id, question })) };
  } catch (err) {
    return { ok: false, error: /SIGTERM|aborted/i.test(err.message) ? 'Cancelled.' : err.message };
  } finally {
    taskBusy = false;
  }
}

/* ------------------------------------------------------------------ */
/* Background jobs (AI page review, trust audit)                       */
/* ------------------------------------------------------------------ */
const jobs = { review: null, trust: null, custom: null };

function jobState(kind) {
  const j = jobs[kind];
  if (!j) return { running: false };
  return {
    running: !j.finished,
    total: j.total,
    done: j.done,
    failed: j.failed,
    current: [...j.current],
    finished: !!j.finished,
    stopped: !!j.stop,
  };
}

const jobRunning = kind => !!jobs[kind] && !jobs[kind].finished;

/**
 * Works through `records` with a few parallel workers. `work(rec)` produces the result for one
 * page and `store(rec, result | null, error | null)` keeps it. Stopping one job leaves the other
 * job and any one-off task running: each kind has its own cancel group.
 */
function startJob(kind, { c, records, concurrency, work, store }) {
  const job = (jobs[kind] = { total: records.length, done: 0, failed: 0, stop: false, current: new Set(), finished: false });
  const queue = records.slice();
  const progress = () => send(`ai:${kind}:progress`, jobState(kind));
  progress();
  const worker = async () => {
    while (queue.length && !job.stop) {
      const rec = queue.shift();
      job.current.add(rec.url);
      progress();
      try {
        store(rec, await work(rec), null);
      } catch (err) {
        if (job.stop) break;
        job.failed++;
        store(rec, null, err);
      }
      job.done++;
      job.current.delete(rec.url);
      if (c === ctx.crawler) session.pushRecord(rec);
      progress();
    }
  };
  const workers = Math.max(1, Math.min(4, Number(concurrency) || 2));
  Promise.all(Array.from({ length: workers }, worker)).then(() => {
    job.finished = true;
    job.current.clear();
    progress();
    if (c === ctx.crawler) events.emit('crawl-changed', c);
  });
  return job;
}

function stopJob(kind) {
  if (!jobRunning(kind)) return;
  jobs[kind].stop = true;
  aiProviders.cancel(kind);
}

/** A new crawl replaces the data every AI request is working on: stop them all. */
function cancelAiJobs() {
  aiProviders.cancel();
  for (const kind of Object.keys(jobs)) if (jobRunning(kind)) jobs[kind].stop = true;
}

/** The pages a job should work on: the given ids, or the configured scope minus pages already done. */
function pickRecords(c, o, done) {
  if (o.ids && o.ids.length) return o.ids.map(i => c.records[i]).filter(Boolean);
  const skipDone = o.redo
    ? null
    : new Set(
        Object.keys(done)
          .map(Number)
          .filter(k => !done[k].error),
      );
  return aiReview.pickPages(c.records, { scope: o.scope, max: o.max, skipDone });
}

/* ---- AI page review: screenshot + content + code for each page ---- */
async function reviewOne(c, rec, o) {
  const t0 = Date.now();
  const html = await pageHtml(c, rec.url);
  const devices = [o.screenshot && 'desktop', o.mobile && 'mobile'].filter(Boolean);
  const caps = devices.length ? await shots.capture(rec.url, devices, { userAgent: c.ua, headersFor: u => c.extraHeaders(u) }) : {};
  const okShots = Object.fromEntries(Object.entries(caps).filter(([, s]) => s && s.data));
  const text = o.content && html ? aiReview.extractPageText(html) : '';
  const code = o.code && html ? aiReview.extractCode(html) : null;
  const p = aiReview.reviewPrompt(rec, { text, code, shots: okShots, opts: o, issueMeta: ISSUE_BY_ID });
  const out = await aiProviders.complete(o.provider, {
    ...p,
    model: o.model,
    images: Object.values(okShots),
    timeoutMs: 240000,
    group: 'review',
  });
  return {
    ...aiReview.parseReview(out.text),
    url: rec.url,
    provider: out.provider,
    model: out.model,
    ms: Date.now() - t0,
    at: Date.now(),
    inputs: { screenshot: !!okShots.desktop, mobile: !!okShots.mobile, content: !!text, code: !!code },
    shotErrors: Object.values(caps)
      .filter(s => s.error)
      .map(s => `${s.device}: ${s.error}`),
    screenshots: okShots,
  };
}

function startReview(o) {
  const c = ctx.crawler;
  if (!c) return { ok: false, error: 'Crawl a website first.' };
  if (jobRunning('review')) return { ok: false, error: 'An AI review is already running.' };
  const ins = insightsOf(c);
  ins.reviews = ins.reviews || {};
  const records = pickRecords(c, o, ins.reviews);
  if (!records.length) return { ok: false, error: 'No pages to review (all selected pages are already reviewed).' };
  startJob('review', {
    c,
    records,
    concurrency: o.concurrency,
    work: rec => reviewOne(c, rec, o),
    store(rec, rv, err) {
      ins.reviews[rec.id] = err ? { error: err.message, url: rec.url, at: Date.now() } : rv;
      rec.aiReview = err ? { error: err.message } : aiReview.summaryOf(rv);
    },
  });
  return { ok: true, total: records.length };
}

/* ---- AI trust & compliance audit: fact check, references, studies, copyright, licences, legal ---- */
async function trustOne(c, rec, o) {
  const t0 = Date.now();
  const html = await pageHtml(c, rec.url);
  const text = html ? aiPrompts.extractPageText(html) : '';
  let refs = (rec.references || []).slice(0, Math.max(0, Math.min(15, Number(o.maxRefs) || 10)));
  if (html && refs.length) refs = aiTrust.referenceContexts(html, refs);
  if (o.fetchRefs !== false && refs.length) {
    const metas = await Promise.all(refs.map(r => aiTrust.fetchReference(r, c.ua)));
    refs = refs.map((r, i) => ({ ...r, meta: metas[i] }));
  }
  const p = aiTrust.trustPrompt(rec, { text, refs, opts: o });
  const out = await aiProviders.complete(o.provider, {
    ...p,
    model: o.model,
    web: !!o.web,
    timeoutMs: o.web ? 600000 : 300000,
    group: 'trust',
  });
  const t = aiTrust.parseTrust(out.text);
  // carry the fetch results so the UI can show status codes next to each reference
  const byUrl = new Map(refs.map(r => [r.url, r]));
  for (const x of t.references) {
    const r = byUrl.get(x.url);
    if (r) {
      x.anchor = r.anchor;
      x.status = r.meta && r.meta.status;
      x.title = r.meta && r.meta.title;
    }
  }
  for (const r of refs) {
    if (t.references.some(x => x.url === r.url)) continue;
    const broken = r.meta && (r.meta.status >= 400 || r.meta.status === 0);
    t.references.push({
      url: r.url,
      anchor: r.anchor,
      verdict: broken ? 'broken' : 'unchecked',
      note: r.meta && r.meta.error ? r.meta.error : '',
      status: r.meta && r.meta.status,
      title: r.meta && r.meta.title,
    });
  }
  return {
    ...t,
    url: rec.url,
    provider: out.provider,
    model: out.model,
    web: !!o.web,
    checks: o.checks || aiTrust.DEFAULT_CHECKS,
    ms: Date.now() - t0,
    at: Date.now(),
    refsFetched: refs.filter(r => r.meta).length,
  };
}

function startTrust(o) {
  const c = ctx.crawler;
  if (!c) return { ok: false, error: 'Crawl a website first.' };
  if (jobRunning('trust')) return { ok: false, error: 'A trust audit is already running.' };
  const ins = insightsOf(c);
  ins.trust = ins.trust || {};
  const records = pickRecords(c, o, ins.trust);
  if (!records.length) return { ok: false, error: 'No pages to audit (the selected pages are already audited).' };
  startJob('trust', {
    c,
    records,
    concurrency: o.concurrency,
    work: rec => trustOne(c, rec, o),
    store(rec, t, err) {
      ins.trust[rec.id] = err ? { error: err.message, url: rec.url, at: Date.now() } : t;
      rec.aiTrust = err ? { error: err.message } : aiTrust.trustSummary(t);
    },
  });
  return { ok: true, total: records.length };
}

/** The deterministic (non-AI) trust signals the analyzer found on a page. */
const TRUST_KEYS = [
  'copyrightNotice',
  'copyrightYear',
  'license',
  'privacyLink',
  'termsLink',
  'cookiePolicyLink',
  'accessibilityLink',
  'editorialPolicyLink',
  'consentManager',
  'trackers',
  'ads',
  'kidsAudience',
  'affiliateLinks',
  'affiliateNotSponsored',
  'disclosure',
  'ymyl',
  'disclaimer',
  'references',
  'referenceCount',
  'scholarlyReferences',
  'authorityReferences',
  'footnotes',
  'doiCount',
  'studyMentions',
  'studyMentionSamples',
  'unsourcedClaims',
  'quotesWithoutSource',
  'stockImages',
  'imageCredits',
  'imageLicenseMeta',
  'author',
  'datePublished',
  'dateModified',
  'trust',
  'emailOnPage',
  'phoneOnPage',
];

/* ------------------------------------------------------------------ */
/* ---- Custom AI prompts: the user's own question asked of every page ---- */
let customId = null; // the prompt the custom job is running
const IMAGE_TYPES = /^image\/(png|jpe?g|webp|gif)$/;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

async function imageData(c, src) {
  try {
    const res = await session.fetchPage(c, src, 15000);
    const mime = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!res.ok || !IMAGE_TYPES.test(mime)) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length && buf.length <= MAX_IMAGE_BYTES
      ? { mime: mime === 'image/jpg' ? 'image/jpeg' : mime, data: buf.toString('base64') }
      : null;
  } catch {
    return null;
  }
}

async function customOne(c, rec, def, o) {
  const t0 = Date.now();
  let images = [];
  let attach = [];
  if (def.output === 'alt') {
    const cands = aiCustom.altCandidates(c, rec);
    if (!cands.length) return { url: rec.url, answer: 'No images', at: Date.now(), ms: 0 };
    const datas = await Promise.all(cands.map(x => imageData(c, x.src)));
    images = cands.filter((x, i) => datas[i]).map((x, i) => ({ ...x, n: i + 1 }));
    attach = datas.filter(Boolean);
    if (!images.length) throw new Error('None of the page’s images could be downloaded.');
  }
  const html = def.content !== false ? await pageHtml(c, rec.url) : '';
  const text = html ? aiReview.extractPageText(html) : '';
  const p = aiCustom.buildPrompt(def, rec, { text, images, language: o.language });
  const out = await aiProviders.complete(o.provider, { ...p, model: o.model, images: attach, timeoutMs: 180000, group: 'custom' });
  return {
    url: rec.url,
    ...aiCustom.parseAnswer(def, out.text, images),
    provider: out.provider,
    model: out.model,
    ms: Date.now() - t0,
    at: Date.now(),
  };
}

function customStore(c, def) {
  const ins = insightsOf(c);
  ins.custom = ins.custom || {};
  const slot = (ins.custom[def.id] = ins.custom[def.id] || { def, results: {} });
  slot.def = def;
  return slot;
}

function startCustom(o) {
  const c = ctx.crawler;
  if (!c) return { ok: false, error: 'Crawl a website first.' };
  if (jobRunning('custom')) return { ok: false, error: 'A custom prompt is already running.' };
  let def;
  try {
    def = aiCustom.cleanDef(o.def || {});
  } catch (e) {
    return { ok: false, error: e.message };
  }
  const slot = customStore(c, def);
  if (o.redo && !(o.ids && o.ids.length)) slot.results = {};
  const records = pickRecords(c, o, slot.results);
  if (!records.length) return { ok: false, error: 'No pages to run (the selected pages already have an answer).' };
  customId = def.id;
  startJob('custom', {
    c,
    records,
    concurrency: o.concurrency,
    work: rec => customOne(c, rec, def, o),
    store(rec, r, err) {
      slot.results[rec.id] = err ? { url: rec.url, error: err.message, at: Date.now() } : r;
    },
  });
  return { ok: true, total: records.length };
}

function customResults(id) {
  const ins = currentInsights();
  const slot = ins && ins.custom && ins.custom[id];
  if (!slot) return { def: null, results: [], distribution: {} };
  return {
    def: slot.def,
    results: Object.entries(slot.results).map(([rid, r]) => ({ id: Number(rid), ...r })),
    distribution: aiCustom.distribution(slot.def, slot.results),
  };
}

function register() {
  ipcMain.handle('ai:custom:presets', () => ({ presets: aiCustom.PRESETS, outputs: aiCustom.OUTPUTS }));
  ipcMain.handle('ai:custom:start', (e, o) => startCustom(o));
  ipcMain.handle('ai:custom:stop', () => stopJob('custom'));
  ipcMain.handle('ai:custom:state', () => ({ ...jobState('custom'), promptId: customId }));
  ipcMain.handle('ai:custom:results', (e, id) => customResults(id));
  ipcMain.handle('ai:custom:list', () => {
    const ins = currentInsights();
    return Object.values((ins && ins.custom) || {}).map(s => ({ id: s.def.id, name: s.def.name, count: Object.keys(s.results).length }));
  });
  ipcMain.handle('ai:custom:csv', (e, id) => {
    const ins = currentInsights();
    const slot = ins && ins.custom && ins.custom[id];
    if (!slot) return null;
    const q = v => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
    return aiCustom
      .resultsCsvRows(slot.def, slot.results)
      .map(r => r.map(q).join(','))
      .join('\n');
  });
  ipcMain.handle('ai:providers', () => aiProviders.detectAll());
  ipcMain.handle('ai:signin', (e, id) => aiProviders.openSignIn(id));
  ipcMain.handle('ai:cancel', () => aiProviders.cancel('task'));
  ipcMain.handle('ai:run', (e, a) => runTask(a));
  ipcMain.handle('ai:get', () => {
    const a = currentInsights();
    if (!a) return null;
    return {
      summary: withHtml(a.summary),
      meta: a.meta || null,
      qa: (a.qa || []).map(withHtml),
      llms: a.llms || null,
      pages: Object.keys(a.pages || {}).map(Number),
    };
  });
  ipcMain.handle('ai:page:get', (e, id) => {
    const a = currentInsights();
    return a && a.pages[id] ? withHtml(a.pages[id]) : null;
  });

  ipcMain.handle('ai:review:start', (e, o) => startReview(o));
  ipcMain.handle('ai:review:stop', () => {
    stopJob('review');
    return true;
  });
  ipcMain.handle('ai:review:state', () => jobState('review'));
  ipcMain.handle('ai:review:get', (e, id) => {
    const a = currentInsights();
    return a && a.reviews ? a.reviews[id] || null : null;
  });
  ipcMain.handle('ai:reviews:list', () => {
    const reviews = currentInsights() && currentInsights().reviews;
    if (!reviews) return [];
    return Object.entries(reviews).map(([id, x]) => ({
      id: Number(id),
      url: x.url,
      error: x.error,
      ...(x.error ? {} : aiReview.summaryOf(x)),
      thumb: !!(x.screenshots && x.screenshots.desktop),
      at: x.at,
    }));
  });

  ipcMain.handle('ai:trust:start', (e, o) => startTrust(o));
  ipcMain.handle('ai:trust:stop', () => {
    stopJob('trust');
    return true;
  });
  ipcMain.handle('ai:trust:state', () => jobState('trust'));
  ipcMain.handle('ai:trust:get', (e, id) => {
    const a = currentInsights();
    return a && a.trust ? a.trust[id] || null : null;
  });
  ipcMain.handle('ai:trust:list', () => {
    const audits = currentInsights() && currentInsights().trust;
    if (!audits) return [];
    return Object.entries(audits).map(([id, x]) => ({
      id: Number(id),
      url: x.url,
      error: x.error,
      web: x.web,
      ...(x.error ? {} : aiTrust.trustSummary(x)),
      at: x.at,
    }));
  });
  ipcMain.handle('ymyl:page', (e, id) => {
    const c = ctx.crawler;
    const rec = c && c.records[id];
    if (!rec) return null;
    const a = currentInsights() && currentInsights().trust && currentInsights().trust[id];
    return {
      report: ymylReport(rec),
      ai: a && !a.error ? a.ymyl || null : null,
      aiError: a && a.error ? a.error : null,
      aiAt: a && a.at,
      aiProvider: a && a.provider,
    };
  });
  ipcMain.handle('trust:page', (e, id) => {
    const r = ctx.crawler && ctx.crawler.records[id];
    return r ? Object.fromEntries(TRUST_KEYS.map(k => [k, r[k]])) : null;
  });
}

module.exports = { register, cancelAiJobs };
