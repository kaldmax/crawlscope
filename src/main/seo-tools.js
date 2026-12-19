'use strict';
/**
 * Third-party SEO data with the user's own keys: Bing Webmaster Tools, PageSpeed Insights / CrUX,
 * link metrics from Ahrefs, Semrush, Moz and Majestic, and Slack / Teams alerts.
 * Only crawled URLs and the site address are sent to these services.
 */
const integrations = require('./integrations');

const key = id => {
  const k = integrations.get(id).key;
  if (!k) throw new Error(`No ${integrations.DEFS[id].name} key saved. Add it under Configuration → Integrations.`);
  return k;
};

async function get(url, { headers = {}, method = 'GET', body, timeoutMs = 45000, text = false } = {}) {
  const res = await fetch(url, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const t = await res.text();
  if (!res.ok) {
    let msg = t.slice(0, 300);
    try {
      const j = JSON.parse(t);
      msg = (j.error && (j.error.message || j.error)) || j.message || j.error_message || msg;
    } catch {
      /* plain-text error */
    }
    throw new Error(`${res.status}: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`.slice(0, 300));
  }
  if (text) return t;
  try {
    return JSON.parse(t);
  } catch {
    throw new Error('Unexpected answer: ' + t.slice(0, 200));
  }
}

/* ----------------------------- Bing Webmaster Tools ----------------------------- */
const BING = 'https://ssl.bing.com/webmaster/api.svc/json/';
const bing = (method, params = {}) =>
  get(BING + method + '?' + new URLSearchParams({ ...params, apikey: key('bing') })).then(j => (j && 'd' in j ? j.d : j));

async function bingSites() {
  return ((await bing('GetUserSites')) || []).map(s => s.Url);
}
/** Clicks / impressions per page from Bing for the site that matches the crawl. */
async function bingPages(siteUrl) {
  const rows = (await bing('GetPageStats', { siteUrl })) || [];
  return rows.map(r => ({
    url: r.Query,
    clicks: r.Clicks || 0,
    impressions: r.Impressions || 0,
    position: r.AvgImpressionPosition > 0 ? r.AvgImpressionPosition : null,
  }));
}
async function bingQueries(siteUrl) {
  const rows = (await bing('GetQueryStats', { siteUrl })) || [];
  return rows.map(r => ({
    query: r.Query,
    clicks: r.Clicks || 0,
    impressions: r.Impressions || 0,
    position: r.AvgImpressionPosition || null,
  }));
}

/* ----------------------------- PageSpeed / CrUX ----------------------------- */
/** Chrome UX Report field data (real users, last 28 days) for a URL, falling back to its origin. */
async function crux(url, formFactor = 'PHONE') {
  const k = key('google_api');
  const q = async body =>
    get('https://chromeuxreport.googleapis.com/v1/records:queryRecord', { method: 'POST', headers: { 'x-goog-api-key': k }, body });
  let j;
  let scope = 'page';
  try {
    j = await q({ url, formFactor });
  } catch (e) {
    if (!/^404/.test(e.message)) throw e;
    scope = 'origin';
    j = await q({ origin: new URL(url).origin, formFactor }).catch(e2 => {
      if (/^404/.test(e2.message)) return null;
      throw e2;
    });
  }
  if (!j || !j.record) return { scope: 'none' };
  const m = j.record.metrics || {};
  const p75 = k2 => (m[k2] && m[k2].percentiles ? Number(m[k2].percentiles.p75) : null);
  return {
    scope,
    lcp: p75('largest_contentful_paint'),
    inp: p75('interaction_to_next_paint'),
    cls: p75('cumulative_layout_shift'),
    fcp: p75('first_contentful_paint'),
    ttfb: p75('experimental_time_to_first_byte'),
  };
}

/* ----------------------------- Link metrics ----------------------------- */
const LINK_IDS = ['ahrefs', 'semrush', 'moz', 'majestic'];

/** Backlink metrics for up to `urls.length` pages: { url: { backlinks, refDomains, authority, authorityName } } */
async function linkMetrics(id, urls) {
  const out = {};
  if (id === 'moz') {
    for (let i = 0; i < urls.length; i += 50) {
      const batch = urls.slice(i, i + 50);
      const j = await get('https://lsapi.seomoz.com/v2/url_metrics', {
        method: 'POST',
        headers: { authorization: 'Basic ' + key('moz') },
        body: { targets: batch },
      });
      (j.results || []).forEach((r, k) => {
        out[batch[k]] = {
          backlinks: r.external_pages_to_page ?? r.pages_to_page ?? null,
          refDomains: r.root_domains_to_page ?? null,
          authority: r.page_authority ?? null,
          authorityName: 'Page Authority',
          domainAuthority: r.domain_authority ?? null,
        };
      });
    }
  } else if (id === 'majestic') {
    for (let i = 0; i < urls.length; i += 100) {
      const batch = urls.slice(i, i + 100);
      const params = { app_api_key: key('majestic'), cmd: 'GetIndexItemInfo', datasource: 'fresh', items: String(batch.length) };
      batch.forEach((u, k) => (params['item' + k] = u));
      const j = await get('https://api.majestic.com/api/json?' + new URLSearchParams(params));
      if (j.Code && j.Code !== 'OK') throw new Error('Majestic: ' + (j.ErrorMessage || j.Code));
      const rows = (j.DataTables && j.DataTables.Results && j.DataTables.Results.Data) || [];
      rows.forEach(r => {
        out[r.Item] = {
          backlinks: r.ExtBackLinks ?? null,
          refDomains: r.RefDomains ?? null,
          authority: r.TrustFlow ?? null,
          authorityName: 'Trust Flow',
          citationFlow: r.CitationFlow ?? null,
        };
      });
    }
  } else if (id === 'ahrefs') {
    const date = new Date().toISOString().slice(0, 10);
    for (const u of urls) {
      const q = new URLSearchParams({ target: u, mode: 'exact', date });
      const j = await get('https://api.ahrefs.com/v3/site-explorer/backlinks-stats?' + q, {
        headers: { authorization: 'Bearer ' + key('ahrefs') },
      });
      const m = j.metrics || {};
      const ur = await (async () => {
        const r = await get('https://api.ahrefs.com/v3/site-explorer/url-rating?' + new URLSearchParams({ target: u, date }), {
          headers: { authorization: 'Bearer ' + key('ahrefs') },
        });
        return (r.url_rating && (r.url_rating.url_rating ?? r.url_rating)) ?? null;
      })().catch(() => null);
      out[u] = {
        backlinks: m.live ?? null,
        refDomains: m.live_refdomains ?? null,
        authority: typeof ur === 'number' ? ur : null,
        authorityName: 'URL Rating',
      };
    }
  } else if (id === 'semrush') {
    for (const u of urls) {
      const q = new URLSearchParams({
        key: key('semrush'),
        type: 'backlinks_overview',
        target: u,
        target_type: 'url',
        export_columns: 'ascore,total,domains_num',
      });
      const t = await get('https://api.semrush.com/analytics/v1/?' + q, { text: true });
      if (/^ERROR/i.test(t.trim())) {
        if (/NOTHING FOUND/i.test(t)) {
          out[u] = { backlinks: 0, refDomains: 0, authority: null, authorityName: 'Authority Score' };
          continue;
        }
        throw new Error('Semrush: ' + t.trim().slice(0, 200));
      }
      const [head, row] = t.trim().split(/\r?\n/);
      const cols = head.split(';');
      const vals = (row || '').split(';');
      const v = n => {
        const i = cols.indexOf(n);
        return i >= 0 && vals[i] !== '' ? Number(vals[i]) : null;
      };
      out[u] = { backlinks: v('total'), refDomains: v('domains_num'), authority: v('ascore'), authorityName: 'Authority Score' };
    }
  } else throw new Error('Unknown link-data provider: ' + id);
  return out;
}

/* ----------------------------- Alerts ----------------------------- */
/** Post a short message to a Slack, Teams, Discord or Google Chat incoming webhook. */
async function notify(text) {
  const url = key('slack');
  if (!/^https:\/\//.test(url)) throw new Error('The webhook must be an https:// URL.');
  const host = new URL(url).hostname;
  const body = /discord/.test(host) ? { content: text } : { text };
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Webhook answered ${res.status}`);
  return true;
}

/** Sends an email through the user's SMTP server. `transport` is only for tests. */
async function sendEmail({ subject, text, html }, transport) {
  const s = integrations.get('smtp');
  if (!s.host || !s.to) throw new Error('Set up the SMTP server and the address to send to first.');
  const port = Number(s.port) || 587;
  const mailer = require('nodemailer').createTransport(
    transport || {
      host: s.host,
      port,
      secure: port === 465,
      requireTLS: port !== 465 && port !== 25,
      auth: s.user ? { user: s.user, pass: s.key || '' } : undefined,
      connectionTimeout: 20000,
      socketTimeout: 30000,
    },
  );
  return mailer.sendMail({ from: s.from || s.user, to: s.to, subject, text, html });
}

/* ----------------------------- Connection tests ----------------------------- */
async function test(id, { url } = {}) {
  const sample = url || 'https://www.example.com/';
  if (id === 'bing') {
    const s = await bingSites();
    return {
      ok: true,
      detail: `${s.length} verified site${s.length === 1 ? '' : 's'}${s.length ? ': ' + s.slice(0, 3).join(', ') : ''}`,
      sites: s,
    };
  }
  if (id === 'google_api') {
    const c = await crux(sample);
    return {
      ok: true,
      detail:
        c.scope === 'none' ? 'Key works (no Chrome UX data for this site yet).' : `Key works · real-user LCP ${c.lcp} ms (${c.scope})`,
    };
  }
  if (LINK_IDS.includes(id)) {
    const m = (await linkMetrics(id, [sample]))[sample] || Object.values(await linkMetrics(id, [sample]))[0] || {};
    return { ok: true, detail: `Key works · ${sample}: ${m.backlinks ?? '–'} backlinks, ${m.refDomains ?? '–'} linking domains` };
  }
  if (id === 'slack') {
    await notify('✓ CrawlScope is connected. Crawl alerts will appear here.');
    return { ok: true, detail: 'Test message sent.' };
  }
  if (id === 'smtp') {
    await sendEmail({ subject: 'CrawlScope test email', text: 'CrawlScope can send you crawl alerts by email.' });
    return { ok: true, detail: 'Test email sent to ' + integrations.get('smtp').to };
  }
  throw new Error('Nothing to test for ' + id);
}

module.exports = { LINK_IDS, bingSites, bingPages, bingQueries, crux, linkMetrics, notify, sendEmail, test };
