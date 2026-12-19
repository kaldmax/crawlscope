'use strict';
/**
 * Finds a website's logo from its homepage: the logo in its structured data, its Apple touch icon,
 * its largest favicon, or /favicon.ico. Plain Node, so it is testable without Electron.
 */

const attr = (tag, name) => {
  const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return m ? (m[2] ?? m[3] ?? m[4] ?? '').trim() : '';
};
const unent = s =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&#x2F;/gi, '/')
    .replace(/&quot;/g, '"');

/** Logo URLs found in a homepage, best first. */
function logoCandidates(html, pageUrl) {
  const out = [];
  const add = (u, why) => {
    if (!u) return;
    try {
      const abs = new URL(unent(u), pageUrl).href;
      if (/^https?:/i.test(abs) && !out.some(c => c.url === abs)) out.push({ url: abs, why });
    } catch {}
  };
  const h = String(html || '').slice(0, 1500000);
  // 1. structured data: Organization / publisher logo
  const ldRe = /<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  const logos = [];
  const walk = (x, depth = 0) => {
    if (!x || typeof x !== 'object' || depth > 8) return;
    if (Array.isArray(x)) return x.forEach(y => walk(y, depth + 1));
    const types = [].concat(x['@type'] || []).map(String);
    if (
      x.logo &&
      types.some(
        t => /Organization|Corporation|Brand|LocalBusiness|Store|NewsMediaOrganization|EducationalOrganization/i.test(t) || t === 'WebSite',
      )
    ) {
      const l = typeof x.logo === 'string' ? x.logo : x.logo.url || x.logo.contentUrl || x.logo['@id'];
      if (typeof l === 'string') logos.push(l);
    }
    for (const v of Object.values(x)) if (v && typeof v === 'object') walk(v, depth + 1);
  };
  while ((m = ldRe.exec(h))) {
    try {
      walk(JSON.parse(m[1].trim()));
    } catch {}
  }
  logos.forEach(l => add(l, 'structured data logo'));
  // 2. the logo image in the page header (often the only real logo: the icons are app icons)
  headerLogos(h).forEach(l => add(l, 'header logo'));
  // 3. icons declared in <link>
  const icons = [];
  const linkRe = /<link\b[^>]*>/gi;
  while ((m = linkRe.exec(h))) {
    const tag = m[0];
    const rel = attr(tag, 'rel').toLowerCase();
    const href = attr(tag, 'href');
    if (!href) continue;
    const sizes = attr(tag, 'sizes');
    const size = /any/i.test(sizes) ? 512 : Math.max(0, ...(sizes.match(/\d+/g) || ['0']).map(Number));
    const svg = /\.svg(\?|$)/i.test(href) || /svg/i.test(attr(tag, 'type'));
    if (rel.includes('apple-touch-icon')) icons.push({ href, score: 1000 + (size || 180), why: 'touch icon' });
    else if (/(^|\s)(icon|shortcut icon)(\s|$)/.test(rel) || rel === 'shortcut icon')
      icons.push({ href, score: (svg ? 600 : 0) + size, why: 'favicon' });
    else if (rel === 'mask-icon') icons.push({ href, score: 50, why: 'mask icon' });
  }
  icons.sort((a, b) => b.score - a.score).forEach(i => add(i.href, i.why));
  // 4. the default favicon
  add('/favicon.ico', 'favicon.ico');
  return out;
}

/**
 * Logo images in the page: an <img> whose file, class, id or alt says "logo", or the first image
 * of the <header>. Image proxies (Next.js /_next/image?url=…, ?w= resizers) give the original file.
 */
function headerLogos(html) {
  const out = [];
  const header = (/<header\b[\s\S]*?<\/header>/i.exec(html) || [''])[0];
  const original = src => {
    if (!src) return '';
    const m = /[?&]url=([^&]+)/.exec(unent(src));
    if (m && /\/_next\/image|\/_vercel\/image|\/cdn-cgi\/image/i.test(src)) {
      try {
        return decodeURIComponent(m[1]);
      } catch {}
    }
    return src;
  };
  const scan = (part, mustSayLogo) => {
    const re = /<img\b[^>]*>/gi;
    let m;
    let n = 0;
    while ((m = re.exec(part)) && n++ < 40) {
      const tag = m[0];
      const src = attr(tag, 'src') || attr(tag, 'data-src') || (attr(tag, 'srcset').split(/\s+/)[0] || '');
      if (!src || /^data:/i.test(src)) continue;
      const says = /logo|brand/i.test([src, attr(tag, 'class'), attr(tag, 'id'), attr(tag, 'alt')].join(' '));
      if (says || !mustSayLogo) out.push(original(src));
      if (!mustSayLogo) break; // only the header's first image
    }
  };
  scan(header, true);
  scan(html.slice(0, 200000), true);
  scan(header, false);
  return [...new Set(out)].slice(0, 3);
}

/** Image types a logo may be, by content type (or by the file's first bytes when the server does not say). */
function imageType(contentType, buf) {
  const ct = String(contentType || '')
    .toLowerCase()
    .split(';')[0]
    .trim();
  if (/^image\/(png|jpeg|jpg|gif|webp|svg\+xml|x-icon|vnd\.microsoft\.icon|avif)$/.test(ct)) return ct === 'image/jpg' ? 'image/jpeg' : ct;
  if (!buf || buf.length < 4) return '';
  if (buf[0] === 0x89 && buf[1] === 0x50) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf[0] === 0x47 && buf[1] === 0x49) return 'image/gif';
  if (buf[0] === 0 && buf[1] === 0 && buf[2] === 1 && buf[3] === 0) return 'image/x-icon';
  if (buf.slice(0, 4).toString() === 'RIFF') return 'image/webp';
  if (/^\s*(<\?xml[^>]*>\s*)?<svg\b/i.test(buf.slice(0, 300).toString('utf8'))) return 'image/svg+xml';
  return '';
}

/**
 * Fetches a site's logo. `get(url)` resolves { status, contentType, body: Buffer }. Resolves
 * { dataUrl, source, why, homeOk } or null (homeOk: the homepage was read, so the choice is final). SVG logos are returned as data: URLs, which an <img> shows
 * without running any script in them.
 */
async function findLogo(website, get, { maxBytes = 400 * 1024 } = {}) {
  let home;
  try {
    home = new URL(/^https?:\/\//i.test(website) ? website : 'https://' + website);
  } catch {
    return null;
  }
  let html = '';
  let base = home.href;
  let homeOk = false;
  try {
    const r = await get(home.href);
    if (r && r.status === 200) {
      html = r.body.toString('utf8');
      homeOk = true;
      if (r.url) base = r.url;
    }
  } catch {}
  for (const c of logoCandidates(html, base).slice(0, 6)) {
    try {
      const r = await get(c.url);
      if (!r || r.status !== 200 || !r.body || !r.body.length || r.body.length > maxBytes) continue;
      const type = imageType(r.contentType, r.body);
      if (!type) continue;
      return { dataUrl: `data:${type};base64,${r.body.toString('base64')}`, source: c.url, why: c.why, homeOk };
    } catch {}
  }
  return null;
}

module.exports = { logoCandidates, headerLogos, imageType, findLogo };
