'use strict';
/**
 * Search Console, Analytics and imported files belong to one site. They survive a re-crawl of
 * that site (or one of its subdomains), but must not follow the user to a different site: there
 * they would be joined to the wrong pages and written into that site's saved crawl file.
 */
const { ctx, emptySearchData } = require('./state');

const siteKey = host =>
  String(host || '')
    .replace(/^www\./i, '')
    .toLowerCase();
const sameSite = (a, b) => a === b || a.endsWith('.' + b) || b.endsWith('.' + a);

/** Call with the host a crawl is about (when starting or opening one). Drops search data that belongs to another site. */
function scopeSearchData(host) {
  const key = siteKey(host);
  if (!key) return;
  if (ctx.dataSite && !sameSite(ctx.dataSite, key)) ctx.sdata = emptySearchData();
  ctx.dataSite = key;
}

/** The host a crawl config is about to crawl ('' when it cannot be told). */
function configHost(config) {
  const c = config || {};
  const raw = c.mode === 'sitemap' ? c.sitemapUrl : c.mode === 'list' ? (c.listUrls || [])[0] : c.startUrl;
  if (!raw) return '';
  try {
    return new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw).hostname.toLowerCase();
  } catch {
    return '';
  }
}

module.exports = { scopeSearchData, configHost, sameSite, siteKey };
