'use strict';
/**
 * Hooks for the automated app test (`npm run smoke`): the app is launched with --smoke=<url>,
 * crawls it, optionally exercises AI / database / import / PDF features, saves screenshots and
 * diagnostics, and quits. Only loaded when --smoke is given.
 *
 * Flags: --shot=<path prefix> --tabs=a,b --render --maxUrls=N --rate=N --scroll=px --pdf=<file>
 *        --ai=tasks --review=N --trust=N --trustWeb=off --trustUrl=text --db=host:port:db:user:pass
 *        --import=files --keywords=a;b --brandTest --restart=<url> --doubleStart=ms --stopAfter=ms
 *        --auth=user:pass (basic auth for the crawled site)
 *        --crashAfter=ms (exit without cleanup) --recover (restore the checkpoint instead of crawling)
 */
const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const { ctx, events, send, args } = require('./state');
const { buildReport, renderPdf } = require('./reports');

const wait = ms => new Promise(r => setTimeout(r, ms));
const js = code =>
  ctx.win.webContents.executeJavaScript(code).catch(e => {
    throw new Error(`${e.message}\n  in: ${String(code).trim().slice(0, 200)}`);
  });
const out = typeof args.shot === 'string' ? args.shot : path.join(process.cwd(), 'screenshot');
const writeJson = (suffix, data) =>
  fs.writeFileSync(`${out}-${suffix}.json`, typeof data === 'string' ? data : JSON.stringify(data, null, 2));

/** Called once the window exists: starts the scripted run when the page has loaded. */
function attach(win) {
  const onLoad = fn => win.webContents.once('did-finish-load', fn);
  if (args.recover) {
    onLoad(async () => {
      const restored = await js(`(async () => {
        const info = await cs.recoveryInfo();
        const r = await cs.recoveryRestore();
        await new Promise(r => setTimeout(r, 500));
        const state = S.state;
        if (state === 'paused') await cs.resume();
        return { info, restore: { ok: r.ok, error: r.error, state: r.state, crawled: r.crawled, queued: r.queued }, uiState: state, rowsAfterRestore: S.rows.length };
      })()`);
      writeJson('recover', restored);
      // a checkpoint of a crawl that had already finished has nothing left to run
      if (!restored.restore.ok || restored.uiState !== 'paused') finish();
    });
  } else {
    onLoad(() =>
      send('smoke:start', {
        url: args.smoke,
        renderJs: !!args.render,
        extra: {
          ...(args.axe ? { renderAxe: true } : {}),
          ...(args.coverage ? { renderCoverage: true } : {}),
          ...(args.device ? { renderDevice: String(args.device) } : {}),
          ...(args.customJs ? { customJsText: String(args.customJs).replace(/\\n/g, '\n') } : {}),
        },
        maxUrls: Number(args.maxUrls) || 0,
        rate: Number(args.rate) || 0,
        auth: args.auth ? String(args.auth).split(':') : null,
      }),
    );
  }
  if (args.aiData) stubAi();
  if (args.doubleStart) onLoad(() => setTimeout(() => js("S.state = 'idle'; start()"), Number(args.doubleStart)));
  if (args.stopAfter) onLoad(() => setTimeout(() => ctx.crawler && ctx.crawler.stop(), Number(args.stopAfter)));
  if (args.crashAfter) onLoad(() => setTimeout(() => app.exit(1), Number(args.crashAfter)));
  events.on('crawl-done', () => setTimeout(finish, 1200));
}

let finished = false;
async function finish() {
  if (finished) return;
  finished = true;
  try {
    await run();
  } catch (e) {
    console.error('SMOKE FAILED', e);
  }
  app.quit();
}

async function run() {
  if (args.ai) writeJson('ai', await js(`window.__smokeAI(${JSON.stringify(String(args.ai).split(','))})`));
  if (args.review) writeJson('review', await runReview());
  if (args.db) writeJson('db', await runDb());
  if (args.import) writeJson('import', await runImport());
  if (args.trust) writeJson('trust', await runTrust());
  if (args.ymyl) writeJson('ymyl', await runYmyl());
  if (args.intCheck) writeJson('intcheck', await runIntCheck());
  if (args.grammar || args.spelling) writeJson('content', await runContentChecks());
  if (args.render) writeJson('rendering', await runRenderingSummary());
  if (args.logs) writeJson('logs', await runLogs());
  if (args.lighthouse) writeJson('lighthouse', await runLighthouse());
  if (args.compareUrl) writeJson('compare', await runCompare());
  if (args.schedule) writeJson('schedule', await runSchedule());
  if (args.login) writeJson('login', await runLogin());
  if (args.accounts) writeJson('accounts', await runAccounts());
  if (args.aiData) writeJson('ai-data', await runAiData());
  if (args.tech) writeJson('tech', await runTech());
  if (args.comp) writeJson('comp', await runComp());
  if (args.update) writeJson('update', await runUpdate());
  if (args.compFile) writeJson('comp-run', await runCompFile(args.compFile));
  if (args.configPane) {
    // screenshot of one Configuration pane, e.g. --configPane=integrations
    await js(`openConfig(${JSON.stringify(String(args.configPane))}); true`);
    await wait(2500);
    ctx.win.webContents.invalidate();
    await wait(300);
    fs.writeFileSync(`${out}-config-${args.configPane}.png`, (await ctx.win.webContents.capturePage()).toPNG());
  }
  if (args.brandTest) await js(BRAND_TEST);
  if (args.pdf) fs.writeFileSync(String(args.pdf), await renderPdf(buildReport({ pdf: true })));
  await screenshots();
  writeJson('diag', await js(DIAGNOSTICS));
  const errors = await js('JSON.stringify(window.__errors || [])');
  if (args.restart) writeJson('restart', await runRestart());
  if (args.links) writeJson('links', await runLinks());
  writeJson('errors', errors);
}

async function screenshots() {
  const tabs = String(args.tabs || 'dashboard,internal,ai,aiready,issues,structure').split(',');
  for (const tab of tabs) {
    await js(`window.__smoke && window.__smoke(${JSON.stringify(tab)})`);
    await wait(700);
    if (args.scroll) {
      await js(
        `(() => { const v = document.querySelector('#modal .panes') || document.querySelector('#customView'); if (v) v.scrollTop = ${Number(args.scroll)}; })()`,
      );
      await wait(300);
    }
    ctx.win.webContents.invalidate();
    await wait(500);
    const img = await ctx.win.webContents.capturePage();
    fs.writeFileSync(`${out}-${tab.replace(/[^\w-]+/g, '_')}.png`, img.toPNG());
  }
}

// What rendering found: issue counts and one example of each kind of finding.
function runRenderingSummary() {
  const c = ctx.crawler;
  const pages = c.records.filter(r => r.state === 'done' && r.internal && r.kind === 'html' && r.status === 200);
  const issues = {};
  for (const r of pages)
    for (const i of r.issues || []) if (/^(render_|mobile_|a11y_|unused_|amp_|lh_|cwv_)/.test(i)) issues[i] = (issues[i] || 0) + 1;
  const pick = (f, map) => {
    const r = pages.find(f);
    return r ? { url: r.url, ...map(r) } : null;
  };
  return {
    pages: pages.length,
    rendered: pages.filter(r => r.rendered).length,
    renderErrors: pages
      .filter(r => r.renderError)
      .map(r => r.renderError)
      .slice(0, 5),
    issues,
    diff: pick(
      r => r.renderDiff && Object.keys(r.renderDiff.changed).length,
      r => ({ changed: r.renderDiff.changed, jsOnly: r.renderDiff.jsOnlyLinks }),
    ),
    jsOnly: pick(
      r => r.jsOnlyLinks > 0,
      r => ({ n: r.jsOnlyLinks, sample: r.renderDiff.jsOnlySample.slice(0, 3) }),
    ),
    consoleError: pick(
      r => r.renderConsoleErrors > 0,
      r => ({ errors: r.renderErrorSample.slice(0, 2), failed: r.renderFailedSample.slice(0, 2) }),
    ),
    mobile: pick(
      r => r.mobileChecked,
      r => ({
        overflow: r.mobileOverflowPx,
        smallText: r.mobileSmallTextPct,
        smallTargets: r.mobileSmallTargets,
        of: r.mobileTapTargets,
        tap: (r.mobileTapSample || []).slice(0, 3),
        wide: r.mobileWideElements,
      }),
    ),
    a11y: pick(
      r => r.a11yChecked,
      r => ({
        crit: r.a11yCritical,
        serious: r.a11ySerious,
        rules: (r.a11yViolations || []).map(v => v.impact + ' ' + v.id + ' ×' + v.nodes),
      }),
    ),
    a11yError: (pages.find(r => r.a11yError) || {}).a11yError,
    coverage: pick(
      r => r.coverage,
      r => ({ js: [r.jsUnusedBytes, r.coverage.jsBytes], css: [r.cssUnusedBytes, r.coverage.cssBytes], top: r.coverage.files.slice(0, 3) }),
    ),
    custom: pick(
      r => r.customJs,
      r => r.customJs,
    ),
    amp: pages
      .filter(r => r.amphtml || r.isAmp)
      .slice(0, 3)
      .map(r => ({ url: r.url, amphtml: r.amphtml, isAmp: r.isAmp, problems: r.ampProblems })),
    detail: { a11y: null },
  };
}

// A stand-in AI for the AI-and-data screens, so the test needs no AI account and costs nothing.
function stubAi() {
  const ai = require('./ai-providers');
  ai.detectAll = async () =>
    ['anthropic', 'gemini'].map(id => ({ id, name: id, installed: true, signedIn: true, api: true, via: 'test stand-in' }));
  ai.complete = async (id, { system, prompt }) => {
    await wait(150);
    let text;
    if (/member of the public/.test(system))
      text =
        id === 'gemini'
          ? 'For this, many people use Acme. Another good option is CrawlScope Test Site, see http://localhost:4791/about.'
          : 'Acme is the best known choice.';
    else if (/"images"/.test(system)) text = '{"images":[{"n":1,"alt":"Team photo at the office"}]}';
    else if (/Choices: ([^,\n]+)/.test(prompt)) text = `{"answer":"${prompt.match(/Choices: ([^,\n]+)/)[1]}","note":"stand-in answer"}`;
    else text = '{"answer":"A short stand-in answer","note":""}';
    return { text, sources: id === 'gemini' ? [{ url: 'https://acme.com/review' }] : [], provider: id, model: 'stub', ms: 150 };
  };
}

// The Competitors tab: a comparison saved, run twice without AI, and every section shown.
async function runComp() {
  const port = new URL(String(args.smoke)).port;
  const shot = async name => {
    await wait(700);
    ctx.win.webContents.invalidate();
    await wait(300);
    fs.writeFileSync(`${out}-${name}.png`, (await ctx.win.webContents.capturePage()).toPNG());
  };
  const until = async (expr, ms = 60000) => {
    for (let t = 0; t < ms; t += 250) {
      if (await js(`(() => { try { return !!(${expr}); } catch (e) { return false; } })()`)) return true;
      await wait(250);
    }
    return false;
  };
  const r = {};
  await js(`setTab('competitors'); true`);
  await until(`document.querySelector('.comp')`);
  await shot('comp-empty');
  const urls = [`http://localhost:${port}/about`, `http://127.0.0.1:${port}/`, `http://127.0.0.1:${port}/contact`];
  const saved = await js(
    `cs.compSaveSet({ name: 'Smoke comparison', keyword: 'fixture site', mySite: 'localhost', urls: ${JSON.stringify(urls.join('\n'))} })`,
  );
  r.saved = saved.ok;
  for (let i = 0; i < 2; i++) {
    await js(
      `compGo('board', ${JSON.stringify(saved.set.id)}); cs.compStart({ setId: ${JSON.stringify(saved.set.id)}, provider: '' }).then(x => { COMP.prog = { setId: ${JSON.stringify(saved.set.id)}, step: 'crawl', done: 0, total: 3 }; return x; })`,
    );
    r['done' + i] = await until(`!COMP.prog && COMP.run && COMP.runs.length === ${i + 1}`, 60000);
  }
  r.leader = await js('COMP.run.result.leader');
  r.sites = await js('COMP.run.result.sites.map(s => s.site + ":" + s.score + (s.mine ? " (you)" : ""))');
  r.trendRuns = await js('COMP.trend.runs.length');
  r.pagesOk = await js('COMP.run.result.pages.map(p => p.ok)');
  for (const sec of ['board', 'beat', 'pages', 'keywords', 'advice', 'report']) {
    await js(`compGo(${JSON.stringify(sec)}); true`);
    await shot('comp-' + sec);
    await js(
      `(document.getElementById('customView').closest('.custom-wrap, .main-view, section') || document.getElementById('customView')).scrollTop = 0; document.querySelector('.comp-secs').scrollIntoView(); true`,
    );
    await shot('comp-' + sec + '-2');
  }
  // the audit report is shown in the app (the section last opened)
  r.reportInApp = await js(
    `(() => { const h = document.querySelector('#compReport'); const t = h && h.shadowRoot ? h.shadowRoot.textContent : ''; return ['Where competitors beat you', 'Action plan', 'Scoreboard'].every(x => t.includes(x)); })()`,
  );
  await js(`COMP.edit = { ...COMP.sets[0] }; compGo(); true`);
  await shot('comp-edit');
  // leave nothing behind in the database
  await js(`Promise.all(COMP.runs.map(x => cs.compDeleteRun(x.id)))`);
  await js(`cs.compDeleteSet(${JSON.stringify(saved.set.id)})`);
  return r;
}

// A real comparison from a file ({ id, name, keyword, mySite, urls }), with the connected AI.
async function runCompFile(file) {
  const set = JSON.parse(fs.readFileSync(file, 'utf8'));
  const shot = async name => {
    await wait(700);
    ctx.win.webContents.invalidate();
    await wait(300);
    fs.writeFileSync(`${out}-${name}.png`, (await ctx.win.webContents.capturePage()).toPNG());
  };
  const until = async (expr, ms) => {
    for (let t = 0; t < ms; t += 500) {
      if (await js(`(() => { try { return !!(${expr}); } catch (e) { return false; } })()`)) return true;
      await wait(500);
    }
    return false;
  };
  await until('typeof AIUI !== "undefined" && AIS.providers', 20000);
  await js(`setTab('competitors'); true`);
  const saved = await js(`cs.compSaveSet(${JSON.stringify(set)})`);
  if (!saved.ok) return { error: saved.error };
  await js(
    `(async () => { await compLoad(${JSON.stringify(saved.set.id)}); await compRun(${JSON.stringify(saved.set.id)}); compGo('board'); })(); true`,
  );
  const done = await until(`!COMP.prog && COMP.run && COMP.run.set_id === ${JSON.stringify(saved.set.id)}`, 600000);
  const r = await js('COMP.run');
  for (const sec of ['board', 'beat', 'pages', 'keywords', 'advice', 'report']) {
    await js(`compGo(${JSON.stringify(sec)}); true`);
    await shot('comprun-' + sec);
    await js(`document.querySelector('.comp-secs').scrollIntoView(); true`);
    await shot('comprun-' + sec + '-2');
  }
  return { done, ai: await js('AIUI.ready() ? AIUI.name() : null'), run: r };
}

// The Technical tab: every section, a product feed and a redirect map checked against the test site.
// Updates against a local test server: a signed required update blocks the window, the download is
// verified, a tampered installer and a tampered manifest are refused. Nothing is installed.
async function runUpdate() {
  const http = require('http');
  const crypto = require('crypto');
  const M = require('../core/update-manifest');
  const updater = require('./updater');
  const k = M.keyPair();
  const payload = crypto.randomBytes(300000);
  const key = `${process.platform}-${process.arch}`;
  const sha = crypto.createHash('sha256').update(payload).digest('hex');
  let manifest = M.sign(
    {
      version: '9.9.0',
      minVersion: '9.0.0',
      notes: 'Faster crawls\nNew competitor report',
      files: { [key]: { url: 'CrawlScope-9.9.0.bin', sha256: sha, size: payload.length } },
    },
    k.privateKey,
  );
  let body = payload;
  const srv = http.createServer((req, res) => {
    if (req.url.startsWith('/latest.json')) return res.end(JSON.stringify(manifest));
    if (req.url.startsWith('/CrawlScope-9.9.0.bin')) return res.end(body);
    res.statusCode = 404;
    res.end();
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${srv.address().port}/`;
  const shot = async name => {
    await wait(600);
    ctx.win.webContents.invalidate();
    await wait(300);
    fs.writeFileSync(`${out}-${name}.png`, (await ctx.win.webContents.capturePage()).toPNG());
  };
  const steps = {};
  try {
    steps.required = (await updater.check({ url, key: k.publicKey, current: '1.0.0' })).state;
    await wait(500);
    steps.blocked = await js(`!!document.querySelector('#updGate.upd-block #updGo')`);
    await shot('update-required');
    const ok = await updater.install({ dryRun: true });
    steps.downloaded = ok.ok && ok.verified && fs.statSync(ok.file).size === payload.length;
    // a changed installer: the checksum does not match
    body = Buffer.concat([payload.subarray(0, 1000), Buffer.from('changed'), payload.subarray(1007)]);
    const bad = await updater.install({ dryRun: true });
    steps.tamperedFileRefused = !bad.ok && /checksum/.test(bad.error);
    // a changed manifest: the signature does not match, nothing is blocked
    manifest = { ...manifest, minVersion: '9.9.0' };
    steps.tamperedManifest = (await updater.check({ url, key: k.publicKey, current: '1.0.0' })).state;
    await wait(300);
    steps.unblocked = await js(`!document.querySelector('#updGate')`);
    // an optional update shows a notice
    manifest = M.sign({ ...manifest, minVersion: '0.1.0' }, k.privateKey);
    steps.optional = (await updater.check({ url, key: k.publicKey, current: '1.0.0' })).state;
    await wait(300);
    steps.notice = await js(`!!document.querySelector('#updGate.upd-note')`);
    await shot('update-available');
    // the server is down: nothing is blocked
    srv.close();
    steps.offline = (await updater.check({ url, key: k.publicKey, current: '1.0.0' })).state;
  } finally {
    srv.close();
  }
  return steps;
}

async function runTech() {
  const base = String(args.smoke).replace(/\/$/, '');
  const shot = async name => {
    await wait(700);
    ctx.win.webContents.invalidate();
    await wait(300);
    fs.writeFileSync(`${out}-${name}.png`, (await ctx.win.webContents.capturePage()).toPNG());
  };
  const until = async (expr, ms = 30000) => {
    for (let t = 0; t < ms; t += 250) {
      if (await js(`(() => { try { return !!(${expr}); } catch (e) { return false; } })()`)) return true;
      await wait(250);
    }
    return false;
  };
  const r = {};
  await until('S.result && S.result.technical', 60000);
  r.probe = await js('S.result.technical.probe');
  r.params = await js('S.result.technical.params.map(p => p.name + ":" + p.urls)');
  for (const sec of ['overview', 'params', 'products']) {
    await js(`techGo(${JSON.stringify(sec)}); true`);
    await shot('tech-' + sec);
  }
  const feed = `<rss xmlns:g="http://base.google.com/ns/1.0"><channel>
    <item><g:id>1</g:id><g:title>About</g:title><g:link>${base}/about</g:link><g:price>10 USD</g:price></item>
    <item><g:id>2</g:id><g:title>Gone</g:title><g:link>${base}/no-such-product</g:link><g:price>5 USD</g:price></item></channel></rss>`;
  r.feed = await js(
    `cs.techFeed({ name: 'smoke-feed.xml', text: ${JSON.stringify(feed)} }).then(x => x.ok ? { items: x.report.items, ok: x.report.ok, notCrawled: x.report.notCrawled } : x.error)`,
  );
  await js(`techGo('feed'); true`);
  await shot('tech-feed');
  await js(`techGo('redirects'); true`);
  await until(`document.querySelector('#techMap')`);
  const map = [`${base}/old-1, ${base}/about`, `${base}/old-2, ${base}/about`, `${base}/about, ${base}/contact`].join('\n');
  await js(
    `document.querySelector('#techMap').value = ${JSON.stringify(map)}; document.querySelector('[data-act="red-run"]').click(); true`,
  );
  r.redirectsDone = await until(`TECH.state && TECH.state.redirects && !TECH.prog`, 30000);
  r.redirects = await js(
    'TECH.state.redirects.results.map(x => ({ from: x.from.replace(/^https?:\\/\\/[^/]+/, ""), ok: x.ok, problems: x.problems }))',
  );
  await shot('tech-redirects');
  return r;
}

async function runAiData() {
  const shot = async name => {
    await wait(600);
    ctx.win.webContents.invalidate();
    await wait(300);
    fs.writeFileSync(`${out}-${name}.png`, (await ctx.win.webContents.capturePage()).toPNG());
  };
  const until = async (expr, ms = 60000) => {
    for (let t = 0; t < ms; t += 250) {
      const v = await js(`(() => { try { return !!(${expr}); } catch (e) { return 'ERR ' + e; } })()`);
      if (typeof v === 'string') throw new Error(`${v}\n  in: ${expr}`);
      if (v) return true;
      await wait(250);
    }
    return false;
  };
  // runs statements in the page and reports the error message if one throws
  const run = async code => {
    const x = await js(`(async () => { try { ${code}; return {}; } catch (e) { return { err: String((e && e.stack) || e) }; } })()`);
    if (x.err) throw new Error(`${x.err}\n  in: ${code.trim().slice(0, 160)}`);
  };
  const r = {};
  await run(`S.cfg.aiProvider = 'anthropic'; AIS.providers = null; cs.aiProviders().then(p => (AIS.providers = p)); true`);
  await until('AIS.providers');
  // custom prompt: page type on 6 pages
  await run(`setTab('aicustom')`);
  await until(`document.querySelector('[data-preset="classify"]')`);
  await run(`document.querySelector('[data-preset="classify"]').click()`);
  await until(`document.querySelector('#cuRun')`);
  await run(`document.querySelector('#cuMax').value = 6; document.querySelector('#cuRun').click()`);
  await until('CU.st && CU.st.finished');
  await wait(800);
  await until(`document.querySelectorAll('#customView tbody tr').length > 0`, 10000);
  r.customRows = await js(`document.querySelectorAll('#customView tbody tr').length`);
  r.customFirst = await js(`(document.querySelector('#customView tbody tr td:nth-child(2)') || {}).textContent`);
  r.promptsSaved = await js('(S.cfg.aiCustomPrompts || []).length');
  await shot('ai-custom');
  // alt text on pages with images
  await run(`document.querySelector('[data-preset="alt"]').click()`);
  await until(`document.querySelector('#cuRun')`);
  await run(
    `document.querySelector('#cuScope').value = 'all'; document.querySelector('#cuMax').value = 30; document.querySelector('#cuRun').click()`,
  );
  await until('CU.st && CU.st.finished && !CU.st.running');
  await wait(800);
  r.altRows = await js(
    `[...document.querySelectorAll('#customView tbody tr')].map(t => t.textContent).filter(t => /Team photo/.test(t)).length`,
  );
  // AI visibility
  await run(`setTab('aivis')`);
  await until(`document.querySelector('#visBrands')`);
  await run(`
    document.querySelector('#visBrands').value = 'CrawlScope Test Site';
    document.querySelector('#visDomain').value = 'localhost';
    document.querySelector('#visQs').value = 'What is the best test site?\\nWhere can I test a crawler?';
    document.querySelector('#visComp').value = 'Acme (acme.com)';
    document.querySelector('#visBrands').dispatchEvent(new Event('input'));
    document.querySelectorAll('[data-vprov]').forEach(x => { x.checked = true; x.dispatchEvent(new Event('change')); });
    document.querySelector('#visRun').click()`);
  await until('VIS.st && VIS.st.finished');
  await until('VIS.run && VIS.run.summary', 15000);
  await wait(800);
  r.visibility = await js(`({ ...VIS.run.summary, byQuestion: undefined, byProvider: undefined })`);
  r.visCells = await js(`document.querySelectorAll('.vis-cell').length`);
  await shot('ai-visibility');
  await run(`document.querySelector('.vis-cell').click()`);
  await shot('ai-visibility-answer');
  return r;
}

// Accounts and projects through the real screens: register, create two projects, crawl in one,
// switch, come back to find the crawl again, sign out and in. Run with CRAWLSCOPE_DB_SCHEMA set to
// a throwaway schema, so test accounts stay out of the real one.
async function runAccounts() {
  const shot = async name => {
    await wait(500);
    ctx.win.webContents.invalidate();
    await wait(300);
    fs.writeFileSync(`${out}-${name}.png`, (await ctx.win.webContents.capturePage()).toPNG());
  };
  const until = async (expr, ms = 60000) => {
    for (let t = 0; t < ms; t += 250) {
      if (await js(`!!(${expr})`)) return true;
      await wait(250);
    }
    return false;
  };
  const fill = (sel, v) => `document.querySelector(${JSON.stringify(sel)}).value = ${JSON.stringify(v)};`;
  const steps = {};
  await until(`document.querySelector('#gate .gate-tabs')`);
  await shot('gate-signin');
  await js(
    `Gate.view = 'register'; Gate.drawAuth(); ${fill('#gName', 'Test Person')}${fill('#gEmail', 'smoke@example.test')}${fill('#gPass', 'smoke test password 1')}${fill('#gPass2', 'smoke test password 1')} document.querySelector('#gate form').requestSubmit(); true`,
  );
  // after sign-up: company name and the tools to connect
  steps.setupShown = await until(`document.querySelector('#gSetup')`);
  await js(`${fill('#suName', 'Smoke Agency')}${fill('#suSite', 'agency.example.test')} true`);
  await shot('gate-setup');
  await js(`document.querySelector('#gSetup').requestSubmit(); true`);
  steps.registered = await until(`document.querySelector('#gNew')`);
  steps.brandSaved = await js(`S.cfg.brandName === 'Smoke Agency'`);
  await shot('gate-projects');
  await js(
    `${fill('#gpName', 'Fixture site')}${fill('#gpSite', String(args.smoke))} document.querySelector('#gNew').requestSubmit(); true`,
  );
  // the new project asks for its keyword and competitors
  steps.onboardShown = await until(`document.querySelector('#gOnb')`);
  const site = String(args.smoke);
  const other = site.replace('localhost', '127.0.0.1');
  await js(
    `${fill('#obKw', 'running shoes')}${fill('#obKws', 'trail shoes')}${fill('#obPage', site)}${fill('#obComp', other + 'about')} true`,
  );
  await shot('gate-onboarding');
  await js(`document.querySelector('#gOnb').requestSubmit(); true`);
  steps.projectOpen = await until(`document.querySelector('#gate').hidden && !document.querySelector('#projChip').hidden`);
  steps.openedOnDashboard = await until(`S.tab === 'project' && document.querySelector('.pd-hero')`, 10000);
  steps.onboardSaved = await js(
    `S.cfg.keywords === 'running shoes\\ntrail shoes' && S.cfg.aiVis.domain === 'localhost' && S.cfg.brandName === 'Smoke Agency'`,
  );
  steps.onboardSet = await js(`cs.compSets().then(r => (r.sets || []).map(x => x.keyword + ' · ' + x.urls.length))`);
  await shot('project-dashboard-empty');
  await js(`S.cfg.maxUrls = 30; saveCfg(); urlEl.value = ${JSON.stringify(String(args.smoke))}; start(); true`);
  steps.crawled = await until(`S.state === 'finished' || S.state === 'completed'`, 90000);
  await wait(2500); // auto-save to the database and the project's last crawl
  steps.rowsA = await js('S.rows.length');
  await shot('project-open');
  // crawl again with a smaller limit: two sessions, the second different from the first
  await js(`S.cfg.maxUrls = 12; saveCfg(); start(); true`);
  await until(`S.state === 'running'`, 10000);
  steps.crawled2 = await until(`S.state === 'finished' || S.state === 'completed'`, 90000);
  await wait(2500);
  steps.rows2 = await js('S.rows.length');
  await js(`setTab('progress'); true`);
  await until(`document.querySelectorAll('.pg-sessions tbody tr').length >= 2`, 15000);
  steps.sessions = await js(`[...document.querySelectorAll('.pg-sessions tbody tr')].map(t => t.innerText.replace(/\\s+/g, ' ').trim())`);
  await shot('progress-sessions');
  await js(`setTab('project'); true`);
  steps.dashboardKpis = await until(`document.querySelectorAll('.pd-kpi').length >= 5`, 15000);
  await shot('project-dashboard');
  await js(
    `document.getElementById('customView').scrollTop = 900; (document.querySelector('.pg-sessions') || document.body).scrollIntoView(); true`,
  );
  await shot('project-dashboard-2');
  // open the first (older) session: its rows come back
  await js(`document.querySelector('.pg-sessions [data-open]').click(); true`);
  steps.openedFirst = await until(`S.rows.length === ${Number(steps.rowsA)}`, 15000);
  steps.rowsOpened = await js('S.rows.length');
  await js(`setTab('progress'); true`);
  await until(`document.querySelector('.pg-sessions .pg-open')`, 10000);
  steps.openMarked = await js(`document.querySelector('.pg-sessions .pg-open').innerText.includes('open now')`);
  await js(`S.cfg.maxUrls = 30; saveCfg(); true`);
  // a second project starts empty
  await js(`Gate.switchProject(); true`);
  await until(`document.querySelector('#gNew')`);
  await js(
    `${fill('#gpName', 'Second site')}${fill('#gpSite', 'https://second.example.test/')} document.querySelector('#gNew').requestSubmit(); true`,
  );
  await until(`document.querySelector('#gOnb')`);
  await js(`document.querySelector('#obSkip').click(); true`);
  await until(`document.querySelector('#gate').hidden`);
  await wait(800);
  steps.rowsB = await js('S.rows.length');
  steps.urlB = await js('urlEl.value');
  steps.maxUrlsB = await js('S.cfg.maxUrls');
  // back to the first: its crawl and settings come back
  await js(`Gate.switchProject(); true`);
  await until(`document.querySelector('.gx-tile[data-id]')`);
  await shot('gate-two-projects');
  steps.projectList = await js(`[...document.querySelectorAll('.gx-tile .gx-name')].map(b => b.textContent)`);
  await js(`[...document.querySelectorAll('.gx-tile[data-id]')].find(b => b.textContent.includes('Fixture site')).click(); true`);
  await until(`document.querySelector('#gate').hidden`);
  await until('S.rows.length > 0', 15000);
  steps.rowsBack = await js('S.rows.length');
  steps.maxUrlsBack = await js('S.cfg.maxUrls');
  steps.history = await js(`cs.dbSites().then(r => r.sites || r)`);
  await js('Gate.menu(); true');
  await shot('project-menu');
  await js(`document.querySelector('#modal').classList.remove('show'); Gate.signOut(); true`);
  steps.signedOut = await until(`document.querySelector('#gate .gate-tabs')`);
  await js(
    `${fill('#gEmail', 'smoke@example.test')}${fill('#gPass', 'wrong password here')} document.querySelector('#gate form').requestSubmit(); true`,
  );
  await wait(1200);
  steps.wrongPassword = await js(`document.querySelector('#gErr').textContent`);
  await js(`${fill('#gPass', 'smoke test password 1')} document.querySelector('#gate form').requestSubmit(); true`);
  steps.signedBackIn = await until(`document.querySelectorAll('.gx-tile[data-id]').length === 2`);
  return steps;
}

// Signs in to the test site's account area in the sign-in window (with the test site's own
// test account), then crawls the area with that session.
async function runLogin() {
  const { BrowserWindow } = require('electron');
  const { AUTH } = require('../../test/fixture-server');
  const base = String(args.smoke).replace(/\/$/, '');
  const opened = await js(`cs.loginOpen({ url: ${JSON.stringify(base + '/account/login')} })`);
  await wait(1500);
  const lw = BrowserWindow.getAllWindows().find(w => w !== ctx.win);
  await lw.webContents.executeJavaScript(
    `document.querySelector('[name=user]').value=${JSON.stringify(AUTH.user)};document.querySelector('[name=pass]').value=${JSON.stringify(AUTH.pass)};document.querySelector('form').submit();true`,
  );
  await wait(1500);
  const landed = lw.webContents.getURL();
  const status = await js('cs.loginDone()');
  await wait(500);
  const { Crawler } = require('../core/crawler');
  const session = require('./crawl-session');
  const cfg = { startUrl: base + '/account/', maxUrls: 10, checkExternal: false, crawlSitemaps: false, includePatterns: ['/account/'] };
  const c = new Crawler(cfg, session.crawlerOpts(cfg));
  await c.start();
  const saved = JSON.stringify(c.serialize());
  return {
    opened,
    landed,
    status,
    pages: c.records.map(r => ({ url: r.url.replace(base, ''), state: r.state, status: r.status, title: r.title })),
    cookieValueInSavedCrawl: /sid=ok/.test(saved),
  };
}

// Two scheduled runs of the test site: the first is the baseline, the second is compared with it.
// Email goes to a JSON transport and the webhook to a list, so nothing leaves the computer.
async function runSchedule() {
  const sched = require('./scheduler');
  const seo = require('./seo-tools');
  const integ = require('./integrations');
  const sent = { email: [], webhook: [] };
  const realEmail = seo.sendEmail;
  seo.sendEmail = async m => {
    const info = await realEmail(m, { jsonTransport: true });
    const j = JSON.parse(info.message);
    sent.email.push({ to: j.to, subject: j.subject, text: j.text, htmlBytes: (j.html || '').length });
  };
  seo.notify = async t => sent.webhook.push(t);
  integ.set('smtp', {
    host: 'smtp.example.test',
    port: '587',
    user: 'tester',
    key: 'not-a-real-password',
    from: 'crawlscope@example.test',
    to: 'alerts@example.test',
  });
  integ.set('slack', { key: 'https://hooks.example.test/x' });
  const url = String(args.smoke);
  let r = sched.save({
    url,
    name: 'Test site',
    every: 'daily',
    time: '06:00',
    rules: 'new_4xx > 0\nhealth_drop > 5\nissue:broken_links > 0',
    notifyWhen: 'always',
    channels: { desktop: false, email: true, webhook: true },
    config: { ...ctx.crawler.config, maxUrls: 50 },
  });
  const id = r[0].id;
  await sched.runNow(id);
  const until = async () => {
    for (let i = 0; i < 600; i++) {
      const s = sched.publicList()[0];
      if (!s.running && !s.queued && s.last && s.runs.length >= want) return s;
      await wait(200);
    }
  };
  let want = 1;
  const first = await until();
  want = 2;
  sched.runNow(id);
  const second = await until();
  await js(`Schedules.open()`);
  await wait(600);
  const s = sched.publicList()[0];
  const files = require('fs').readdirSync(s.folder);
  return { first: first && first.last, second: second && second.last, nextRun: new Date(s.nextRun).toString(), files, sent };
}

// Crawls another address through the Compare tab, as a user would, and returns what it found
function runCompare() {
  const o = JSON.stringify({ url: String(args.compareUrl), mapRules: args.map ? String(args.map) : '' });
  return js(`Compare.run('crawl', Object.assign(${o}, { rules: Compare.defaults.rules })).then(() => {
    const r = Compare.state.result;
    if (!r || r.error) return { error: r && r.error };
    return { counts: r.cmp.counts, metrics: r.cmp.metrics, mapping: r.cmp.mapping, failed: r.verdict.failed.map(f => f.text + ' = ' + f.actual),
      issuesChanged: r.cmp.issues.filter(i => i.change !== 'same').map(i => i.id + ':' + i.change), sample: r.cmp.pages.removed.slice(0, 3).concat(r.cmp.pages.added.slice(0, 3)) };
  })`);
}

async function runLogs() {
  const r = await require('./ipc/logs').importLogs({ paths: String(args.logs).split(','), replace: true });
  const s = ctx.crawler.site.logSummary;
  const recs = ctx.crawler.records;
  const issues = {};
  for (const x of recs) for (const i of x.issues || []) if (i.startsWith('log_')) issues[i] = (issues[i] || 0) + 1;
  const flags = (ctx.result.issues || []).filter(i => i.id.startsWith('log_')).map(i => i.id + ':' + i.count);
  return {
    import: { ok: r.ok, error: r.error, files: r.files, lines: r.lines, botHits: r.botHits, verify: r.verify },
    summary: s && {
      ...s,
      waste: s.waste.slice(0, 5),
      logOnly: s.logOnly.slice(0, 5),
      googleErrors: s.googleErrors.slice(0, 5),
      bots: s.bots.map(b => ({ name: b.name, hits: b.hits, verified: b.verified, fake: b.fake, unknown: b.unknown })),
    },
    issues,
    flags,
    wasted: recs
      .filter(x => (x.issues || []).includes('log_google_wasted'))
      .map(x => ({
        url: x.url,
        status: x.status,
        kind: x.kind,
        indexable: x.indexable,
        why: x.indexabilityStatus,
        logGoogle: x.logGoogle,
      })),
    sample: recs
      .filter(x => x.logHits)
      .slice(0, 3)
      .map(x => ({ url: x.url, logHits: x.logHits, logGoogle: x.logGoogle, logAi: x.logAi, last: x.logLastGoogle, seen: x.logBotsSeen })),
  };
}

async function runLighthouse() {
  return js(`(async () => {
    const r = await cs.lighthouseRun({ max: ${Number(args.lighthouse)}, strategy: 'mobile' });
    return { r, sample: S.rows.filter(x => x.lhPerformance != null).slice(0, 3).map(x => ({ url: x.url, perf: x.lhPerformance })) };
  })()`);
}

// Link buttons: a copy click inside a drill-down row must copy, not drill down.
function runLinks() {
  return js(`(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const rec = S.rows.find(r => /\\/stories$/.test(r.url)) || S.rows[0];
    Explorer.open(rec.id); await wait(800);
    const panel = document.querySelector('#explorer');
    const title = () => panel.querySelector('h3') && panel.querySelector('h3').textContent;
    const before = title();
    const rows = panel.querySelectorAll('.ex-t tr.click').length;
    const btn = panel.querySelector('.ex-t tr.click [data-lk-copy]');
    const openBtn = panel.querySelector('.ex-t tr.click [data-lk-open]');
    btn.click(); await wait(400);
    const toasts = [...document.querySelectorAll('.toast')].map(t => t.textContent).slice(-2);
    const afterCopy = title();
    panel.querySelector('.ex-t tr.click .ex-title').click(); await wait(600);
    const afterRow = title();
    Explorer.close && Explorer.close();
    return { rows, before, afterCopy, afterRow, copied: btn.dataset.lkCopy, openTarget: openBtn && openBtn.dataset.lkOpen, btnText: btn.textContent, toasts,
      gridUrlCellsWithButtons: document.querySelectorAll('.g-cell .lk-acts').length, detailsLinks: document.querySelectorAll('#detail a.lk-a').length };
  })()`);
}

function runReview() {
  return js(`(async () => {
    S.cfg.aiReviewMax = ${Number(args.review)}; S.cfg.aiConcurrency = 2;
    if (!AIUI.ready()) await AIUI.refreshProviders();
    await AIUI.startReview();
    const t0 = Date.now();
    while (!(AIS.review && AIS.review.finished) && Date.now() - t0 < 1200000) await new Promise(r => setTimeout(r, 1000));
    return { review: AIS.review, list: await cs.reviewsList(), secs: Math.round((Date.now() - t0) / 1000) };
  })()`);
}

function runDb() {
  const [host, port, database, user, password] = String(args.db).split(':');
  const conn = { host, port: Number(port), database, user, password, ssl: 'disable', schema: 'crawlscope' };
  return js(
    `(async () => { const c = await cs.dbConnect(${JSON.stringify(conn)}); if (!c.ok) return c; const s = await cs.dbSave({}); return { c, s }; })()`,
  );
}

async function runImport() {
  const keywords = args.keywords ? `S.cfg.keywords = ${JSON.stringify(String(args.keywords).replace(/;/g, '\n'))}; saveCfg();` : '';
  const r = await js(
    `(async () => { ${keywords} const r = await cs.dataImport({ paths: ${JSON.stringify(String(args.import).split(','))} }); await new Promise(r => setTimeout(r, 1500)); return r; })()`,
  );
  return { added: r.added, error: r.error, summary: r.state && r.state.summary };
}

// YMYL: counts by level / category, optionally an AI rating of the N highest-impact pages
function runYmyl() {
  const n = Number(args.ymyl) || 0;
  return js(`(async () => {
    const pages = S.rows.filter(r => r.pageType);
    const ym = pages.filter(r => r.ymylLevel && r.ymylLevel !== 'none');
    const tally = k => ym.reduce((m, r) => ((m[r[k]] = (m[r[k]] || 0) + 1), m), {});
    const types = pages.reduce((m, r) => ((m[r.pageType] = (m[r.pageType] || 0) + 1), m), {});
    let job = null, secs = 0;
    if (${n} > 0) {
      S.cfg.trustMax = ${n}; S.cfg.aiConcurrency = 2; ${args.provider ? `S.cfg.aiProvider = ${JSON.stringify(String(args.provider))}; S.cfg.aiModel = '';` : ''} S.cfg.trustWeb = ${args.trustWeb === 'off' ? 'false' : 'true'};
      if (!AIUI.ready()) await AIUI.refreshProviders();
      const t0 = Date.now();
      await YmylUI.rateAll();
      await new Promise(r => setTimeout(r, 1500));
      while (TS.job && TS.job.running && Date.now() - t0 < 1800000) await new Promise(r => setTimeout(r, 1000));
      job = TS.job; secs = Math.round((Date.now() - t0) / 1000);
    }
    const sample = ym.slice().sort((a, b) => (a.ymylScore ?? 100) - (b.ymylScore ?? 100)).slice(0, 5)
      .map(r => ({ url: decodeURI(r.url), level: r.ymylLevel, cat: r.ymylCategory, score: r.ymylScore, failed: r.ymylFailed, ai: r.aiTrust && r.aiTrust.ymyl }));
    const rated = S.rows.filter(r => r.aiTrust && r.aiTrust.ymyl);
    const one = rated[0] ? await cs.ymylPage(rated[0].id) : null;
    const failures = ((await cs.trustList()) || []).filter(x => x.error).map(x => x.error).slice(0, 3);
    return { failures, pages: pages.length, ymyl: ym.length, levels: tally('ymylLevel'), categories: tally('ymylCategory'), types, sample, job, secs,
      aiSample: one && one.ai ? { url: decodeURI(rated[0].url), rating: one.ai.rating, harm: one.ai.harm, quality: one.ai.quality, summary: one.ai.summary, recs: one.ai.recommendations.slice(0, 3) } : null };
  })()`);
}

// Spelling (from the crawl) and, with --grammar=N, a LanguageTool run on N pages
function runContentChecks() {
  const n = Number(args.grammar) || 0;
  return js(`(async () => {
    const t0 = Date.now();
    if (${n} > 0) {
      const r = await cs.grammarRun({ max: ${n} });
      if (r && !r.ok) return { error: r.error };
      await new Promise(r => setTimeout(r, 1500));
    }
    const pages = S.rows.filter(r => r.internal && r.kind === 'html' && r.status === 200);
    const sp = pages.filter(r => r.spellingChecked);
    const words = {};
    sp.forEach(r => (r.spellingWords || []).forEach(w => (words[w.word] = (words[w.word] || 0) + w.count)));
    const gr = pages.filter(r => r.grammarChecked);
    const issues = (S.result ? S.result.issues : []).filter(i => /spelling|grammar/.test(i.id)).map(i => [i.id, i.count]);
    const det = await cs.issueLinks('grammar_errors');
    return { secs: Math.round((Date.now() - t0) / 1000), pages: pages.length, spellChecked: sp.length, pagesWithTypos: sp.filter(r => r.spellingErrors).length,
      topWords: Object.entries(words).sort((a, b) => b[1] - a[1]).slice(0, 25), vocabulary: ((S.result && S.result.site.spellingVocabulary) || []).slice(0, 15),
      grammarChecked: gr.length, grammarErrors: gr.reduce((n, r) => n + (r.grammarErrors || 0), 0), issues,
      grammarSample: det ? det.rows.slice(0, 8).map(x => [x.word, x.message, x.replacements]) : null,
      topics: (() => { const t = S.result && S.result.site.topics; if (!t) return null; const nm = id => { const r = S.byId.get(id); return r ? decodeURI(r.url).replace(/^https?:\\/\\/[^/]+/, '') : id; };
        return { pages: t.pages, clusters: t.clusters.length, unclustered: t.unclustered, top: t.clusters.slice(0, 12).map(c => c.label + ' (' + c.size + ')'),
          pairs: t.pairs.length, pairSample: t.pairs.slice(0, 6).map(p => [nm(p.a), nm(p.b), p.sim]), opps: t.opportunities.length, oppSample: t.opportunities.slice(0, 6).map(o => [nm(o.from), nm(o.to), o.sim]) }; })() };
  })()`);
}

// Integrations: save a deliberately invalid key in this throwaway profile and check each provider rejects it cleanly.
function runIntCheck() {
  return js(`(async () => {
    const out = {};
    for (const id of ${JSON.stringify(String(args.intCheck).split(','))}) {
      await cs.intSave({ id, values: { key: 'crawlscope-invalid-test-key' } });
      const list = await cs.intList();
      out[id] = { masked: list[id].fields.key, test: await cs.intTest(id) };
      await cs.intSave({ id, values: { key: '' } });
    }
    out.leaksKey = JSON.stringify(await cs.intList()).includes('invalid-test');
    return out;
  })()`);
}

function runTrust() {
  const max = Number(args.trust);
  const ids = args.trustUrl
    ? `S.rows.filter(r => r.url.includes(${JSON.stringify(String(args.trustUrl))})).slice(0, ${max}).map(r => r.id)`
    : 'null';
  return js(`(async () => {
    S.cfg.trustMax = ${max}; S.cfg.aiConcurrency = 2; S.cfg.trustWeb = ${args.trustWeb === 'off' ? 'false' : 'true'};
    ${args.trustUrl ? "S.cfg.trustScope = 'all';" : ''}
    if (!AIUI.ready()) await AIUI.refreshProviders();
    const ids = ${ids};
    await TrustUI.start(ids && ids.length ? ids : null);
    const t0 = Date.now();
    await new Promise(r => setTimeout(r, 1500));
    while (TS.job && TS.job.running && Date.now() - t0 < 1800000) await new Promise(r => setTimeout(r, 1000));
    return { job: TS.job, list: await cs.trustList(), secs: Math.round((Date.now() - t0) / 1000) };
  })()`);
}

/** Starts a second crawl from the UI after the first has finished, and records what the UI went through. */
function runRestart() {
  return js(`(async () => {
    const before = { state: S.state, rows: S.rows.length };
    document.querySelector('#url').value = ${JSON.stringify(String(args.restart))};
    const btn = document.querySelector('#btnStart'); before.disabled = btn.disabled; let err = null; try { await start(); } catch (e) { err = e.message + ' | ' + (e.stack || '').split('\\n').slice(0, 4).join(' / '); } before.err = err;
    const seen = []; for (let k = 0; k < 450; k++) { const v = S.state + ':' + S.rows.length; if (seen[seen.length - 1] !== v) seen.push(v); await new Promise(r => setTimeout(r, 100)); } before.seen = seen; before.startUrl = S.rows[0] && S.rows.map(r => r.url).slice(0, 3);
    return { before, after: { state: S.state, rows: S.rows.length, first: S.rows[0] && S.rows[0].url }, errors: window.__errors || [] };
  })()`);
}

const BRAND_TEST = `S.cfg.brandName = 'Acme Digital'; S.cfg.brandWebsite = 'acme.example'; S.cfg.brandClient = 'Example Client'; S.cfg.brandColor = '#7c3aed'; S.cfg.brandLogo = 'data:image/svg+xml;base64,' + btoa('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="60"><rect width="60" height="60" rx="12" fill="#7c3aed"/><text x="74" y="40" font-family="Helvetica" font-size="28" font-weight="700" fill="#1e1b4b">Acme Digital</text></svg>'); syncBrand(); true`;

const DIAGNOSTICS = `JSON.stringify({
  state: S.state,
  status: getComputedStyle(document.querySelector('#status')).display,
  statusHtml: document.querySelector('#status').outerHTML.slice(0, 300),
  rows: document.querySelectorAll('.g-row').length,
  crawled: S.rows.length,
  tab: document.querySelector('.tab.active') && document.querySelector('.tab.active').textContent,
  issues: S.result ? S.result.issues.map(i => i.id) : [],
  appPage: (() => { const r = S.rows.find(x => x.url.endsWith('/app')); return r && { rendered: r.rendered, renderTime: r.renderTime, wordCount: r.wordCount, rawWordCount: r.rawWordCount, jsDependency: r.jsDependency, h1: r.h1, title: r.title, geo: r.ai && r.ai.geo }; })(),
  jsRedirect: (() => { const r = S.rows.find(x => x.url.endsWith('/js-redirect')); return r && { jsRedirectUrl: r.jsRedirectUrl, rendered: r.rendered, title: r.title, issues: r.issues }; })(),
  members: (() => { const r = S.rows.find(x => x.url.endsWith('/members/')); return r && { status: r.status, rendered: r.rendered, title: r.title, wordCount: r.wordCount }; })(),
})`;

module.exports = { attach };
