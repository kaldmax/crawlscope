'use strict';
/**
 * Offline English spell check (US and UK spelling are both accepted) with nspell and the
 * Hunspell dictionaries from dictionary-en / dictionary-en-gb. Built to avoid false alarms:
 * capitalised words (names, brands, sentence starts), acronyms, words with digits, URLs, emails
 * and handles are skipped, and words flagged on many pages of a site are treated as that site's
 * own vocabulary (see siteVocabulary).
 */
const fs = require('fs');
const path = require('path');

let dicts = null;
function load() {
  if (dicts !== null) return dicts;
  try {
    const nspell = require('nspell');
    const base = path.join(path.dirname(require.resolve('nspell/package.json')), '..');
    const one = name => nspell(fs.readFileSync(path.join(base, name, 'index.aff')), fs.readFileSync(path.join(base, name, 'index.dic')));
    dicts = [one('dictionary-en'), one('dictionary-en-gb')];
  } catch {
    dicts = false;
  }
  return dicts;
}

// common modern words the Hunspell lists miss
const EXTRA = new Set(
  (
    'wellbeing screentime ebook ebooks website websites webpage webpages online offline email emails app apps ' +
    'smartphone smartphones login logout signup homepage livestream podcast podcasts vlog blog blogs blogger ' +
    'bloggers startup startups covid hashtag hashtags selfie selfies unsubscribe cybersecurity metadata ' +
    'workflow workflows dropdown checkbox chatbot chatbots wifi bluetooth youtube instagram tiktok whatsapp ' +
    'cryptocurrency fintech healthcare skincare haircare playdate playdates storybook storybooks bestseller ' +
    'bestsellers ok okay vs etc carb carbs veggie veggies yoghurt yoghurts statin statins prescriber prescribers'
  ).split(' '),
);

const PREFIXES = new Set(
  'pre non intra inter anti post multi sub co re semi self mid over under ex ultra micro macro mini cross counter de un bi tri'.split(' '),
);
const known = w => {
  const d = load();
  return EXTRA.has(w) || PREFIXES.has(w) || d[0].correct(w) || d[1].correct(w);
};
const ok = w => {
  if (!load()) return true;
  if (known(w)) return true;
  // British spellings the lists miss: oesophagus, foetus, haemoglobin, paediatric
  if (/ae|oe/.test(w) && known(w.replace(/ae/g, 'e').replace(/oe/g, 'e'))) return true;
  return false;
};

const ABC = 'abcdefghijklmnopqrstuvwxyz';
const nearCache = new Map();
/**
 * A dictionary word one keystroke away (a missing, extra, wrong or swapped letter), or ''.
 * Real typos almost always have one; specialist terms (drug names, jargon) rarely do.
 */
function nearWord(word) {
  const w = word.toLowerCase();
  if (w.length > 30) return '';
  if (nearCache.has(w)) return nearCache.get(w);
  let hit = '';
  const tryW = c => {
    if (!hit && c.length >= 2 && known(c)) hit = c; // strict: no British oe/ae guesses here
  };
  for (let i = 0; i < w.length - 1 && !hit; i++) if (w[i] !== w[i + 1]) tryW(w.slice(0, i) + w[i + 1] + w[i] + w.slice(i + 2)); // swapped
  for (let i = 0; i <= w.length && !hit; i++)
    for (const ch of ABC) {
      tryW(w.slice(0, i) + ch + w.slice(i)); // missing letter
      if (i < w.length && ch !== w[i]) tryW(w.slice(0, i) + ch + w.slice(i + 1)); // wrong letter
      if (hit) break;
    }
  for (let i = 0; i < w.length && !hit; i++) tryW(w.slice(0, i) + w.slice(i + 1)); // extra letter
  if (nearCache.size < 50000) nearCache.set(w, hit);
  return hit;
}

/** Short words have many neighbours (carb → card), so for them only swapped letters count (teh, adn). */
function likelyTypo(word) {
  const near = nearWord(word);
  if (!near || word.length > 4) return !!near;
  const w = word.toLowerCase();
  for (let i = 0; i < w.length - 1; i++) if (ok(w.slice(0, i) + w[i + 1] + w[i] + w.slice(i + 2))) return true;
  return false;
}

/** True when a page should be spell-checked in English. */
function isEnglishPage(lang, text) {
  if (lang) return /^en\b/i.test(lang);
  const sample = String(text || '').slice(0, 4000);
  const letters = sample.match(/\p{L}/gu) || [];
  if (letters.length < 200) return false;
  const latin = sample.match(/[A-Za-z]/g) || [];
  if (latin.length / letters.length < 0.95) return false;
  return (sample.match(/\b(the|and|of|to|is|in|for|with)\b/gi) || []).length >= 8;
}

/**
 * Checks blocks of page text. Returns { checked, errors, words: [{ word, count, context }] }.
 * ignore: Set of lowercase words to accept.
 */
function checkSpelling(blocks, { ignore, maxWords = 40 } = {}) {
  if (!load()) return { checked: 0, errors: 0, words: [], unavailable: true };
  const found = new Map();
  let checked = 0;
  for (const raw of blocks) {
    const text = String(raw || '').replace(/[’‘`]/g, "'");
    const re = /\S+/g;
    let m;
    while ((m = re.exec(text))) {
      let tok = m[0];
      if (/[0-9@#/\\_=<>{}[\]|~^*+$%&]|\.\w/.test(tok) || /^https?:/i.test(tok)) continue;
      if (/(?![A-Za-z])\p{L}/u.test(tok)) continue; // accented or non-Latin letters (café, naïve)
      tok = tok.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '');
      if (tok.length < 3 || tok.length > 30 || /[^A-Za-z'-]/.test(tok)) continue;
      if (/[A-Z]/.test(tok)) continue; // names, brands, acronyms, sentence starts
      const word = tok.replace(/'s$|s'$/, m2 => (m2 === "s'" ? 's' : ''));
      checked++;
      const parts = word.split('-').filter(Boolean);
      const bad =
        parts.length > 1
          ? !ok(word) && parts.some(p => p.length >= 3 && !ok(p.replace(/'$/, '')))
          : !ok(word) && !ok(word.replace(/'$/, ''));
      if (!bad) continue;
      const key = word.toLowerCase();
      if (ignore && ignore.has(key)) continue;
      const e = found.get(key);
      if (e) e.count++;
      else if (!likelyTypo(parts.length > 1 ? parts.find(p => p.length >= 3 && !ok(p)) || word : word.replace(/'$/, ''))) continue;
      else {
        const a = Math.max(0, m.index - 45);
        const ctx =
          (a > 0 ? '…' : '') + text.slice(a, m.index + m[0].length + 45).trim() + (m.index + m[0].length + 45 < text.length ? '…' : '');
        found.set(key, {
          word,
          count: 1,
          context: ctx,
          near: nearWord(parts.length > 1 ? parts.find(p => p.length >= 3 && !ok(p)) || word : word),
        });
      }
    }
  }
  // a word used 4+ times on one page is deliberate (a name or term), not a slip of the keyboard
  const words = [...found.values()].filter(w => w.count < 4).sort((a, b) => b.count - a.count);
  return { checked, errors: words.reduce((n, w) => n + w.count, 0), words: words.slice(0, maxWords) };
}

/**
 * Words flagged on many pages are almost always the site's own names and jargon, not typos.
 * Removes them from every record and returns them, so they can be listed for review.
 */
function siteVocabulary(records) {
  const pages = records.filter(r => r.spellingWords && r.spellingChecked);
  if (pages.length < 5) return [];
  const df = new Map();
  for (const r of pages) for (const w of r.spellingWords) df.set(w.word.toLowerCase(), (df.get(w.word.toLowerCase()) || 0) + 1);
  const limit = 3; // the same "typo" on three pages is a name or a term, not a slip
  const vocab = new Set([...df].filter(([, n]) => n >= limit).map(([w]) => w));
  if (!vocab.size) return [];
  for (const r of pages) {
    const keep = r.spellingWords.filter(w => !vocab.has(w.word.toLowerCase()));
    if (keep.length !== r.spellingWords.length) {
      r.spellingWords = keep;
      r.spellingErrors = keep.reduce((n, w) => n + w.count, 0);
    }
  }
  return [...vocab].map(w => ({ word: w, pages: df.get(w) })).sort((a, b) => b.pages - a.pages);
}

const sugCache = new Map();
/** Up to 3 suggested spellings (slower: call for a handful of words, not whole pages). */
function suggest(word) {
  const d = load();
  if (!d) return [];
  const k = word.toLowerCase();
  if (sugCache.has(k)) return sugCache.get(k);
  const out = [...new Set([...d[0].suggest(word), ...d[1].suggest(word)])].slice(0, 3);
  if (sugCache.size < 5000) sugCache.set(k, out);
  return out;
}

module.exports = { checkSpelling, isEnglishPage, siteVocabulary, suggest, nearWord };
