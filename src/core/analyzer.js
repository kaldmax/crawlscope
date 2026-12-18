'use strict';
/**
 * Parses an HTML document and extracts every on-page SEO / GEO / AEO signal.
 */
const cheerio = require('cheerio');
const { extractTrust } = require('./trust');
const { normalizeUrl, collapseWs, wordsOf, pixelWidth, fleschReadingEase, md5, simhash } = require('./utils');

const QUESTION_RE =
  /^(what|how|why|when|where|who|whom|whose|which|can|could|does|do|did|is|are|was|were|should|will|would|has|have|may|might)\b/i;
const SUMMARY_RE = /\b(tl;?dr|summary|key takeaways?|at a glance|in brief|in short|bottom line|quick answer|overview|highlights)\b/i;
const NON_DESCRIPTIVE_ANCHORS = new Set([
  'click here',
  'here',
  'read more',
  'more',
  'learn more',
  'this',
  'link',
  'this page',
  'go',
  'click',
  'continue',
  'details',
  'more info',
  'see more',
  'view more',
]);
const STAT_RE =
  /(\d+(?:[.,]\d+)?\s?(?:%|percent|per cent|million|billion|thousand|trillion|x\b|times\b))|([$€£¥]\s?\d[\d,.]*)|(\b(?:19|20)\d{2}\b)|(\b\d{1,3}(?:,\d{3})+\b)|(\b\d+(?:\.\d+)?\s?(?:kg|km|mb|gb|tb|ms|hours?|days?|years?|minutes?|users?|customers?|people)\b)/gi;

/** Basic required / recommended properties for common schema.org types. */
const SCHEMA_RULES = {
  Article: { req: ['headline'], rec: ['author', 'datePublished', 'dateModified', 'image', 'publisher'] },
  NewsArticle: { req: ['headline'], rec: ['author', 'datePublished', 'dateModified', 'image', 'publisher'] },
  BlogPosting: { req: ['headline'], rec: ['author', 'datePublished', 'dateModified', 'image'] },
  Product: {
    req: ['name'],
    rec: ['offers', 'aggregateRating', 'review', 'image', 'description', 'brand', 'sku'],
    oneOf: ['offers', 'review', 'aggregateRating'],
  },
  FAQPage: { req: ['mainEntity'], rec: [] },
  QAPage: { req: ['mainEntity'], rec: [] },
  HowTo: { req: ['name', 'step'], rec: ['image', 'totalTime', 'supply', 'tool'] },
  Organization: { req: ['name'], rec: ['url', 'logo', 'sameAs', 'contactPoint'] },
  LocalBusiness: { req: ['name', 'address'], rec: ['telephone', 'openingHoursSpecification', 'geo', 'url', 'priceRange'] },
  Person: { req: ['name'], rec: ['url', 'sameAs', 'jobTitle'] },
  BreadcrumbList: { req: ['itemListElement'], rec: [] },
  WebSite: { req: ['name'], rec: ['url', 'potentialAction'] },
  Event: { req: ['name', 'startDate', 'location'], rec: ['endDate', 'offers', 'image', 'description'] },
  Recipe: { req: ['name', 'image'], rec: ['recipeIngredient', 'recipeInstructions', 'author', 'nutrition', 'totalTime'] },
  VideoObject: { req: ['name', 'thumbnailUrl', 'uploadDate'], rec: ['description', 'duration', 'contentUrl'] },
  Review: { req: ['itemReviewed', 'author'], rec: ['reviewRating'] },
  JobPosting: {
    req: ['title', 'description', 'datePosted', 'hiringOrganization', 'jobLocation'],
    rec: ['validThrough', 'employmentType', 'baseSalary'],
  },
  SoftwareApplication: { req: ['name'], rec: ['offers', 'aggregateRating', 'operatingSystem', 'applicationCategory'] },
  Course: { req: ['name', 'description'], rec: ['provider'] },
};

function parseDirectives(str) {
  const out = {};
  if (!str) return out;
  for (let part of String(str).toLowerCase().split(',')) {
    part = part.trim();
    if (!part) continue;
    // strip a user-agent prefix like "googlebot: noindex"
    const m = part.match(/^([a-z0-9_-]+)\s*:\s*(.+)$/);
    if (m && !['max-snippet', 'max-image-preview', 'max-video-preview', 'unavailable_after'].includes(m[1])) part = m[2].trim();
    const kv = part.match(/^(max-snippet|max-image-preview|max-video-preview|unavailable_after)\s*:\s*(.+)$/);
    if (kv) out[kv[1]] = kv[2].trim();
    else for (const p of part.split(/\s+/)) out[p] = true;
  }
  if (out.none) {
    out.noindex = true;
    out.nofollow = true;
  }
  return out;
}

function collectTypes(node, types, entities, depth = 0) {
  if (!node || depth > 12) return;
  if (Array.isArray(node)) {
    node.forEach(n => collectTypes(n, types, entities, depth + 1));
    return;
  }
  if (typeof node !== 'object') return;
  if (node['@type']) {
    const t = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
    t.forEach(x => types.add(String(x).replace(/^https?:\/\/schema\.org\//, '')));
    entities.push(node);
  }
  for (const k of Object.keys(node)) if (k !== '@context') collectTypes(node[k], types, entities, depth + 1);
}

function validateSchema(entities) {
  const problems = [];
  for (const e of entities) {
    const types = Array.isArray(e['@type']) ? e['@type'] : [e['@type']];
    for (const t of types) {
      const rule = SCHEMA_RULES[t];
      if (!rule) continue;
      for (const p of rule.req)
        if (e[p] === undefined || e[p] === '' || e[p] === null || (Array.isArray(e[p]) && !e[p].length))
          problems.push({ type: t, severity: 'error', message: `${t}: missing required property "${p}"` });
      if (rule.oneOf && !rule.oneOf.some(p => e[p] !== undefined))
        problems.push({ type: t, severity: 'error', message: `${t}: needs one of ${rule.oneOf.join(', ')}` });
      for (const p of rule.rec)
        if (e[p] === undefined) problems.push({ type: t, severity: 'warning', message: `${t}: missing recommended property "${p}"` });
    }
  }
  return problems;
}

function findValues(entities, key) {
  const vals = [];
  for (const e of entities) if (e[key] !== undefined) vals.push(e[key]);
  return vals;
}

/**
 * @param {string} html
 * @param {string} pageUrl final URL of the document
 * @param {object} ctx { headers, config }
 */
function analyzeHtml(html, pageUrl, ctx = {}) {
  const config = ctx.config || {};
  const headers = ctx.headers || {};
  const $ = cheerio.load(html, { decodeEntities: true });
  const data = {};
  const links = []; // { url, anchor, rel, nofollow, type, alt, inContent, targetBlankUnsafe }
  const images = []; // { url, alt, altMissing, width, height, inLink }

  // ---------- base / lang / charset ----------
  const baseHref = $('base[href]').attr('href');
  const base = baseHref ? normalizeUrl(baseHref, pageUrl) || pageUrl : pageUrl;
  const norm = u => normalizeUrl(u, base, config.urlOpts);
  data.lang = ($('html').attr('lang') || '').trim();
  data.charset = (
    $('meta[charset]').attr('charset') ||
    ((
      $('meta[http-equiv]')
        .filter((i, el) => /content-type/i.test($(el).attr('http-equiv')))
        .attr('content') || ''
    ).match(/charset=([\w-]+)/i) || [])[1] ||
    ''
  ).toLowerCase();
  data.viewport = $('meta[name="viewport" i]').attr('content') || '';
  const refresh = $('meta[http-equiv]')
    .filter((i, el) => /refresh/i.test($(el).attr('http-equiv')))
    .attr('content');
  data.metaRefresh = refresh || '';
  if (refresh) {
    const m = refresh.match(/url\s*=\s*['"]?([^'"]+)/i);
    if (m) data.metaRefreshUrl = norm(m[1]);
  }

  // ---------- title / meta ----------
  const titles = $('title').filter((i, el) => !$(el).closest('svg').length);
  data.titleCount = titles.length;
  data.title = collapseWs(titles.first().text());
  data.titleLength = data.title.length;
  data.titlePixels = pixelWidth(data.title, 20);
  const metaByName = n => $('meta[name]').filter((i, el) => ($(el).attr('name') || '').toLowerCase() === n);
  const descs = metaByName('description');
  data.metaDescCount = descs.length;
  data.metaDescription = collapseWs(descs.first().attr('content') || '');
  data.metaDescLength = data.metaDescription.length;
  data.metaDescPixels = pixelWidth(data.metaDescription, 14);
  data.metaKeywords = collapseWs(metaByName('keywords').first().attr('content') || '');
  const robotsMeta = [];
  metaByName('robots').each((i, el) => robotsMeta.push($(el).attr('content') || ''));
  metaByName('googlebot').each((i, el) => robotsMeta.push($(el).attr('content') || ''));
  data.metaRobots = robotsMeta.join(', ');
  data.xRobotsTag = headers['x-robots-tag'] || '';
  const directives = Object.assign(parseDirectives(data.metaRobots), parseDirectives(data.xRobotsTag));
  data.directives = directives;
  data.noindex = !!directives.noindex;
  data.nofollow = !!directives.nofollow;
  data.nosnippet = !!directives.nosnippet;
  data.maxSnippet = directives['max-snippet'] !== undefined ? Number(directives['max-snippet']) : null;
  data.dataNosnippetCount = $('[data-nosnippet]').length;

  // ---------- canonical / hreflang / pagination ----------
  const canon = [];
  $('link[rel][href]').each((i, el) => {
    const rels = ($(el).attr('rel') || '').toLowerCase().split(/\s+/);
    if (rels.includes('canonical')) canon.push({ href: $(el).attr('href'), inBody: $(el).closest('body').length > 0 });
  });
  const linkHeader = headers.link || '';
  const headerCanon = (linkHeader.match(/<([^>]+)>\s*;\s*rel="?canonical"?/i) || [])[1];
  data.canonicalCount = canon.length + (headerCanon ? 1 : 0);
  data.canonical = canon.length ? norm(canon[0].href) : headerCanon ? norm(headerCanon) : '';
  data.canonicalRelative = canon.length ? !/^https?:\/\//i.test(canon[0].href.trim()) : false;
  data.canonicalInBody = canon.some(c => c.inBody);
  data.canonicalHttpHeader = headerCanon ? norm(headerCanon) : '';
  data.hreflang = [];
  $('link[rel="alternate" i][hreflang]').each((i, el) => {
    const href = norm($(el).attr('href'));
    if (href) data.hreflang.push({ lang: ($(el).attr('hreflang') || '').trim(), href });
  });
  data.relNext = norm($('link[rel="next" i]').attr('href')) || '';
  data.relPrev = norm($('link[rel="prev" i]').attr('href')) || '';
  data.amphtml = norm($('link[rel="amphtml" i]').attr('href')) || '';

  // ---------- social ----------
  data.og = {};
  $('meta[property^="og:"]').each((i, el) => {
    data.og[$(el).attr('property').slice(3)] = $(el).attr('content') || '';
  });
  data.twitter = {};
  $('meta[name^="twitter:"]').each((i, el) => {
    data.twitter[$(el).attr('name').slice(8)] = $(el).attr('content') || '';
  });

  // ---------- structured data ----------
  const types = new Set();
  const entities = [];
  data.jsonLd = [];
  data.jsonLdErrors = [];
  $('script[type="application/ld+json" i]').each((i, el) => {
    let raw = $(el).contents().text() || '';
    raw = raw
      .replace(/^\s*<!--/, '')
      .replace(/-->\s*$/, '')
      .replace(/^\s*\/\/\s*<!\[CDATA\[/, '')
      .replace(/\/\/\s*\]\]>\s*$/, '')
      .trim();
    if (!raw) return;
    try {
      const json = JSON.parse(raw);
      data.jsonLd.push(json);
      collectTypes(json, types, entities);
    } catch (e) {
      data.jsonLdErrors.push(e.message.slice(0, 160));
    }
  });
  data.microdataTypes = [];
  $('[itemtype]').each((i, el) => {
    const t = ($(el).attr('itemtype') || '')
      .split(/\s+/)
      .map(x => x.replace(/^https?:\/\/schema\.org\//, ''))
      .filter(Boolean);
    t.forEach(x => {
      types.add(x);
      data.microdataTypes.push(x);
    });
  });
  $('[typeof]').each((i, el) =>
    ($(el).attr('typeof') || '')
      .split(/\s+/)
      .filter(Boolean)
      .forEach(x => types.add(x.replace(/^schema:/, ''))),
  );
  data.schemaTypes = [...types];
  data.schemaProblems = validateSchema(entities);
  data.schemaErrors = data.jsonLdErrors.length + data.schemaProblems.filter(p => p.severity === 'error').length;
  data.schemaWarnings = data.schemaProblems.filter(p => p.severity === 'warning').length;
  if (data.jsonLd.length > 6) data.jsonLd = data.jsonLd.slice(0, 6);

  // ---------- headings ----------
  data.headings = [];
  $('h1,h2,h3,h4,h5,h6').each((i, el) => {
    const text = collapseWs($(el).text());
    data.headings.push({ level: Number(el.tagName[1]), text });
  });
  data.h1 = data.headings.filter(h => h.level === 1).map(h => h.text);
  data.h2 = data.headings.filter(h => h.level === 2).map(h => h.text);
  data.h1Count = data.h1.length;
  data.h2Count = data.h2.length;
  let prev = 0;
  data.headingsNonSequential = false;
  for (const h of data.headings) {
    if (prev && h.level > prev + 1) data.headingsNonSequential = true;
    prev = h.level;
  }

  // ---------- links ----------
  const contentRoot = $('main, article, [role="main"]').first();
  $('a[href], area[href]').each((i, el) => {
    const $el = $(el);
    const href = $el.attr('href');
    const url = norm(href);
    if (!url) return;
    const rel = ($el.attr('rel') || '').toLowerCase();
    const imgAlt = $el.find('img').attr('alt');
    let anchor = collapseWs($el.text());
    if (!anchor && imgAlt) anchor = imgAlt;
    if (!anchor) anchor = collapseWs($el.attr('aria-label') || $el.attr('title') || '');
    const target = ($el.attr('target') || '').toLowerCase();
    links.push({
      url,
      anchor: anchor.slice(0, 200),
      rel,
      nofollow: /\b(nofollow|ugc|sponsored)\b/.test(rel) || data.nofollow,
      type: 'hyperlink',
      alt: imgAlt || '',
      imageLink: !!$el.find('img').length,
      inContent: contentRoot.length ? $.contains(contentRoot[0], el) : !$el.closest('nav,header,footer,aside').length,
      targetBlankUnsafe: target === '_blank' && !/noopener|noreferrer/.test(rel),
      nonDescriptive: NON_DESCRIPTIVE_ANCHORS.has(
        anchor
          .toLowerCase()
          .replace(/[»›→.…]+$/, '')
          .trim(),
      ),
    });
  });

  // ---------- images ----------
  $('img').each((i, el) => {
    const $el = $(el);
    const src =
      $el.attr('src') ||
      $el.attr('data-src') ||
      $el.attr('data-lazy-src') ||
      (($el.attr('srcset') || '').split(',')[0] || '').trim().split(/\s+/)[0];
    const url = norm(src);
    if (!url) return;
    const altAttr = $el.attr('alt');
    images.push({
      url,
      alt: altAttr === undefined ? null : collapseWs(altAttr),
      altMissing: altAttr === undefined,
      width: $el.attr('width') || '',
      height: $el.attr('height') || '',
      loading: $el.attr('loading') || '',
      inLink: !!$el.closest('a').length,
    });
  });
  data.imageCount = images.length;
  data.imagesMissingAlt = images.filter(im => im.altMissing).length;
  data.imagesEmptyAlt = images.filter(im => !im.altMissing && im.alt === '').length;
  data.imagesMissingSize = images.filter(im => !im.width || !im.height).length;
  data.videoCount = $('video, iframe[src*="youtube"], iframe[src*="vimeo"], iframe[src*="wistia"]').length;

  // ---------- resources ----------
  const resources = [];
  $('link[rel~="stylesheet" i][href]').each((i, el) => {
    const u = norm($(el).attr('href'));
    if (u) resources.push({ url: u, type: 'css' });
  });
  $('script[src]').each((i, el) => {
    const u = norm($(el).attr('src'));
    if (u) resources.push({ url: u, type: 'js' });
  });
  $('iframe[src]').each((i, el) => {
    const u = norm($(el).attr('src'));
    if (u) resources.push({ url: u, type: 'iframe' });
  });
  data.resourceCount = resources.length;
  const isHttps = pageUrl.startsWith('https:');
  data.mixedContent = isHttps ? [...images.map(i => i.url), ...resources.map(r => r.url)].filter(u => u.startsWith('http:')).length : 0;
  data.scriptCount = $('script').length;

  // ---------- text content ----------
  const body = $('body').clone();
  body.find('script,style,noscript,template,svg,iframe,object,canvas').remove();
  const bodyText = collapseWs(body.text());
  let mainEl = body.find('main, article, [role="main"]').first();
  if (!mainEl.length) {
    mainEl = body.clone();
    mainEl.find('nav,header,footer,aside,form,[role="navigation"],[role="banner"],[role="contentinfo"]').remove();
  }
  const contentText = collapseWs(mainEl.text());
  const bodyWords = wordsOf(bodyText);
  const contentWords = wordsOf(contentText);
  data.wordCount = bodyWords.length;
  data.contentWordCount = contentWords.length;
  data.textRatio = html.length ? Math.round((bodyText.length / html.length) * 1000) / 10 : 0;
  data.contentHash = contentWords.length ? md5(contentWords.join(' ').toLowerCase()) : '';
  data.simhash = simhash(contentWords);
  data.readability = fleschReadingEase(contentText);
  data.lorem = /lorem ipsum/i.test(bodyText);
  const sentences = contentText.split(/(?<=[.!?])\s+/).filter(s => wordsOf(s).length > 2);
  data.avgSentenceWords = sentences.length ? Math.round(contentWords.length / sentences.length) : 0;

  // paragraphs
  const paras = [];
  mainEl.find('p').each((i, el) => {
    const w = wordsOf($(el).text()).length;
    if (w > 0) paras.push(w);
  });
  data.paragraphCount = paras.length;
  data.avgParagraphWords = paras.length ? Math.round(paras.reduce((a, b) => a + b, 0) / paras.length) : 0;
  data.longParagraphs = paras.filter(w => w > 150).length;
  data.firstParagraphWords = paras[0] || 0;
  data.listCount = mainEl.find('ul,ol').filter((i, el) => $(el).children('li').length >= 2).length;
  data.tableCount = mainEl.find('table').length;
  data.quoteCount = mainEl.find('blockquote, q').length;
  data.codeBlockCount = mainEl.find('pre, code').length;
  data.definitionLists = mainEl.find('dl').length;

  // statistics density
  const stats = contentText.match(STAT_RE) || [];
  data.statCount = stats.length;

  // question headings and concise answers
  const qHeads = [];
  $('h2,h3,h4').each((i, el) => {
    const text = collapseWs($(el).text());
    if (!text) return;
    if (/\?\s*$/.test(text) || QUESTION_RE.test(text)) {
      let answerWords = 0;
      const sib = $(el).nextUntil('h1,h2,h3,h4,h5,h6').filter('p,div,ul,ol,dl,section').first();
      if (sib.length) answerWords = wordsOf(sib.text()).length;
      qHeads.push({ text, answerWords });
    }
  });
  data.questionHeadings = qHeads.length;
  data.conciseAnswers = qHeads.filter(q => q.answerWords >= 15 && q.answerWords <= 90).length;
  data.questionHeadingList = qHeads.slice(0, 30);
  data.hasSummary =
    $('h2,h3,h4,strong,b,summary,p,.tldr,.summary,.key-takeaways').filter((i, el) => {
      const t = collapseWs($(el).text());
      return t.length < 80 && SUMMARY_RE.test(t);
    }).length > 0 || $('.tldr, .summary, .key-takeaways, [class*="takeaway"], [class*="tldr"]').length > 0;
  data.definitionSentence =
    /^[^.]{3,120}\b(is|are|refers to|means|describes)\b\s+(a|an|the)\b/i.test(sentences.slice(0, 4).join(' ')) ||
    sentences.slice(0, 4).some(s => /\b(is|are|refers to|means)\s+(a|an|the)\b/i.test(s));

  // ---------- E-E-A-T signals ----------
  const ldAuthors = findValues(entities, 'author');
  const metaAuthor = collapseWs(metaByName('author').attr('content') || '');
  const domAuthor = collapseWs(
    $('[rel="author"], [itemprop="author"], .author, .byline, .author-name, [class*="author-name"], [class*="byline"]').first().text(),
  ).slice(0, 80);
  data.author =
    metaAuthor ||
    (ldAuthors.length
      ? typeof ldAuthors[0] === 'string'
        ? ldAuthors[0]
        : (Array.isArray(ldAuthors[0]) ? ldAuthors[0][0] && ldAuthors[0][0].name : ldAuthors[0].name) || 'yes'
      : '') ||
    domAuthor;
  data.authorSchema = ldAuthors.length > 0 || types.has('Person');
  const pub =
    $('meta[property="article:published_time"]').attr('content') ||
    findValues(entities, 'datePublished')[0] ||
    $('time[datetime]').first().attr('datetime') ||
    '';
  const mod =
    $('meta[property="article:modified_time"]').attr('content') ||
    $('meta[property="og:updated_time"]').attr('content') ||
    findValues(entities, 'dateModified')[0] ||
    '';
  data.datePublished = typeof pub === 'string' ? pub : '';
  data.dateModified = typeof mod === 'string' ? mod : '';
  const sameAs = findValues(entities, 'sameAs').flat();
  data.sameAsCount = sameAs.length;
  data.speakable = entities.some(e => e.speakable !== undefined) || types.has('SpeakableSpecification');

  // outbound citations (external links in content)
  const host = (() => {
    try {
      return new URL(pageUrl).hostname.replace(/^www\./, '');
    } catch {
      return '';
    }
  })();
  const ext = links.filter(l => {
    try {
      return !new URL(l.url).hostname.replace(/^www\./, '').endsWith(host);
    } catch {
      return false;
    }
  });
  data.externalContentLinks = ext.filter(l => l.inContent).length;
  data.authorityCitations = ext.filter(l =>
    /\.(gov|edu|ac\.[a-z]{2}|gov\.[a-z]{2})$|wikipedia\.org$|who\.int$|nih\.gov$|nature\.com$|sciencedirect\.com$|ncbi\.nlm\.nih\.gov$|arxiv\.org$|statista\.com$|pewresearch\.org$|reuters\.com$|bbc\.co\.uk$/i.test(
      (() => {
        try {
          return new URL(l.url).hostname;
        } catch {
          return '';
        }
      })(),
    ),
  ).length;
  data.hasAboutLink = links.some(l => /\/(about|about-us|team|our-story|who-we-are)\b/i.test(l.url) || /^about/i.test(l.anchor));
  data.hasContactLink = links.some(l => /\/(contact|contact-us|support)\b/i.test(l.url) || /^contact/i.test(l.anchor));
  data.hasPrivacyLink = links.some(l => /privacy/i.test(l.url));

  // ---------- trust, sourcing & compliance ----------
  try {
    Object.assign(data, extractTrust($, { html, bodyText, contentText, links, entities, types, pageUrl, mainEl, findValues }));
  } catch (e) {
    data.trustError = e.message;
  }

  // ---------- target keywords ----------
  if (config.keywords) {
    try {
      const sd = require('./searchdata');
      const kl = sd.parseKeywordList(config.keywords);
      if (kl.length) data.kwCounts = sd.keywordCounts(contentText, kl);
    } catch {}
  }

  // ---------- custom search / extraction ----------
  data.custom = {};
  for (const cs of config.customSearch || []) {
    if (!cs.name || !cs.value) continue;
    const hay = cs.scope === 'text' ? bodyText : html;
    let count = 0;
    try {
      if (cs.type === 'regex') count = (hay.match(new RegExp(cs.value, 'gi')) || []).length;
      else {
        const n = cs.value.toLowerCase();
        const h = hay.toLowerCase();
        let i = 0;
        while ((i = h.indexOf(n, i)) !== -1) {
          count++;
          i += n.length;
        }
      }
    } catch {
      count = -1;
    }
    data.custom['search:' + cs.name] = cs.mode === 'not' ? (count === 0 ? 'Not found' : 'Found') : count;
  }
  for (const ce of config.customExtraction || []) {
    if (!ce.name || !ce.selector) continue;
    let vals = [];
    try {
      if (ce.type === 'regex') {
        const re = new RegExp(ce.selector, 'gi');
        let m;
        while ((m = re.exec(html)) && vals.length < 20) {
          vals.push(collapseWs(m[1] !== undefined ? m[1] : m[0]));
          if (m[0] === '') re.lastIndex++;
        }
      } else {
        $(ce.selector)
          .slice(0, 20)
          .each((i, el) => vals.push(ce.attr ? $(el).attr(ce.attr) || '' : ce.output === 'html' ? $.html(el) : collapseWs($(el).text())));
      }
    } catch {
      vals = ['[invalid selector]'];
    }
    data.custom['extract:' + ce.name] = vals.join(' | ').slice(0, 2000);
  }

  return { data, links, images, resources };
}

module.exports = { analyzeHtml, parseDirectives };
