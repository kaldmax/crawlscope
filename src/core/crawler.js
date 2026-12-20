'use strict';
/**
 * CrawlScope crawl engine. Pure Node (no Electron dependency) so it can run
 * headless for tests; JS rendering is injected through opts.renderPage.
 */
const { EventEmitter } = require('events');
const zlib = require('zlib');
const robotsParser = require('robots-parser');
const { analyzeHtml } = require('./analyzer');
const { normalizeUrl, rootDomain, sleep, wordsOf } = require('./utils');
const { USER_AGENTS, ROBOTS_TOKENS } = require('./aibots');
const { analyzePageAI } = require('./ai');

/**
 * Sites that refuse or time out on crawlers (or are blocked on some networks) although their links
 * work for people: links to them are not checked and count as working. Editable in Configuration.
 */
const ASSUME_OK_DOMAINS = [
  't.me',
  'telegram.me',
  'telegram.dog',
  'wa.me',
  'api.whatsapp.com',
  'chat.whatsapp.com',
  'linkedin.com',
  'instagram.com',
  'facebook.com',
  'fb.com',
  'x.com',
  'twitter.com',
  'tiktok.com',
  'snapchat.com',
].join('\n');

/** Domains from a list (one per line or comma-separated; URLs and "www." are tidied). */
function domainList(text) {
  return String(text || '')
    .split(/[\s,]+/)
    .map(d =>
      d
        .trim()
        .toLowerCase()
        .replace(/^[a-z]+:\/\//, '')
        .replace(/^\*?\.?(www\.)?/, '')
        .replace(/[/:?#].*$/, ''),
    )
    .filter(d => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d));
}

const DEFAULT_CONFIG = {
  mode: 'spider', // spider | list | sitemap
  startUrl: '',
  listUrls: [],
  sitemapUrl: '',
  maxUrls: 10000,
  maxDepth: 20,
  concurrency: 5,
  maxUrlsPerSecond: 0,
  retries: 3, // retry 429 / 502 / 503 / 504 with back-off
  autoThrottle: true, // slow down automatically when the server pushes back
  timeoutMs: 20000,
  maxRedirects: 10,
  maxPageSizeMb: 15,
  userAgentPreset: 'crawlscope',
  userAgent: '',
  robotsToken: '',
  robotsOverride: '',
  segmentsText: '', // URL segments, "Name: pattern" per line (see segments.js)
  acceptLanguage: 'en-US,en;q=0.9',
  respectRobots: true,
  followNofollow: false,
  crawlSubdomains: false,
  treatWwwAsSame: true,
  checkExternal: true,
  assumeOkDomains: ASSUME_OK_DOMAINS,
  checkImages: true,
  checkResources: false,
  crawlCanonicals: true,
  crawlAmp: true,
  crawlHreflang: true,
  crawlPagination: true,
  crawlSitemaps: true,
  includePatterns: [],
  excludePatterns: [],
  stripQuery: false,
  ignoreParams: ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid', 'fbclid', 'msclkid'],
  renderJs: false,
  renderDevice: 'mobile', // Google indexes the mobile version of pages
  renderAxe: false, // accessibility audit (axe-core) on rendered pages
  renderCoverage: false, // unused CSS / JavaScript
  customJsText: '',
  customJs: [], // [{ name, code }] run in each rendered page; the return value becomes a column
  renderWaitMs: 1500,
  customHeaders: {},
  basicAuthUser: '',
  basicAuthPass: '',
  customSearch: [],
  customExtraction: [],
  thresholds: {
    titleMax: 60,
    titleMin: 30,
    titlePxMax: 561,
    descMax: 155,
    descMin: 70,
    descPxMax: 985,
    h1Max: 70,
    lowWords: 200,
    slowMs: 1000,
    urlMax: 115,
    deepDepth: 4,
    maxOutlinks: 150,
    largeImageKb: 100,
    staleMonths: 12,
  },
};

const KEEP_HEADERS = [
  'content-type',
  'content-length',
  'content-encoding',
  'cache-control',
  'expires',
  'last-modified',
  'etag',
  'server',
  'x-robots-tag',
  'link',
  'location',
  'strict-transport-security',
  'content-security-policy',
  'x-content-type-options',
  'x-frame-options',
  'referrer-policy',
  'permissions-policy',
  'vary',
  'age',
  'x-cache',
  'cf-cache-status',
  'set-cookie',
  'content-language',
  'x-powered-by',
];

const LOGOUT_RE = /[/?&=_-](log-?out|log-?off|sign-?out|signoff|logout\.php|wp-login\.php\?action=logout)([/?&#.]|$)/i;

function kindFromType(ct, url) {
  ct = (ct || '').toLowerCase();
  if (ct.includes('html')) return 'html';
  if (ct.startsWith('image/')) return 'image';
  if (ct.includes('css')) return 'css';
  if (ct.includes('javascript') || ct.includes('ecmascript')) return 'js';
  if (ct.includes('pdf')) return 'pdf';
  if (!ct && url) {
    if (/\.(png|jpe?g|gif|webp|avif|svg|ico|bmp)(\?|$)/i.test(url)) return 'image';
    if (/\.css(\?|$)/i.test(url)) return 'css';
    if (/\.m?js(\?|$)/i.test(url)) return 'js';
    if (/\.pdf(\?|$)/i.test(url)) return 'pdf';
  }
  return 'other';
}

/** Origin of the start URL as typed (with or without https://). */
function startOrigin(u) {
  try {
    return new URL(/^https?:\/\//i.test(u) ? u : 'https://' + u).origin;
  } catch {
    return '';
  }
}

/** What JavaScript changed: SEO fields that differ, and links that only exist after rendering. */
function renderDiff(rawA, ren) {
  const a = rawA.data,
    b = ren.data;
  const fields = [
    ['title', 'Title'],
    ['metaDescription', 'Meta description'],
    ['canonical', 'Canonical'],
    ['metaRobots', 'Meta robots'],
    ['h1', 'H1'],
    ['lang', 'Language'],
  ];
  const val = (d, k) => (Array.isArray(d[k]) ? d[k][0] || '' : d[k] || '');
  const changed = {};
  for (const [k, label] of fields)
    if (val(a, k) !== val(b, k)) changed[k] = { label, raw: String(val(a, k)).slice(0, 300), rendered: String(val(b, k)).slice(0, 300) };
  const rawLinks = new Set(rawA.links.map(l => l.url));
  const jsOnly = [...new Set(ren.links.filter(l => !rawLinks.has(l.url)).map(l => l.url))];
  const st = d => (d.schemaTypes || []).slice().sort().join(', ');
  if (st(a) !== st(b)) changed.schemaTypes = { label: 'Structured data', raw: st(a), rendered: st(b) };
  const hl = d => (d.hreflang || []).length;
  if (hl(a) !== hl(b)) changed.hreflang = { label: 'Hreflang links', raw: String(hl(a)), rendered: String(hl(b)) };
  return {
    changed,
    rawWords: a.wordCount || 0,
    renderedWords: b.wordCount || 0,
    rawLinks: rawLinks.size,
    renderedLinks: new Set(ren.links.map(l => l.url)).size,
    jsOnlyLinks: jsOnly.length,
    jsOnlySample: jsOnly.slice(0, 15),
  };
}

/** Custom JavaScript snippets: "// name: Column" starts each one (or config.customJs as [{ name, code }]). */
function parseCustomJs(c) {
  const out = (c.customJs || []).filter(s => s && s.name && s.code);
  let cur = null;
  for (const line of String(c.customJsText || '').split('\n')) {
    const m = line.match(/^\s*\/\/\s*name\s*:\s*(.+)$/i);
    if (m) {
      cur = { name: m[1].trim().slice(0, 60), code: '' };
      out.push(cur);
    } else if (cur) cur.code += line + '\n';
  }
  return out.filter(s => s.code.trim()).slice(0, 10);
}

/** Keeps what the browser reported about a rendered page. */
function storeRenderChecks(rec, r) {
  const errs = r.consoleErrors || [];
  const failed = r.failedRequests || [];
  rec.renderConsoleErrors = errs.length;
  rec.renderErrorSample = errs.slice(0, 10);
  rec.renderFailedRequests = failed.length;
  rec.renderFailedSample = failed.slice(0, 10);
  rec.renderLoadMs = r.loadMs;
  if (r.mobile) {
    const m = r.mobile;
    rec.mobileChecked = true;
    rec.mobileOverflowPx = Math.max(0, m.scrollWidth - m.viewportWidth);
    rec.mobileSmallTextPct = m.textChars ? Math.round((m.smallTextChars / m.textChars) * 100) : 0;
    rec.mobileSmallTargets = m.smallTapTargets;
    rec.mobileTapTargets = m.tapTargets;
    rec.mobileTapSample = m.smallTapSample;
    rec.mobileWideElements = m.wideElements;
  }
  if (r.a11y) {
    rec.a11yChecked = true;
    rec.a11yViolations = r.a11y;
    const n = imp => r.a11y.filter(v => v.impact === imp).reduce((s, v) => s + v.nodes, 0);
    rec.a11yCritical = n('critical');
    rec.a11ySerious = n('serious');
    rec.a11yModerate = n('moderate');
    rec.a11yMinor = n('minor');
    rec.a11yRules = r.a11y.length;
  } else if (r.a11yError) rec.a11yError = r.a11yError;
  if (r.coverage) {
    rec.coverage = r.coverage;
    rec.jsUnusedBytes = r.coverage.jsUnused;
    rec.cssUnusedBytes = r.coverage.cssUnused;
    rec.jsUnusedPct = r.coverage.jsBytes ? Math.round((r.coverage.jsUnused / r.coverage.jsBytes) * 100) : 0;
    rec.cssUnusedPct = r.coverage.cssBytes ? Math.round((r.coverage.cssUnused / r.coverage.cssBytes) * 100) : 0;
  }
  if (r.custom) rec.customJs = r.custom;
}

class Crawler extends EventEmitter {
  constructor(config, opts = {}) {
    super();
    this.config = Object.assign({}, DEFAULT_CONFIG, config || {});
    this.config.thresholds = Object.assign({}, DEFAULT_CONFIG.thresholds, (config || {}).thresholds || {});
    this.config.urlOpts = { stripQuery: this.config.stripQuery, ignoreParams: this.config.ignoreParams };
    this.renderPage = opts.renderPage || null;
    // signed-in crawls: a function giving the Cookie header for a URL. Kept out of the config,
    // so session cookies never end up in saved crawl files.
    this.cookiesFor = opts.cookiesFor || null;
    this.records = [];
    this.byUrl = new Map();
    this.links = [];
    this.queue = [];
    this.qHead = 0;
    this.sitemapQueue = [];
    this.robots = new Map();
    this.site = {
      startUrl: '',
      origin: '',
      host: '',
      robotsTxt: null,
      robotsStatus: null,
      sitemaps: [],
      sitemapUrls: [],
      llmsTxt: null,
      llmsFullTxt: null,
      startedAt: null,
      finishedAt: null,
    };
    this.sitemapSet = new Set();
    this.state = 'idle';
    this.active = 0;
    this.internalCount = 0;
    this.nextSlot = 0;
    this._pauseWaiters = [];
    this._running = false;
    this._restored = false;
    this.ua = this.config.userAgent || USER_AGENTS[this.config.userAgentPreset] || USER_AGENTS.crawlscope;
    this.robotsToken = this.config.robotsToken || ROBOTS_TOKENS[this.config.userAgentPreset] || 'CrawlScope';
    this.includeRe = (this.config.includePatterns || [])
      .filter(Boolean)
      .map(p => safeRe(p))
      .filter(Boolean);
    this.excludeRe = (this.config.excludePatterns || [])
      .filter(Boolean)
      .map(p => safeRe(p))
      .filter(Boolean);
    this.assumeOk = domainList(this.config.assumeOkDomains);
  }

  /** An external link to a site that blocks crawlers: counted as working without a request. */
  isAssumedOk(url) {
    if (!this.assumeOk.length) return false;
    let host;
    try {
      host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    } catch {
      return false;
    }
    return this.assumeOk.some(d => host === d || host.endsWith('.' + d));
  }

  /* ------------------------------------------------------------------ */
  stats() {
    let crawled = 0;
    for (const r of this.records) if (r.state === 'done') crawled++;
    const queued = this.queue.length - this.qHead + this.sitemapQueue.length;
    return {
      state: this.state,
      crawled,
      queued,
      total: this.records.length,
      active: this.active,
      throttled: this.throttled || 0,
      paceMs: Math.round(this.adaptiveGap || 0),
      elapsedMs: this.site.startedAt ? Date.now() - this.site.startedAt : 0,
    };
  }

  isInternal(url) {
    let h;
    try {
      h = new URL(url).hostname.toLowerCase();
    } catch {
      return false;
    }
    if (this.config.mode !== 'spider' && this.listHosts) return this.listHosts.has(h) || this.listHosts.has(rootDomain(h));
    if (h === this.site.host) return true;
    const root = rootDomain(this.site.host);
    if (this.config.treatWwwAsSame && rootDomain(h) === root) return true;
    if (this.config.crawlSubdomains && (h === root || h.endsWith('.' + root))) return true;
    return false;
  }

  passesFilters(url) {
    if (this.includeRe.length && !this.includeRe.some(r => r.test(url))) return false;
    if (this.excludeRe.some(r => r.test(url))) return false;
    // while signed in, following a "log out" link would end the session
    if (this.cookiesFor && !this.config.followLogoutLinks && LOGOUT_RE.test(url)) return false;
    return true;
  }

  cookieHeader(url) {
    if (!this.cookiesFor || !this.isInternal(url)) return null;
    try {
      return this.cookiesFor(url) || null;
    } catch {
      return null;
    }
  }

  getOrCreate(url, depth, expected) {
    let rec = this.byUrl.get(url);
    if (rec) {
      if (depth != null && (rec.depth == null || depth < rec.depth) && rec.state !== 'done') rec.depth = depth;
      return rec;
    }
    const internal = this.isInternal(url);
    rec = {
      id: this.records.length,
      url,
      internal,
      depth,
      expected: expected || 'page',
      state: 'new',
      kind: null,
      status: null,
      statusText: '',
      inSitemap: this.sitemapSet.has(url),
    };
    this.records.push(rec);
    this.byUrl.set(url, rec);
    return rec;
  }

  enqueue(rec, prioritySitemap = false) {
    if (rec.state !== 'new') return false;
    if (rec.internal && rec.expected === 'page') {
      if (this.internalCount >= this.config.maxUrls) return false;
      this.internalCount++;
    }
    rec.state = 'queued';
    (prioritySitemap ? this.sitemapQueue : this.queue).push(rec.id);
    return true;
  }

  addLink(from, toUrl, info, depth) {
    const exp = info.type === 'image' ? 'image' : info.type === 'css' || info.type === 'js' || info.type === 'iframe' ? 'resource' : 'page';
    const to = this.getOrCreate(toUrl, null, exp);
    if (to.state !== 'done' && depth != null && (to.depth == null || depth < to.depth)) to.depth = depth;
    this.links.push({
      from: from.id,
      to: to.id,
      type: info.type,
      anchor: info.anchor || '',
      alt: info.alt || '',
      nofollow: !!info.nofollow,
      inContent: !!info.inContent,
      nonDescriptive: !!info.nonDescriptive,
      targetBlankUnsafe: !!info.targetBlankUnsafe,
    });
    return to;
  }

  /* ------------------------------------------------------------------ */
  async start() {
    const c = this.config;
    this.state = 'running';
    this.site.startedAt = Date.now();
    this.emit('state', this.state);
    try {
      if (c.mode === 'spider') {
        const start = normalizeUrl(/^https?:\/\//i.test(c.startUrl) ? c.startUrl : 'https://' + c.startUrl);
        if (!start) throw new Error('Invalid start URL');
        const u = new URL(start);
        Object.assign(this.site, { startUrl: start, origin: u.origin, host: u.hostname.toLowerCase() });
        await this.loadSiteFiles(u.origin);
        const rec = this.getOrCreate(start, 0, 'page');
        rec.internal = true;
        this.enqueue(rec);
      } else {
        let urls = c.listUrls || [];
        if (c.mode === 'sitemap') {
          const sm = normalizeUrl(c.sitemapUrl);
          if (!sm) throw new Error('Invalid sitemap URL');
          const u = new URL(sm);
          Object.assign(this.site, { startUrl: u.origin + '/', origin: u.origin, host: u.hostname.toLowerCase() });
          await this.loadSiteFiles(u.origin, [sm]);
          urls = [...this.sitemapSet];
        }
        urls = urls.map(x => normalizeUrl(/^https?:\/\//i.test(x) ? x : 'https://' + x)).filter(Boolean);
        if (!urls.length) throw new Error('No valid URLs to crawl');
        this.listHosts = new Set();
        urls.forEach(x => {
          const h = new URL(x).hostname.toLowerCase();
          this.listHosts.add(h);
          this.listHosts.add(rootDomain(h));
        });
        if (c.mode === 'list') {
          const u = new URL(urls[0]);
          Object.assign(this.site, { startUrl: urls[0], origin: u.origin, host: u.hostname.toLowerCase() });
          await this.loadSiteFiles(u.origin, null, true);
        }
        for (const x of urls) {
          const r = this.getOrCreate(x, 0, 'page');
          r.internal = true;
          this.enqueue(r);
        }
      }
    } catch (e) {
      this.state = 'error';
      this.emit('error', e);
      this.emit('state', this.state);
      return;
    }
    await this.run();
  }

  /** Runs the workers until the queue is empty or the crawl is stopped. */
  async run() {
    if (this._running) return;
    this._running = true;
    const n = Math.max(1, Math.min(50, Number(this.config.concurrency) || 5));
    await Promise.all(Array.from({ length: n }, () => this.worker()));
    this._running = false;
    if (this.state !== 'stopped') this.state = 'finished';
    this.site.finishedAt = Date.now();
    this.emit('state', this.state);
    this.emit('done');
  }

  pause() {
    if (this.state === 'running') {
      this.state = 'paused';
      this.emit('state', this.state);
    }
  }

  resume() {
    if (this.state !== 'paused') return;
    this.state = 'running';
    this.emit('state', this.state);
    this._wakeWorkers();
    // a crawl restored from a checkpoint has no workers yet
    if (!this._running) this.run();
  }

  stop() {
    if (this.state !== 'running' && this.state !== 'paused') return;
    this.state = 'stopped';
    this._wakeWorkers();
    this.emit('state', this.state);
    // a restored crawl that was never resumed has no workers to finish it
    if (this._restored && !this._running) {
      this.site.finishedAt = Date.now();
      this.emit('done');
    }
  }

  /** Every paused worker waits on its own promise; wake them all. */
  _wakeWorkers() {
    const waiters = this._pauseWaiters;
    this._pauseWaiters = [];
    for (const wake of waiters) wake();
  }

  nextItem() {
    if (this.qHead < this.queue.length) {
      const id = this.queue[this.qHead++];
      if (this.qHead > 5000 && this.qHead * 2 > this.queue.length) {
        this.queue = this.queue.slice(this.qHead);
        this.qHead = 0;
      }
      return this.records[id];
    }
    if (this.sitemapQueue.length) {
      if (this.active === 0) this.sitemapPhase = true;
      if (this.sitemapPhase) return this.records[this.sitemapQueue.shift()];
    }
    return null;
  }

  async worker() {
    while (this.state === 'running' || this.state === 'paused') {
      if (this.state === 'paused') {
        await new Promise(r => this._pauseWaiters.push(r));
        continue;
      }
      const rec = this.nextItem();
      if (!rec) {
        if (this.active === 0 && this.qHead >= this.queue.length && !this.sitemapQueue.length) break;
        await sleep(40);
        continue;
      }
      const gap0 = this.config.maxUrlsPerSecond > 0 ? 1000 / this.config.maxUrlsPerSecond : 0;
      if (gap0 > 0 || this.adaptiveGap > 0) {
        const gap = Math.max(gap0, this.adaptiveGap || 0);
        const now = Date.now();
        const wait = Math.max(0, this.nextSlot - now);
        this.nextSlot = Math.max(now, this.nextSlot) + gap;
        if (wait) await sleep(wait);
      }
      this.active++;
      try {
        await this.process(rec);
      } catch (e) {
        rec.status = 0;
        rec.statusText = 'Error: ' + (e.message || e);
        rec.state = 'done';
        this.finishRecord(rec);
      } finally {
        this.active--;
      }
    }
  }

  /* ------------------------------------------------------------------ */
  async getRobots(origin) {
    if (this.robots.has(origin)) return this.robots.get(origin);
    // a custom robots.txt from Configuration replaces the live one for the crawled site only
    if (this.config.robotsOverride && origin === startOrigin(this.config.startUrl)) {
      const text = String(this.config.robotsOverride);
      const p = Promise.resolve({ status: 200, text, custom: true, parser: robotsParser(origin + '/robots.txt', text) });
      this.robots.set(origin, p);
      return p;
    }
    const p = (async () => {
      try {
        const res = await this.request(origin + '/robots.txt', 'GET', { readBody: true, maxBytes: 512 * 1024 });
        const text = res.status === 200 ? res.text : '';
        return { status: res.status, text, parser: robotsParser(origin + '/robots.txt', text || '') };
      } catch (e) {
        return { status: 0, text: '', parser: robotsParser(origin + '/robots.txt', '') };
      }
    })();
    this.robots.set(origin, p);
    return p;
  }

  async loadSiteFiles(origin, explicitSitemaps, skipSitemaps) {
    const rb = await this.getRobots(origin);
    this.site.robotsCustom = !!rb.custom;
    this.site.robotsTxt = rb.text;
    this.site.robotsStatus = rb.status;
    // llms.txt (GEO)
    for (const [key, file] of [
      ['llmsTxt', '/llms.txt'],
      ['llmsFullTxt', '/llms-full.txt'],
    ]) {
      try {
        const r = await this.request(origin + file, 'GET', { readBody: true, maxBytes: 2 * 1024 * 1024 });
        const isText = r.status === 200 && !/html/i.test(r.headers['content-type'] || '');
        this.site[key] = {
          url: origin + file,
          status: r.status,
          found: isText,
          size: isText ? r.text.length : 0,
          text: isText ? r.text.slice(0, 20000) : '',
        };
      } catch (e) {
        this.site[key] = { url: origin + file, status: 0, found: false, size: 0, text: '' };
      }
    }
    // A made-up URL that cannot exist: a site that answers it with 200 serves soft 404s for every missing page.
    try {
      const probeUrl = origin + '/crawlscope-missing-page-' + Math.random().toString(36).slice(2, 10);
      const r = await this.request(probeUrl, 'GET', { readBody: true, maxBytes: 2 * 1024 * 1024 });
      const probe = { url: probeUrl, status: r.status, location: r.headers.location || '' };
      if (r.status === 200 && /html/i.test(r.headers['content-type'] || '') && r.text) {
        const { data } = analyzeHtml(r.text, probeUrl, { headers: r.headers, config: this.config });
        Object.assign(probe, { title: data.title, simhash: data.simhash, contentHash: data.contentHash, words: data.wordCount });
      }
      this.site.notFoundProbe = probe;
    } catch {
      this.site.notFoundProbe = null;
    }
    // robots.txt summary
    const lines = (rb.text || '')
      .split(/\r?\n/)
      .map(l => l.replace(/#.*/, '').trim())
      .filter(Boolean);
    this.site.robotsInfo = {
      url: origin + '/robots.txt',
      status: rb.status,
      found: rb.status === 200,
      size: (rb.text || '').length,
      userAgents: [...new Set(lines.filter(l => /^user-agent\s*:/i.test(l)).map(l => l.split(':').slice(1).join(':').trim()))],
      disallowRules: lines.filter(l => /^disallow\s*:\s*\S/i.test(l)).length,
      declaredSitemaps: rb.parser.getSitemaps() || [],
      blocksAll: !rb.parser.isAllowed(origin + '/', this.robotsToken),
    };
    this.emit('site');
    if (skipSitemaps) return;
    if (!explicitSitemaps && !this.config.crawlSitemaps) return;
    const declared = explicitSitemaps || [...new Set(rb.parser.getSitemaps() || [])];
    // When robots.txt lists no sitemap, probe the common locations until one works.
    const probes = declared.length
      ? []
      : ['/sitemap.xml', '/sitemap_index.xml', '/sitemap-index.xml', '/wp-sitemap.xml', '/sitemap.xml.gz', '/sitemap/sitemap.xml'].map(
          x => origin + x,
        );
    this.site.sitemapSource = explicitSitemaps ? 'explicit' : declared.length ? 'robots.txt' : 'auto-discovered';
    let sitemaps = declared.length ? declared : probes.splice(0, 1);
    const seen = new Set();
    let budget = 60;
    while (sitemaps.length && budget-- > 0) {
      const sm = sitemaps.shift();
      if (seen.has(sm)) continue;
      seen.add(sm);
      const entry = { url: sm, status: null, type: 'urlset', urlCount: 0, error: '' };
      this.site.sitemaps.push(entry);
      const probeFailed = () => {
        if (!declared.length && !this.sitemapSet.size && probes.length && !this.site.sitemaps.some(e => !e.error)) {
          this.site.sitemaps.pop();
          sitemaps.push(probes.shift());
        }
      };
      try {
        const r = await this.request(sm, 'GET', { readBody: true, maxBytes: 60 * 1024 * 1024, binary: true });
        entry.status = r.status;
        if (r.status !== 200) {
          entry.error = 'HTTP ' + r.status;
          probeFailed();
          continue;
        }
        let buf = r.buffer;
        if (buf[0] === 0x1f && buf[1] === 0x8b) buf = zlib.gunzipSync(buf);
        const xml = buf.toString('utf8');
        const locs = [...xml.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]]+?)\s*(?:\]\]>)?\s*<\/loc>/gi)].map(m =>
          m[1].replace(/&amp;/g, '&'),
        );
        if (/<sitemapindex/i.test(xml)) {
          entry.type = 'index';
          entry.urlCount = locs.length;
          sitemaps.push(...locs);
        } else if (/<urlset/i.test(xml)) {
          entry.urlCount = locs.length;
          for (const l of locs) {
            const n = normalizeUrl(l, undefined, this.config.urlOpts);
            if (n) this.sitemapSet.add(n);
          }
        } else {
          entry.error = 'Not a valid XML sitemap';
          probeFailed();
        }
      } catch (e) {
        entry.error = e.message;
        probeFailed();
      }
    }
    if (!this.site.sitemaps.length && !declared.length)
      this.site.sitemaps.push({
        url: origin + '/sitemap.xml',
        status: 404,
        type: 'urlset',
        urlCount: 0,
        error: 'No sitemap found (robots.txt lists none; tried common locations)',
      });
    this.site.sitemapUrls = [...this.sitemapSet];
    this.emit('site');
    if (this.config.mode === 'spider') {
      for (const u of this.sitemapSet) {
        if (!this.isInternal(u) || !this.passesFilters(u)) continue;
        const r = this.getOrCreate(u, null, 'page');
        r.inSitemap = true;
        this.enqueue(r, true);
      }
    }
  }

  /** Basic auth for the crawled site only (never sent to other hosts). */
  authHeader(url) {
    const c = this.config;
    if (!c.basicAuthUser || !this.isInternal(url)) return null;
    return 'Basic ' + Buffer.from(c.basicAuthUser + ':' + (c.basicAuthPass || '')).toString('base64');
  }

  /**
   * The custom headers and basic auth this crawl is configured with, for anything else that
   * loads the site's pages (JS rendering, screenshots, AI page fetches). Empty for other hosts.
   */
  extraHeaders(url) {
    if (!this.isInternal(url)) return {};
    const headers = { ...(this.config.customHeaders || {}) };
    const auth = this.authHeader(url);
    if (auth) headers.Authorization = auth;
    const cookie = this.cookieHeader(url);
    if (cookie) headers.Cookie = cookie;
    return headers;
  }

  async request(url, method, opts = {}) {
    const c = this.config;
    const headers = {
      'User-Agent': this.ua,
      Accept: opts.accept || 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': c.acceptLanguage,
      'Accept-Encoding': 'gzip, deflate, br',
      ...(c.customHeaders || {}),
    };
    const auth = this.authHeader(url);
    if (auth) headers.Authorization = auth;
    const cookie = this.cookieHeader(url);
    if (cookie) headers.Cookie = cookie;
    const t0 = Date.now();
    const res = await fetch(url, { method, headers, redirect: 'manual', signal: AbortSignal.timeout(c.timeoutMs) });
    const ttfb = Date.now() - t0;
    const h = {};
    res.headers.forEach((v, k) => {
      h[k] = v;
    });
    const out = { status: res.status, statusText: res.statusText, headers: h, ttfb, size: Number(h['content-length']) || 0 };
    if (opts.readBody && method !== 'HEAD') {
      const max = opts.maxBytes || c.maxPageSizeMb * 1024 * 1024;
      if (out.size && out.size > max) {
        try {
          await res.body?.cancel();
        } catch {}
        out.tooLarge = true;
        return out;
      }
      // Content-Length is optional (and counts compressed bytes), so the limit is enforced while reading
      const buf = await readCapped(res, max);
      if (!buf) {
        out.tooLarge = true;
        return out;
      }
      out.size = buf.length;
      out.transferSize = Number(h['content-length']) || buf.length;
      if (opts.binary) out.buffer = buf;
      else out.text = decode(buf, h['content-type']);
    } else {
      try {
        await res.body?.cancel();
      } catch {}
    }
    out.totalMs = Date.now() - t0;
    return out;
  }

  /* ------------------------------------------------------------------ */
  async process(rec) {
    const c = this.config;
    rec.state = 'fetching';
    // robots.txt only matters for the crawled site; do not fetch it for every external host
    if (rec.internal) {
      const rb = await this.getRobots(new URL(rec.url).origin);
      rec.robotsAllowed = rb.parser.isAllowed(rec.url, this.robotsToken) !== false;
      if (c.respectRobots && !rec.robotsAllowed) {
        Object.assign(rec, {
          status: 0,
          statusText: 'Blocked by robots.txt',
          blockedByRobots: true,
          state: 'done',
          kind: rec.expected === 'image' ? 'image' : 'html',
        });
        rec.robotsLine = rb.parser.getMatchingLineNumber(rec.url, this.robotsToken);
        this.finishRecord(rec);
        return;
      }
    }
    if (!rec.internal && this.isAssumedOk(rec.url)) {
      Object.assign(rec, {
        status: 200,
        statusText: 'Not checked: this site blocks crawlers, so the link counts as working',
        assumedOk: true,
        state: 'done',
        kind: rec.expected === 'image' ? 'image' : rec.expected === 'resource' ? kindFromType('', rec.url) : 'html',
        crawledAt: Date.now(),
      });
      this.finishRecord(rec);
      return;
    }
    const fullFetch = rec.internal && rec.expected === 'page';
    let res;
    try {
      const once = async () => {
        if (fullFetch) return this.request(rec.url, 'GET', { readBody: true });
        let r = await this.request(rec.url, 'HEAD', { accept: '*/*' });
        if ([400, 403, 404, 405, 406, 429, 500, 501, 503].includes(r.status)) r = await this.request(rec.url, 'GET', { accept: '*/*' });
        return r;
      };
      const maxTries = 1 + Math.max(0, Math.min(6, c.retries ?? 3));
      for (let attempt = 1; ; attempt++) {
        res = await once();
        const busy = [429, 502, 503, 504].includes(res.status);
        if (!busy) {
          if (this.adaptiveGap) this.adaptiveGap = Math.max(0, this.adaptiveGap * 0.97 - 2);
          break;
        }
        // the server is overloaded or rate-limiting: slow the whole crawl down, then retry this URL
        if (c.autoThrottle !== false) {
          this.adaptiveGap = Math.min(3000, Math.max(250, (this.adaptiveGap || 0) * 1.6));
          this.throttled = (this.throttled || 0) + 1;
        }
        if (attempt >= maxTries || this.state === 'stopped') {
          rec.retries = attempt - 1;
          break;
        }
        const ra = Number(res.headers && res.headers['retry-after']);
        await sleep(Math.min(30000, ra > 0 ? ra * 1000 : 1500 * 2 ** (attempt - 1) + Math.random() * 500));
        rec.retries = attempt;
      }
    } catch (e) {
      const msg = e.name === 'TimeoutError' || /timeout|aborted/i.test(e.message) ? 'Timeout' : (e.cause && e.cause.code) || e.message;
      Object.assign(rec, {
        status: 0,
        statusText: 'No response: ' + msg,
        state: 'done',
        kind: rec.kind || (rec.expected === 'image' ? 'image' : 'html'),
      });
      this.finishRecord(rec);
      return;
    }
    rec.status = res.status;
    rec.statusText = res.statusText || '';
    rec.headers = pickHeaders(res.headers, !!this.cookiesFor);
    rec.contentType = (res.headers['content-type'] || '').split(';')[0].trim();
    rec.kind = kindFromType(rec.contentType, rec.url);
    rec.size = res.size || 0;
    rec.transferSize = res.transferSize || Number(res.headers['content-length']) || rec.size;
    rec.responseTime = res.ttfb;
    rec.downloadTime = res.totalMs;
    rec.compression = res.headers['content-encoding'] || '';
    rec.lastModified = res.headers['last-modified'] || '';
    rec.crawledAt = Date.now();
    if (res.tooLarge) rec.tooLarge = true;

    if (res.status >= 300 && res.status < 400 && res.headers.location) {
      const target = normalizeUrl(res.headers.location, rec.url, c.urlOpts);
      rec.redirectUrl = target || res.headers.location;
      rec.redirectType = 'HTTP Redirect';
      rec.kind = rec.expected === 'image' ? 'image' : rec.expected === 'resource' ? kindFromType('', rec.url) : 'html';
      if (target) {
        const t = this.addLink(rec, target, { type: 'redirect' }, rec.depth);
        if (t.expected === 'page' && rec.expected !== 'page') t.expected = rec.expected;
        if (t.internal ? this.passesFilters(target) : c.checkExternal || rec.expected !== 'page') this.enqueue(t);
      }
    } else if (fullFetch && res.status === 200 && rec.kind === 'html' && res.text !== undefined) {
      await this.handleHtml(rec, res);
    }
    rec.state = 'done';
    this.finishRecord(rec);
  }

  async handleHtml(rec, res) {
    const c = this.config;
    let html = res.text;
    const raw = html;
    rec.jsAppShell = /<div[^>]+id=["'](root|app|__next|__nuxt|svelte|main-app)["'][^>]*>\s*<\/div>/i.test(raw);
    if (c.renderJs && this.renderPage) {
      try {
        const t0 = Date.now();
        const cap = (c.timeoutMs || 20000) + (c.renderWaitMs || 0) + 60000;
        let capTimer;
        const r = await Promise.race([
          new Promise(
            (_, rej) => (capTimer = setTimeout(() => rej(new Error('Rendering took longer than ' + Math.round(cap / 1000) + ' s')), cap)),
          ),
          this.renderPage(rec.url, {
            userAgent: this.ua,
            waitMs: c.renderWaitMs,
            timeoutMs: c.timeoutMs,
            headersFor: u => this.extraHeaders(u),
            device: c.renderDevice || 'desktop',
            checks: { axe: !!c.renderAxe, coverage: !!c.renderCoverage, customJs: this.customJs || (this.customJs = parseCustomJs(c)) },
          }),
        ]).finally(() => clearTimeout(capTimer));
        if (r) storeRenderChecks(rec, r);
        // loadedUrl is where the server sent the browser; if the URL changed after that, JavaScript moved it
        const loaded = r && r.loadedUrl ? normalizeUrl(r.loadedUrl, undefined, c.urlOpts) : rec.url;
        const final = r && r.finalUrl ? normalizeUrl(r.finalUrl, undefined, c.urlOpts) : null;
        if (final && final !== loaded && final !== rec.url) {
          // the rendered DOM belongs to the destination, so this page is analysed from its raw HTML
          rec.jsRedirectUrl = final;
        } else if (r && r.html) {
          html = r.html;
          rec.rendered = true;
          rec.renderTime = Date.now() - t0;
        }
      } catch (e) {
        rec.renderError = e.message;
      }
    }
    const { data, links, images, resources } = analyzeHtml(html, rec.url, { headers: res.headers, config: c });
    Object.assign(rec, data);
    if (rec.rendered) {
      try {
        const rawA = analyzeHtml(raw, rec.url, {
          headers: res.headers,
          config: { ...c, spellCheck: false, customExtraction: [], customSearch: [] },
        });
        rec.renderDiff = renderDiff(rawA, { data, links });
        rec.renderChanged = Object.values(rec.renderDiff.changed).map(x => x.label);
        rec.jsOnlyLinks = rec.renderDiff.jsOnlyLinks;
      } catch {}
    }
    if (rec.renderDiff) rec.rawWordCount = rec.renderDiff.rawWords;
    else if (rec.rendered) {
      const rawBody = raw
        .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>/gi, ' ')
        .replace(/<[^>]+>/g, ' ');
      rec.rawWordCount = wordsOf(rawBody.replace(/&[a-z#0-9]+;/gi, ' ')).length;
    } else rec.rawWordCount = rec.wordCount;
    rec.jsDependency =
      rec.wordCount > 50 ? Math.max(0, Math.round((1 - rec.rawWordCount / rec.wordCount) * 100)) : rec.jsAppShell ? 100 : 0;
    rec.htmlSize = raw.length;

    const nextDepth = (rec.depth || 0) + 1;
    const follow = c.mode === 'spider' && (!rec.nofollow || c.followNofollow);
    const depthOk = nextDepth <= c.maxDepth;
    let internalOut = 0,
      externalOut = 0;
    const seenOut = new Set();
    for (const l of links) {
      const t = this.addLink(rec, l.url, l, nextDepth);
      if (seenOut.has(t.id)) continue;
      seenOut.add(t.id);
      if (t.internal) internalOut++;
      else externalOut++;
      if (t.internal) {
        if (follow && depthOk && (!l.nofollow || c.followNofollow) && this.passesFilters(t.url)) this.enqueue(t);
      } else if (c.checkExternal && c.mode === 'spider') this.enqueue(t);
    }
    rec.outlinks = internalOut;
    rec.externalOutlinks = externalOut;
    rec.uniqueOutlinks = seenOut.size;
    rec.images = images.slice(0, 300);
    const seenImg = new Set();
    for (const im of images) {
      const t = this.addLink(
        rec,
        im.url,
        { type: 'image', alt: im.alt == null ? '' : im.alt, anchor: im.alt == null ? '[missing alt]' : im.alt },
        nextDepth,
      );
      if (im.altMissing) t.altMissingCount = (t.altMissingCount || 0) + 1;
      t.altSample = t.altSample != null ? t.altSample : im.alt;
      if (!seenImg.has(t.id) && c.checkImages) this.enqueue(t);
      seenImg.add(t.id);
    }
    for (const r of resources) {
      const t = this.addLink(rec, r.url, { type: r.type }, nextDepth);
      if (c.checkResources && (t.internal || c.checkExternal)) this.enqueue(t);
    }
    const crawlExtra = (url, type, flag) => {
      if (!url) return;
      const t = this.addLink(rec, url, { type }, nextDepth);
      if (flag && t.internal && c.mode === 'spider' && this.passesFilters(url)) this.enqueue(t);
    };
    if (rec.canonical && rec.canonical !== rec.url) crawlExtra(rec.canonical, 'canonical', c.crawlCanonicals);
    for (const h of rec.hreflang || []) if (h.href !== rec.url) crawlExtra(h.href, 'hreflang', c.crawlHreflang);
    crawlExtra(rec.amphtml, 'amphtml', c.crawlAmp !== false);
    crawlExtra(rec.relNext, 'pagination', c.crawlPagination);
    crawlExtra(rec.relPrev, 'pagination', c.crawlPagination);
    if (rec.metaRefreshUrl && rec.metaRefreshUrl !== rec.url) crawlExtra(rec.metaRefreshUrl, 'meta-refresh', true);
    if (rec.jsRedirectUrl) crawlExtra(rec.jsRedirectUrl, 'js-redirect', true);

    // robots allowance for AI bots on this page (GEO)
    const rb = await this.getRobots(new URL(rec.url).origin);
    rec.aiBotsBlocked = require('./aibots')
      .AI_BOTS.filter(b => b.critical && rb.parser.isAllowed(rec.url, b.token) === false)
      .map(b => b.token);
  }

  finishRecord(rec) {
    computeIndexability(rec);
    if (rec.kind === 'html' && rec.internal && rec.status === 200) {
      try {
        rec.ai = analyzePageAI(rec, this.config);
      } catch (e) {
        rec.ai = null;
      }
      try {
        rec.trust = require('./trust').trustScore(rec);
      } catch {
        rec.trust = null;
      }
    }
    this.emit('record', rec);
  }

  /* ------------------------------------------------------------------ */
  /** Everything needed to reopen the crawl, and (from version 2) to carry on crawling where it stopped. */
  serialize() {
    return {
      app: 'CrawlScope',
      version: 2,
      savedAt: Date.now(),
      state: this.state,
      config: this.config,
      site: this.site,
      records: this.records,
      links: this.links,
      queue: this.queue.slice(this.qHead),
      sitemapQueue: this.sitemapQueue.slice(),
      sitemapPhase: !!this.sitemapPhase,
      internalCount: this.internalCount,
      listHosts: this.listHosts ? [...this.listHosts] : null,
    };
  }

  /**
   * Rebuilds a crawler from serialize() output. With `resumable`, a crawl that was still running
   * comes back paused with its queue intact, so resume() carries on; otherwise it is opened as finished.
   */
  static restore(data, opts = {}, { resumable = false } = {}) {
    const c = new Crawler(data.config, opts);
    c.records = data.records || [];
    c.links = data.links || [];
    c.site = data.site || c.site;
    c.byUrl = new Map(c.records.map(r => [r.url, r]));
    c.sitemapSet = new Set(c.site.sitemapUrls || []);
    if (data.listHosts) c.listHosts = new Set(data.listHosts);
    c.records.forEach(computeIndexability);
    const unfinished = resumable && (data.state === 'running' || data.state === 'paused') && Array.isArray(data.queue);
    if (!unfinished) {
      c.state = 'finished';
      return c;
    }
    // URLs a worker was holding when the snapshot was taken are no longer in the saved queue:
    // either mid-request ('fetching') or taken off the queue and waiting for the rate limiter ('queued').
    const waiting = new Set([...data.queue, ...(data.sitemapQueue || [])]);
    const held = c.records.filter(r => r.state === 'fetching' || (r.state === 'queued' && !waiting.has(r.id)));
    // a URL that was mid-request may already have added its links; it is fetched again from scratch
    const refetch = new Set(held.filter(r => r.state === 'fetching').map(r => r.id));
    if (refetch.size) c.links = c.links.filter(l => !refetch.has(l.from));
    for (const r of held) r.state = 'queued';
    c.queue = [...held.map(r => r.id), ...data.queue];
    c.sitemapQueue = data.sitemapQueue || [];
    c.sitemapPhase = !!data.sitemapPhase;
    c.internalCount = data.internalCount || 0;
    c.state = 'paused';
    c._restored = true;
    return c;
  }
}

function computeIndexability(rec) {
  let s = '';
  if (rec.blockedByRobots) s = 'Blocked by robots.txt';
  else if (!rec.status) s = 'No response';
  else if (rec.status >= 300 && rec.status < 400) s = 'Redirected';
  else if (rec.status >= 400 && rec.status < 500) s = 'Client error';
  else if (rec.status >= 500) s = 'Server error';
  else if (rec.status !== 200) s = 'Non-200 status';
  else if (rec.kind === 'html') {
    if (rec.noindex) s = 'Noindex';
    else if (rec.canonical && rec.canonical !== rec.url) s = 'Canonicalised';
  }
  rec.indexabilityStatus = s;
  rec.indexable = !s;
}

function pickHeaders(h, signedIn) {
  const out = {};
  for (const k of KEEP_HEADERS) if (h[k] !== undefined) out[k] = h[k];
  // a signed-in crawl may be handed a refreshed session: keep cookie names, never values
  if (signedIn && out['set-cookie'])
    out['set-cookie'] = String(out['set-cookie'])
      .split(/,(?=\s*[^;,=\s]+=)/)
      .map(c => c.split('=')[0].trim() + '=(hidden: signed-in crawl)')
      .join(', ');
  return out;
}

function decode(buf, ct) {
  let cs = ((ct || '').match(/charset=["']?([\w-]+)/i) || [])[1];
  if (!cs) {
    const head = buf.subarray(0, 4096).toString('latin1');
    cs = (head.match(/<meta[^>]+charset=["']?([\w-]+)/i) || [])[1];
  }
  try {
    return new TextDecoder(cs || 'utf-8').decode(buf);
  } catch {
    return buf.toString('utf8');
  }
}

/** Reads a response body, giving up (and returning null) once it passes `max` bytes. */
async function readCapped(res, max) {
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) {
      try {
        await reader.cancel();
      } catch {}
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

function safeRe(p) {
  try {
    return new RegExp(p, 'i');
  } catch {
    return null;
  }
}

module.exports = { Crawler, DEFAULT_CONFIG, ASSUME_OK_DOMAINS, domainList, computeIndexability, parseCustomJs, renderDiff };
