'use strict';
/**
 * Integrations: API keys for AI providers and SEO tools, kept encrypted in the OS keychain
 * (Electron safeStorage). Keys never go to the renderer: it only sees whether a key is saved
 * and its last four characters.
 */
const fs = require('fs');
const path = require('path');
const { app, safeStorage } = require('electron');

const file = () => path.join(app.getPath('userData'), 'integrations.bin');
let store = null;

/** Each integration: the fields it stores (secret ones are masked) and what it is for. */
const DEFS = {
  anthropic: { name: 'Claude API', group: 'ai', fields: { key: 'API key' }, url: 'https://console.anthropic.com/settings/keys' },
  openai: { name: 'OpenAI API', group: 'ai', fields: { key: 'API key' }, url: 'https://platform.openai.com/api-keys' },
  gemini: { name: 'Google Gemini', group: 'ai', fields: { key: 'API key' }, url: 'https://aistudio.google.com/apikey' },
  mistral: { name: 'Mistral', group: 'ai', fields: { key: 'API key' }, url: 'https://console.mistral.ai/api-keys' },
  perplexity: { name: 'Perplexity', group: 'ai', fields: { key: 'API key' }, url: 'https://www.perplexity.ai/account/api/keys' },
  google_api: {
    name: 'PageSpeed Insights & CrUX',
    group: 'google',
    fields: { key: 'Google API key' },
    url: 'https://console.cloud.google.com/apis/credentials',
  },
  bing: { name: 'Bing Webmaster Tools', group: 'seo', fields: { key: 'API key' }, url: 'https://www.bing.com/webmasters/settings/api' },
  ahrefs: { name: 'Ahrefs', group: 'seo', fields: { key: 'API token' }, url: 'https://app.ahrefs.com/account/api-keys' },
  semrush: {
    name: 'Semrush',
    group: 'seo',
    fields: { key: 'API key' },
    url: 'https://www.semrush.com/accounts/subscription-info/api-units/',
  },
  moz: { name: 'Moz', group: 'seo', fields: { key: 'API token' }, url: 'https://moz.com/products/api/keys' },
  majestic: { name: 'Majestic', group: 'seo', fields: { key: 'API key' }, url: 'https://majestic.com/account/api' },
  languagetool: {
    name: 'LanguageTool',
    group: 'content',
    fields: { user: 'Username (Premium)', key: 'API key (Premium)', server: 'Or your own server URL' },
    url: 'https://languagetool.org/editor/settings/access-tokens',
  },
  slack: {
    name: 'Slack / Teams webhook',
    group: 'alerts',
    fields: { key: 'Incoming webhook URL' },
    url: 'https://api.slack.com/messaging/webhooks',
  },
  smtp: {
    name: 'Email (SMTP)',
    group: 'alerts',
    fields: {
      host: 'SMTP server',
      port: 'Port (587 or 465)',
      user: 'Username',
      key: 'Password or app password',
      from: 'From address',
      to: 'Send alerts to',
    },
    url: 'https://support.google.com/accounts/answer/185833',
  },
};
const SECRET = new Set(['key']);
const saved = (id, v) => (id === 'languagetool' ? !!(v.key || v.server) : id === 'smtp' ? !!(v.host && v.to) : !!v.key);

function load() {
  if (store) return store;
  try {
    const buf = fs.readFileSync(file());
    store = JSON.parse(safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString());
  } catch {
    store = {};
  }
  return store;
}
function persist() {
  const data = JSON.stringify(store || {});
  fs.writeFileSync(file(), safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(data) : Buffer.from(data), { mode: 0o600 });
}

/** The full saved values for one integration (main process only). */
function get(id) {
  return { ...(load()[id] || {}) };
}
function has(id) {
  const v = load()[id];
  return !!(v && v.key);
}
/** Save (or clear with empty values) the fields of one integration. */
function set(id, values) {
  if (!DEFS[id]) throw new Error('Unknown integration: ' + id);
  const s = load();
  const cur = { ...(s[id] || {}) };
  for (const [k, v] of Object.entries(values || {})) {
    if (!(k in DEFS[id].fields) && !['model', 'site', 'alerts'].includes(k)) continue;
    const t = typeof v === 'string' ? v.trim() : v;
    if (t === '' || t == null) delete cur[k];
    else cur[k] = String(t).slice(0, 4096);
  }
  if (Object.keys(cur).length) s[id] = { ...cur, savedAt: new Date().toISOString() };
  else delete s[id];
  persist();
  return summary();
}
const mask = v => (v ? '••••' + String(v).slice(-4) : '');
/** What the renderer may see: saved or not, a masked hint, non-secret values. */
function summary() {
  const s = load();
  return Object.fromEntries(
    Object.entries(DEFS).map(([id, d]) => {
      const v = s[id] || {};
      const fields = Object.fromEntries(Object.keys(d.fields).map(k => [k, SECRET.has(k) ? mask(v[k]) : v[k] || '']));
      return [
        id,
        {
          ...d,
          id,
          saved: saved(id, v),
          fields,
          model: v.model || '',
          site: v.site || '',
          alerts: v.alerts || '',
          savedAt: v.savedAt || '',
        },
      ];
    }),
  );
}

module.exports = { DEFS, get, has, set, summary };
