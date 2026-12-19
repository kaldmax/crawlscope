'use strict';
/**
 * Checks whether IPs that claim to be search or AI bots really are: against the IP ranges the
 * companies publish (Google, Bing, OpenAI, Perplexity), else by reverse DNS confirmed with a
 * forward lookup (Google, Bing, Apple, Yandex, Baidu). Only the bots' published files are
 * downloaded; DNS lookups go to the computer's own resolver.
 */
const dns = require('dns').promises;

const RANGES = {
  google: [
    'https://developers.google.com/static/search/apis/ipranges/googlebot.json',
    'https://developers.google.com/static/search/apis/ipranges/special-crawlers.json',
    'https://developers.google.com/static/search/apis/ipranges/user-triggered-fetchers.json',
    'https://developers.google.com/static/search/apis/ipranges/user-triggered-fetchers-google.json',
  ],
  bing: ['https://www.bing.com/toolbox/bingbot.json'],
  'openai-gptbot': ['https://openai.com/gptbot.json'],
  'openai-search': ['https://openai.com/searchbot.json'],
  'openai-user': ['https://openai.com/chatgpt-user.json'],
  'perplexity-bot': ['https://www.perplexity.com/perplexitybot.json'],
  'perplexity-user': ['https://www.perplexity.com/perplexity-user.json'],
};
const RDNS = {
  google: /\.(googlebot|google|googleusercontent)\.com$/i,
  bing: /\.search\.msn\.com$/i,
  apple: /\.applebot\.apple\.com$/i,
  yandex: /\.yandex\.(ru|net|com)$/i,
  baidu: /\.(baidu\.com|baidu\.jp)$/i,
};

/* ---------------- CIDR ---------------- */
function ipToBig(ip) {
  if (ip.includes(':')) {
    let [head, tail] = ip.split('::');
    const h = head ? head.split(':') : [];
    const t = tail !== undefined ? (tail ? tail.split(':') : []) : [];
    // IPv4-mapped tail
    const last = (tail !== undefined ? t : h).slice(-1)[0];
    if (last && last.includes('.')) {
      const v4 = ipToBig(last);
      const arr = tail !== undefined ? t : h;
      arr.splice(-1, 1, ((v4 >> 16n) & 0xffffn).toString(16), (v4 & 0xffffn).toString(16));
    }
    const parts = tail !== undefined ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t] : h;
    if (parts.length !== 8) return null;
    return { v: parts.reduce((n, p) => (n << 16n) + BigInt(parseInt(p || '0', 16)), 0n), bits: 128 };
  }
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some(x => !(x >= 0 && x <= 255))) return null;
  return { v: p.reduce((n, x) => (n << 8n) + BigInt(x), 0n), bits: 32 };
}
function cidrMatcher(prefixes) {
  const list = [];
  for (const c of prefixes) {
    const [ip, len] = c.split('/');
    const b = ipToBig(ip);
    if (!b) continue;
    const l = BigInt(Number(len === undefined ? b.bits : len));
    const shift = BigInt(b.bits) - l;
    list.push({ bits: b.bits, shift, net: b.v >> shift });
  }
  return ip => {
    const b = ipToBig(ip);
    if (!b) return false;
    return list.some(n => n.bits === b.bits && b.v >> n.shift === n.net);
  };
}

async function loadRanges(kind) {
  const prefixes = [];
  for (const url of RANGES[kind] || []) {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    const j = await res.json();
    for (const p of j.prefixes || []) {
      const c = p.ipv4Prefix || p.ipv6Prefix;
      if (c) prefixes.push(c);
    }
  }
  return prefixes.length ? cidrMatcher(prefixes) : null;
}

async function reverseOk(ip, re) {
  try {
    const names = await Promise.race([dns.reverse(ip), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 5000))]);
    const name = names.find(n => re.test(n));
    if (!name) return names.length ? false : null;
    const addrs = await dns.lookup(name, { all: true });
    return addrs.some(a => a.address === ip);
  } catch (e) {
    // ENOTFOUND: no reverse name at all, which real crawlers of these companies always have
    return /ENOTFOUND|NXDOMAIN/.test(e.code || e.message) ? false : null;
  }
}

/**
 * entries: [{ key: 'botId ip', ip, verify: 'google' | 'bing' | ... }]. Returns { key: status }.
 */
async function verifyIps(entries, { onProgress, concurrency = 16 } = {}) {
  const kinds = [...new Set(entries.map(e => e.verify))];
  const matchers = {};
  const notes = [];
  for (const k of kinds) {
    if (!RANGES[k]) continue;
    try {
      matchers[k] = await loadRanges(k);
    } catch (e) {
      notes.push(`Could not download the ${k} IP list: ${e.message}`);
    }
  }
  const out = {};
  let next = 0,
    done = 0;
  const worker = async () => {
    while (next < entries.length) {
      const e = entries[next++];
      let st = 'unknown';
      const m = matchers[e.verify];
      if (m && m(e.ip)) st = 'verified';
      else if (RDNS[e.verify]) {
        const ok = await reverseOk(e.ip, RDNS[e.verify]);
        st = ok === true ? 'verified' : ok === false ? 'fake' : 'unknown';
      } else if (m) st = 'fake'; // a published list exists and the IP is not in it
      out[e.key] = st;
      done++;
      if (onProgress && done % 25 === 0) onProgress(done, entries.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, entries.length || 1) }, worker));
  return { results: out, notes };
}

module.exports = { verifyIps, cidrMatcher, ipToBig, RANGES };
