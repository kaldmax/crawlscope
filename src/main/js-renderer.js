'use strict';
/**
 * Headless JavaScript rendering using a pool of hidden Chromium windows. Besides the rendered DOM,
 * each render can report: console errors and failed requests, mobile layout problems (content wider
 * than the screen, small text, small tap targets), accessibility violations (axe-core), unused CSS and
 * JavaScript (Chrome coverage), and the results of the user's own JavaScript snippets.
 * Rendered pages are untrusted: everything they return is treated as data.
 */
const fs = require('fs');
const { BrowserWindow, session } = require('electron');

const MOBILE = { width: 412, height: 915, deviceScaleFactor: 2.625 };
const DESKTOP = { width: 1366, height: 900, deviceScaleFactor: 1 };

let axeSource = null;
function axe() {
  if (axeSource === null) {
    try {
      axeSource = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
    } catch {
      axeSource = '';
    }
  }
  return axeSource;
}

// Runs inside the page: mobile layout measurements.
const MOBILE_PROBE = `(() => {
  const out = { viewportWidth: window.innerWidth, scrollWidth: Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0) };
  const hidden = cs => cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0;
  let total = 0, small = 0;
  const sizes = new Map();
  if (document.body) {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n = 0;
    while (walker.nextNode() && n++ < 20000) {
      const t = walker.currentNode, len = t.nodeValue.trim().length, el = t.parentElement;
      if (!len || !el || /^(SCRIPT|STYLE|NOSCRIPT)$/.test(el.tagName)) continue;
      let fs = sizes.get(el);
      if (fs === undefined) { const cs = getComputedStyle(el); fs = hidden(cs) ? -1 : parseFloat(cs.fontSize); sizes.set(el, fs); }
      if (fs < 0) continue;
      total += len; if (fs < 12) small += len;
    }
  }
  out.textChars = total; out.smallTextChars = small;
  const sel = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=tab],[onclick]';
  const targets = [];
  for (const el of [...document.querySelectorAll(sel)].slice(0, 2000)) {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    const cs = getComputedStyle(el);
    if (hidden(cs) || cs.pointerEvents === 'none') continue;
    // links inside a sentence are exempt (WCAG 2.5.8)
    const block = el.tagName === 'A' && el.closest('p,li,td,dd,blockquote,figcaption');
    if (block && block.textContent.trim().length > el.textContent.trim().length + 15) continue;
    targets.push({ el, r });
  }
  const tiny = targets.filter(t => t.r.width < 24 || t.r.height < 24);
  out.tapTargets = targets.length;
  out.smallTapTargets = tiny.length;
  out.smallTapSample = tiny.slice(0, 8).map(t => ({
    text: (t.el.innerText || t.el.getAttribute('aria-label') || t.el.getAttribute('title') || t.el.value || t.el.tagName.toLowerCase()).trim().slice(0, 60),
    size: Math.round(t.r.width) + '×' + Math.round(t.r.height),
    html: t.el.outerHTML.slice(0, 160),
  }));
  const wide = [];
  if (out.scrollWidth > out.viewportWidth + 2 && document.body) {
    for (const el of document.body.querySelectorAll('*')) {
      const r = el.getBoundingClientRect();
      if (r.right > out.viewportWidth + 2 && r.width > 0 && r.left < out.viewportWidth) wide.push((el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\\s+/).slice(0, 2).join('.') : '')).slice(0, 80) + ' (' + Math.round(r.width) + 'px)');
      if (wide.length >= 6) break;
    }
  }
  out.wideElements = wide;
  return out;
})()`;

const AXE_RUN = `(async () => {
  const r = await axe.run(document, { resultTypes: ['violations'], runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } });
  return r.violations.map(v => ({ id: v.id, impact: v.impact || 'minor', help: v.help, url: v.helpUrl, tags: v.tags.filter(t => /^wcag\\d/.test(t)).slice(0, 3),
    nodes: v.nodes.length, sample: v.nodes.slice(0, 3).map(n => ({ target: String(n.target && n.target[0] || '').slice(0, 120), html: String(n.html || '').slice(0, 200) })) }));
})()`;

/** Bytes used per script from V8 block coverage (innermost range wins). */
function usedJsBytes(fn, length) {
  if (!length) return 0;
  const used = new Uint8Array(length);
  const ranges = [];
  for (const f of fn) for (const r of f.ranges) ranges.push(r);
  ranges.sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);
  for (const r of ranges) used.fill(r.count > 0 ? 1 : 0, Math.max(0, r.startOffset), Math.min(length, r.endOffset));
  let n = 0;
  for (let i = 0; i < length; i++) n += used[i];
  return n;
}

function createRenderer(size = 2) {
  const ses = session.fromPartition('crawlscope-render');
  // The crawl that is rendering supplies its custom headers and basic auth (for its own site only).
  let headersFor = null;
  const collectors = new Map(); // webContents id → { failed: [] }
  ses.webRequest.onBeforeRequest((details, cb) => cb({ cancel: ['image', 'media', 'font'].includes(details.resourceType) }));
  ses.webRequest.onBeforeSendHeaders((details, cb) => {
    let extra = null;
    try {
      extra = headersFor ? headersFor(details.url) : null;
    } catch {}
    if (extra && extra.Cookie) {
      // keep cookies the page set itself, after the signed-in ones
      const own = details.requestHeaders.Cookie || details.requestHeaders.cookie;
      const names = new Set(extra.Cookie.split(';').map(c => c.split('=')[0].trim()));
      const rest = own ? own.split(';').filter(c => !names.has(c.split('=')[0].trim())) : [];
      extra = { ...extra, Cookie: [extra.Cookie, ...rest.map(c => c.trim())].filter(Boolean).join('; ') };
      delete details.requestHeaders.cookie;
    }
    cb({ requestHeaders: extra ? { ...details.requestHeaders, ...extra } : details.requestHeaders });
  });
  ses.webRequest.onCompleted(d => {
    const c = collectors.get(d.webContentsId);
    if (c && d.statusCode >= 400 && d.resourceType !== 'mainFrame')
      c.failed.push({ url: d.url.slice(0, 300), status: d.statusCode, type: d.resourceType });
  });
  ses.webRequest.onErrorOccurred(d => {
    const c = collectors.get(d.webContentsId);
    if (!c || d.resourceType === 'mainFrame' || /ERR_BLOCKED_BY_CLIENT|ERR_ABORTED/.test(d.error)) return;
    c.failed.push({ url: d.url.slice(0, 300), status: 0, error: d.error, type: d.resourceType });
  });
  ses.setPermissionRequestHandler((wc, perm, cb) => cb(false));
  const idle = [];
  const waiters = [];
  let created = 0;

  function make() {
    created++;
    const w = new BrowserWindow({
      show: false,
      width: DESKTOP.width,
      height: DESKTOP.height,
      webPreferences: {
        session: ses,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        images: false,
      },
    });
    w.webContents.setAudioMuted(true);
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    return w;
  }
  function acquire() {
    if (idle.length) return Promise.resolve(idle.pop());
    if (created < size) return Promise.resolve(make());
    return new Promise(r => waiters.push(r));
  }
  function release(w) {
    if (w.isDestroyed()) {
      created--;
      return;
    }
    const next = waiters.shift();
    if (next) next(w);
    else idle.push(w);
  }
  const withTimeout = (p, ms, what) =>
    Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(what + ' timed out')), ms))]);

  /**
   * Returns the rendered DOM plus two URLs: `loadedUrl` is where the first navigation landed
   * (after any server redirects) and `finalUrl` is where the page was once its scripts had run.
   * When they differ, JavaScript redirected the page. opts.checks: { mobile, axe, coverage, customJs }.
   */
  return async function render(url, opts = {}) {
    const { userAgent, waitMs = 1500, timeoutMs = 20000, device = 'desktop', checks = {} } = opts;
    const w = await acquire();
    const wc = w.webContents;
    const out = { consoleErrors: [], failedRequests: [] };
    const col = { failed: out.failedRequests };
    collectors.set(wc.id, col);
    let loadedUrl = '';
    const onNavigate = (e, navUrl) => {
      if (!loadedUrl) loadedUrl = navUrl;
    };
    const onConsole = d => {
      // Electron 35+: one event object with level ('error'…), message, lineNumber and sourceId
      const isError = d.level === 'error' || d.level === 3;
      if (isError && out.consoleErrors.length < 20)
        out.consoleErrors.push({
          message: String(d.message || '').slice(0, 300),
          source: String(d.sourceId || '').slice(0, 200),
          line: d.lineNumber || 0,
        });
    };
    wc.on('did-navigate', onNavigate);
    wc.on('console-message', onConsole);
    const dbg = wc.debugger;
    const useDbg = device === 'mobile' || checks.coverage;
    const sheets = new Map();
    const onDbg = (e, method, params) => {
      if (method === 'CSS.styleSheetAdded') sheets.set(params.header.styleSheetId, params.header);
    };
    // every DevTools call gets a time limit, so one stuck page cannot hold up the crawl
    const cmd = (method, params) => withTimeout(dbg.sendCommand(method, params), 8000, method);
    try {
      headersFor = opts.headersFor || null;
      if (userAgent) wc.setUserAgent(userAgent);
      if (useDbg) {
        try {
          if (!dbg.isAttached()) dbg.attach('1.3');
          dbg.on('message', onDbg);
          const m = device === 'mobile' ? MOBILE : DESKTOP;
          await cmd('Emulation.setDeviceMetricsOverride', {
            width: m.width,
            height: m.height,
            deviceScaleFactor: m.deviceScaleFactor,
            mobile: device === 'mobile',
          });
          await cmd('Emulation.setTouchEmulationEnabled', { enabled: device === 'mobile' });
          if (checks.coverage) {
            await cmd('Profiler.enable');
            await cmd('Profiler.startPreciseCoverage', { callCount: false, detailed: true });
            // no Debugger domain: with it on, a `debugger;` statement in the page would pause it forever
            await cmd('DOM.enable');
            await cmd('CSS.enable');
            await cmd('CSS.startRuleUsageTracking');
          }
        } catch (e) {
          out.debuggerError = e.message;
        }
      }
      const t0 = Date.now();
      await withTimeout(
        wc.loadURL(url).catch(e => {
          if (!/ERR_ABORTED/.test(e.message)) throw e;
        }),
        timeoutMs,
        'Render',
      );
      out.loadMs = Date.now() - t0;
      await new Promise(r => setTimeout(r, waitMs));
      out.html = await withTimeout(
        wc.executeJavaScript('"<!DOCTYPE html>" + document.documentElement.outerHTML'),
        10000,
        'Reading the page',
      );
      out.finalUrl = wc.getURL();
      out.loadedUrl = loadedUrl;

      if (device === 'mobile' && checks.mobile !== false) {
        try {
          out.mobile = await withTimeout(wc.executeJavaScript(MOBILE_PROBE), 8000, 'Mobile check');
        } catch (e) {
          out.mobileError = e.message;
        }
      }
      if (checks.axe && axe()) {
        try {
          await withTimeout(wc.executeJavaScript(axe() + ';0'), 10000, 'Loading axe-core');
          out.a11y = await withTimeout(wc.executeJavaScript(AXE_RUN), 30000, 'Accessibility check');
        } catch (e) {
          out.a11yError = e.message;
        }
      }
      for (const s of (checks.customJs || []).slice(0, 10)) {
        if (!s || !s.name || !s.code) continue;
        out.custom = out.custom || {};
        try {
          const v = await withTimeout(wc.executeJavaScript(`(async () => { ${s.code}\n})()`), 8000, 'Script');
          out.custom[s.name] = v == null ? '' : typeof v === 'string' ? v.slice(0, 2000) : JSON.stringify(v).slice(0, 2000);
        } catch (e) {
          out.custom[s.name] = '[error] ' + String(e.message || e).slice(0, 200);
        }
      }
      if (checks.coverage && dbg.isAttached() && !out.debuggerError) {
        try {
          const { result } = await cmd('Profiler.takePreciseCoverage');
          const { ruleUsage } = await cmd('CSS.stopRuleUsageTracking');
          const files = [];
          for (const sc of result) {
            if (!/^https?:/.test(sc.url || '')) continue;
            // the script's top-level function covers the whole file
            let length = 0;
            for (const f of sc.functions) for (const r of f.ranges) if (r.endOffset > length) length = r.endOffset;
            files.push({ url: sc.url.slice(0, 300), type: 'js', total: length, unused: length - usedJsBytes(sc.functions, length) });
          }
          const cssUsed = new Map();
          for (const r of ruleUsage)
            if (r.used) cssUsed.set(r.styleSheetId, (cssUsed.get(r.styleSheetId) || 0) + (r.endOffset - r.startOffset));
          // the same stylesheet can be attached more than once: count each file once, with its best usage
          const byUrl = new Map();
          let inline = 0;
          for (const [id, h] of sheets) {
            if (!h.length) continue;
            const key = h.sourceURL || '(inline style ' + ++inline + ')';
            const used = Math.min(h.length, cssUsed.get(id) || 0);
            const cur = byUrl.get(key);
            if (!cur || used > cur.used) byUrl.set(key, { total: h.length, used });
          }
          for (const [url, f] of byUrl) files.push({ url: url.slice(0, 300), type: 'css', total: f.total, unused: f.total - f.used });
          const sum = (t, k) => files.filter(f => f.type === t).reduce((n, f) => n + f[k], 0);
          out.coverage = {
            jsBytes: sum('js', 'total'),
            jsUnused: sum('js', 'unused'),
            cssBytes: sum('css', 'total'),
            cssUnused: sum('css', 'unused'),
            files: files.sort((a, b) => b.unused - a.unused).slice(0, 12),
          };
        } catch (e) {
          out.coverageError = e.message;
        }
      }
      return out;
    } finally {
      wc.removeListener('did-navigate', onNavigate);
      wc.removeListener('console-message', onConsole);
      collectors.delete(wc.id);
      if (useDbg) {
        try {
          dbg.removeListener('message', onDbg);
          dbg.detach();
        } catch {}
      }
      try {
        wc.stop();
      } catch {}
      release(w);
    }
  };
}

module.exports = { createRenderer, usedJsBytes };
