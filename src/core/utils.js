'use strict';
const crypto = require('crypto');

/** Resolve and normalise a URL. Returns null for non-http(s) URLs. */
function normalizeUrl(raw, base, opts = {}) {
  if (!raw) return null;
  raw = String(raw).trim();
  if (!raw || /^(javascript|mailto|tel|data|sms|ftp|file|about|blob):/i.test(raw)) return null;
  let u;
  try {
    u = new URL(raw, base);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  u.hash = '';
  if ((u.protocol === 'http:' && u.port === '80') || (u.protocol === 'https:' && u.port === '443')) u.port = '';
  if (opts.stripQuery) u.search = '';
  else if (opts.ignoreParams && opts.ignoreParams.length && u.search) {
    for (const p of opts.ignoreParams) u.searchParams.delete(p);
    if (![...u.searchParams.keys()].length) u.search = '';
  }
  if (opts.lowercasePath) u.pathname = u.pathname.toLowerCase();
  return u.href;
}

function rootDomain(host) {
  return host.replace(/^www\./i, '').toLowerCase();
}

function md5(s) {
  return crypto.createHash('md5').update(s).digest('hex');
}

function collapseWs(s) {
  return (s || '').replace(/\s+/g, ' ').trim();
}

function wordsOf(text) {
  const t = collapseWs(text);
  if (!t) return [];
  return t.split(' ').filter(w => /[\p{L}\p{N}]/u.test(w));
}

/* ---------- Pixel width estimate (Arial widths per 1000 em) ---------- */
const W = {};
const table = {
  ' ': 278,
  '!': 278,
  '"': 355,
  '#': 556,
  $: 556,
  '%': 889,
  '&': 667,
  "'": 191,
  '(': 333,
  ')': 333,
  '*': 389,
  '+': 584,
  ',': 278,
  '-': 333,
  '.': 278,
  '/': 278,
  ':': 278,
  ';': 278,
  '<': 584,
  '=': 584,
  '>': 584,
  '?': 556,
  '@': 1015,
  '[': 278,
  '\\': 278,
  ']': 278,
  '^': 469,
  _: 556,
  '`': 333,
  '{': 334,
  '|': 260,
  '}': 334,
  '~': 584,
  A: 667,
  B: 667,
  C: 722,
  D: 722,
  E: 667,
  F: 611,
  G: 778,
  H: 722,
  I: 278,
  J: 500,
  K: 667,
  L: 556,
  M: 833,
  N: 722,
  O: 778,
  P: 667,
  Q: 778,
  R: 722,
  S: 667,
  T: 611,
  U: 722,
  V: 667,
  W: 944,
  X: 667,
  Y: 667,
  Z: 611,
  a: 556,
  b: 556,
  c: 500,
  d: 556,
  e: 556,
  f: 278,
  g: 556,
  h: 556,
  i: 222,
  j: 222,
  k: 500,
  l: 222,
  m: 833,
  n: 556,
  o: 556,
  p: 556,
  q: 556,
  r: 333,
  s: 500,
  t: 278,
  u: 556,
  v: 500,
  w: 722,
  x: 500,
  y: 500,
  z: 500,
};
Object.assign(W, table);
for (let d = 0; d <= 9; d++) W[String(d)] = 556;
function pixelWidth(text, fontPx) {
  let sum = 0;
  for (const ch of text || '') {
    const c = ch.codePointAt(0);
    if (W[ch] !== undefined) sum += W[ch];
    else if (c >= 0x2e80)
      sum += 1000; // CJK & wide
    else sum += 556;
  }
  return Math.round((sum * fontPx) / 1000);
}

/* ---------- Readability ---------- */
function syllables(word) {
  word = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!word) return 0;
  if (word.length <= 3) return 1;
  word = word.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  const m = word.match(/[aeiouy]{1,2}/g);
  return Math.max(1, m ? m.length : 1);
}
const isTerminator = code => code === 46 || code === 33 || code === 63; // . ! ?

/**
 * Counts sentences: text that ends in . ! or ? followed by whitespace or the end of the text.
 * A single pass that counts exactly what /[^.!?]+[.!?]+(\s|$)/g matches. That regex goes
 * quadratic on long text with few sentence ends (lists, tables, languages with other
 * punctuation), which froze the crawl for seconds on pages of a few hundred KB.
 */
function countSentences(text) {
  const n = text.length;
  let count = 0;
  let hasBody = false; // seen text since the last sentence end (or failed terminator)
  let i = 0;
  while (i < n) {
    if (!isTerminator(text.charCodeAt(i))) {
      hasBody = true;
      i++;
      continue;
    }
    let j = i;
    while (j < n && isTerminator(text.charCodeAt(j))) j++;
    const ends = j === n || /\s/.test(text[j]);
    if (hasBody && ends) {
      count++;
      j++; // the whitespace belongs to this sentence
    }
    hasBody = false;
    i = j;
  }
  return count;
}

function fleschReadingEase(text) {
  const sentences = countSentences(text) || 1;
  const words = wordsOf(text);
  if (words.length < 30) return null;
  let syl = 0;
  for (const w of words) syl += syllables(w);
  const score = 206.835 - 1.015 * (words.length / sentences) - 84.6 * (syl / words.length);
  return Math.round(Math.max(0, Math.min(100, score)) * 10) / 10;
}
function readabilityLabel(score) {
  if (score == null) return '';
  if (score >= 80) return 'Easy';
  if (score >= 60) return 'Normal';
  if (score >= 50) return 'Fairly difficult';
  if (score >= 30) return 'Difficult';
  return 'Very difficult';
}

/* ---------- SimHash (64-bit) for near-duplicate detection ---------- */
function hash64(str) {
  // FNV-1a 64-bit
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < str.length; i++) {
    h ^= BigInt(str.charCodeAt(i));
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return h;
}
function simhash(words) {
  if (words.length < 20) return null;
  const v = new Array(64).fill(0);
  const lw = words.map(w => w.toLowerCase());
  for (let i = 0; i + 2 < lw.length; i++) {
    const h = hash64(lw[i] + ' ' + lw[i + 1] + ' ' + lw[i + 2]);
    for (let b = 0; b < 64; b++) v[b] += (h >> BigInt(b)) & 1n ? 1 : -1;
  }
  let out = 0n;
  for (let b = 0; b < 64; b++) if (v[b] > 0) out |= 1n << BigInt(b);
  return out.toString(16).padStart(16, '0');
}
function hamming(a, b) {
  let x = BigInt('0x' + a) ^ BigInt('0x' + b);
  let c = 0;
  while (x) {
    x &= x - 1n;
    c++;
  }
  return c;
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

function csvEscape(v) {
  if (v == null) return '';
  const s = Array.isArray(v) ? v.join(' | ') : String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function htmlEscape(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

/**
 * A message for any thrown value. Some errors have none: a refused connection that was tried
 * on both IPv6 and IPv4 is an AggregateError with an empty message and the causes in `.errors`.
 * Callers report failures as `{ error: message }`, so an empty message would read as success.
 */
function errorMessage(e) {
  if (e && e.message) return e.message;
  const inner = e && Array.isArray(e.errors) ? e.errors.map(x => x && x.message).filter(Boolean) : [];
  if (inner.length) return [...new Set(inner)].join('; ');
  return (e && e.code) || String(e || 'Unknown error');
}

module.exports = {
  errorMessage,
  normalizeUrl,
  rootDomain,
  md5,
  collapseWs,
  wordsOf,
  pixelWidth,
  fleschReadingEase,
  readabilityLabel,
  simhash,
  hamming,
  sleep,
  csvEscape,
  htmlEscape,
  countSentences,
};
