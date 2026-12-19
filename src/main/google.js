'use strict';
/**
 * Google Search Console + Google Analytics 4, through the user's own Google account.
 * OAuth 2.0 for installed apps: loopback redirect + PKCE. The user supplies their own
 * "Desktop app" OAuth client from Google Cloud Console. The refresh token is encrypted with
 * the OS keychain (Electron safeStorage) and never leaves this computer except to Google.
 */
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { app, shell, safeStorage } = require('electron');

const SCOPES = [
  'https://www.googleapis.com/auth/webmasters.readonly',
  'https://www.googleapis.com/auth/analytics.readonly',
  // only the spreadsheets CrawlScope creates itself; no access to the user's other files
  'https://www.googleapis.com/auth/drive.file',
  'openid',
  'email',
];
const file = () => path.join(app.getPath('userData'), 'google-auth.bin');
let state = null; // { clientId, clientSecret, refreshToken, email, accessToken, expires }

function save() {
  const data = JSON.stringify({
    clientId: state.clientId,
    clientSecret: state.clientSecret,
    refreshToken: state.refreshToken,
    email: state.email,
  });
  fs.writeFileSync(file(), safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(data) : Buffer.from(data), { mode: 0o600 });
}
function load() {
  if (state) return state;
  try {
    const buf = fs.readFileSync(file());
    const txt = safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString();
    state = JSON.parse(txt);
  } catch {
    state = null;
  }
  return state;
}
function status() {
  const s = load();
  return { connected: !!(s && s.refreshToken), email: s && s.email ? s.email : '', hasClient: !!(s && s.clientId) };
}
function disconnect() {
  const s = load();
  if (s && s.refreshToken)
    fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(s.refreshToken), { method: 'POST' }).catch(() => {});
  state = null;
  try {
    fs.rmSync(file(), { force: true });
  } catch {}
  return status();
}

const b64url = buf => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Opens the Google consent page in the browser and waits for the loopback redirect. */
function connect({ clientId, clientSecret }) {
  clientId = String(clientId || '').trim();
  clientSecret = String(clientSecret || '').trim();
  if (!/\.apps\.googleusercontent\.com$/.test(clientId))
    return Promise.reject(new Error('Enter the OAuth client ID from Google Cloud Console (it ends in .apps.googleusercontent.com).'));
  const verifier = b64url(crypto.randomBytes(48));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const st = b64url(crypto.randomBytes(16));
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (u.pathname !== '/callback') {
        res.writeHead(404);
        return res.end();
      }
      const done = (ok, msg) => {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(
          `<!doctype html><meta charset="utf-8"><body style="font:16px -apple-system,sans-serif;padding:60px;text-align:center"><h2>${ok ? '✓ Connected to CrawlScope' : 'Sign-in failed'}</h2><p>${msg}</p><p style="color:#888">You can close this tab.</p>`,
        );
      };
      clearTimeout(timer);
      server.close();
      if (u.searchParams.get('state') !== st) {
        done(false, 'State mismatch.');
        return reject(new Error('Sign-in failed (state mismatch).'));
      }
      const code = u.searchParams.get('code');
      if (!code) {
        done(false, u.searchParams.get('error') || 'No code.');
        return reject(new Error('Google sign-in was cancelled: ' + (u.searchParams.get('error') || '')));
      }
      try {
        const port = server.address() ? server.address().port : u.port;
        const tok = await tokenRequest({
          code,
          client_id: clientId,
          client_secret: clientSecret,
          code_verifier: verifier,
          grant_type: 'authorization_code',
          redirect_uri: redirect,
        });
        if (!tok.refresh_token)
          throw new Error('Google did not return a refresh token. Remove CrawlScope from your Google account permissions and try again.');
        let email = '';
        try {
          email = JSON.parse(Buffer.from(tok.id_token.split('.')[1], 'base64').toString()).email || '';
        } catch {}
        state = {
          clientId,
          clientSecret,
          refreshToken: tok.refresh_token,
          email,
          accessToken: tok.access_token,
          expires: Date.now() + (tok.expires_in - 60) * 1000,
        };
        save();
        done(true, 'Search Console and Analytics are connected. Return to CrawlScope.');
        resolve(status());
        void port;
      } catch (e) {
        done(false, e.message);
        reject(e);
      }
    });
    let redirect = '';
    const timer = setTimeout(
      () => {
        server.close();
        reject(new Error('Timed out waiting for Google sign-in.'));
      },
      5 * 60 * 1000,
    );
    server.listen(0, '127.0.0.1', () => {
      redirect = `http://127.0.0.1:${server.address().port}/callback`;
      const q = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirect,
        response_type: 'code',
        scope: SCOPES.join(' '),
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state: st,
        access_type: 'offline',
        prompt: 'consent',
      });
      shell.openExternal('https://accounts.google.com/o/oauth2/v2/auth?' + q);
    });
  });
}

async function tokenRequest(body) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j.error_description || j.error || 'Google token error');
  return j;
}
async function token() {
  const s = load();
  if (!s || !s.refreshToken) throw new Error('Connect your Google account first (Configuration › Google).');
  if (s.accessToken && s.expires > Date.now()) return s.accessToken;
  const t = await tokenRequest({
    client_id: s.clientId,
    client_secret: s.clientSecret,
    refresh_token: s.refreshToken,
    grant_type: 'refresh_token',
  });
  s.accessToken = t.access_token;
  s.expires = Date.now() + (t.expires_in - 60) * 1000;
  return s.accessToken;
}
async function api(url, body) {
  const res = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: 'Bearer ' + (await token()), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (j.error && (j.error.message || j.error.status)) || res.statusText;
    if (res.status === 403 && /insufficient.*scope|ACCESS_TOKEN_SCOPE_INSUFFICIENT/i.test(JSON.stringify(j)))
      throw new Error(
        'Your Google connection does not allow creating spreadsheets yet. Disconnect and connect Google again (Configuration › Google) to allow it.',
      );
    if (/has not been used|is disabled/i.test(msg))
      throw new Error(msg.split('.')[0] + '. Enable the API in Google Cloud Console (APIs & Services › Library) and try again.');
    throw new Error(msg);
  }
  return j;
}

/* ---------------- Search Console ---------------- */
async function gscSites() {
  const j = await api('https://www.googleapis.com/webmasters/v3/sites');
  return (j.siteEntry || [])
    .filter(s => s.permissionLevel !== 'siteUnverifiedUser')
    .map(s => ({ url: s.siteUrl, permission: s.permissionLevel }));
}
function matchProperty(sites, host) {
  const h = String(host || '').replace(/^www\./, '');
  return (
    (
      sites.find(s => s.url === `sc-domain:${h}`) ||
      sites.find(s => {
        try {
          return new URL(s.url).hostname.replace(/^www\./, '') === h;
        } catch {
          return false;
        }
      }) ||
      {}
    ).url || ''
  );
}
const day = d => new Date(d).toISOString().slice(0, 10);
async function gscQuery(site, body) {
  const out = [];
  for (let start = 0; start < 100000; start += 25000) {
    const j = await api(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`, {
      ...body,
      rowLimit: 25000,
      startRow: start,
      dataState: 'all',
    });
    out.push(...(j.rows || []));
    if (!j.rows || j.rows.length < 25000) break;
  }
  return out;
}
/** Page and page+query performance for the last `days` days (ending 2 days ago — GSC lag). */
async function gscFetch(site, days = 28) {
  const end = Date.now() - 2 * 864e5;
  const range = { startDate: day(end - (days - 1) * 864e5), endDate: day(end) };
  const prevEnd = end - days * 864e5;
  const prev = { startDate: day(prevEnd - (days - 1) * 864e5), endDate: day(prevEnd) };
  const [pages, pq, prevPages, totals] = await Promise.all([
    gscQuery(site, { ...range, dimensions: ['page'] }),
    gscQuery(site, { ...range, dimensions: ['page', 'query'] }),
    gscQuery(site, { ...prev, dimensions: ['page'] }),
    gscQuery(site, { ...range, dimensions: ['date'] }),
  ]);
  const r1 = x => Math.round(x * 10) / 10;
  return {
    property: site,
    range,
    prevRange: prev,
    fetchedAt: Date.now(),
    source: 'api',
    pages: pages.map(r => ({
      url: r.keys[0],
      clicks: r.clicks,
      impressions: r.impressions,
      ctr: r1(r.ctr * 100),
      position: r1(r.position),
    })),
    prevPages: prevPages.map(r => ({
      url: r.keys[0],
      clicks: r.clicks,
      impressions: r.impressions,
      ctr: r1(r.ctr * 100),
      position: r1(r.position),
    })),
    queries: pq.map(r => ({
      url: r.keys[0],
      query: r.keys[1],
      clicks: r.clicks,
      impressions: r.impressions,
      ctr: r1(r.ctr * 100),
      position: r1(r.position),
    })),
    daily: totals.map(r => ({ date: r.keys[0], clicks: r.clicks, impressions: r.impressions })),
  };
}
/** URL Inspection API: index status for one URL (quota ~2,000/day per property). */
async function inspect(site, url) {
  const j = await api('https://searchconsole.googleapis.com/v1/urlInspection/index:inspect', { inspectionUrl: url, siteUrl: site });
  const r = (j.inspectionResult && j.inspectionResult.indexStatusResult) || {};
  return {
    verdict: r.verdict,
    coverage: r.coverageState,
    indexing: r.indexingState,
    robots: r.robotsTxtState,
    lastCrawl: r.lastCrawlTime,
    googleCanonical: r.googleCanonical,
    userCanonical: r.userCanonical,
    crawledAs: r.crawledAs,
    pageFetch: r.pageFetchState,
  };
}

/* ---------------- Google Analytics 4 ---------------- */
async function gaProperties() {
  const out = [];
  let pageToken = '';
  do {
    const j = await api(
      'https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=200' + (pageToken ? '&pageToken=' + pageToken : ''),
    );
    for (const a of j.accountSummaries || [])
      for (const p of a.propertySummaries || [])
        out.push({ id: p.property.replace('properties/', ''), name: p.displayName, account: a.displayName });
    pageToken = j.nextPageToken || '';
  } while (pageToken);
  return out;
}
async function gaFetch(propertyId, days = 28) {
  const report = range =>
    api(`https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`, {
      dateRanges: [range],
      dimensions: [{ name: 'hostName' }, { name: 'pagePath' }],
      metrics: ['sessions', 'totalUsers', 'screenPageViews', 'engagementRate', 'averageSessionDuration', 'keyEvents', 'bounceRate'].map(
        name => ({ name }),
      ),
      limit: 100000,
      orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
    });
  const cur = await report({ startDate: `${days}daysAgo`, endDate: 'yesterday' });
  const prev = await report({ startDate: `${days * 2}daysAgo`, endDate: `${days + 1}daysAgo` }).catch(() => ({ rows: [] }));
  const rows = j =>
    (j.rows || []).map(r => {
      const v = r.metricValues.map(m => Number(m.value));
      return {
        host: r.dimensionValues[0].value,
        path: r.dimensionValues[1].value,
        sessions: v[0],
        users: v[1],
        views: v[2],
        engagement: Math.round(v[3] * 1000) / 10,
        avgDuration: Math.round(v[4]),
        conversions: v[5],
        bounce: Math.round(v[6] * 1000) / 10,
      };
    });
  return { property: propertyId, days, fetchedAt: Date.now(), source: 'api', pages: rows(cur), prevPages: rows(prev) };
}

/* ---------------- Google Sheets ---------------- */
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
const MAX_CELL = 50000; // Google Sheets' limit per cell
const cellValue = v => (v == null ? '' : typeof v === 'number' || typeof v === 'boolean' ? v : String(v).slice(0, MAX_CELL));

/**
 * Creates a spreadsheet from [{ name, rows }] (first row = headers) and returns its URL.
 * Rows are written in chunks so large crawls stay under the API's request size.
 */
async function createSpreadsheet(title, sheets, onProgress) {
  const ss = await api(SHEETS, {
    properties: { title },
    sheets: sheets.map((s, i) => ({
      properties: {
        sheetId: i,
        title: s.name.slice(0, 100),
        gridProperties: {
          rowCount: Math.max(2, s.rows.length),
          columnCount: Math.max(1, ...s.rows.slice(0, 50).map(r => r.length)),
          frozenRowCount: 1,
        },
      },
    })),
  });
  const total = sheets.reduce((n, s) => n + s.rows.length, 0);
  let done = 0;
  for (const s of sheets) {
    const name = s.name.slice(0, 100).replace(/'/g, "''");
    for (let i = 0; i < s.rows.length; i += 4000) {
      const chunk = s.rows.slice(i, i + 4000).map(r => r.map(cellValue));
      await api(`${SHEETS}/${ss.spreadsheetId}/values:batchUpdate`, {
        valueInputOption: 'RAW',
        data: [{ range: `'${name}'!A${i + 1}`, values: chunk }],
      });
      done += chunk.length;
      if (onProgress) onProgress(done, total);
    }
  }
  // bold headers
  await api(`${SHEETS}/${ss.spreadsheetId}:batchUpdate`, {
    requests: sheets.map((s, i) => ({
      repeatCell: {
        range: { sheetId: i, startRowIndex: 0, endRowIndex: 1 },
        cell: { userEnteredFormat: { textFormat: { bold: true } } },
        fields: 'userEnteredFormat.textFormat.bold',
      },
    })),
  });
  return { id: ss.spreadsheetId, url: ss.spreadsheetUrl };
}

module.exports = { createSpreadsheet, status, connect, disconnect, gscSites, matchProperty, gscFetch, inspect, gaProperties, gaFetch };
