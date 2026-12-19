'use strict';
/**
 * Server log analysis: parses access logs (Nginx / Apache combined, W3C extended from IIS and
 * CloudFront, JSON lines from Cloudflare, Fastly, Vercel and others, CSV exports), keeps only
 * what search engine and AI bots did, and joins it to the crawl.
 *
 * Only aggregates are kept: per bot, per day, per URL and per IP of a claimed bot. People's
 * visits are counted, never stored line by line.
 */
const { urlKey } = require('./searchdata');

/* ---------------- bots ---------------- */
// order matters: the first pattern that matches wins
const BOTS = [
  {
    id: 'googlebot-smartphone',
    family: 'Google',
    name: 'Googlebot Smartphone',
    re: /Googlebot\/[\d.]+.*Mobile|Mobile.*Googlebot\/[\d.]+/i,
    verify: 'google',
    search: true,
  },
  { id: 'googlebot', family: 'Google', name: 'Googlebot Desktop', re: /Googlebot\/[\d.]+|Googlebot(?!-)/i, verify: 'google', search: true },
  { id: 'googlebot-image', family: 'Google', name: 'Googlebot Image', re: /Googlebot-Image/i, verify: 'google', search: true },
  { id: 'googlebot-video', family: 'Google', name: 'Googlebot Video', re: /Googlebot-Video/i, verify: 'google', search: true },
  { id: 'google-inspection', family: 'Google', name: 'Google Inspection Tool', re: /Google-InspectionTool/i, verify: 'google' },
  { id: 'googleother', family: 'Google', name: 'GoogleOther', re: /GoogleOther/i, verify: 'google' },
  { id: 'adsbot-google', family: 'Google', name: 'AdsBot', re: /AdsBot-Google|Mediapartners-Google/i, verify: 'google' },
  { id: 'storebot-google', family: 'Google', name: 'Storebot', re: /Storebot-Google/i, verify: 'google' },
  { id: 'bingbot', family: 'Bing', name: 'Bingbot', re: /bingbot|BingPreview|msnbot/i, verify: 'bing', search: true },
  { id: 'oai-searchbot', family: 'OpenAI', name: 'OAI-SearchBot', re: /OAI-SearchBot/i, verify: 'openai-search', ai: true },
  { id: 'chatgpt-user', family: 'OpenAI', name: 'ChatGPT-User', re: /ChatGPT-User/i, verify: 'openai-user', ai: true },
  { id: 'gptbot', family: 'OpenAI', name: 'GPTBot', re: /GPTBot/i, verify: 'openai-gptbot', ai: true },
  { id: 'claude-searchbot', family: 'Anthropic', name: 'Claude-SearchBot', re: /Claude-SearchBot/i, ai: true },
  { id: 'claude-user', family: 'Anthropic', name: 'Claude-User', re: /Claude-User/i, ai: true },
  { id: 'claudebot', family: 'Anthropic', name: 'ClaudeBot', re: /ClaudeBot|anthropic-ai/i, ai: true },
  { id: 'perplexitybot', family: 'Perplexity', name: 'PerplexityBot', re: /PerplexityBot/i, verify: 'perplexity-bot', ai: true },
  { id: 'perplexity-user', family: 'Perplexity', name: 'Perplexity-User', re: /Perplexity-User/i, verify: 'perplexity-user', ai: true },
  { id: 'applebot', family: 'Apple', name: 'Applebot', re: /Applebot/i, verify: 'apple', search: true },
  { id: 'duckduckbot', family: 'DuckDuckGo', name: 'DuckDuckBot', re: /DuckDuckBot|DuckAssistBot/i, search: true },
  { id: 'yandexbot', family: 'Yandex', name: 'YandexBot', re: /YandexBot|YandexMobileBot|YandexImages/i, verify: 'yandex', search: true },
  { id: 'baiduspider', family: 'Baidu', name: 'Baiduspider', re: /Baiduspider/i, verify: 'baidu', search: true },
  { id: 'meta-ai', family: 'Meta', name: 'Meta-ExternalAgent', re: /meta-externalagent|meta-externalfetcher|FacebookBot/i, ai: true },
  { id: 'amazonbot', family: 'Amazon', name: 'Amazonbot', re: /Amazonbot/i, ai: true },
  { id: 'bytespider', family: 'ByteDance', name: 'Bytespider', re: /Bytespider/i, ai: true },
  { id: 'ccbot', family: 'Common Crawl', name: 'CCBot', re: /CCBot/i, ai: true },
  { id: 'mistral', family: 'Mistral', name: 'MistralAI-User', re: /MistralAI/i, ai: true },
  { id: 'cohere', family: 'Cohere', name: 'cohere-ai', re: /cohere-ai|cohere-training/i, ai: true },
  { id: 'ahrefsbot', family: 'SEO tools', name: 'AhrefsBot', re: /AhrefsBot/i },
  { id: 'semrushbot', family: 'SEO tools', name: 'SemrushBot', re: /SemrushBot/i },
  { id: 'mj12bot', family: 'SEO tools', name: 'MJ12bot', re: /MJ12bot/i },
  { id: 'dotbot', family: 'SEO tools', name: 'DotBot', re: /DotBot/i },
];
const BOT_BY_ID = Object.fromEntries(BOTS.map(b => [b.id, b]));
const ANY_BOT =
  /bot|crawl|spider|slurp|fetch|google|bing|claude|gpt|perplexity|apple|yandex|baidu|bytespider|amazon|meta-external|cohere|mistral/i;

function botOf(ua) {
  if (!ua || !ANY_BOT.test(ua)) return null;
  for (const b of BOTS) if (b.re.test(ua)) return b;
  return null;
}

/* ---------------- line formats ---------------- */
const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
// [10/Oct/2026:13:55:36 +0000]
function clfDate(s) {
  const m = /^(\d{1,2})\/(\w{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2})(?:\s*([+-]\d{4}))?/.exec(s);
  if (!m) return null;
  let t = Date.UTC(+m[3], MONTHS[m[2].toLowerCase()], +m[1], +m[4], +m[5], +m[6]);
  if (m[7]) t -= (m[7][0] === '-' ? -1 : 1) * (Number(m[7].slice(1, 3)) * 60 + Number(m[7].slice(3))) * 60000;
  return t;
}
function anyDate(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number' || /^\d{10,19}$/.test(v)) {
    let n = Number(v);
    if (n > 1e17)
      n /= 1e6; // nanoseconds (Cloudflare)
    else if (n > 1e14)
      n /= 1e3; // microseconds
    else if (n < 1e11) n *= 1000; // seconds
    return Math.round(n);
  }
  const t = Date.parse(v);
  return Number.isNaN(t) ? clfDate(String(v)) : t;
}

// combined / common log format, optionally with a virtual host first and extra fields after
const CLF =
  /^(?:(\S+)\s+)?(\S+)\s+\S+\s+\S+\s+\[([^\]]+)\]\s+"(?:([A-Z]+)\s+)?(\S+)(?:\s+HTTP\/[\d.]+)?"\s+(\d{3}|-)\s+(\d+|-)(?:\s+"([^"]*)"\s+"([^"]*)")?/;

function parseClf(line) {
  const m = CLF.exec(line);
  if (!m) return null;
  let ip = m[2];
  let host = '';
  // "vhost ip - - [...]": the first field is the host when the second looks like an IP
  if (m[1] && /^[\d.:a-f]+$/i.test(m[2]) && !/^[\d.:a-f]+$/i.test(m[1])) host = m[1].replace(/:\d+$/, '');
  else if (m[1]) ip = m[1];
  return {
    ip,
    host,
    time: clfDate(m[3]),
    method: m[4] || 'GET',
    path: m[5],
    status: Number(m[6]) || 0,
    bytes: Number(m[7]) || 0,
    ua: m[9] || '',
  };
}

const W3C_FIELDS = {
  date: ['date'],
  time: ['time'],
  ip: ['c-ip'],
  method: ['cs-method'],
  path: ['cs-uri-stem'],
  query: ['cs-uri-query'],
  status: ['sc-status'],
  bytes: ['sc-bytes'],
  ua: ['cs(user-agent)'],
  host: ['cs-host', 'cs(host)', 'x-host-header'],
};
function w3cParser(fieldsLine) {
  const names = fieldsLine
    .replace(/^#Fields:\s*/i, '')
    .trim()
    .toLowerCase()
    .split(/\s+/);
  const at = Object.fromEntries(Object.entries(W3C_FIELDS).map(([k, alts]) => [k, names.findIndex(n => alts.includes(n))]));
  if (at.path < 0 || at.ua < 0) return null;
  const dec = s => {
    if (s == null || s === '-') return '';
    try {
      return decodeURIComponent(s.replace(/\+/g, ' '));
    } catch {
      return s;
    }
  };
  return line => {
    const f = line.split(line.includes('\t') ? '\t' : ' ');
    if (f.length < names.length - 2) return null;
    const q = at.query >= 0 && f[at.query] && f[at.query] !== '-' ? '?' + f[at.query] : '';
    return {
      ip: at.ip >= 0 ? f[at.ip] : '',
      host: at.host >= 0 && f[at.host] !== '-' ? f[at.host] : '',
      time: anyDate(`${f[at.date]}T${f[at.time]}Z`),
      method: at.method >= 0 ? f[at.method] : 'GET',
      path: f[at.path] + q,
      status: Number(f[at.status]) || 0,
      bytes: at.bytes >= 0 ? Number(f[at.bytes]) || 0 : 0,
      ua: dec(f[at.ua]),
    };
  };
}

// JSON keys used by Cloudflare, Fastly, Vercel, Netlify, AWS ALB-as-JSON and common loggers
const J = {
  ip: ['ClientIP', 'client_ip', 'clientIp', 'remote_addr', 'remoteAddr', 'ip', 'c-ip', 'client', 'proxy.clientIp', 'http.client_ip'],
  host: ['ClientRequestHost', 'host', 'request_host', 'proxy.host', 'http.host', 'hostname'],
  path: ['ClientRequestURI', 'url', 'uri', 'request_uri', 'path', 'request', 'proxy.path', 'http.url', 'requestPath', 'request_url'],
  ua: [
    'ClientRequestUserAgent',
    'user_agent',
    'userAgent',
    'http_user_agent',
    'ua',
    'proxy.userAgent',
    'http.user_agent',
    'request_user_agent',
  ],
  status: [
    'EdgeResponseStatus',
    'status',
    'status_code',
    'statusCode',
    'response_status',
    'proxy.statusCode',
    'http.status_code',
    'OriginResponseStatus',
  ],
  time: ['EdgeStartTimestamp', 'timestamp', 'time', 'date', '@timestamp', 'time_local', 'start_time', 'datetime'],
  bytes: ['EdgeResponseBytes', 'bytes', 'body_bytes_sent', 'response_size', 'resp_body_size', 'sc-bytes'],
  method: ['ClientRequestMethod', 'method', 'request_method', 'proxy.method', 'http.method'],
};
const dig = (o, k) => k.split('.').reduce((v, p) => (v && typeof v === 'object' ? v[p] : undefined), o);
function pick(o, keys) {
  for (const k of keys) {
    const v = dig(o, k);
    if (v != null && v !== '') return Array.isArray(v) ? v[0] : v;
  }
  return undefined;
}
function parseJson(line) {
  let o;
  try {
    o = JSON.parse(line);
  } catch {
    return null;
  }
  if (!o || typeof o !== 'object') return null;
  let path = pick(o, J.path);
  const ua = pick(o, J.ua);
  if (path == null || ua == null) return null;
  path = String(path);
  // "GET /x HTTP/1.1" in a request field
  const rq = /^([A-Z]+)\s+(\S+)/.exec(path);
  if (rq) path = rq[2];
  let host = String(pick(o, J.host) || '');
  if (/^https?:\/\//i.test(path)) {
    try {
      const u = new URL(path);
      host = host || u.host;
      path = u.pathname + u.search;
    } catch {}
  }
  return {
    ip: String(pick(o, J.ip) || ''),
    host,
    time: anyDate(pick(o, J.time)),
    method: String(pick(o, J.method) || (rq ? rq[1] : 'GET')),
    path,
    status: Number(pick(o, J.status)) || 0,
    bytes: Number(pick(o, J.bytes)) || 0,
    ua: String(ua),
  };
}

function csvSplit(line, sep) {
  const out = [];
  let cur = '',
    q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
}
function csvParser(header) {
  const sep = header.includes('\t') ? '\t' : header.includes(';') && !header.includes(',') ? ';' : ',';
  const names = csvSplit(header, sep).map(s => s.trim());
  const find = keys =>
    names.findIndex(n => keys.some(k => k.toLowerCase() === n.toLowerCase() || k.split('.').pop().toLowerCase() === n.toLowerCase()));
  const at = Object.fromEntries(Object.entries(J).map(([k, keys]) => [k, find(keys)]));
  if (at.path < 0 || at.ua < 0) return null;
  return line => {
    const f = csvSplit(line, sep);
    const o = {};
    for (const [k, i] of Object.entries(at)) if (i >= 0) o[k] = f[i];
    let path = o.path || '';
    let host = o.host || '';
    if (/^https?:\/\//i.test(path)) {
      try {
        const u = new URL(path);
        host = host || u.host;
        path = u.pathname + u.search;
      } catch {}
    }
    return {
      ip: o.ip || '',
      host,
      time: anyDate(o.time),
      method: o.method || 'GET',
      path,
      status: Number(o.status) || 0,
      bytes: Number(o.bytes) || 0,
      ua: o.ua || '',
    };
  };
}

/** Picks a parser from the first lines of a file. */
function detectFormat(firstLines) {
  const lines = firstLines.filter(l => l.trim());
  const fields = lines.find(l => /^#Fields:/i.test(l));
  if (fields) {
    const p = w3cParser(fields);
    if (p) return { name: /x-edge/.test(fields) ? 'CloudFront' : 'W3C (IIS)', parse: p, w3c: true };
  }
  const data = lines.filter(l => !l.startsWith('#'));
  if (data[0] && data[0].trim().startsWith('{') && parseJson(data[0])) return { name: 'JSON lines', parse: parseJson };
  if (data.slice(0, 5).some(l => parseClf(l))) return { name: 'Combined (Nginx/Apache)', parse: parseClf };
  if (data[0] && !data[0].startsWith('{')) {
    const p = csvParser(data[0]);
    if (p) return { name: 'CSV', parse: p, header: true };
  }
  return null;
}

/* ---------------- aggregation ---------------- */
const MAX_URLS = 150000;
const MAX_IPS = 20000;
const day = t => new Date(t).toISOString().slice(0, 10);

function emptyLogData() {
  return {
    files: [],
    lines: 0,
    botHits: 0,
    humanHits: 0,
    skipped: 0,
    from: null,
    to: null,
    hosts: {},
    bots: {},
    urls: {},
    ips: {},
    verify: null,
    truncated: false,
  };
}

/** Builds an accumulator; feed it lines with add(), then call done(). Adds to `data` (from emptyLogData). */
function aggregator(data, fileName) {
  let fmt = null;
  const head = [];
  const file = { name: fileName, lines: 0, parsed: 0, botHits: 0, format: '', from: null, to: null };
  const take = e => {
    if (!e || !e.path) {
      data.skipped++;
      return;
    }
    file.parsed++;
    const t = e.time;
    if (t) {
      if (!file.from || t < file.from) file.from = t;
      if (!file.to || t > file.to) file.to = t;
    }
    const bot = botOf(e.ua);
    if (!bot) {
      data.humanHits++;
      return;
    }
    file.botHits++;
    data.botHits++;
    let host = (e.host || '').toLowerCase().replace(/:\d+$/, '');
    // CDN hostnames (CloudFront distributions, raw IPs) are not the site's host
    if (/\.cloudfront\.net$|\.azureedge\.net$|^[\d.]+$|^\[?[\da-f:]+\]?$/.test(host)) host = '';
    if (host) data.hosts[host] = (data.hosts[host] || 0) + 1;
    const d = t ? day(t) : 'unknown';
    const b = (data.bots[bot.id] = data.bots[bot.id] || { hits: 0, bytes: 0, statuses: {}, days: {}, urls: 0 });
    b.hits++;
    b.bytes += e.bytes || 0;
    b.statuses[e.status] = (b.statuses[e.status] || 0) + 1;
    b.days[d] = (b.days[d] || 0) + 1;
    if (e.ip) {
      const ipKey = bot.id + ' ' + e.ip;
      if (data.ips[ipKey]) data.ips[ipKey]++;
      else if ((data.ipCount || 0) < MAX_IPS) {
        data.ips[ipKey] = 1;
        data.ipCount = (data.ipCount || 0) + 1;
      }
    }
    // URL stats: path (with query) + host when the log has one
    const key = (host ? host.replace(/^www\./, '') : '') + ' ' + e.path;
    let u = data.urls[key];
    if (!u) {
      if ((data.urlCount || 0) >= MAX_URLS) {
        data.truncated = true;
        return;
      }
      u = data.urls[key] = { h: {}, s: {}, last: {}, ips: {}, n: 0 };
      data.urlCount = (data.urlCount || 0) + 1;
      b.urls++;
    }
    u.h[bot.id] = (u.h[bot.id] || 0) + 1;
    // text keys: a numeric key like 200 makes V8 allocate array space for it on every URL
    const sk = '_' + e.status;
    u.s[sk] = (u.s[sk] || 0) + 1;
    if (t && (!u.last[bot.id] || t > u.last[bot.id])) u.last[bot.id] = t;
    // a few IPs per URL are enough to leave out hits from fake bots
    if (e.ip && u.n < 3 && !u.ips[e.ip]) {
      u.ips[e.ip] = bot.id;
      u.n++;
    }
  };
  return {
    add(line) {
      file.lines++;
      data.lines++;
      if (!fmt) {
        head.push(line);
        if (head.length < 8) return;
        return this.flushHead();
      }
      if (fmt.w3c && line.startsWith('#')) {
        if (/^#Fields:/i.test(line)) fmt.parse = w3cParser(line) || fmt.parse;
        return;
      }
      take(fmt.parse(line));
    },
    flushHead() {
      if (fmt || !head.length) return;
      fmt = detectFormat(head);
      file.format = fmt ? fmt.name : 'not recognised';
      if (!fmt) return;
      let rows = head;
      if (fmt.header) rows = head.slice(head.findIndex(l => l.trim()) + 1);
      for (const l of rows) {
        if (!l.trim() || (fmt.w3c && l.startsWith('#'))) continue;
        take(fmt.parse(l));
      }
    },
    done() {
      this.flushHead();
      data.files = data.files.filter(f => f.name !== fileName).concat(file);
      if (file.from && (!data.from || file.from < data.from)) data.from = file.from;
      if (file.to && (!data.to || file.to > data.to)) data.to = file.to;
      return file;
    },
  };
}

/** Parses a whole log given as text (tests and small files). */
function parseLogText(text, name = 'log', data = emptyLogData()) {
  const a = aggregator(data, name);
  for (const l of String(text).split(/\r?\n/)) if (l) a.add(l);
  a.done();
  return data;
}

/* ---------------- verification results ---------------- */
// verify: { 'botId ip': 'verified' | 'fake' | 'unknown' }
function ipStatus(data, botId, ip) {
  const bot = BOT_BY_ID[botId];
  if (!bot || !bot.verify) return 'unverifiable';
  const v = data.verify && data.verify[botId + ' ' + ip];
  return v || 'unknown';
}

/* ---------------- joining to the crawl ---------------- */
const isGoogleSearch = id => BOT_BY_ID[id] && BOT_BY_ID[id].family === 'Google' && BOT_BY_ID[id].search;
const RESOURCE = /\.(css|js|mjs|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf|eot|mp4|webm|mp3|pdf|zip|json|xml|txt|map)(\?|$)/i;

/**
 * Writes log fields onto crawl records and returns the site summary for the Logs tab.
 * Hits from IPs proven fake are left out of the page counts.
 */
function applyLogs(records, site) {
  const data = site.searchData && site.searchData.logs;
  for (const r of records)
    for (const k of ['logHits', 'logGoogle', 'logBing', 'logAi', 'logLastGoogle', 'logLastBot', 'logGoogleStatus', 'logBotsSeen'])
      delete r[k];
  if (!data || !data.botHits) return null;
  const siteHost = (site.host || '').replace(/^www\./, '');
  const byKey = new Map();
  for (const r of records) if (r.internal) byKey.set(urlKey(r.url), r);

  const fakeIps = new Set(
    Object.entries(data.verify || {})
      .filter(([, v]) => v === 'fake')
      .map(([k]) => k),
  );
  const bots = {};
  for (const [id, b] of Object.entries(data.bots)) {
    const meta = BOT_BY_ID[id] || { name: id, family: '' };
    let verified = 0,
      fake = 0,
      unknown = 0;
    for (const [k, n] of Object.entries(data.ips)) {
      if (!k.startsWith(id + ' ')) continue;
      const st = ipStatus(data, id, k.slice(id.length + 1));
      if (st === 'verified') verified += n;
      else if (st === 'fake') fake += n;
      else unknown += n;
    }
    bots[id] = {
      id,
      name: meta.name,
      family: meta.family,
      ai: !!meta.ai,
      search: !!meta.search,
      verifiable: !!meta.verify,
      ...b,
      verified,
      fake,
      unknown,
    };
  }

  const cat = {
    indexable: 0,
    redirect: 0,
    clientError: 0,
    serverError: 0,
    nonIndexable: 0,
    parameters: 0,
    resources: 0,
    notInCrawl: 0,
  };
  const waste = [];
  const logOnly = [];
  const googleErrors = [];
  const aiPages = new Map();
  for (const [key, u] of Object.entries(data.urls)) {
    const sp = key.indexOf(' ');
    const host = key.slice(0, sp);
    const path = key.slice(sp + 1);
    if (host && siteHost && host !== siteHost) continue;
    // leave out hits from IPs proven fake
    const hits = {};
    let total = 0,
      g = 0;
    for (const [id, n] of Object.entries(u.h)) {
      const fakeAll = Object.entries(u.ips)
        .filter(([, b]) => b === id)
        .every(([ip]) => fakeIps.has(id + ' ' + ip));
      if (fakeAll && Object.keys(u.ips).some(ip => u.ips[ip] === id)) continue;
      hits[id] = n;
      total += n;
      if (isGoogleSearch(id)) g += n;
    }
    if (!total) continue;
    const k = urlKey('https://' + (host || siteHost || 'site') + path);
    const r = byKey.get(k);
    const st = Number(String(Object.entries(u.s).sort((a, b) => b[1] - a[1])[0][0]).replace('_', ''));
    let c;
    if (r) {
      r.logHits = (r.logHits || 0) + total;
      r.logGoogle = (r.logGoogle || 0) + g;
      r.logBing = (r.logBing || 0) + (hits.bingbot || 0);
      r.logAi = (r.logAi || 0) + Object.entries(hits).reduce((n, [id, x]) => n + (BOT_BY_ID[id] && BOT_BY_ID[id].ai ? x : 0), 0);
      const lastG = Math.max(
        0,
        ...Object.entries(u.last)
          .filter(([id]) => isGoogleSearch(id))
          .map(([, t]) => t),
      );
      if (lastG && (!r.logLastGoogle || lastG > Date.parse(r.logLastGoogle))) r.logLastGoogle = day(lastG);
      const lastAny = Math.max(0, ...Object.values(u.last));
      if (lastAny && (!r.logLastBot || lastAny > Date.parse(r.logLastBot))) r.logLastBot = day(lastAny);
      r.logBotsSeen = [...new Set([...(r.logBotsSeen || []), ...Object.keys(hits).map(id => (BOT_BY_ID[id] || {}).name || id)])];
      if (g) r.logGoogleStatus = st;
      if (r.logAi) aiPages.set(r.id, r.logAi);
      if (r.kind && r.kind !== 'html') c = 'resources';
      else if (r.status >= 300 && r.status < 400) c = 'redirect';
      else if (r.status >= 500) c = 'serverError';
      else if (r.status >= 400) c = 'clientError';
      else if (r.status === 200 && !r.indexable) c = 'nonIndexable';
      else c = 'indexable';
    } else if (RESOURCE.test(path)) c = 'resources';
    else if (st >= 500) c = 'serverError';
    else if (st >= 400) c = 'clientError';
    else if (st >= 300 && st < 400) c = 'redirect';
    else if (/\?/.test(path)) c = 'parameters';
    else c = 'notInCrawl';
    cat[c] += total;
    const url = r ? r.url : 'https://' + (host || siteHost) + path;
    if (['redirect', 'clientError', 'serverError', 'nonIndexable', 'parameters'].includes(c))
      waste.push({
        url,
        id: r ? r.id : null,
        hits: total,
        google: g,
        status: r ? r.status : st,
        why: c,
        reason: r && c === 'nonIndexable' ? r.indexabilityStatus || '' : '',
      });
    if (!r && c === 'notInCrawl' && st === 200)
      logOnly.push({ url, hits: total, google: g, last: day(Math.max(...Object.values(u.last))) });
    if (g && st >= 400 && c !== 'resources') googleErrors.push({ url, id: r ? r.id : null, google: g, status: st });
  }
  const pages = records.filter(r => r.internal && r.kind === 'html' && r.status === 200 && r.indexable);
  const days = data.from && data.to ? Math.max(1, Math.round((data.to - data.from) / 86400000) + 1) : null;
  const googleHits = Object.values(bots)
    .filter(b => isGoogleSearch(b.id))
    .reduce((n, b) => n + b.hits - b.fake, 0);
  const wasted = cat.redirect + cat.clientError + cat.serverError + cat.nonIndexable + cat.parameters;
  const pageHits = wasted + cat.indexable + cat.notInCrawl;
  return {
    from: data.from ? day(data.from) : null,
    to: data.to ? day(data.to) : null,
    days,
    files: data.files,
    lines: data.lines,
    botHits: data.botHits,
    humanHits: data.humanHits,
    truncated: data.truncated,
    verifiedAt: data.verifiedAt || null,
    bots: Object.values(bots).sort((a, b) => b.hits - a.hits),
    googleHits,
    googlePerDay: days ? Math.round(googleHits / days) : null,
    categories: cat,
    wastePct: pageHits ? Math.round((wasted / pageHits) * 100) : 0,
    waste: waste.sort((a, b) => b.hits - a.hits).slice(0, 500),
    logOnly: logOnly.sort((a, b) => b.hits - a.hits).slice(0, 500),
    logOnlyCount: logOnly.length,
    googleErrors: googleErrors.sort((a, b) => b.google - a.google).slice(0, 500),
    pagesTotal: pages.length,
    pagesGoogle: pages.filter(r => r.logGoogle > 0).length,
    pagesAnyBot: pages.filter(r => r.logHits > 0).length,
    pagesAi: pages.filter(r => r.logAi > 0).length,
    fakeHits: Object.values(bots).reduce((n, b) => n + b.fake, 0),
    fakeIps: Object.entries(data.verify || {})
      .filter(([, v]) => v === 'fake')
      .map(([k]) => {
        const [id, ip] = [k.slice(0, k.indexOf(' ')), k.slice(k.indexOf(' ') + 1)];
        return { bot: (BOT_BY_ID[id] || {}).name || id, ip, hits: data.ips[k] || 0 };
      })
      .sort((a, b) => b.hits - a.hits)
      .slice(0, 200),
    otherHosts: Object.entries(data.hosts)
      .filter(([h]) => siteHost && h.replace(/^www\./, '') !== siteHost)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10),
  };
}

module.exports = { BOTS, BOT_BY_ID, botOf, detectFormat, parseClf, parseJson, aggregator, parseLogText, emptyLogData, applyLogs, ipStatus };
