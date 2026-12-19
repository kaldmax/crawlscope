'use strict';
/**
 * Grammar, style and (for non-English pages) spelling checks with LanguageTool.
 * Free public API by default (20 requests a minute, 20 KB a request); a LanguageTool Premium
 * username + API key from Integrations, or your own LanguageTool server, lifts the limits.
 * Only the visible text of the chosen pages is sent.
 */
const integrations = require('./integrations');

const PUBLIC = 'https://api.languagetool.org/v2/check';
const PREMIUM = 'https://api.languagetoolplus.com/v2/check';
const MAX_CHARS = 18000;
// rules that misfire on text pulled out of web pages
const SKIP_RULES = new Set([
  'WHITESPACE_RULE',
  'COMMA_PARENTHESIS_WHITESPACE',
  'UPPERCASE_SENTENCE_START',
  'PUNCTUATION_PARAGRAPH_END',
  'EN_QUOTES',
  'DASH_RULE',
  'ARABIC_WHITESPACE',
]);

function endpoint() {
  const lt = integrations.get('languagetool') || {};
  if (lt.server) return { url: lt.server.replace(/\/+$/, '').replace(/(\/v2\/check)?$/, '/v2/check'), auth: {}, own: true, delayMs: 0 };
  if (lt.key && lt.user) return { url: PREMIUM, auth: { username: lt.user, apiKey: lt.key }, premium: true, delayMs: 600 };
  return { url: PUBLIC, auth: {}, delayMs: 3200 };
}

function langCode(lang) {
  const l = String(lang || '')
    .toLowerCase()
    .replace('_', '-');
  if (!l) return 'auto';
  if (l.startsWith('en-gb') || l.startsWith('en-uk')) return 'en-GB';
  if (l.startsWith('en-au')) return 'en-AU';
  if (l.startsWith('en-ca')) return 'en-CA';
  if (l.startsWith('en-us')) return 'en-US';
  if (l.startsWith('en')) return 'en'; // no variant: no US-vs-UK spelling or style notes
  if (l.startsWith('de')) return 'de-DE';
  if (l.startsWith('pt-br')) return 'pt-BR';
  if (l.startsWith('pt')) return 'pt-PT';
  return l.split('-')[0];
}

/** Joins text blocks into one text of at most MAX_CHARS, cut at a block boundary. */
function joinBlocks(blocks) {
  let text = '';
  let cut = false;
  for (const b of blocks) {
    if (text.length + b.length + 2 > MAX_CHARS) {
      cut = true;
      break;
    }
    text += (text ? '\n\n' : '') + b;
  }
  return { text, cut };
}

function kindOf(m) {
  const t = (m.rule && m.rule.issueType) || '';
  const cat = (m.rule && m.rule.category && m.rule.category.id) || '';
  const id = (m.rule && m.rule.id) || '';
  // dictionary spell checkers only; confused words (their / there) count as grammar
  if (/MORFOLOGIK|HUNSPELL|SPELLER|SPELLING_RULE/i.test(id) || (t === 'misspelling' && cat === 'TYPOS' && !/CONFUS/i.test(id)))
    return 'spelling';
  if (cat === 'PUNCTUATION' || t === 'typographical') return 'punctuation';
  if (t === 'style' || t === 'locale-violation' || /STYLE|REDUNDANCY|PLAIN_ENGLISH|AMERICAN|BRITISH|REGIONALISMS/.test(cat)) return 'style';
  return 'grammar';
}

/** Checks one text. Returns { language, matches: [{ kind, message, context, word, replacements, rule }] }. */
async function check(text, lang) {
  const ep = endpoint();
  const body = new URLSearchParams({ text, language: langCode(lang), level: 'default', ...ep.auth });
  if (body.get('language') === 'auto') body.set('preferredVariants', 'en-US,de-DE,pt-PT,ca-ES');
  const res = await fetch(ep.url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body,
    signal: AbortSignal.timeout(60000),
  });
  if (res.status === 429)
    throw Object.assign(new Error('LanguageTool’s free limit was reached. Wait a minute, or add a Premium key in Integrations.'), {
      retry: true,
    });
  if (res.status === 401 || res.status === 403) throw new Error('LanguageTool rejected the username or API key in Integrations.');
  if (!res.ok) throw new Error(`LanguageTool answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const j = await res.json();
  const matches = (j.matches || [])
    .filter(m => !SKIP_RULES.has(m.rule && m.rule.id))
    .map(m => {
      const c = m.context || {};
      return {
        kind: kindOf(m),
        message: m.message || m.shortMessage || '',
        context: c.text || '',
        word: (c.text || '').substr(c.offset || 0, c.length || 0),
        replacements: (m.replacements || []).slice(0, 3).map(r => r.value),
        rule: (m.rule && m.rule.description) || '',
        ruleId: (m.rule && m.rule.id) || '',
      };
    });
  return { language: (j.language && (j.language.detectedLanguage || {}).name) || (j.language || {}).name || '', matches };
}

module.exports = { check, joinBlocks, endpoint, langCode };
