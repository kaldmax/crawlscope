'use strict';
/**
 * Post-crawl analysis: link graph metrics, duplicates, and the issue catalogue.
 */
const { hamming } = require('./utils');
const { analyzePageAI, analyzeSiteAI } = require('./ai');
const T = require('./technical');

const isPage = r => r.internal && r.kind === 'html' && r.status === 200;
const isIdxPage = r => isPage(r) && r.indexable;

/**
 * Issue catalogue. `check(r, ctx)` is evaluated per record; issues with `site`
 * are computed in finalize(). priority: high | medium | low. type: issue | warning | opportunity.
 */
const ISSUES = [
  // ---- Response codes ----
  {
    id: 'resp_4xx',
    cat: 'Response Codes',
    type: 'issue',
    priority: 'high',
    name: 'Internal URLs returning 4xx',
    desc: 'Internal URLs that return a client error (e.g. 404). They waste crawl budget and break user journeys.',
    fix: 'Restore the content, or 301-redirect to the most relevant live page, and update the internal links pointing to it.',
    check: r => r.internal && r.status >= 400 && r.status < 500,
  },
  {
    id: 'resp_5xx',
    cat: 'Response Codes',
    type: 'issue',
    priority: 'high',
    name: 'Internal URLs returning 5xx',
    desc: 'Server errors prevent crawling and indexing.',
    fix: 'Investigate server logs and fix the application/server error.',
    check: r => r.internal && r.status >= 500,
  },
  {
    id: 'resp_noresp',
    cat: 'Response Codes',
    type: 'issue',
    priority: 'high',
    name: 'No response / timeout',
    desc: 'The server did not respond (timeout, DNS or connection error).',
    fix: 'Check server availability, firewall/WAF rules and response time.',
    check: r => r.internal && r.status === 0 && !r.blockedByRobots,
  },
  {
    id: 'resp_3xx',
    cat: 'Response Codes',
    type: 'warning',
    priority: 'low',
    name: 'Internal redirects (3xx)',
    desc: 'Internal URLs that redirect. Links should point directly to the final URL.',
    fix: 'Update internal links to point to the final destination URL.',
    check: r => r.internal && r.status >= 300 && r.status < 400,
  },
  {
    id: 'resp_302',
    cat: 'Response Codes',
    type: 'warning',
    priority: 'medium',
    name: 'Temporary redirects (302/307)',
    desc: 'Temporary redirects may not pass signals like permanent redirects.',
    fix: 'Use 301/308 for permanent moves.',
    check: r => r.internal && (r.status === 302 || r.status === 307),
  },
  {
    id: 'resp_blocked',
    cat: 'Response Codes',
    type: 'warning',
    priority: 'low',
    name: 'Blocked by robots.txt',
    desc: 'Internal URLs disallowed by robots.txt cannot be crawled.',
    fix: 'Confirm these URLs are intentionally blocked. Use noindex (not robots.txt) to keep pages out of the index.',
    check: r => r.blockedByRobots,
  },
  {
    id: 'redirect_chain',
    cat: 'Response Codes',
    type: 'issue',
    priority: 'medium',
    name: 'Redirect chains',
    desc: 'URLs that redirect more than once before reaching the final URL.',
    fix: 'Redirect directly to the final URL in a single hop.',
    site: true,
  },
  {
    id: 'redirect_loop',
    cat: 'Response Codes',
    type: 'issue',
    priority: 'high',
    name: 'Redirect loops',
    desc: 'Redirects that loop back on themselves and never resolve.',
    fix: 'Fix the redirect rules so they resolve to a 200 page.',
    site: true,
  },
  {
    id: 'meta_refresh',
    cat: 'Response Codes',
    type: 'warning',
    priority: 'low',
    name: 'Meta refresh redirects',
    desc: 'Pages using <meta http-equiv="refresh">.',
    fix: 'Replace with a server-side 301 redirect.',
    check: r => isPage(r) && !!r.metaRefresh,
  },
  {
    id: 'js_redirect',
    cat: 'Response Codes',
    type: 'warning',
    priority: 'medium',
    name: 'JavaScript redirects',
    desc: 'The URL changes after JavaScript runs (window.location or the History API). Most AI crawlers do not run JavaScript, and search engines follow these redirects late or not at all.',
    fix: 'Replace with a server-side 301 redirect, and link directly to the destination URL.',
    check: r => isPage(r) && !!r.jsRedirectUrl,
  },
  {
    id: 'ext_broken',
    cat: 'Links',
    type: 'issue',
    priority: 'medium',
    name: 'Broken external links (4xx/5xx)',
    desc: 'External URLs linked from the site that return errors.',
    fix: 'Update or remove links to broken external resources.',
    check: r => !r.internal && r.status >= 400,
  },
  {
    id: 'broken_links',
    cat: 'Links',
    type: 'issue',
    priority: 'high',
    name: 'Pages with broken links',
    desc: 'Pages linking to URLs that return 4xx/5xx or no response.',
    fix: 'Fix or remove the broken links (see the Outlinks tab for each page).',
    site: true,
  },
  {
    id: 'links_to_redirects',
    cat: 'Links',
    type: 'warning',
    priority: 'low',
    name: 'Pages linking to redirects',
    desc: 'Internal links pointing to URLs that redirect.',
    fix: 'Update links to the final URL.',
    site: true,
  },
  {
    id: 'links_to_nonindexable',
    cat: 'Links',
    type: 'warning',
    priority: 'medium',
    name: 'Pages linking to non-indexable pages',
    desc: 'Internal links point to pages that are noindex or canonicalised to another URL, which wastes crawl budget and link equity.',
    fix: 'Link to the canonical, indexable version of each page instead (see Outlinks).',
    site: true,
  },
  {
    id: 'orphan',
    cat: 'Links',
    type: 'issue',
    priority: 'medium',
    name: 'Orphan pages (in sitemap, no inlinks)',
    desc: 'Pages found only via XML sitemap with no internal links pointing to them.',
    fix: 'Link to these pages from relevant pages, or remove them from the sitemap if obsolete.',
    site: true,
  },
  {
    id: 'deep_pages',
    cat: 'Links',
    type: 'warning',
    priority: 'low',
    name: 'High crawl depth',
    desc: 'Pages more than N clicks from the start page.',
    fix: 'Flatten architecture: link important pages closer to the homepage.',
    check: (r, c) => isIdxPage(r) && r.depth != null && r.depth > c.th.deepDepth,
  },
  {
    id: 'no_outlinks',
    cat: 'Links',
    type: 'warning',
    priority: 'low',
    name: 'Pages without internal outlinks',
    desc: 'Dead-end pages with no internal links.',
    fix: 'Add contextual internal links.',
    check: r => isPage(r) && !r.outlinks,
  },
  {
    id: 'many_outlinks',
    cat: 'Links',
    type: 'warning',
    priority: 'low',
    name: 'High number of outlinks',
    desc: 'Pages with an unusually high number of links.',
    fix: 'Reduce link clutter; prioritise important links.',
    check: (r, c) => isPage(r) && (r.uniqueOutlinks || 0) > c.th.maxOutlinks,
  },
  {
    id: 'single_inlink',
    cat: 'Links',
    type: 'opportunity',
    priority: 'low',
    name: 'Pages with only one inlink',
    desc: 'Indexable pages with only one unique internal inlink.',
    fix: 'Add more internal links to strengthen these pages.',
    check: r => isIdxPage(r) && r.inlinks === 1,
  },
  {
    id: 'nofollow_internal',
    cat: 'Links',
    type: 'warning',
    priority: 'low',
    name: 'Internal nofollow links',
    desc: 'Pages that use rel=nofollow on internal links.',
    fix: 'Remove nofollow from internal links.',
    site: true,
  },
  {
    id: 'nondescriptive_anchor',
    cat: 'Links',
    type: 'opportunity',
    priority: 'low',
    name: 'Non-descriptive anchor text',
    desc: 'Links with anchors like "click here" or "read more".',
    fix: 'Use descriptive anchor text that describes the target page.',
    site: true,
  },
  {
    id: 'unsafe_blank',
    cat: 'Security',
    type: 'warning',
    priority: 'low',
    name: 'Unsafe cross-origin links',
    desc: 'target="_blank" links without rel="noopener".',
    fix: 'Add rel="noopener" (or noreferrer) to target=_blank links.',
    site: true,
  },
  // ---- Security ----
  {
    id: 'http_url',
    cat: 'Security',
    type: 'issue',
    priority: 'high',
    name: 'HTTP URLs (not HTTPS)',
    desc: 'Internal pages served over insecure HTTP.',
    fix: 'Serve all pages over HTTPS and 301 HTTP to HTTPS.',
    check: r => isPage(r) && r.url.startsWith('http:'),
  },
  {
    id: 'mixed_content',
    cat: 'Security',
    type: 'issue',
    priority: 'medium',
    name: 'Mixed content',
    desc: 'HTTPS pages loading HTTP resources.',
    fix: 'Load all resources over HTTPS.',
    check: r => isPage(r) && r.mixedContent > 0,
  },
  {
    id: 'no_hsts',
    cat: 'Security',
    type: 'warning',
    priority: 'low',
    name: 'Missing HSTS header',
    desc: 'Strict-Transport-Security header not set.',
    fix: 'Add Strict-Transport-Security: max-age=31536000; includeSubDomains.',
    check: r => isPage(r) && r.url.startsWith('https:') && !(r.headers || {})['strict-transport-security'],
  },
  {
    id: 'no_csp',
    cat: 'Security',
    type: 'warning',
    priority: 'low',
    name: 'Missing Content-Security-Policy',
    desc: 'No CSP header.',
    fix: 'Define a Content-Security-Policy header.',
    check: r => isPage(r) && !(r.headers || {})['content-security-policy'],
  },
  {
    id: 'no_xcto',
    cat: 'Security',
    type: 'warning',
    priority: 'low',
    name: 'Missing X-Content-Type-Options',
    desc: 'nosniff header not set.',
    fix: 'Add X-Content-Type-Options: nosniff.',
    check: r => isPage(r) && !(r.headers || {})['x-content-type-options'],
  },
  {
    id: 'no_xfo',
    cat: 'Security',
    type: 'warning',
    priority: 'low',
    name: 'Missing X-Frame-Options / frame-ancestors',
    desc: 'Clickjacking protection not set.',
    fix: 'Add X-Frame-Options or CSP frame-ancestors.',
    check: r =>
      isPage(r) && !(r.headers || {})['x-frame-options'] && !/frame-ancestors/i.test((r.headers || {})['content-security-policy'] || ''),
  },
  // ---- Page titles ----
  {
    id: 'title_missing',
    cat: 'Page Titles',
    type: 'issue',
    priority: 'high',
    name: 'Missing page title',
    desc: 'Pages without a <title>.',
    fix: 'Write a unique, descriptive title for every page.',
    check: r => isPage(r) && !r.title,
  },
  {
    id: 'title_duplicate',
    cat: 'Page Titles',
    type: 'issue',
    priority: 'medium',
    name: 'Duplicate page titles',
    desc: 'Indexable pages sharing the same title.',
    fix: 'Make each title unique to its page.',
    site: true,
  },
  {
    id: 'title_long',
    cat: 'Page Titles',
    type: 'opportunity',
    priority: 'medium',
    name: 'Title too long',
    desc: 'Titles over the character or pixel limit may be truncated in SERPs.',
    fix: 'Keep titles under ~60 characters / 561px.',
    check: (r, c) => isPage(r) && !!r.title && (r.titleLength > c.th.titleMax || r.titlePixels > c.th.titlePxMax),
  },
  {
    id: 'title_short',
    cat: 'Page Titles',
    type: 'opportunity',
    priority: 'medium',
    name: 'Title too short',
    desc: 'Short titles miss keyword and click-through opportunities.',
    fix: 'Expand titles to 30–60 characters.',
    check: (r, c) => isPage(r) && !!r.title && r.titleLength < c.th.titleMin,
  },
  {
    id: 'title_same_h1',
    cat: 'Page Titles',
    type: 'opportunity',
    priority: 'low',
    name: 'Title same as H1',
    desc: 'Title identical to the H1.',
    fix: 'Consider varying the title and H1 to target more queries.',
    check: r => isPage(r) && !!r.title && r.h1 && r.h1[0] && r.title.toLowerCase() === r.h1[0].toLowerCase(),
  },
  {
    id: 'title_multiple',
    cat: 'Page Titles',
    type: 'issue',
    priority: 'medium',
    name: 'Multiple title tags',
    desc: 'Pages with more than one <title>.',
    fix: 'Keep exactly one title element.',
    check: r => isPage(r) && r.titleCount > 1,
  },
  // ---- Meta description ----
  {
    id: 'desc_missing',
    cat: 'Meta Description',
    type: 'opportunity',
    priority: 'medium',
    name: 'Missing meta description',
    desc: 'Pages without a meta description.',
    fix: 'Write a compelling 70–155 character description.',
    check: r => isIdxPage(r) && !r.metaDescription,
  },
  {
    id: 'desc_duplicate',
    cat: 'Meta Description',
    type: 'opportunity',
    priority: 'low',
    name: 'Duplicate meta descriptions',
    desc: 'Indexable pages sharing the same description.',
    fix: 'Write unique descriptions.',
    site: true,
  },
  {
    id: 'desc_long',
    cat: 'Meta Description',
    type: 'opportunity',
    priority: 'low',
    name: 'Meta description too long',
    desc: 'Descriptions likely to be truncated.',
    fix: 'Keep under ~155 characters / 985px.',
    check: (r, c) => isPage(r) && !!r.metaDescription && (r.metaDescLength > c.th.descMax || r.metaDescPixels > c.th.descPxMax),
  },
  {
    id: 'desc_short',
    cat: 'Meta Description',
    type: 'opportunity',
    priority: 'low',
    name: 'Meta description too short',
    desc: 'Very short descriptions.',
    fix: 'Expand to 70–155 characters.',
    check: (r, c) => isPage(r) && !!r.metaDescription && r.metaDescLength < c.th.descMin,
  },
  {
    id: 'desc_multiple',
    cat: 'Meta Description',
    type: 'issue',
    priority: 'low',
    name: 'Multiple meta descriptions',
    desc: 'More than one meta description tag.',
    fix: 'Keep a single meta description.',
    check: r => isPage(r) && r.metaDescCount > 1,
  },
  // ---- Headings ----
  {
    id: 'h1_missing',
    cat: 'H1',
    type: 'issue',
    priority: 'medium',
    name: 'Missing H1',
    desc: 'Pages without an H1 heading.',
    fix: 'Add one descriptive H1 per page.',
    check: r => isIdxPage(r) && !r.h1Count,
  },
  {
    id: 'h1_multiple',
    cat: 'H1',
    type: 'warning',
    priority: 'low',
    name: 'Multiple H1s',
    desc: 'Pages with more than one H1.',
    fix: 'Use a single H1 and H2–H6 for sub-sections.',
    check: r => isPage(r) && r.h1Count > 1,
  },
  {
    id: 'h1_duplicate',
    cat: 'H1',
    type: 'opportunity',
    priority: 'low',
    name: 'Duplicate H1s',
    desc: 'Indexable pages sharing the same H1.',
    fix: 'Make H1s unique.',
    site: true,
  },
  {
    id: 'h1_long',
    cat: 'H1',
    type: 'opportunity',
    priority: 'low',
    name: 'H1 too long',
    desc: 'Very long H1 headings.',
    fix: 'Keep H1s concise (under ~70 characters).',
    check: (r, c) => isPage(r) && r.h1 && r.h1[0] && r.h1[0].length > c.th.h1Max,
  },
  {
    id: 'h2_missing',
    cat: 'H2',
    type: 'opportunity',
    priority: 'low',
    name: 'Missing H2',
    desc: 'Pages without H2 sub-headings.',
    fix: 'Structure content with H2 sections (also helps AI passage retrieval).',
    check: r => isIdxPage(r) && !r.h2Count && (r.wordCount || 0) > 150,
  },
  {
    id: 'headings_order',
    cat: 'H2',
    type: 'warning',
    priority: 'low',
    name: 'Non-sequential headings',
    desc: 'Heading levels skip (e.g. H2 → H4).',
    fix: 'Use heading levels in order for accessibility and structure.',
    check: r => isPage(r) && r.headingsNonSequential,
  },
  // ---- Content ----
  {
    id: 'thin_content',
    cat: 'Content',
    type: 'opportunity',
    priority: 'medium',
    name: 'Low content pages',
    desc: 'Indexable pages with a low word count.',
    fix: 'Expand thin pages with useful content, or consolidate/noindex them.',
    check: (r, c) => isIdxPage(r) && (r.wordCount || 0) < c.th.lowWords,
  },
  {
    id: 'exact_duplicate',
    cat: 'Content',
    type: 'issue',
    priority: 'high',
    name: 'Exact duplicate content',
    desc: 'Indexable pages with identical body content.',
    fix: 'Canonicalise, redirect or differentiate duplicate pages.',
    site: true,
  },
  {
    id: 'near_duplicate',
    cat: 'Content',
    type: 'issue',
    priority: 'medium',
    name: 'Near-duplicate content',
    desc: 'Indexable pages with ~90%+ similar content (SimHash).',
    fix: 'Consolidate or differentiate near-duplicate pages.',
    site: true,
  },
  {
    id: 'readability_hard',
    cat: 'Content',
    type: 'opportunity',
    priority: 'low',
    name: 'Difficult readability',
    desc: 'Flesch reading ease below 30.',
    fix: 'Shorten sentences and simplify wording.',
    check: r => isIdxPage(r) && r.readability != null && r.readability < 30,
  },
  {
    id: 'spelling_errors',
    cat: 'Content',
    type: 'warning',
    priority: 'low',
    name: 'Possible spelling mistakes',
    desc: 'Words in the main content that are not in the dictionary. Names, brands and words used across many pages of the site are left out. English pages are checked offline; other languages after a LanguageTool check.',
    fix: 'Correct the misspelled words. Add real words, such as product names, to Configuration › Content checks › Words to ignore.',
    check: r => isPage(r) && r.spellingErrors > 0,
  },
  {
    id: 'grammar_errors',
    cat: 'Content',
    type: 'warning',
    priority: 'low',
    name: 'Grammar mistakes',
    desc: 'Grammar mistakes found by LanguageTool (run it from Reports › Spelling & grammar check).',
    fix: 'Review each mistake in the issue’s list and correct the text.',
    check: r => isPage(r) && r.grammarErrors > 0,
  },
  /* ---- Server logs (Reports › Import server logs) ---- */
  {
    id: 'log_not_crawled_google',
    cat: 'Server Logs',
    type: 'issue',
    priority: 'medium',
    name: 'Indexable pages Googlebot never visited',
    desc: 'Indexable pages found by the crawl that Googlebot did not request once in the imported logs. Google may not know them, or not think them worth crawling.',
    fix: 'Link to them from strong pages, list them in the XML sitemap, and check they are not too deep or thin.',
    site: true,
  },
  {
    id: 'log_google_errors',
    cat: 'Server Logs',
    type: 'issue',
    priority: 'high',
    name: 'Googlebot gets errors on these pages',
    desc: 'In the logs, Googlebot mostly received a 4xx or 5xx status for these URLs, even if the crawl saw them differently.',
    fix: 'Fix the server errors, or redirect or remove links to the missing URLs. Check that your firewall or CDN does not block Googlebot.',
    check: r => r.internal && r.logGoogleStatus >= 400,
  },
  {
    id: 'log_google_wasted',
    cat: 'Server Logs',
    type: 'warning',
    priority: 'medium',
    name: 'Googlebot spends crawls on non-indexable URLs',
    desc: 'Redirects, errors and non-indexable pages (noindex, canonicalised) that Googlebot keeps requesting. These visits are crawl budget not spent on your real pages.',
    fix: 'Update internal links and the sitemap to point at the final indexable URL, and remove links to non-indexable pages where you can.',
    check: r => r.internal && r.logGoogle > 0 && (r.kind === 'html' || !r.kind) && !(r.status === 200 && r.indexable),
  },
  {
    id: 'log_only_urls',
    cat: 'Server Logs',
    type: 'warning',
    priority: 'medium',
    name: 'URLs bots visit that the crawl did not find',
    desc: 'Pages that answer 200 to search or AI bots in the logs but that the crawl never reached: orphan pages, old URLs or sections without internal links.',
    fix: 'See the Logs tab › Not found by the crawl. Link to the pages that matter and redirect or remove the rest.',
    site: true,
  },
  {
    id: 'log_fake_bots',
    cat: 'Server Logs',
    type: 'warning',
    priority: 'low',
    name: 'Fake search or AI bots',
    desc: 'Visitors that call themselves Googlebot, Bingbot, GPTBot or similar but do not come from that company’s IP addresses. Often scrapers.',
    fix: 'See the Logs tab › Fake bots. Block or rate-limit these IPs in your firewall or CDN; do not whitelist bots by user agent alone.',
    site: true,
  },
  {
    id: 'log_crawl_waste',
    cat: 'Server Logs',
    type: 'issue',
    priority: 'medium',
    name: 'High crawl waste (20% or more)',
    desc: 'At least a fifth of the page requests by bots go to redirects, errors, parameter URLs and non-indexable pages.',
    fix: 'See the Logs tab › Crawl waste for the worst URLs. Fix internal links, block useless parameters in robots.txt and return 410 for gone pages.',
    site: true,
  },

  /* ---- Lighthouse (Reports › Bulk Lighthouse) ---- */
  {
    id: 'lh_poor_performance',
    cat: 'Performance',
    type: 'issue',
    priority: 'medium',
    name: 'Poor Lighthouse performance (under 50)',
    desc: 'Lighthouse scored the page below 50 for performance. Slow pages rank and convert worse.',
    fix: 'Open the page’s PageSpeed tab for the biggest savings: images, render-blocking files, unused JavaScript and server response time.',
    check: r => isPage(r) && r.lighthouse && r.lighthouse.performance != null && r.lighthouse.performance < 50,
  },
  {
    id: 'cwv_failing',
    cat: 'Performance',
    type: 'issue',
    priority: 'high',
    name: 'Failing Core Web Vitals (real users)',
    desc: 'Chrome users see a slow Largest Contentful Paint (over 2.5 s), slow Interaction to Next Paint (over 200 ms) or a layout shift above 0.1 on this page (Chrome UX Report, 75th percentile). Google uses these in ranking.',
    fix: 'Improve the metric that fails: LCP (image and server speed), INP (less JavaScript on interactions) or CLS (reserve space for images, ads and embeds).',
    check: r => {
      const l = r.lighthouse;
      return isPage(r) && !!l && (l.fieldLcp > 2500 || l.fieldInp > 200 || l.fieldCls > 0.1);
    },
  },

  /* ---- AMP ---- */
  {
    id: 'amp_invalid',
    cat: 'AMP',
    type: 'issue',
    priority: 'medium',
    name: 'AMP pages missing required markup',
    desc: 'AMP pages without the parts AMP requires (runtime script, boilerplate style, viewport, UTF-8, canonical), or with custom JavaScript or over 75 KB of CSS. Invalid AMP pages are not shown as AMP in search.',
    fix: 'Add the missing parts listed in the issue, then check the page with the AMP validator.',
    check: r => r.internal && r.kind === 'html' && r.status === 200 && r.isAmp && (r.ampProblems || []).length > 0,
  },
  {
    id: 'amp_broken',
    cat: 'AMP',
    type: 'issue',
    priority: 'high',
    name: 'AMP link points to a broken or redirected page',
    desc: 'The page’s rel="amphtml" link points to a URL that does not answer 200.',
    fix: 'Point rel="amphtml" at the working AMP URL, or remove it.',
    site: true,
  },
  {
    id: 'amp_not_amp',
    cat: 'AMP',
    type: 'warning',
    priority: 'medium',
    name: 'AMP link points to a page that is not AMP',
    desc: 'The URL in rel="amphtml" loads, but it is a regular page (no <html amp>).',
    fix: 'Point rel="amphtml" at the AMP version of the page, or remove it.',
    site: true,
  },
  {
    id: 'amp_canonical_mismatch',
    cat: 'AMP',
    type: 'issue',
    priority: 'medium',
    name: 'AMP page and regular page do not point to each other',
    desc: 'The AMP page’s canonical does not point back to the page that links to it with rel="amphtml". Search engines may not pair them.',
    fix: 'Give the AMP page a canonical to the regular page, and the regular page a rel="amphtml" to the AMP page.',
    site: true,
  },

  /* ---- Rendering (when JavaScript rendering is on) ---- */
  {
    id: 'render_failed',
    cat: 'Rendering',
    type: 'issue',
    priority: 'high',
    name: 'Page could not be rendered',
    desc: 'Chromium could not load or run this page within the time limit. Search engines that render pages may have the same problem.',
    fix: 'Open the page and check its loading. Raise the timeout in Configuration › Limits & Speed if the server is simply slow.',
    check: r => isPage(r) && !!r.renderError,
  },
  {
    id: 'render_empty',
    cat: 'Rendering',
    type: 'issue',
    priority: 'high',
    name: 'Blank or almost empty after rendering',
    desc: 'The page shows almost no text even after its JavaScript has run. Search engines and AI assistants see an empty page.',
    fix: 'Check the JavaScript errors for this page, and render the main content on the server.',
    check: r => isPage(r) && r.rendered && (r.wordCount || 0) < 10,
  },
  {
    id: 'render_js_errors',
    cat: 'Rendering',
    type: 'warning',
    priority: 'medium',
    name: 'JavaScript errors',
    desc: 'The browser console showed errors while the page loaded. Errors can stop content, links or tracking from working.',
    fix: 'Open the page with the browser’s developer tools and fix the errors listed in the issue.',
    check: r => isPage(r) && r.renderConsoleErrors > 0,
  },
  {
    id: 'render_failed_requests',
    cat: 'Rendering',
    type: 'warning',
    priority: 'low',
    name: 'Scripts, styles or data that failed to load',
    desc: 'Files or API calls requested by the page returned an error or no response while it rendered.',
    fix: 'Fix or remove the failing requests listed in the issue.',
    check: r => isPage(r) && r.renderFailedRequests > 0,
  },
  {
    id: 'render_robots_changed',
    cat: 'Rendering',
    type: 'issue',
    priority: 'high',
    name: 'JavaScript changes the meta robots tag',
    desc: 'The meta robots tag in the HTML differs from the one after rendering, for example noindex added or removed by JavaScript. Google may use either.',
    fix: 'Put the correct robots directive in the HTML the server sends, and do not change it with JavaScript.',
    check: r => isPage(r) && (r.renderChanged || []).includes('Meta robots'),
  },
  {
    id: 'render_canonical_changed',
    cat: 'Rendering',
    type: 'issue',
    priority: 'high',
    name: 'JavaScript changes the canonical URL',
    desc: 'The canonical link in the HTML differs from the one after rendering. Conflicting signals can make search engines ignore both.',
    fix: 'Send the correct canonical in the server HTML and stop scripts from changing it.',
    check: r => isPage(r) && (r.renderChanged || []).includes('Canonical'),
  },
  {
    id: 'render_meta_changed',
    cat: 'Rendering',
    type: 'warning',
    priority: 'low',
    name: 'JavaScript changes the title, description or H1',
    desc: 'The title, meta description or H1 after rendering differs from the HTML the server sends. Crawlers that do not run JavaScript see the original.',
    fix: 'Send the final title, description and H1 in the server HTML.',
    check: r => isPage(r) && (r.renderChanged || []).some(x => x === 'Title' || x === 'Meta description' || x === 'H1'),
  },
  {
    id: 'render_links_js_only',
    cat: 'Rendering',
    type: 'warning',
    priority: 'medium',
    name: 'Links that only exist after JavaScript runs',
    desc: 'Links added by JavaScript. AI crawlers and some search engines do not run JavaScript, so they never find these pages through these links.',
    fix: 'Render navigation and content links in the HTML the server sends.',
    check: r => isPage(r) && r.jsOnlyLinks >= 5,
  },
  {
    id: 'mobile_overflow',
    cat: 'Mobile',
    type: 'issue',
    priority: 'medium',
    name: 'Content wider than the screen on mobile',
    desc: 'On a phone-sized screen the page scrolls sideways. The issue lists the elements that stick out.',
    fix: 'Give wide elements (images, tables, embeds, fixed widths) max-width: 100%, or let them scroll inside their own box.',
    check: r => isPage(r) && r.mobileOverflowPx > 5,
  },
  {
    id: 'mobile_small_text',
    cat: 'Mobile',
    type: 'warning',
    priority: 'medium',
    name: 'Text too small to read on mobile',
    desc: 'More than 40% of the text is smaller than 12px on a phone-sized screen.',
    fix: 'Use a base font size of at least 16px and avoid shrinking body text below 12px.',
    check: r => isPage(r) && r.mobileSmallTextPct > 40,
  },
  {
    id: 'mobile_tap_targets',
    cat: 'Mobile',
    type: 'warning',
    priority: 'low',
    name: 'Tap targets smaller than 24×24 px',
    desc: 'Links and buttons smaller than 24 by 24 CSS pixels on a phone-sized screen (WCAG 2.2 target size). Links inside sentences are not counted.',
    fix: 'Make buttons, icons and menu links at least 24×24 px (44×44 is more comfortable), or add spacing around them.',
    check: r => isPage(r) && r.mobileSmallTargets >= 5,
  },
  {
    id: 'a11y_serious',
    cat: 'Accessibility',
    type: 'issue',
    priority: 'medium',
    name: 'Critical or serious accessibility problems',
    desc: 'WCAG 2.2 problems found by axe-core that block or seriously hinder people using screen readers, keyboards or low vision settings.',
    fix: 'Select the page and open its Rendering tab (bottom panel) for each rule, the elements affected and how to fix it.',
    check: r => isPage(r) && (r.a11yCritical || 0) + (r.a11ySerious || 0) > 0,
  },
  {
    id: 'a11y_minor',
    cat: 'Accessibility',
    type: 'warning',
    priority: 'low',
    name: 'Moderate or minor accessibility problems',
    desc: 'Accessibility problems found by axe-core that make the page harder, but not impossible, to use.',
    fix: 'Select the page and open its Rendering tab (bottom panel) for each rule and the elements affected.',
    check: r => isPage(r) && (r.a11yModerate || 0) + (r.a11yMinor || 0) > 0,
  },
  {
    id: 'unused_js',
    cat: 'Performance',
    type: 'opportunity',
    priority: 'low',
    name: 'Unused JavaScript (over 200 KB)',
    desc: 'More than 200 KB of the JavaScript the page downloads is never run while it loads.',
    fix: 'Split bundles by page, load rarely used scripts on demand, and remove unused libraries.',
    check: r => isPage(r) && r.jsUnusedBytes > 200 * 1024,
  },
  {
    id: 'unused_css',
    cat: 'Performance',
    type: 'opportunity',
    priority: 'low',
    name: 'Unused CSS (over 50 KB)',
    desc: 'More than 50 KB of the CSS the page downloads is not used by it.',
    fix: 'Remove unused rules, split CSS by page, and inline only the critical CSS.',
    check: r => isPage(r) && r.cssUnusedBytes > 50 * 1024,
  },
  {
    id: 'topic_competing',
    cat: 'Content',
    type: 'warning',
    priority: 'medium',
    name: 'Pages competing for the same topic',
    desc: 'Indexable pages whose titles, headings and content cover nearly the same topic, without being duplicates. Search engines may rank neither well, or swap between them.',
    fix: 'Merge the pages and redirect one to the other, give each a clearly different angle and title, or link them so the main page is clear. Check Search Performance for queries both pages show for.',
    site: true,
  },
  {
    id: 'link_opportunity',
    cat: 'Links',
    type: 'opportunity',
    priority: 'low',
    name: 'Internal link opportunities',
    desc: 'Weakly linked pages that have closely related pages on the site which do not link to them yet.',
    fix: 'Add a contextual link from the suggested source pages, using the target page’s topic as link text. The list shows the source, the target and suggested link text.',
    site: true,
  },
  {
    id: 'lorem',
    cat: 'Content',
    type: 'issue',
    priority: 'medium',
    name: 'Lorem ipsum placeholder text',
    desc: 'Pages containing placeholder text.',
    fix: 'Replace placeholder copy with real content.',
    check: r => isPage(r) && r.lorem,
  },
  {
    id: 'missing_lang',
    cat: 'Content',
    type: 'warning',
    priority: 'low',
    name: 'Missing html lang attribute',
    desc: 'No lang attribute on <html>.',
    fix: 'Add <html lang="en"> (or the right language).',
    check: r => isPage(r) && !r.lang,
  },
  // ---- Images ----
  {
    id: 'img_alt_missing',
    cat: 'Images',
    type: 'issue',
    priority: 'medium',
    name: 'Images missing alt attribute',
    desc: 'Pages with images that have no alt attribute.',
    fix: 'Add descriptive alt text (or alt="" for purely decorative images).',
    check: r => isPage(r) && r.imagesMissingAlt > 0,
  },
  {
    id: 'img_no_size',
    cat: 'Images',
    type: 'opportunity',
    priority: 'low',
    name: 'Images missing width/height',
    desc: 'Images without dimensions cause layout shift (CLS).',
    fix: 'Set width and height attributes on images.',
    check: r => isPage(r) && r.imagesMissingSize > 0,
  },
  {
    id: 'img_broken',
    cat: 'Images',
    type: 'issue',
    priority: 'high',
    name: 'Broken images',
    desc: 'Images returning 4xx/5xx.',
    fix: 'Fix or replace broken image URLs.',
    check: r => r.kind === 'image' && (r.status >= 400 || (r.status === 0 && !r.blockedByRobots)),
  },
  {
    id: 'img_large',
    cat: 'Images',
    type: 'opportunity',
    priority: 'medium',
    name: 'Large images (over size limit)',
    desc: 'Images larger than the configured size.',
    fix: 'Compress and serve modern formats (WebP/AVIF).',
    check: (r, c) => r.kind === 'image' && r.status === 200 && (r.size || 0) > c.th.largeImageKb * 1024,
  },
  // ---- Canonicals ----
  {
    id: 'canon_missing',
    cat: 'Canonicals',
    type: 'warning',
    priority: 'low',
    name: 'Missing canonical',
    desc: 'Indexable pages without a canonical link.',
    fix: 'Add a self-referencing rel=canonical.',
    check: r => isIdxPage(r) && !r.canonical,
  },
  {
    id: 'canon_multiple',
    cat: 'Canonicals',
    type: 'issue',
    priority: 'medium',
    name: 'Multiple canonicals',
    desc: 'More than one canonical declared.',
    fix: 'Declare exactly one canonical.',
    check: r => isPage(r) && r.canonicalCount > 1,
  },
  {
    id: 'canonicalised',
    cat: 'Canonicals',
    type: 'warning',
    priority: 'low',
    name: 'Canonicalised pages',
    desc: 'Pages whose canonical points to a different URL.',
    fix: 'Make sure these are intended; avoid linking internally to canonicalised URLs.',
    check: r => isPage(r) && !!r.canonical && r.canonical !== r.url,
  },
  {
    id: 'canon_nonindexable',
    cat: 'Canonicals',
    type: 'issue',
    priority: 'high',
    name: 'Canonical points to non-indexable URL',
    desc: 'Canonical target is redirected, broken, noindex or blocked.',
    fix: 'Point canonicals at indexable 200 URLs.',
    site: true,
  },
  {
    id: 'canon_relative',
    cat: 'Canonicals',
    type: 'warning',
    priority: 'low',
    name: 'Relative canonical URL',
    desc: 'Canonical uses a relative URL.',
    fix: 'Use absolute canonical URLs.',
    check: r => isPage(r) && r.canonicalRelative,
  },
  {
    id: 'canon_in_body',
    cat: 'Canonicals',
    type: 'issue',
    priority: 'medium',
    name: 'Canonical outside <head>',
    desc: 'Canonical link found in <body> (ignored by Google).',
    fix: 'Move the canonical into <head>.',
    check: r => isPage(r) && r.canonicalInBody,
  },
  // ---- Directives ----
  {
    id: 'noindex',
    cat: 'Directives',
    type: 'warning',
    priority: 'low',
    name: 'Noindex pages',
    desc: 'Pages set to noindex (meta robots or X-Robots-Tag).',
    fix: 'Confirm these should be excluded from search.',
    check: r => isPage(r) && r.noindex,
  },
  {
    id: 'nofollow_page',
    cat: 'Directives',
    type: 'warning',
    priority: 'low',
    name: 'Nofollow pages',
    desc: 'Pages with a page-level nofollow directive.',
    fix: 'Remove nofollow unless intentional.',
    check: r => isPage(r) && r.nofollow,
  },
  {
    id: 'nosnippet',
    cat: 'Directives',
    type: 'issue',
    priority: 'medium',
    name: 'nosnippet / restrictive max-snippet',
    desc: 'Prevents snippets and excludes the page from AI Overviews & featured snippets.',
    fix: 'Remove nosnippet or relax max-snippet unless intended.',
    check: r => isPage(r) && (r.nosnippet || (r.maxSnippet != null && r.maxSnippet >= 0 && r.maxSnippet < 160)),
  },
  // ---- Hreflang ----
  {
    id: 'hreflang_return',
    cat: 'Hreflang',
    type: 'issue',
    priority: 'medium',
    name: 'Hreflang missing return links',
    desc: 'Alternate pages do not link back reciprocally.',
    fix: 'Every hreflang alternate must reference all others, including back.',
    site: true,
  },
  {
    id: 'hreflang_non200',
    cat: 'Hreflang',
    type: 'issue',
    priority: 'medium',
    name: 'Hreflang to non-200 URLs',
    desc: 'Hreflang annotations pointing to redirects/errors.',
    fix: 'Reference only indexable 200 URLs.',
    site: true,
  },
  {
    id: 'hreflang_xdefault',
    cat: 'Hreflang',
    type: 'warning',
    priority: 'low',
    name: 'Missing x-default',
    desc: 'Hreflang set without x-default.',
    fix: 'Add an x-default alternate.',
    check: r => isPage(r) && r.hreflang && r.hreflang.length > 0 && !r.hreflang.some(h => h.lang.toLowerCase() === 'x-default'),
  },
  {
    id: 'hreflang_nonindexable',
    cat: 'Hreflang',
    type: 'issue',
    priority: 'high',
    name: 'Hreflang points to non-canonical or noindex pages',
    desc: 'Alternates must be the canonical, indexable URL of each language version; Google ignores hreflang to noindex or canonicalised pages.',
    fix: 'Point each hreflang at the canonical URL of that language version.',
    site: true,
  },
  {
    id: 'hreflang_on_canonicalised',
    cat: 'Hreflang',
    type: 'warning',
    priority: 'medium',
    name: 'Hreflang on a canonicalised page',
    desc: 'The page has hreflang tags but canonicalises to another URL, sending conflicting signals.',
    fix: 'Put hreflang only on canonical pages, or make the page self-canonical.',
    check: r => isPage(r) && (r.hreflang || []).length > 0 && r.canonical && r.canonical !== r.url,
  },
  {
    id: 'hreflang_lang_mismatch',
    cat: 'Hreflang',
    type: 'warning',
    priority: 'low',
    name: 'Hreflang language differs from the page language',
    desc: 'The self-referencing hreflang names a different language than the page’s html lang attribute.',
    fix: 'Make the html lang attribute and the self hreflang use the same language.',
    check: r => {
      if (!isPage(r) || !r.lang || !(r.hreflang || []).length) return false;
      const self = r.hreflang.find(h => h.href === r.url && h.lang.toLowerCase() !== 'x-default');
      return !!self && self.lang.split('-')[0].toLowerCase() !== r.lang.split('-')[0].toLowerCase();
    },
  },
  {
    id: 'hreflang_self',
    cat: 'Hreflang',
    type: 'warning',
    priority: 'low',
    name: 'Missing self-referencing hreflang',
    desc: 'Hreflang set does not include the page itself.',
    fix: 'Include a self-referencing hreflang.',
    check: r => isPage(r) && r.hreflang && r.hreflang.length > 0 && !r.hreflang.some(h => h.href === r.url),
  },
  {
    id: 'hreflang_invalid',
    cat: 'Hreflang',
    type: 'issue',
    priority: 'low',
    name: 'Invalid hreflang codes',
    desc: 'Language/region codes that are not valid ISO codes.',
    fix: 'Use ISO 639-1 language and ISO 3166-1 Alpha-2 region codes.',
    check: r => isPage(r) && (r.hreflang || []).some(h => !/^(x-default|[a-z]{2,3}(-[a-z]{4})?(-([a-z]{2}|\d{3}))?)$/i.test(h.lang)),
  },
  // ---- Structured data ----
  {
    id: 'sd_missing',
    cat: 'Structured Data',
    type: 'opportunity',
    priority: 'medium',
    name: 'No structured data',
    desc: 'Indexable pages without schema.org markup.',
    fix: 'Add relevant JSON-LD structured data.',
    check: r => isIdxPage(r) && !(r.schemaTypes || []).length,
  },
  {
    id: 'sd_parse',
    cat: 'Structured Data',
    type: 'issue',
    priority: 'high',
    name: 'JSON-LD parse errors',
    desc: 'Invalid JSON in ld+json scripts.',
    fix: 'Fix the JSON syntax.',
    check: r => isPage(r) && (r.jsonLdErrors || []).length > 0,
  },
  {
    id: 'sd_errors',
    cat: 'Structured Data',
    type: 'issue',
    priority: 'medium',
    name: 'Schema missing required properties',
    desc: 'Schema entities missing required properties for rich results.',
    fix: 'Add the required properties (see Structured Data detail).',
    check: r => isPage(r) && (r.schemaProblems || []).some(p => p.severity === 'error'),
  },
  {
    id: 'sd_warnings',
    cat: 'Structured Data',
    type: 'warning',
    priority: 'low',
    name: 'Schema missing recommended properties',
    desc: 'Recommended properties not present.',
    fix: 'Add recommended properties to improve eligibility.',
    check: r => isPage(r) && (r.schemaProblems || []).some(p => p.severity === 'warning'),
  },
  // ---- Social ----
  {
    id: 'og_missing',
    cat: 'Social',
    type: 'opportunity',
    priority: 'low',
    name: 'Missing Open Graph tags',
    desc: 'No og:title / og:image.',
    fix: 'Add og:title, og:description, og:image, og:url.',
    check: r => isIdxPage(r) && (!r.og || !r.og.title || !r.og.image),
  },
  {
    id: 'twitter_missing',
    cat: 'Social',
    type: 'opportunity',
    priority: 'low',
    name: 'Missing Twitter card',
    desc: 'No twitter:card meta.',
    fix: 'Add twitter:card and related tags.',
    check: r => isIdxPage(r) && (!r.twitter || !r.twitter.card),
  },
  // ---- Mobile / performance ----
  {
    id: 'no_viewport',
    cat: 'Mobile',
    type: 'issue',
    priority: 'high',
    name: 'Missing viewport meta',
    desc: 'Pages without a responsive viewport.',
    fix: 'Add <meta name="viewport" content="width=device-width, initial-scale=1">.',
    check: r => isPage(r) && !r.viewport,
  },
  {
    id: 'page_too_large',
    cat: 'Performance',
    type: 'issue',
    priority: 'medium',
    name: 'Page over the size limit (not analysed)',
    desc: 'The HTML is larger than the page size limit (15 MB by default), so it was not analysed. Other issues reported for these URLs are not reliable.',
    fix: 'Reduce the HTML size: move inline data, scripts and styles into separate files.',
    check: r => r.internal && !!r.tooLarge,
  },
  {
    id: 'slow_response',
    cat: 'Performance',
    type: 'warning',
    priority: 'medium',
    name: 'Slow server response',
    desc: 'Time to first byte over the threshold.',
    fix: 'Improve server performance and caching.',
    check: (r, c) => isPage(r) && r.responseTime > c.th.slowMs,
  },
  {
    id: 'large_html',
    cat: 'Performance',
    type: 'warning',
    priority: 'low',
    name: 'Large HTML size (>1 MB)',
    desc: 'Very large HTML documents.',
    fix: 'Reduce inline code and page weight.',
    check: r => isPage(r) && (r.size || 0) > 1024 * 1024,
  },
  {
    id: 'no_compression',
    cat: 'Performance',
    type: 'warning',
    priority: 'low',
    name: 'No text compression',
    desc: 'HTML served without gzip/brotli.',
    fix: 'Enable gzip or brotli compression.',
    check: r => isPage(r) && !r.compression && (r.size || 0) > 1400,
  },
  {
    id: 'no_cache',
    cat: 'Performance',
    type: 'warning',
    priority: 'low',
    name: 'Missing cache headers on assets',
    desc: 'Images/CSS/JS without Cache-Control.',
    fix: 'Add long-lived Cache-Control headers to static assets.',
    check: r => r.internal && ['image', 'css', 'js'].includes(r.kind) && r.status === 200 && !(r.headers || {})['cache-control'],
  },
  // ---- URL ----
  {
    id: 'url_upper',
    cat: 'URL',
    type: 'warning',
    priority: 'low',
    name: 'Uppercase characters in URL',
    desc: 'URLs containing uppercase letters.',
    fix: 'Use lowercase URLs.',
    check: r => isPage(r) && /[A-Z]/.test(new URL(r.url).pathname),
  },
  {
    id: 'url_underscore',
    cat: 'URL',
    type: 'warning',
    priority: 'low',
    name: 'Underscores in URL',
    desc: 'Hyphens are preferred as word separators.',
    fix: 'Use hyphens instead of underscores.',
    check: r => isPage(r) && /_/.test(new URL(r.url).pathname),
  },
  {
    id: 'url_long',
    cat: 'URL',
    type: 'warning',
    priority: 'low',
    name: 'URL over length limit',
    desc: 'Very long URLs.',
    fix: 'Shorten URLs.',
    check: (r, c) => isPage(r) && r.url.length > c.th.urlMax,
  },
  {
    id: 'url_params',
    cat: 'URL',
    type: 'warning',
    priority: 'low',
    name: 'URLs with parameters',
    desc: 'Parameterised URLs can create duplicate content.',
    fix: 'Canonicalise or avoid crawlable parameter URLs.',
    check: r => isPage(r) && /\?/.test(r.url),
  },
  {
    id: 'url_nonascii',
    cat: 'URL',
    type: 'warning',
    priority: 'low',
    name: 'Non-ASCII characters in URL',
    desc: 'Encoded non-ASCII characters.',
    fix: 'Prefer ASCII slugs.',
    check: r => isPage(r) && /%[89A-F][0-9A-F]/i.test(r.url),
  },
  {
    id: 'url_double_slash',
    cat: 'URL',
    type: 'warning',
    priority: 'low',
    name: 'Multiple slashes in URL',
    desc: 'Repeated slashes in the path.',
    fix: 'Fix links generating // paths.',
    check: r => r.internal && /^https?:\/\/[^/]+.*\/\//.test(r.url),
  },
  // ---- Sitemaps ----
  {
    id: 'sitemap_missing',
    cat: 'Sitemaps',
    type: 'issue',
    priority: 'medium',
    name: 'No XML sitemap found',
    desc: 'No sitemap in robots.txt or /sitemap.xml.',
    fix: 'Create an XML sitemap and reference it in robots.txt.',
    site: true,
  },
  {
    id: 'sitemap_nonindexable',
    cat: 'Sitemaps',
    type: 'issue',
    priority: 'medium',
    name: 'Non-indexable URLs in sitemap',
    desc: 'Sitemap lists redirected, broken, noindex or canonicalised URLs.',
    fix: 'Only list indexable, canonical 200 URLs.',
    check: r => r.inSitemap && r.state === 'done' && !r.indexable,
  },
  {
    id: 'not_in_sitemap',
    cat: 'Sitemaps',
    type: 'opportunity',
    priority: 'low',
    name: 'Indexable pages not in sitemap',
    desc: 'Indexable pages missing from the XML sitemap.',
    fix: 'Add them to the sitemap.',
    check: (r, c) => c.hasSitemap && isIdxPage(r) && !r.inSitemap,
  },
  // ---- AI search (GEO / AEO / AIO) ----
  {
    id: 'ai_llms_missing',
    cat: 'AI Search',
    type: 'opportunity',
    priority: 'medium',
    name: 'No llms.txt file',
    desc: 'llms.txt gives LLMs a curated map of your key content.',
    fix: 'Publish /llms.txt (CrawlScope can generate one from this crawl).',
    site: true,
  },
  {
    id: 'ai_bots_blocked',
    cat: 'AI Search',
    type: 'issue',
    priority: 'high',
    name: 'AI search crawlers blocked',
    desc: 'robots.txt blocks key answer-engine crawlers (OAI-SearchBot, Claude-SearchBot, PerplexityBot, Googlebot, Bingbot).',
    fix: 'Allow AI search bots that drive citations and referral traffic.',
    check: r => isPage(r) && (r.aiBotsBlocked || []).length > 0,
  },
  {
    id: 'ai_js_dependent',
    cat: 'AI Search',
    type: 'issue',
    priority: 'high',
    name: 'Content depends on JavaScript',
    desc: 'Main content only appears after JS runs — most AI crawlers do not render JS.',
    fix: 'Server-side render or pre-render main content.',
    check: r => isPage(r) && ((r.jsDependency || 0) > 50 || (r.jsAppShell && (r.contentWordCount || 0) < 100)),
  },
  {
    id: 'ai_no_author',
    cat: 'AI Search',
    type: 'opportunity',
    priority: 'medium',
    name: 'No author / E-E-A-T byline',
    desc: 'Content pages without a visible or marked-up author.',
    fix: 'Add author bylines with Person schema.',
    check: r => isIdxPage(r) && !r.author && (r.contentWordCount || 0) >= 300,
  },
  {
    id: 'ai_no_date',
    cat: 'AI Search',
    type: 'opportunity',
    priority: 'low',
    name: 'No published/modified date',
    desc: 'Freshness signals are missing.',
    fix: 'Show and mark up datePublished / dateModified.',
    check: r => isIdxPage(r) && !r.dateModified && !r.datePublished && (r.contentWordCount || 0) >= 300,
  },
  {
    id: 'ai_stale',
    cat: 'AI Search',
    type: 'opportunity',
    priority: 'low',
    name: 'Stale content',
    desc: 'Content not updated within the freshness threshold.',
    fix: 'Review and refresh outdated content.',
    check: (r, c) =>
      isIdxPage(r) &&
      (() => {
        const d = Date.parse(r.dateModified || r.datePublished || '');
        return !isNaN(d) && Date.now() - d > c.th.staleMonths * 30.44 * 864e5;
      })(),
  },
  {
    id: 'ai_no_faq_schema',
    cat: 'AI Search',
    type: 'opportunity',
    priority: 'medium',
    name: 'Q&A content without FAQ schema',
    desc: 'Pages with question headings but no FAQPage/QAPage schema.',
    fix: 'Mark up question-and-answer content with FAQPage schema.',
    check: r =>
      isIdxPage(r) && (r.questionHeadings || 0) >= 2 && !(r.schemaTypes || []).some(t => ['FAQPage', 'QAPage', 'HowTo'].includes(t)),
  },
  {
    id: 'ai_no_questions',
    cat: 'AI Search',
    type: 'opportunity',
    priority: 'low',
    name: 'No question-style headings',
    desc: 'Long content without question headings is less likely to match conversational queries.',
    fix: 'Add H2/H3 headings phrased as user questions with direct answers.',
    check: r => isIdxPage(r) && (r.contentWordCount || 0) >= 500 && !(r.questionHeadings || 0),
  },
  {
    id: 'ai_no_stats',
    cat: 'AI Search',
    type: 'opportunity',
    priority: 'low',
    name: 'No statistics or data points',
    desc: 'Generative engines prefer quotable facts and figures.',
    fix: 'Add concrete numbers, data and sources.',
    check: r => isIdxPage(r) && (r.contentWordCount || 0) >= 400 && !(r.statCount || 0),
  },
  {
    id: 'ai_no_citations',
    cat: 'AI Search',
    type: 'opportunity',
    priority: 'low',
    name: 'No outbound citations',
    desc: 'Content does not reference any external sources.',
    fix: 'Cite authoritative sources in-line.',
    check: r => isIdxPage(r) && (r.contentWordCount || 0) >= 400 && !(r.externalContentLinks || 0),
  },
  {
    id: 'ai_long_paragraphs',
    cat: 'AI Search',
    type: 'opportunity',
    priority: 'low',
    name: 'Long paragraphs (hard to extract)',
    desc: 'Paragraphs over 150 words reduce passage extractability.',
    fix: 'Split long paragraphs into concise chunks.',
    check: r => isIdxPage(r) && (r.longParagraphs || 0) > 0,
  },
  {
    id: 'ai_low_geo',
    cat: 'AI Search',
    type: 'opportunity',
    priority: 'medium',
    name: 'Low GEO score (<50)',
    desc: 'Pages unlikely to be cited by generative engines.',
    fix: 'See the AI Analysis tab for page-specific recommendations.',
    check: r => isIdxPage(r) && r.ai && r.ai.geo < 50,
  },
  {
    id: 'ai_low_aeo',
    cat: 'AI Search',
    type: 'opportunity',
    priority: 'medium',
    name: 'Low AEO score (<50)',
    desc: 'Pages unlikely to win featured snippets / voice answers.',
    fix: 'See the AI Analysis tab for page-specific recommendations.',
    check: r => isIdxPage(r) && r.ai && r.ai.aeo < 50,
  },
  {
    id: 'ai_low_aio',
    cat: 'AI Search',
    type: 'opportunity',
    priority: 'medium',
    name: 'Low AI Overviews readiness (<50)',
    desc: 'Pages unlikely to be used as AI Overview sources.',
    fix: 'See the AI Analysis tab for page-specific recommendations.',
    check: r => isIdxPage(r) && r.ai && r.ai.aio < 50,
  },
  // ---- Search performance (Search Console / Analytics) ----
  {
    id: 'gsc_no_impr',
    cat: 'Search Performance',
    type: 'opportunity',
    priority: 'medium',
    name: 'Indexable pages with no Google impressions',
    desc: 'Indexable pages that got zero impressions in Search Console for the period — not indexed, not ranking, or no demand.',
    fix: 'Check indexing with URL Inspection, improve internal links and target a real search query, or consolidate thin pages.',
    check: r => isIdxPage(r) && r.gscImpr === 0,
  },
  {
    id: 'gsc_striking',
    cat: 'Search Performance',
    type: 'opportunity',
    priority: 'high',
    name: 'Striking distance (positions 4–20)',
    desc: 'Pages ranking just below the top results with real impressions. Small improvements move them onto page 1 / top 3.',
    fix: 'Improve the page for its top query: title, H1, content depth, internal links with the query as anchor.',
    check: r => isPage(r) && r.gscPos >= 4 && r.gscPos <= 20 && r.gscImpr >= 100,
  },
  {
    id: 'gsc_low_ctr',
    cat: 'Search Performance',
    type: 'opportunity',
    priority: 'medium',
    name: 'High impressions, low CTR',
    desc: 'Pages shown often in Google but rarely clicked (CTR under 2% while in the top 10).',
    fix: 'Rewrite the title and meta description to match the query intent; add structured data for rich results.',
    check: r => isPage(r) && r.gscImpr >= 500 && r.gscPos != null && r.gscPos <= 10 && r.gscCtr < 2,
  },
  {
    id: 'gsc_losing',
    cat: 'Search Performance',
    type: 'issue',
    priority: 'medium',
    name: 'Pages losing Google clicks',
    desc: 'Clicks dropped by 30%+ (at least 20 clicks) compared with the previous period.',
    fix: 'Compare queries and positions in Search Console; refresh content, check for technical changes or new competitors.',
    check: r => isPage(r) && r.gscClicksDelta <= -20 && r.gscClicksPrev > 0 && r.gscClicksDelta / r.gscClicksPrev <= -0.3,
  },
  {
    id: 'ga_no_traffic',
    cat: 'Search Performance',
    type: 'opportunity',
    priority: 'low',
    name: 'Indexable pages with no Analytics sessions',
    desc: 'Pages with no sessions in Google Analytics for the period.',
    fix: 'Promote, interlink, improve or consolidate these pages; check the GA tag is on them.',
    check: r => isIdxPage(r) && r.gaSessions === 0,
  },
  {
    id: 'ga_low_engagement',
    cat: 'Search Performance',
    type: 'opportunity',
    priority: 'low',
    name: 'Low engagement pages',
    desc: 'Pages with 50+ sessions but under 30% engagement rate.',
    fix: 'Improve above-the-fold content, speed and match to search intent.',
    check: r => isPage(r) && r.gaSessions >= 50 && r.gaEngagement != null && r.gaEngagement < 30,
  },
  {
    id: 'data_traffic_not_crawled',
    cat: 'Search Performance',
    type: 'issue',
    priority: 'medium',
    name: 'Pages with traffic not found by the crawl',
    desc: 'URLs getting Google clicks or Analytics sessions that the crawler never reached — orphan pages, blocked sections or old URLs.',
    fix: 'Link to them internally and add them to the sitemap, or redirect retired URLs. See Search Performance › Not crawled.',
    site: true,
  },
  {
    id: 'data_sitemap_not_crawled',
    cat: 'Sitemaps',
    type: 'warning',
    priority: 'medium',
    name: 'Uploaded sitemap URLs not crawled',
    desc: 'URLs in the sitemap / URL list you uploaded that the crawl did not reach.',
    fix: 'Crawl them in List mode, or check whether they are linked, blocked or outside the crawl limits.',
    site: true,
  },
  // ---- Trust & Legal ----
  {
    id: 'trust_unsourced_claims',
    cat: 'Trust & Legal',
    type: 'issue',
    priority: 'medium',
    name: 'Research claims without sources',
    desc: 'The page says "studies show", "according to research", quotes statistics or expert opinion, but links to no source and has no footnotes.',
    fix: 'Link each claim to the original study or data (DOI, journal, official statistics) or remove the claim.',
    check: r => isIdxPage(r) && r.unsourcedClaims,
  },
  {
    id: 'trust_weak_sources',
    cat: 'Trust & Legal',
    type: 'opportunity',
    priority: 'low',
    name: 'Claims cite only non-authoritative sources',
    desc: 'Pages that mention studies or data but whose references include no scholarly, government or other authoritative source.',
    fix: 'Cite primary sources: peer-reviewed papers, official statistics, standards bodies.',
    check: r => isIdxPage(r) && (r.studyMentions || 0) >= 2 && (r.referenceCount || 0) > 0 && !(r.authorityReferences || 0),
  },
  {
    id: 'trust_quotes_unattributed',
    cat: 'Trust & Legal',
    type: 'opportunity',
    priority: 'low',
    name: 'Quotes without attribution',
    desc: 'Blockquotes with no cite attribute, <cite> or source link.',
    fix: 'Name and link the source of every quotation.',
    check: r => isIdxPage(r) && (r.quotesWithoutSource || 0) > 0,
  },
  {
    id: 'trust_trackers_no_consent',
    cat: 'Trust & Legal',
    type: 'issue',
    priority: 'medium',
    name: 'Tracking without a consent manager',
    desc: 'Analytics or advertising pixels load, but no cookie-consent manager was detected (GDPR / ePrivacy / CCPA risk).',
    fix: 'Add a consent management platform and load trackers only after consent (Google Consent Mode v2).',
    check: r => isPage(r) && (r.trackers || []).length > 0 && !r.consentManager,
  },
  {
    id: 'trust_kids_tracking',
    cat: 'Trust & Legal',
    type: 'warning',
    priority: 'medium',
    name: "Children's content with ads or trackers",
    desc: "Content aimed at children that loads advertising or tracking scripts. COPPA, GDPR-K and the UK Children's Code restrict this.",
    fix: 'Turn off personalised ads and behavioural tracking on child-directed pages; mark ad requests as child-directed (tag_for_child_directed_treatment).',
    check: r => isPage(r) && r.kidsAudience && ((r.trackers || []).length > 0 || r.ads),
  },
  {
    id: 'trust_affiliate_no_disclosure',
    cat: 'Trust & Legal',
    type: 'issue',
    priority: 'medium',
    name: 'Affiliate links without disclosure',
    desc: 'Pages with affiliate or sponsored links but no visible disclosure (FTC / ASA / EU rules).',
    fix: 'Add a clear disclosure near the top of the page, before the first affiliate link.',
    check: r => isPage(r) && (r.affiliateLinks || 0) > 0 && !r.disclosure,
  },
  {
    id: 'trust_affiliate_not_sponsored',
    cat: 'Trust & Legal',
    type: 'warning',
    priority: 'low',
    name: 'Affiliate links missing rel="sponsored"',
    desc: 'Google asks for paid and affiliate links to be marked rel="sponsored".',
    fix: 'Add rel="sponsored nofollow" to affiliate links.',
    check: r => isPage(r) && (r.affiliateNotSponsored || 0) > 0,
  },
  /* ---- YMYL (Your Money or Your Life): pages where bad information can hurt readers' health, money or rights ---- */
  ...[
    [
      'ymyl_low_rating',
      'issue',
      'high',
      'YMYL page with a low quality rating (below 50)',
      'A health, money, legal or safety page that fails many of the standards Google applies to YMYL content. Such pages are unlikely to rank and can harm readers.',
      'Open the page in the YMYL tab and work through its recommendations, starting with the high-priority ones.',
      r => r.ymylScore != null && r.ymylScore < 50 && (r.ymylLevel === 'medium' || r.ymylLevel === 'high'),
    ],
    [
      'ymyl_no_author',
      'issue',
      'high',
      'YMYL page without a named author',
      'Readers and search engines need to know who is giving health, money or legal advice.',
      'Add a byline with the author’s name, credentials and a link to an author page.',
      r => (r.ymylFailed || []).includes('author') && r.ymylLevel !== 'low',
    ],
    [
      'ymyl_no_expertise',
      'warning',
      'medium',
      'YMYL author’s expertise not shown',
      'The page does not show the author’s qualifications, bio or profile.',
      'Show the author’s degree, licence or experience and link to a profile page (Person schema with jobTitle and sameAs).',
      r => (r.ymylFailed || []).includes('credentials') && r.ymylLevel !== 'low',
    ],
    [
      'ymyl_not_reviewed',
      'warning',
      'medium',
      'Health / finance / legal page not reviewed by an expert',
      'High-impact YMYL pages are expected to be reviewed by a qualified professional.',
      'Have a qualified professional review the page and show “Reviewed by …” with a date (schema: reviewedBy, lastReviewed).',
      r => (r.ymylFailed || []).includes('reviewed') && r.ymylLevel === 'high' && ['health', 'finance', 'legal'].includes(r.ymylCategory),
    ],
    [
      'ymyl_weak_sources',
      'issue',
      'high',
      'YMYL page without authoritative sources',
      'Health, money and legal statements should be backed by official, academic or primary sources.',
      'Link key statements to official, academic or primary sources next to the sentence they support.',
      r => (r.ymylFailed || []).includes('sources') && r.ymylLevel !== 'low',
    ],
    [
      'ymyl_outdated',
      'warning',
      'medium',
      'YMYL page not updated recently or undated',
      'Guidance, rates and laws change; an old or undated YMYL page may now be wrong.',
      'Review the page against current guidance, update it and show a “Last updated” date.',
      r => ((r.ymylFailed || []).includes('fresh') || (r.ymylFailed || []).includes('dated')) && r.ymylLevel !== 'low',
    ],
    [
      'ymyl_risky_claims',
      'issue',
      'high',
      'YMYL page with exaggerated or unsafe claims',
      'Phrases like “miracle cure”, “no side effects” or “guaranteed returns” mislead readers and are a strong low-quality signal.',
      'Rewrite absolute promises as accurate, qualified statements and mention risks.',
      r => (r.ymylFailed || []).includes('safe_claims'),
    ],
    [
      'ymyl_no_medical_help',
      'warning',
      'medium',
      'Medical page does not say when to see a doctor',
      'High-impact health pages should tell readers which warning signs need a doctor or emergency care.',
      'Add a short “When to see a doctor” section.',
      r => (r.ymylFailed || []).includes('safety_advice'),
    ],
  ].map(([id, type, priority, name, desc, fix, check]) => ({
    id,
    cat: 'YMYL',
    type,
    priority,
    name,
    desc,
    fix,
    check: r => isIdxPage(r) && check(r),
  })),
  {
    id: 'trust_ymyl_no_disclaimer',
    cat: 'Trust & Legal',
    type: 'issue',
    priority: 'medium',
    name: 'Health / finance / legal content without disclaimer',
    desc: '"Your Money or Your Life" content held to the highest E-E-A-T standard, with no disclaimer and no reviewer.',
    fix: 'Add a disclaimer, a qualified author or medical / financial reviewer, and cite sources.',
    check: r => isIdxPage(r) && r.ymyl && !r.disclaimer,
  },
  {
    id: 'trust_copyright_stale',
    cat: 'Trust & Legal',
    type: 'warning',
    priority: 'low',
    name: 'Outdated copyright year',
    desc: 'The copyright notice shows an old year, which makes the site look unmaintained.',
    fix: 'Show the current year (or a range like 2019–' + new Date().getFullYear() + ').',
    check: r => isPage(r) && r.copyrightYear && r.copyrightYear < new Date().getFullYear() - 1,
  },
  {
    id: 'trust_stock_no_credit',
    cat: 'Trust & Legal',
    type: 'warning',
    priority: 'low',
    name: 'Stock images without credit',
    desc: 'Images served from stock-photo hosts with no visible credit. Many licences require attribution.',
    fix: 'Check each licence and add the required credit or licence metadata.',
    check: r => isPage(r) && (r.stockImages || 0) > 0 && !(r.imageCredits || 0),
  },
  {
    id: 'trust_no_privacy',
    cat: 'Trust & Legal',
    type: 'issue',
    priority: 'high',
    name: 'No privacy policy link',
    desc: 'No page links to a privacy policy. Required almost everywhere personal data or cookies are processed.',
    fix: 'Publish a privacy policy and link it from the footer of every page.',
    site: true,
  },
  {
    id: 'trust_no_terms',
    cat: 'Trust & Legal',
    type: 'warning',
    priority: 'low',
    name: 'No terms of use link',
    desc: 'No page links to terms of use / conditions.',
    fix: 'Publish terms of use and link them in the footer.',
    site: true,
  },
  {
    id: 'trust_no_copyright',
    cat: 'Trust & Legal',
    type: 'warning',
    priority: 'low',
    name: 'No copyright notice',
    desc: 'No © / copyright notice found on the site.',
    fix: 'Add "© <year> <owner>. All rights reserved." (or your licence) to the footer.',
    site: true,
  },
  {
    id: 'trust_no_license',
    cat: 'Trust & Legal',
    type: 'opportunity',
    priority: 'low',
    name: 'No content licence declared',
    desc: 'No rel="license" link, Creative Commons link or schema.org license on any page.',
    fix: 'State how content may be reused: add a licence in the footer and the license property in schema.',
    site: true,
  },
  {
    id: 'trust_no_image_license',
    cat: 'Trust & Legal',
    type: 'opportunity',
    priority: 'low',
    name: 'No image licence metadata',
    desc: 'No ImageObject carries license / acquireLicensePage / creditText, so Google Images cannot show the "Licensable" badge and credits.',
    fix: 'Add image licence metadata (schema.org ImageObject or IPTC) for original images.',
    site: true,
  },
  {
    id: 'trust_no_editorial',
    cat: 'Trust & Legal',
    type: 'opportunity',
    priority: 'low',
    name: 'No editorial / fact-checking policy',
    desc: 'No link to an editorial, corrections or fact-checking policy — a strong E-E-A-T and AI-trust signal.',
    fix: 'Publish how content is written, reviewed and corrected, and link it from content pages.',
    site: true,
  },
  {
    id: 'ai_no_org_schema',
    cat: 'AI Search',
    type: 'opportunity',
    priority: 'medium',
    name: 'No Organization schema on site',
    desc: 'No Organization/LocalBusiness entity — engines cannot confidently identify the brand.',
    fix: 'Add Organization schema with logo, url and sameAs links on the homepage.',
    site: true,
  },

  // ---- Technical: soft 404s, crawl traps, parameters, pagination, infinite scroll, products ----
  {
    id: 'soft_404',
    cat: 'Response Codes',
    type: 'issue',
    priority: 'high',
    name: 'Soft 404 pages',
    desc: 'Pages that answer 200 OK but are really "not found" pages: their title or heading says so, or they match the page the site shows for a URL that does not exist. Google treats them as errors and they waste crawling.',
    fix: 'Return a real 404 (or 410) status for missing content. If the page moved, 301-redirect it to its new URL instead.',
    check: r => isPage(r) && (r.wordCount || 0) < 400 && T.looksNotFound(r),
  },
  {
    id: 'soft_404_site',
    cat: 'Response Codes',
    type: 'issue',
    priority: 'high',
    name: 'Missing pages return 200 OK',
    desc: 'CrawlScope asked for a URL that cannot exist and the server answered 200 OK. Every broken link and mistyped URL on the site becomes a soft 404 that search engines may index.',
    fix: 'Make the server (or the CMS / framework route that catches unknown URLs) return a 404 status with the error page.',
    site: true,
  },
  {
    id: 'soft_404_redirect',
    cat: 'Response Codes',
    type: 'warning',
    priority: 'medium',
    name: 'Missing pages redirect to the home page',
    desc: 'A URL that cannot exist is redirected instead of returning 404. Google treats mass redirects of missing pages to the home page as soft 404s.',
    fix: 'Return 404 for unknown URLs; only redirect URLs that really moved, to their own new page.',
    site: true,
  },
  {
    id: 'crawl_trap',
    cat: 'URL',
    type: 'warning',
    priority: 'medium',
    name: 'Possible crawl traps',
    desc: 'URLs that look like part of an endless URL space: repeating folders, very deep paths, many parameters, or calendar pages. Crawlers can spend their whole budget in them.',
    fix: 'Find the links that generate these URLs (relative links, calendars, filters) and fix them; block the pattern in robots.txt if it should never be crawled.',
    site: true,
  },
  {
    id: 'url_param_explosion',
    cat: 'URL',
    type: 'warning',
    priority: 'medium',
    name: 'One page with many parameter variations',
    desc: 'The same path is reachable under 25 or more parameter combinations (filters, sorting, tracking, sessions). This is the usual cause of index bloat and crawl waste on faceted navigation.',
    fix: 'See the parameter inventory in the Technical tab: canonicalise or block the parameters that should not create pages, and stop linking to them.',
    site: true,
  },
  {
    id: 'pag_noindex',
    cat: 'Pagination',
    type: 'warning',
    priority: 'medium',
    name: 'Paginated pages set to noindex',
    desc: 'Page 2, 3… of a list is noindex. Over time Google stops following links on noindex pages, so products or articles listed only on deeper pages can drop out.',
    fix: 'Keep paginated pages indexable with a self-referencing canonical.',
    check: r => isPage(r) && T.pageNumber(r.url) > 1 && r.noindex,
  },
  {
    id: 'pag_canonical_first',
    cat: 'Pagination',
    type: 'warning',
    priority: 'medium',
    name: 'Paginated pages canonicalised to page 1',
    desc: 'Page 2, 3… point their canonical to the first page. Google may then ignore the deeper pages and the items only linked from them.',
    fix: 'Give each paginated page a canonical to itself.',
    check: r => {
      if (!isPage(r) || !(T.pageNumber(r.url) > 1) || !r.canonical || r.canonical === r.url) return false;
      return T.pageNumber(r.canonical) == null || T.pageNumber(r.canonical) === 1;
    },
  },
  {
    id: 'pag_next_broken',
    cat: 'Pagination',
    type: 'issue',
    priority: 'medium',
    name: 'rel="next" points to a broken page',
    desc: 'The next page of a series does not return 200.',
    fix: 'Point rel="next" (and the "next" link) to the real next page, or remove it on the last page.',
    site: true,
  },
  {
    id: 'pag_next_not_linked',
    cat: 'Pagination',
    type: 'warning',
    priority: 'low',
    name: 'Next page only in rel="next", not linked',
    desc: 'Google no longer uses rel="next". If the next page is not also linked with a normal <a href> link, crawlers may never reach it.',
    fix: 'Add plain links to the next pages (numbered pages or a "Next" link with an href).',
    site: true,
  },
  {
    id: 'infinite_scroll',
    cat: 'Pagination',
    type: 'warning',
    priority: 'medium',
    name: 'Infinite scroll or "Load more" without page links',
    desc: 'The page loads more items through scrolling or a "Load more" button, with no crawlable paginated URLs. Search engines do not scroll or click, so the extra items stay hidden from them.',
    fix: 'Give every batch its own URL (?page=2…) and link to it with <a href>; have the button or scroll load that URL and update the address bar.',
    check: r => isPage(r) && r.loadMore && !r.paginationLinks && !r.relNext,
  },
  {
    id: 'prod_out_of_stock',
    cat: 'Ecommerce',
    type: 'warning',
    priority: 'low',
    name: 'Out-of-stock products',
    desc: 'Product pages whose structured data says out of stock or sold out. They can keep ranking, but convert poorly.',
    fix: 'Keep the page live if the product returns: say when, offer alternatives and a back-in-stock alert. Keep availability in the structured data accurate.',
    check: r => isPage(r) && /OutOfStock|SoldOut|out[\s_-]?of[\s_-]?stock|sold[\s_-]?out/i.test(String(r.productAvailability || '')),
  },
  {
    id: 'prod_discontinued',
    cat: 'Ecommerce',
    type: 'issue',
    priority: 'medium',
    name: 'Discontinued products still indexable',
    desc: 'Products marked as discontinued are still live, indexable pages.',
    fix: 'Redirect each one (301) to its replacement or closest category, or return 410 if there is none. Keep it only if it still earns links or traffic.',
    check: r => isPage(r) && r.indexable && /Discontinued/i.test(String(r.productAvailability || '')),
  },
  {
    id: 'prod_no_availability',
    cat: 'Ecommerce',
    type: 'warning',
    priority: 'low',
    name: 'Product without availability',
    desc: 'Product structured data has no availability, so Google cannot show stock status in results or Merchant listings.',
    fix: 'Add offers.availability (e.g. https://schema.org/InStock) to the Product markup.',
    check: r => isPage(r) && (r.schemaTypes || []).includes('Product') && !r.productAvailability,
  },
];

const ISSUE_BY_ID = Object.fromEntries(ISSUES.map(i => [i.id, i]));

/** Per-record (non site-wide) issue ids — cheap enough to run live while crawling. */
function recordIssues(r, config, hasSitemap) {
  const ctx = { th: config.thresholds, hasSitemap };
  const out = [];
  for (const iss of ISSUES) {
    if (!iss.check) continue;
    try {
      if (iss.check(r, ctx)) out.push(iss.id);
    } catch {}
  }
  return out;
}
const PRIORITY_WEIGHT = { high: 3, medium: 2, low: 1 };

function finalize(crawler) {
  const records = crawler.records;
  const links = crawler.links;
  const site = crawler.site;
  const config = crawler.config;
  const th = config.thresholds;
  const done = records.filter(r => r.state === 'done');

  // ---- link metrics ----
  const inSets = new Map();
  for (const r of records) {
    r.inlinks = 0;
    r.allInlinks = 0;
    r.linkScore = 0;
  }
  for (const l of links) {
    const to = records[l.to];
    if (!to || l.from === l.to) continue;
    if (
      l.type === 'hyperlink' ||
      l.type === 'image' ||
      l.type === 'redirect' ||
      l.type === 'canonical' ||
      l.type === 'css' ||
      l.type === 'js'
    ) {
      to.allInlinks++;
      if (!inSets.has(l.to)) inSets.set(l.to, new Set());
      inSets.get(l.to).add(l.from);
    }
  }
  for (const [id, set] of inSets) records[id].inlinks = set.size;
  // simple internal PageRank-like "Link Score" (0-100)
  const pages = done.filter(r => r.internal && r.kind === 'html');
  if (pages.length) {
    const idx = new Map(pages.map((p, i) => [p.id, i]));
    const out = pages.map(() => []);
    for (const l of links)
      if (l.type === 'hyperlink' && !l.nofollow && idx.has(l.from) && idx.has(l.to) && l.from !== l.to)
        out[idx.get(l.from)].push(idx.get(l.to));
    let pr = new Array(pages.length).fill(1 / pages.length);
    for (let it = 0; it < 20; it++) {
      const nx = new Array(pages.length).fill(0.15 / pages.length);
      for (let i = 0; i < pages.length; i++) {
        const o = out[i];
        if (!o.length) {
          const share = (0.85 * pr[i]) / pages.length;
          for (let j = 0; j < pages.length; j++) nx[j] += share;
          continue;
        }
        const share = (0.85 * pr[i]) / o.length;
        for (const j of o) nx[j] += share;
      }
      pr = nx;
    }
    const max = Math.max(...pr.map(v => Math.log(1 + v * pages.length)));
    pages.forEach((p, i) => {
      p.linkScore = max ? Math.round((Math.log(1 + pr[i] * pages.length) / max) * 100) : 0;
    });
  }

  try {
    require('./segments-node').assignSegments(records, { ...config, startUrl: site.startUrl || config.startUrl });
  } catch {}
  const vocab = require('./spelling').siteVocabulary(records);
  if (vocab.length) site.spellingVocabulary = vocab;

  // ---- Search Console / Analytics / uploaded data ----
  try {
    site.searchSummary = require('./searchdata').apply(records, site);
  } catch (e) {
    site.searchSummary = { error: e.message };
  }

  // ---- server logs: what bots really crawl ----
  try {
    site.logSummary = require('./logs').applyLogs(records, site);
  } catch (e) {
    site.logSummary = { error: e.message };
  }
  const ls = site.logSummary && !site.logSummary.error ? site.logSummary : null;

  // ---- recompute AI with inlink data ----
  for (const r of done)
    if (r.internal && r.kind === 'html' && r.status === 200) {
      try {
        r.ai = analyzePageAI(r, config);
      } catch {}
    }

  const hits = new Map(ISSUES.map(i => [i.id, new Set()]));
  const add = (id, rid) => hits.get(id).add(rid);
  const ctx = { th, hasSitemap: site.sitemapUrls && site.sitemapUrls.length > 0 };

  // ---- per-record checks ----
  for (const r of done) {
    for (const iss of ISSUES) {
      if (!iss.check) continue;
      try {
        if (iss.check(r, ctx)) add(iss.id, r.id);
      } catch {}
    }
  }

  // ---- duplicates ----
  const idx = done.filter(isIdxPage);
  const groupBy = (fn, issueId, field) => {
    const m = new Map();
    for (const r of idx) {
      const k = fn(r);
      if (!k) continue;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(r);
    }
    for (const [, list] of m)
      if (list.length > 1)
        list.forEach(r => {
          add(issueId, r.id);
          if (field) r[field] = list.length;
        });
  };
  groupBy(r => r.title && r.title.toLowerCase(), 'title_duplicate', 'titleDupCount');
  groupBy(r => r.metaDescription && r.metaDescription.toLowerCase(), 'desc_duplicate', 'descDupCount');
  groupBy(r => r.h1 && r.h1[0] && r.h1[0].toLowerCase(), 'h1_duplicate', 'h1DupCount');
  groupBy(r => r.contentHash, 'exact_duplicate', 'exactDupCount');
  // near duplicates with LSH on 4x16-bit bands
  const bands = new Map();
  for (const r of idx) {
    r.nearDupCount = 0;
    r.nearDupOf = null;
    r.closestSimilarity = null;
    if (!r.simhash) continue;
    for (let b = 0; b < 4; b++) {
      const k = b + ':' + r.simhash.slice(b * 4, b * 4 + 4);
      if (!bands.has(k)) bands.set(k, []);
      bands.get(k).push(r);
    }
  }
  const compared = new Set();
  for (const [, list] of bands) {
    if (list.length < 2 || list.length > 400) continue;
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i],
          b = list[j];
        const key = a.id < b.id ? a.id + '-' + b.id : b.id + '-' + a.id;
        if (compared.has(key)) continue;
        compared.add(key);
        if (a.contentHash === b.contentHash) continue;
        const d = hamming(a.simhash, b.simhash);
        const sim = Math.round((1 - d / 64) * 100);
        if (d <= 6) {
          for (const [x, y] of [
            [a, b],
            [b, a],
          ]) {
            add('near_duplicate', x.id);
            x.nearDupCount++;
            if (x.closestSimilarity == null || sim > x.closestSimilarity) {
              x.closestSimilarity = sim;
              x.nearDupOf = y.url;
            }
          }
        }
      }
  }

  if (ls && ls.googleHits > 0) for (const r of done) if (isPage(r) && r.indexable && !r.logGoogle) add('log_not_crawled_google', r.id);

  // ---- topics: clusters, competing pages, link opportunities ----
  try {
    const key = done.length + ':' + links.length;
    if (crawler.__topicsKey !== key || !site.topics) {
      site.topics = require('./topics').analyzeTopics(records, links);
      crawler.__topicsKey = key;
    }
    for (const r of records) {
      if (r.competing && r.competing.length) add('topic_competing', r.id);
      if (r.linkOpps && r.linkOpps.length) add('link_opportunity', r.id);
    }
  } catch (e) {
    site.topics = { error: e.message, clusters: [], pairs: [], opportunities: [] };
  }

  // ---- AMP pairs ----
  for (const r of done) {
    if (!isPage(r) || !r.amphtml || r.amphtml === r.url || r.isAmp) continue;
    const t = crawler.byUrl.get(r.amphtml);
    if (!t || t.state !== 'done') continue;
    r.ampStatus = t.status;
    if (t.status !== 200) add('amp_broken', r.id);
    else if (t.kind === 'html' && !t.isAmp) add('amp_not_amp', r.id);
    else if (t.isAmp && t.canonical && t.canonical !== r.url) {
      add('amp_canonical_mismatch', r.id);
      r.ampCanonical = t.canonical;
    }
  }

  // ---- redirect chains / loops ----
  for (const r of done) {
    if (!(r.internal && r.status >= 300 && r.status < 400 && r.redirectUrl)) continue;
    const chain = [r.url];
    let cur = r,
      loop = false;
    while (cur && cur.status >= 300 && cur.status < 400 && cur.redirectUrl && chain.length < 15) {
      if (chain.includes(cur.redirectUrl)) {
        loop = true;
        chain.push(cur.redirectUrl);
        break;
      }
      chain.push(cur.redirectUrl);
      cur = crawler.byUrl.get(cur.redirectUrl);
    }
    r.redirectChain = chain;
    r.redirectHops = chain.length - 1;
    r.finalUrl = chain[chain.length - 1];
    r.finalStatus = loop ? 'Loop' : cur ? cur.status : null;
    if (loop) add('redirect_loop', r.id);
    else if (r.redirectHops > 1) add('redirect_chain', r.id);
  }

  // ---- link based ----
  for (const l of links) {
    const from = records[l.from],
      to = records[l.to];
    if (!from || !to || from.kind !== 'html' || !from.internal) continue;
    if (
      (l.type === 'hyperlink' || l.type === 'image') &&
      to.state === 'done' &&
      !to.blockedByRobots &&
      (to.status >= 400 || to.status === 0)
    )
      add('broken_links', from.id);
    if (l.type === 'hyperlink' && to.internal && to.status >= 300 && to.status < 400) add('links_to_redirects', from.id);
    if (
      l.type === 'hyperlink' &&
      to.internal &&
      to.status === 200 &&
      to.kind === 'html' &&
      (to.noindex || (to.canonical && to.canonical !== to.url))
    )
      add('links_to_nonindexable', from.id);
    if (l.type === 'hyperlink' && to.internal && l.nofollow && !from.nofollow) add('nofollow_internal', from.id);
    if (l.type === 'hyperlink' && l.nonDescriptive) add('nondescriptive_anchor', from.id);
    if (l.type === 'hyperlink' && l.targetBlankUnsafe && !to.internal) add('unsafe_blank', from.id);
  }
  for (const r of done) {
    if (r.internal && r.kind === 'html' && r.inSitemap && !r.inlinks && r.url !== site.startUrl) {
      add('orphan', r.id);
      r.orphan = true;
    }
  }

  // ---- technical: soft 404s, crawl traps, parameter explosions, pagination ----
  const technicalFlags = [];
  const probe = site.notFoundProbe;
  if (probe && probe.status === 200) {
    technicalFlags.push('soft_404_site');
    // pages that look like the site's "not found" page
    // (short pages have no simhash, so an identical content hash counts too)
    if (probe.simhash || probe.contentHash)
      for (const r of done) {
        if (!isPage(r)) continue;
        const same = probe.contentHash && r.contentHash === probe.contentHash;
        const near = probe.simhash && r.simhash && hamming(r.simhash, probe.simhash) <= 3;
        if (same || near) add('soft_404', r.id);
      }
  } else if (probe && probe.status >= 300 && probe.status < 400) {
    try {
      const to = new URL(probe.location, probe.url);
      if (to.pathname === '/' || to.pathname === '') technicalFlags.push('soft_404_redirect');
    } catch {}
  }
  for (const r of done) {
    if (!r.internal) continue;
    const why = T.trapReason(r.url);
    if (why) {
      r.trapReason = why;
      add('crawl_trap', r.id);
    }
  }
  const explosions = T.paramExplosions(done);
  for (const x of explosions) for (const id of x.ids) add('url_param_explosion', id);
  const hyperlinked = new Set();
  for (const l of links) if (l.type === 'hyperlink') hyperlinked.add(l.from + '>' + l.to);
  for (const r of done) {
    if (!isPage(r) || !r.relNext) continue;
    const t = crawler.byUrl.get(r.relNext);
    if (t && t.state === 'done' && t.status !== 200) add('pag_next_broken', r.id);
    if (t && !hyperlinked.has(r.id + '>' + t.id)) add('pag_next_not_linked', r.id);
  }

  // ---- canonicals ----
  for (const r of done) {
    if (!isPage(r) || !r.canonical || r.canonical === r.url) continue;
    const t = crawler.byUrl.get(r.canonical);
    if (t && t.state === 'done' && !t.indexable) {
      add('canon_nonindexable', r.id);
      r.canonicalTargetStatus = t.indexabilityStatus;
    }
  }

  // ---- hreflang ----
  for (const r of done) {
    if (!isPage(r) || !(r.hreflang || []).length) continue;
    for (const h of r.hreflang) {
      if (h.href === r.url) continue;
      const t = crawler.byUrl.get(h.href);
      if (!t || t.state !== 'done') continue;
      if (t.status !== 200) {
        add('hreflang_non200', r.id);
        continue;
      }
      if (t.kind === 'html' && (t.noindex || (t.canonical && t.canonical !== t.url))) add('hreflang_nonindexable', r.id);
      if (t.kind === 'html' && !(t.hreflang || []).some(x => x.href === r.url)) add('hreflang_return', r.id);
    }
  }

  // ---- site-level ----
  const siteFlags = [];
  if (!site.sitemaps.some(s => s.status === 200 && !s.error)) siteFlags.push('sitemap_missing');
  if (!(site.llmsTxt && site.llmsTxt.found)) siteFlags.push('ai_llms_missing');
  const siteAI = analyzeSiteAI(site, records);
  if (!siteAI.orgSchema && siteAI.pagesAnalysed) siteFlags.push('ai_no_org_schema');
  if (site.searchSummary && (site.searchSummary.missing || []).length) siteFlags.push('data_traffic_not_crawled');
  if (site.searchSummary && site.searchSummary.notCrawledCount) siteFlags.push('data_sitemap_not_crawled');
  if (ls && ls.logOnlyCount) siteFlags.push('log_only_urls');
  if (ls && ls.fakeHits) siteFlags.push('log_fake_bots');
  if (ls && ls.wastePct >= 20) siteFlags.push('log_crawl_waste');
  siteFlags.push(...technicalFlags);
  const tp = done.filter(r => r.internal && r.kind === 'html' && r.status === 200);
  if (tp.length) {
    if (!tp.some(r => r.privacyLink)) siteFlags.push('trust_no_privacy');
    if (!tp.some(r => r.termsLink)) siteFlags.push('trust_no_terms');
    if (!tp.some(r => r.copyrightNotice)) siteFlags.push('trust_no_copyright');
    if (!tp.some(r => r.licenseDeclared)) siteFlags.push('trust_no_license');
    if (!tp.some(r => r.imageLicenseMeta) && tp.reduce((a, r) => a + (r.imageCount || 0), 0) >= 20)
      siteFlags.push('trust_no_image_license');
    if (!tp.some(r => r.editorialPolicyLink) && tp.some(r => (r.contentWordCount || 0) >= 300)) siteFlags.push('trust_no_editorial');
  }
  for (const r of tp) {
    try {
      r.trust = require('./trust').trustScore(r);
    } catch {}
  }
  if (siteAI.criticalBlocked.length && !hits.get('ai_bots_blocked').size) {
    const home = crawler.byUrl.get(site.startUrl);
    if (home) add('ai_bots_blocked', home.id);
  }

  // ---- assemble ----
  for (const r of records) r.issues = [];
  const issues = [];
  const pageCount = done.filter(r => r.internal && r.kind === 'html').length || 1;
  for (const iss of ISSUES) {
    const set = hits.get(iss.id);
    const isSiteFlag = siteFlags.includes(iss.id);
    if (!set.size && !isSiteFlag) continue;
    const ids = [...set];
    ids.forEach(id => records[id].issues.push(iss.id));
    issues.push({
      id: iss.id,
      cat: iss.cat,
      type: iss.type,
      priority: iss.priority,
      name: iss.name,
      desc: iss.desc,
      fix: iss.fix,
      count: isSiteFlag && !ids.length ? 1 : ids.length,
      urls: ids,
      siteWide: isSiteFlag,
      pct: Math.round((ids.length / pageCount) * 1000) / 10,
    });
  }
  issues.sort(
    (a, b) => PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority] || (b.type === 'issue') - (a.type === 'issue') || b.count - a.count,
  );

  // health score: share of pages without high/medium issues, weighted
  const pagesList = done.filter(r => r.internal && r.kind === 'html');
  let penalty = 0;
  for (const p of pagesList) {
    let pp = 0;
    for (const id of p.issues) {
      const i = ISSUE_BY_ID[id];
      if (i.type === 'opportunity') continue;
      pp += i.priority === 'high' ? 3 : i.priority === 'medium' ? 1.5 : 0.4;
    }
    penalty += Math.min(10, pp) / 10;
  }
  const health = pagesList.length ? Math.round(100 * (1 - penalty / pagesList.length)) : 0;

  const technical = {
    probe: probe ? { url: probe.url, status: probe.status, location: probe.location || '', title: probe.title || '' } : null,
    params: T.paramInventory(done),
    explosions: explosions.map(x => ({ path: x.path, count: x.count })),
    traps: done.filter(r => r.trapReason).length,
    products: T.productReport(done),
  };
  return { issues, siteAI, health, technical, summary: summarize(records, site) };
}

function summarize(records, site) {
  const done = records.filter(r => r.state === 'done');
  const internal = done.filter(r => r.internal);
  const html = internal.filter(r => r.kind === 'html');
  const status = {};
  for (const r of internal) {
    const k = r.blockedByRobots ? 'Blocked' : !r.status ? 'No response' : Math.floor(r.status / 100) + 'xx';
    status[k] = (status[k] || 0) + 1;
  }
  const depth = {};
  for (const r of html)
    if (r.status === 200) {
      const d = r.depth == null ? 'Orphan' : r.depth > 9 ? '10+' : String(r.depth);
      depth[d] = (depth[d] || 0) + 1;
    }
  const kinds = {};
  for (const r of internal) kinds[r.kind || 'other'] = (kinds[r.kind || 'other'] || 0) + 1;
  const ok = html.filter(r => r.status === 200);
  const rt = ok.map(r => r.responseTime || 0).sort((a, b) => a - b);
  const respBuckets = { '<250ms': 0, '250-500ms': 0, '500ms-1s': 0, '1-2s': 0, '>2s': 0 };
  for (const t of rt) respBuckets[t < 250 ? '<250ms' : t < 500 ? '250-500ms' : t < 1000 ? '500ms-1s' : t < 2000 ? '1-2s' : '>2s']++;
  return {
    total: done.length,
    internal: internal.length,
    external: done.length - internal.length,
    htmlPages: html.length,
    indexable: html.filter(r => r.indexable).length,
    nonIndexable: html.filter(r => !r.indexable).length,
    status,
    depth,
    kinds,
    respBuckets,
    avgResponse: rt.length ? Math.round(rt.reduce((a, b) => a + b, 0) / rt.length) : 0,
    medianResponse: rt.length ? rt[Math.floor(rt.length / 2)] : 0,
    avgWords: ok.length ? Math.round(ok.reduce((a, r) => a + (r.wordCount || 0), 0) / ok.length) : 0,
    sitemapUrls: (site.sitemapUrls || []).length,
  };
}

/* ---- link-level detail for link issues: which link, on which page ---- */
const bad = t => t.state === 'done' && !t.blockedByRobots && (t.status >= 400 || t.status === 0);
// issues about the page that holds the links: list its offending outlinks
const SOURCE_LINK_ISSUES = {
  broken_links: (l, f, t) => (l.type === 'hyperlink' || l.type === 'image') && bad(t),
  links_to_redirects: (l, f, t) => l.type === 'hyperlink' && t.internal && t.status >= 300 && t.status < 400,
  links_to_nonindexable: (l, f, t) =>
    l.type === 'hyperlink' && t.internal && t.status === 200 && t.kind === 'html' && (t.noindex || (t.canonical && t.canonical !== t.url)),
  nofollow_internal: (l, f, t) => l.type === 'hyperlink' && t.internal && l.nofollow && !f.nofollow,
  nondescriptive_anchor: l => l.type === 'hyperlink' && l.nonDescriptive,
  unsafe_blank: (l, f, t) => l.type === 'hyperlink' && l.targetBlankUnsafe && !t.internal,
};
// issues about the linked URL itself: list every page that links to it
const TARGET_LINK_ISSUES = new Set([
  'ext_broken',
  'img_broken',
  'resp_4xx',
  'resp_5xx',
  'resp_noresp',
  'resp_3xx',
  'resp_302',
  'redirect_chain',
  'redirect_loop',
  'canonicalised',
  'noindex',
]);

function statusLabel(t) {
  if (t.blockedByRobots) return 'Blocked by robots.txt';
  if (t.status === 0) return t.error ? 'No response: ' + String(t.error).slice(0, 60) : 'No response';
  return String(t.status) + (t.statusText ? ' ' + t.statusText : '');
}

/** Rows behind the topic issues: competing page pairs, or suggested links (source → target). */
function topicRows(issueId, records, urlIds, max) {
  const rows = [];
  const short = r => ((r.h1 || [])[0] || r.title || '').replace(/\s*[|–—-]\s*[^|–—-]+$/, '').slice(0, 90);
  for (const id of urlIds || []) {
    const r = records[id];
    if (!r) continue;
    if (issueId === 'topic_competing') {
      for (const c of r.competing || []) {
        const o = records[c.id];
        if (!o || o.id < r.id) continue; // each pair once
        rows.push({
          id: r.id,
          fromUrl: r.url,
          toUrl: o.url,
          sim: c.sim,
          fromTitle: r.title || '',
          toTitle: o.title || '',
          topic: r.topicCluster || '',
          fromClicks: r.gscClicks,
          toClicks: o.gscClicks,
        });
      }
    } else {
      for (const s of r.linkOpps || []) {
        const src = records[s.id];
        if (!src) continue;
        rows.push({
          id: src.id,
          fromUrl: src.url,
          toUrl: r.url,
          sim: s.sim,
          anchor: short(r),
          fromLinkScore: src.linkScore,
          toInlinks: r.inlinks,
          topic: r.topicCluster || '',
        });
      }
    }
    if (rows.length >= max) break;
  }
  rows.sort((a, b) => b.sim - a.sim);
  return { mode: issueId === 'topic_competing' ? 'competing' : 'opportunity', rows };
}

/** Rows of the words / mistakes behind the spelling and grammar issues. */
function contentIssueRows(issueId, records, urlIds, max = 20000) {
  const rows = [];
  for (const id of urlIds || []) {
    const r = records[id];
    if (!r) continue;
    if (issueId === 'spelling_errors')
      for (const w of r.spellingWords || [])
        rows.push({
          id: r.id,
          fromUrl: r.url,
          word: w.word,
          count: w.count,
          context: w.context,
          suggestions: w.suggestions || (w.near ? [w.near] : []),
          source: r.spellingSource || 'Dictionary',
        });
    else
      for (const m of r.grammarMatches || [])
        if (m.kind === 'grammar')
          rows.push({
            id: r.id,
            fromUrl: r.url,
            word: m.word,
            message: m.message,
            replacements: (m.replacements || []).join(' · '),
            context: m.context,
            rule: m.rule,
          });
    if (rows.length >= max) break;
  }
  return { mode: issueId === 'spelling_errors' ? 'spelling' : 'grammar', rows };
}

/** Rows of { from, fromUrl, toUrl, status, anchor, where, type, follow } for a link issue, or null if the issue is not about links. */
const KB = n => Math.round((n || 0) / 1024);
const PAGE = { k: 'fromUrl', t: 'Page', w: 300, f: 'url' };
// detail lists for rendering, mobile, accessibility and coverage issues: [label, columns, rows of one page]
const RENDER_DETAILS = {
  render_js_errors: [
    ['Error', 'Errors'],
    [{ k: 'message', t: 'Error', w: 460 }, { k: 'source', t: 'Script', w: 280, f: 'url' }, { k: 'line', t: 'Line', w: 60, f: 'num' }, PAGE],
    r => (r.renderErrorSample || []).map(e => ({ message: e.message, source: e.source, line: e.line })),
  ],
  render_failed_requests: [
    ['Request', 'Requests'],
    [
      { k: 'toUrl', t: 'Failed URL', w: 360, f: 'url' },
      { k: 'status', t: 'Status', w: 70, f: 'status' },
      { k: 'error', t: 'Error', w: 180 },
      { k: 'type', t: 'Type', w: 110 },
      PAGE,
    ],
    r => (r.renderFailedSample || []).map(e => ({ toUrl: e.url, status: e.status, error: e.error || '', type: e.type })),
  ],
  amp_invalid: [
    ['Problem', 'Problems'],
    [
      { k: 'problem', t: 'Missing or not allowed', w: 420 },
      { k: 'fromUrl', t: 'AMP page', w: 320, f: 'url' },
    ],
    r => (r.ampProblems || []).map(problem => ({ problem })),
  ],
  amp_broken: 'amp',
  amp_not_amp: 'amp',
  amp_canonical_mismatch: 'amp',
  render_robots_changed: 'diff',
  render_canonical_changed: 'diff',
  render_meta_changed: 'diff',
  render_links_js_only: [
    ['Link', 'Links'],
    [{ k: 'toUrl', t: 'Link added by JavaScript', w: 420, f: 'url' }, PAGE],
    r => ((r.renderDiff && r.renderDiff.jsOnlySample) || []).map(u => ({ toUrl: u })),
  ],
  mobile_overflow: [
    ['Element', 'Elements'],
    [{ k: 'element', t: 'Element sticking out', w: 360 }, { k: 'overflow', t: 'Page overflow (px)', w: 130, f: 'num' }, PAGE],
    r => (r.mobileWideElements || []).map(e => ({ element: e, overflow: r.mobileOverflowPx })),
  ],
  mobile_tap_targets: [
    ['Target', 'Targets'],
    [{ k: 'text', t: 'Link or button', w: 220 }, { k: 'size', t: 'Size (px)', w: 90 }, { k: 'html', t: 'HTML', w: 420 }, PAGE],
    r => r.mobileTapSample || [],
  ],
  a11y_serious: 'a11y',
  a11y_minor: 'a11y',
  unused_js: 'coverage',
  unused_css: 'coverage',
};

function renderRows(issueId, records, urlIds, max) {
  const spec = RENDER_DETAILS[issueId];
  const rows = [];
  let label, cols;
  for (const id of urlIds || []) {
    const r = records[id];
    if (!r) continue;
    let mine;
    if (spec === 'diff') {
      label = ['Change', 'Changes'];
      cols = [
        { k: 'field', t: 'What changed', w: 130 },
        { k: 'raw', t: 'In the HTML', w: 300 },
        { k: 'rendered', t: 'After JavaScript', w: 300 },
        PAGE,
      ];
      const want = {
        render_robots_changed: ['metaRobots'],
        render_canonical_changed: ['canonical'],
        render_meta_changed: ['title', 'metaDescription', 'h1'],
      }[issueId];
      mine = Object.entries((r.renderDiff && r.renderDiff.changed) || {})
        .filter(([k]) => want.includes(k))
        .map(([, v]) => ({ field: v.label, raw: v.raw || '(none)', rendered: v.rendered || '(none)' }));
    } else if (spec === 'amp') {
      label = ['Page', 'Pages'];
      cols = [
        PAGE,
        { k: 'toUrl', t: 'AMP URL', w: 300, f: 'url' },
        { k: 'status', t: 'AMP status', w: 85, f: 'status' },
        { k: 'ampCanonical', t: 'AMP page’s canonical', w: 300, f: 'url' },
      ];
      mine = [{ toUrl: r.amphtml, status: r.ampStatus, ampCanonical: r.ampCanonical || '' }];
    } else if (spec === 'a11y') {
      label = ['Problem', 'Problems'];
      cols = [
        { k: 'impact', t: 'Impact', w: 80 },
        { k: 'help', t: 'Problem', w: 320 },
        { k: 'nodes', t: 'Elements', w: 75, f: 'num' },
        { k: 'target', t: 'Example element', w: 240 },
        { k: 'wcag', t: 'WCAG', w: 110 },
        { k: 'toUrl', t: 'How to fix', w: 200, f: 'url' },
        PAGE,
      ];
      const imps = issueId === 'a11y_serious' ? ['critical', 'serious'] : ['moderate', 'minor'];
      mine = (r.a11yViolations || [])
        .filter(v => imps.includes(v.impact))
        .map(v => ({
          impact: v.impact,
          help: v.help,
          nodes: v.nodes,
          target: (v.sample[0] || {}).target || '',
          wcag: (v.tags || []).join(' '),
          toUrl: v.url,
          rule: v.id,
        }));
    } else if (spec === 'coverage') {
      label = ['File', 'Files'];
      cols = [
        { k: 'toUrl', t: 'File', w: 380, f: 'url' },
        { k: 'unusedKb', t: 'Unused KB', w: 90, f: 'num' },
        { k: 'totalKb', t: 'Total KB', w: 85, f: 'num' },
        { k: 'pct', t: 'Unused %', w: 80, f: 'num' },
        PAGE,
      ];
      const type = issueId === 'unused_js' ? 'js' : 'css';
      mine = ((r.coverage && r.coverage.files) || [])
        .filter(f => f.type === type && f.unused > 0)
        .map(f => ({
          toUrl: f.url,
          unusedKb: KB(f.unused),
          totalKb: KB(f.total),
          pct: f.total ? Math.round((f.unused / f.total) * 100) : 0,
        }));
    } else {
      [label, cols] = spec;
      mine = spec[2](r);
    }
    for (const x of mine) rows.push({ id: r.id, fromUrl: r.url, ...x });
    if (rows.length >= max) break;
  }
  if (spec === 'a11y')
    rows.sort(
      (a, b) =>
        ['critical', 'serious', 'moderate', 'minor'].indexOf(a.impact) - ['critical', 'serious', 'moderate', 'minor'].indexOf(b.impact) ||
        b.nodes - a.nodes,
    );
  if (!cols) cols = typeof spec === 'object' ? spec[1] : [PAGE];
  return { mode: 'table', label: label || ['Row', 'Rows'], cols, rows };
}

function issueLinkRows(issueId, records, links, urlIds, max = 20000) {
  if (RENDER_DETAILS[issueId]) return renderRows(issueId, records, urlIds, max);
  if (issueId === 'topic_competing' || issueId === 'link_opportunity') return topicRows(issueId, records, urlIds, max);
  if (issueId === 'spelling_errors' || issueId === 'grammar_errors') return contentIssueRows(issueId, records, urlIds, max);
  const src = SOURCE_LINK_ISSUES[issueId];
  if (!src && !TARGET_LINK_ISSUES.has(issueId)) return null;
  const ids = new Set(urlIds || []);
  const rows = [];
  for (const l of links) {
    const f = records[l.from],
      t = records[l.to];
    if (!f || !t || f.kind !== 'html' || !f.internal) continue;
    if (src ? !ids.has(f.id) || !src(l, f, t) : !ids.has(t.id)) continue;
    rows.push({
      id: f.id,
      to: t.id,
      fromUrl: f.url,
      toUrl: t.url,
      status: t.status,
      statusText: statusLabel(t),
      redirectTo: t.redirectUrl || '',
      anchor: l.type === 'image' ? l.alt || '(image)' : l.anchor || (l.imageLink ? `(image: ${l.alt || 'no alt'})` : ''),
      where: l.where || (l.inContent ? 'Content' : 'Other'),
      type: l.type === 'image' ? 'Image' : t.internal ? 'Internal' : 'External',
      follow: !l.nofollow,
    });
    if (rows.length >= max) break;
  }
  return { mode: src ? 'source' : 'target', rows };
}

module.exports = { finalize, ISSUES, ISSUE_BY_ID, summarize, recordIssues, issueLinkRows };
