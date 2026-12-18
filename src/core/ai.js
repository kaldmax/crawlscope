'use strict';
/**
 * GEO (Generative Engine Optimization), AEO (Answer Engine Optimization) and
 * AIO (Google AI Overviews) readiness scoring, per page and per site.
 */
const robotsParser = require('robots-parser');
const { AI_BOTS } = require('./aibots');

const ENTITY_TYPES = [
  'Article',
  'NewsArticle',
  'BlogPosting',
  'Product',
  'Organization',
  'LocalBusiness',
  'Person',
  'Recipe',
  'Event',
  'HowTo',
  'FAQPage',
  'QAPage',
  'Course',
  'SoftwareApplication',
  'Service',
  'VideoObject',
  'Review',
  'JobPosting',
  'MedicalWebPage',
  'TechArticle',
];

function ageMonths(dateStr) {
  if (!dateStr) return null;
  const t = Date.parse(dateStr);
  if (isNaN(t)) return null;
  return (Date.now() - t) / (1000 * 60 * 60 * 24 * 30.44);
}

function sig(group, id, label, weight, score, value, tip) {
  return { group, id, label, weight, score: Math.max(0, Math.min(1, score)), value, tip };
}

function analyzePageAI(r, config = {}) {
  const th = config.thresholds || {};
  const staleMonths = th.staleMonths || 12;
  const s = [];
  const words = r.contentWordCount || 0;
  const types = r.schemaTypes || [];
  const hasEntitySchema = types.some(t => ENTITY_TYPES.includes(t));
  const hasQaSchema = types.some(t => ['FAQPage', 'QAPage', 'HowTo'].includes(t));
  const freshest = [r.dateModified, r.datePublished, r.lastModified].map(ageMonths).filter(x => x != null);
  const age = freshest.length ? Math.min(...freshest) : null;
  const statsPer500 = words ? (r.statCount || 0) / (words / 500) : 0;
  const blocked = r.aiBotsBlocked || [];
  const critical = AI_BOTS.filter(b => b.critical).length;
  const sectionWords = r.h2Count ? words / (r.h2Count + 1) : words;
  const freshScore = age == null ? 0 : age <= staleMonths ? 1 : age <= staleMonths * 2 ? 0.5 : 0.2;
  const freshVal = age == null ? 'No date found' : `${Math.round(age)} months old`;

  /* ---------------- GEO ---------------- */
  s.push(
    sig(
      'geo',
      'ai_access',
      'AI crawlers allowed (robots.txt)',
      15,
      1 - blocked.length / critical,
      blocked.length ? 'Blocked: ' + blocked.join(', ') : 'All key AI/search bots allowed',
      'Allow OAI-SearchBot, Claude-SearchBot, PerplexityBot, Googlebot and Bingbot in robots.txt so answer engines can fetch and cite this page.',
    ),
  );
  const jsDep = r.jsDependency || 0;
  const jsScore = r.jsAppShell && words < 100 && !r.rendered ? 0 : jsDep <= 20 ? 1 : jsDep <= 50 ? 0.5 : 0;
  s.push(
    sig(
      'geo',
      'raw_html',
      'Content available without JavaScript',
      12,
      jsScore,
      r.rendered
        ? `${jsDep}% of text needs JS`
        : r.jsAppShell && words < 100
          ? 'Looks like a client-side app shell'
          : 'Server-rendered HTML',
      'Most AI crawlers do not execute JavaScript. Server-side render or pre-render the main content.',
    ),
  );
  s.push(
    sig(
      'geo',
      'depth',
      'Substantive content depth',
      8,
      words >= 800 ? 1 : words >= 400 ? 0.6 : words >= 200 ? 0.3 : 0,
      `${words} words`,
      'Expand the page with comprehensive, original coverage of the topic (aim for 800+ words where it makes sense).',
    ),
  );
  s.push(
    sig(
      'geo',
      'statistics',
      'Statistics & concrete data',
      8,
      statsPer500 >= 3 ? 1 : statsPer500 >= 1 ? 0.5 : 0,
      `${r.statCount || 0} data points`,
      'Add specific numbers, percentages, dates and measurements — generative engines favour quotable facts.',
    ),
  );
  s.push(
    sig(
      'geo',
      'citations',
      'Cites external sources',
      8,
      (r.externalContentLinks || 0) >= 3 || (r.authorityCitations || 0) >= 1 ? 1 : (r.externalContentLinks || 0) >= 1 ? 0.5 : 0,
      `${r.externalContentLinks || 0} outbound, ${r.authorityCitations || 0} authoritative`,
      'Reference and link to authoritative sources (studies, .gov/.edu, primary data) inside the content.',
    ),
  );
  s.push(
    sig(
      'geo',
      'quotes',
      'Expert quotations',
      4,
      (r.quoteCount || 0) >= 1 ? 1 : 0,
      `${r.quoteCount || 0} quotes`,
      'Include attributed quotes from experts or practitioners (<blockquote>/<q>).',
    ),
  );
  s.push(
    sig(
      'geo',
      'author',
      'Author / E-E-A-T byline',
      8,
      r.author ? (r.authorSchema ? 1 : 0.6) : 0,
      r.author ? String(r.author).slice(0, 60) : 'None',
      'Show a named author with credentials and mark it up with Person schema (author property).',
    ),
  );
  s.push(
    sig(
      'geo',
      'freshness',
      'Content freshness',
      7,
      freshScore,
      freshVal,
      'Publish visible "last updated" dates and dateModified in schema; refresh key pages regularly.',
    ),
  );
  s.push(
    sig(
      'geo',
      'schema',
      'Structured data / entities',
      8,
      (hasEntitySchema ? 1 : types.length ? 0.6 : 0) - (r.schemaErrors ? 0.3 : 0),
      types.length ? types.slice(0, 5).join(', ') : 'None',
      'Add JSON-LD (Article, Organization, Product, FAQPage…) so engines can identify the entities on the page.',
    ),
  );
  s.push(
    sig(
      'geo',
      'chunking',
      'Chunkable section structure',
      7,
      r.h2Count >= 2 && sectionWords <= 450 ? 1 : r.h2Count >= 1 ? 0.5 : 0,
      `${r.h2Count || 0} H2 sections, ~${Math.round(sectionWords)} words each`,
      'Break content into clearly headed sections of 75–300 words so passages can be retrieved and cited independently.',
    ),
  );
  s.push(
    sig(
      'geo',
      'definition',
      'Clear definitional statement',
      5,
      r.definitionSentence ? 1 : 0,
      r.definitionSentence ? 'Yes' : 'No',
      'Open with a crisp "X is…" definition of the main topic near the top of the page.',
    ),
  );
  s.push(
    sig(
      'geo',
      'entity',
      'Entity links (sameAs)',
      4,
      (r.sameAsCount || 0) > 0 ? 1 : 0,
      `${r.sameAsCount || 0} sameAs`,
      'Connect your Organization/Person schema to Wikipedia, Wikidata, LinkedIn and social profiles with sameAs.',
    ),
  );
  s.push(
    sig(
      'geo',
      'trust',
      'Trust pages linked (About/Contact)',
      4,
      (r.hasAboutLink ? 0.5 : 0) + (r.hasContactLink ? 0.5 : 0),
      [r.hasAboutLink && 'About', r.hasContactLink && 'Contact'].filter(Boolean).join(', ') || 'None',
      'Link to About and Contact pages from every page to strengthen trust signals.',
    ),
  );
  s.push(
    sig(
      'geo',
      'readability',
      'Readability',
      4,
      r.readability == null ? 0.5 : r.readability >= 50 ? 1 : r.readability >= 30 ? 0.5 : 0,
      r.readability == null ? 'n/a' : `Flesch ${r.readability}`,
      'Simplify sentences and vocabulary so the content can be summarised accurately.',
    ),
  );

  /* ---------------- AEO ---------------- */
  const qh = r.questionHeadings || 0;
  s.push(
    sig(
      'aeo',
      'questions',
      'Question-based headings',
      15,
      qh >= 3 ? 1 : qh >= 1 ? 0.6 : 0,
      `${qh} question headings`,
      'Phrase H2/H3 headings as the questions users ask ("How does X work?").',
    ),
  );
  s.push(
    sig(
      'aeo',
      'answers',
      'Concise answers under questions',
      15,
      qh ? (r.conciseAnswers || 0) / qh : 0,
      `${r.conciseAnswers || 0}/${qh} answered in 15–90 words`,
      'Answer each question directly in the first 40–60 words beneath its heading, then elaborate.',
    ),
  );
  s.push(
    sig(
      'aeo',
      'qa_schema',
      'FAQ / HowTo / QA schema',
      12,
      hasQaSchema ? 1 : 0,
      hasQaSchema ? types.filter(t => ['FAQPage', 'QAPage', 'HowTo'].includes(t)).join(', ') : 'None',
      'Mark up Q&A content with FAQPage, QAPage or HowTo structured data.',
    ),
  );
  s.push(
    sig(
      'aeo',
      'lists',
      'Lists & tables (snippet-friendly)',
      10,
      (r.listCount ? 0.6 : 0) + (r.tableCount ? 0.4 : 0),
      `${r.listCount || 0} lists, ${r.tableCount || 0} tables`,
      'Use ordered lists for steps, bullet lists for features and tables for comparisons.',
    ),
  );
  const fp = r.firstParagraphWords || 0;
  s.push(
    sig(
      'aeo',
      'summary',
      'Answer-first summary / TL;DR',
      10,
      r.hasSummary ? 1 : fp >= 25 && fp <= 90 ? 0.7 : 0,
      r.hasSummary ? 'Summary block found' : `First paragraph ${fp} words`,
      'Start with a 2–3 sentence summary or "Key takeaways" block that directly answers the main query.',
    ),
  );
  s.push(
    sig(
      'aeo',
      'paragraphs',
      'Short, scannable paragraphs',
      8,
      (r.avgParagraphWords || 0) === 0 ? 0 : r.avgParagraphWords <= 80 && !r.longParagraphs ? 1 : r.avgParagraphWords <= 120 ? 0.5 : 0,
      `avg ${r.avgParagraphWords || 0} words, ${r.longParagraphs || 0} long`,
      'Keep paragraphs under ~80 words; split walls of text.',
    ),
  );
  s.push(
    sig(
      'aeo',
      'sentences',
      'Sentence length',
      8,
      !r.avgSentenceWords ? 0.5 : r.avgSentenceWords <= 20 ? 1 : r.avgSentenceWords <= 26 ? 0.5 : 0,
      `avg ${r.avgSentenceWords || 0} words`,
      'Aim for an average of ≤20 words per sentence for voice and snippet extraction.',
    ),
  );
  s.push(
    sig(
      'aeo',
      'readability',
      'Plain-language readability',
      8,
      r.readability == null ? 0.5 : r.readability >= 60 ? 1 : r.readability >= 50 ? 0.7 : r.readability >= 30 ? 0.3 : 0,
      r.readability == null ? 'n/a' : `Flesch ${r.readability}`,
      'Target a Flesch reading ease of 60+ for answer content.',
    ),
  );
  const dl = r.metaDescLength || 0;
  s.push(
    sig(
      'aeo',
      'meta_desc',
      'Answer-style meta description',
      6,
      dl >= 70 && dl <= 160 ? 1 : dl ? 0.5 : 0,
      dl ? `${dl} chars` : 'Missing',
      'Write a 70–160 character description that answers the query the page targets.',
    ),
  );
  s.push(
    sig(
      'aeo',
      'speakable',
      'Speakable markup (voice)',
      4,
      r.speakable ? 1 : 0,
      r.speakable ? 'Yes' : 'No',
      'Add speakable schema to highlight sections suitable for voice assistants.',
    ),
  );
  s.push(
    sig(
      'aeo',
      'breadcrumbs',
      'Breadcrumb schema',
      4,
      types.includes('BreadcrumbList') ? 1 : 0,
      types.includes('BreadcrumbList') ? 'Yes' : 'No',
      'Add BreadcrumbList schema to clarify site hierarchy.',
    ),
  );

  /* ---------------- AIO (Google AI Overviews) ---------------- */
  s.push(
    sig(
      'aio',
      'indexable',
      'Indexable by Google',
      15,
      r.indexable ? 1 : 0,
      r.indexable ? 'Indexable' : r.indexabilityStatus,
      'Only indexable pages can be used as AI Overview sources — remove noindex / fix canonicals.',
    ),
  );
  const snip = r.nosnippet ? 0 : r.maxSnippet != null && r.maxSnippet >= 0 && r.maxSnippet < 160 ? 0.3 : r.dataNosnippetCount ? 0.7 : 1;
  s.push(
    sig(
      'aio',
      'snippet',
      'Snippets allowed (no nosnippet)',
      12,
      snip,
      r.nosnippet
        ? 'nosnippet set'
        : r.maxSnippet != null
          ? `max-snippet:${r.maxSnippet}`
          : r.dataNosnippetCount
            ? `${r.dataNosnippetCount} data-nosnippet`
            : 'Allowed',
      'Remove nosnippet / restrictive max-snippet — they exclude the page from AI Overviews.',
    ),
  );
  s.push(
    sig(
      'aio',
      'googlebot',
      'Googlebot allowed',
      10,
      blocked.includes('Googlebot') ? 0 : 1,
      blocked.includes('Googlebot') ? 'Blocked' : 'Allowed',
      "AI Overviews are built from Googlebot's index (Google-Extended does not control them). Allow Googlebot.",
    ),
  );
  s.push(
    sig(
      'aio',
      'eeat',
      'E-E-A-T signals',
      10,
      (r.author ? 0.4 : 0) + (r.authorSchema ? 0.2 : 0) + (r.hasAboutLink ? 0.2 : 0) + (r.hasContactLink ? 0.2 : 0),
      [r.author && 'author', r.authorSchema && 'author schema', r.hasAboutLink && 'about', r.hasContactLink && 'contact']
        .filter(Boolean)
        .join(', ') || 'None',
      'Demonstrate experience & expertise: author bios, credentials, about/contact pages, editorial policy.',
    ),
  );
  s.push(
    sig(
      'aio',
      'schema',
      'Structured data',
      8,
      hasEntitySchema ? 1 : types.length ? 0.5 : 0,
      types.length ? `${types.length} types` : 'None',
      'Add relevant schema.org markup.',
    ),
  );
  s.push(
    sig(
      'aio',
      'depth',
      'Topical depth',
      8,
      (words >= 600 ? 0.6 : words >= 300 ? 0.3 : 0) + ((r.h2Count || 0) >= 3 ? 0.4 : (r.h2Count || 0) >= 1 ? 0.2 : 0),
      `${words} words, ${r.h2Count || 0} H2s`,
      'Cover the topic and its sub-questions thoroughly with distinct sections.',
    ),
  );
  s.push(
    sig(
      'aio',
      'intro',
      'Direct answer in intro',
      8,
      r.hasSummary || (fp >= 25 && fp <= 90) ? 1 : fp ? 0.4 : 0,
      `First paragraph ${fp} words`,
      'Lead with a concise, self-contained answer to the primary query.',
    ),
  );
  s.push(sig('aio', 'freshness', 'Freshness', 6, freshScore, freshVal, 'Keep content current and expose dateModified.'));
  const inl = r.inlinks;
  s.push(
    sig(
      'aio',
      'inlinks',
      'Internal link support',
      6,
      inl == null ? 0.5 : inl >= 5 ? 1 : inl >= 2 ? 0.6 : inl >= 1 ? 0.3 : 0,
      inl == null ? 'pending' : `${inl} unique inlinks`,
      'Link to this page from related pages with descriptive anchor text.',
    ),
  );
  s.push(
    sig(
      'aio',
      'speed',
      'Server response time',
      5,
      (r.responseTime || 0) <= 600 ? 1 : r.responseTime <= 1500 ? 0.5 : 0,
      `${r.responseTime || 0} ms`,
      'Improve TTFB (caching, CDN).',
    ),
  );
  s.push(sig('aio', 'mobile', 'Mobile viewport', 4, r.viewport ? 1 : 0, r.viewport ? 'Yes' : 'Missing', 'Add a responsive meta viewport.'));
  s.push(
    sig('aio', 'https', 'HTTPS', 4, r.url.startsWith('https:') ? 1 : 0, r.url.startsWith('https:') ? 'Yes' : 'No', 'Serve over HTTPS.'),
  );
  s.push(
    sig(
      'aio',
      'multimodal',
      'Images / video with context',
      4,
      ((r.imageCount || 0) - (r.imagesMissingAlt || 0) > 0 ? 0.6 : 0) + (r.videoCount ? 0.4 : 0),
      `${r.imageCount || 0} images, ${r.videoCount || 0} videos`,
      'Add descriptive images (with alt text) and video where helpful.',
    ),
  );
  s.push(
    sig(
      'aio',
      'questions',
      'Covers follow-up questions',
      4,
      qh >= 2 ? 1 : qh ? 0.5 : 0,
      `${qh} questions`,
      'Answer the related "People also ask" questions on the page.',
    ),
  );

  const score = g => {
    const list = s.filter(x => x.group === g);
    const tw = list.reduce((a, x) => a + x.weight, 0);
    return Math.round((100 * list.reduce((a, x) => a + x.weight * x.score, 0)) / tw);
  };
  const recs = s.filter(x => x.score < 0.7).sort((a, b) => b.weight * (1 - b.score) - a.weight * (1 - a.score));
  const seen = new Set();
  const recommendations = [];
  for (const x of recs) {
    if (seen.has(x.tip)) continue;
    seen.add(x.tip);
    recommendations.push({ group: x.group, label: x.label, tip: x.tip, impact: Math.round(x.weight * (1 - x.score)) });
  }
  return { geo: score('geo'), aeo: score('aeo'), aio: score('aio'), signals: s, recommendations: recommendations.slice(0, 12) };
}

function validateLlms(txt) {
  if (!txt || !txt.found) return { found: false, valid: false, notes: ['File not found'] };
  const t = txt.text || '';
  const notes = [];
  const hasH1 = /^#\s+\S/m.test(t);
  const hasSummary = /^>\s+\S/m.test(t);
  const sections = (t.match(/^##\s+\S/gm) || []).length;
  const links = (t.match(/\[[^\]]+\]\((https?:\/\/|\/)[^)]+\)/g) || []).length;
  if (!hasH1) notes.push('Missing "# Site name" H1 at the top');
  if (!hasSummary) notes.push('Missing "> summary" blockquote');
  if (!sections) notes.push('No "## Section" headings');
  if (!links) notes.push('No markdown links to key pages');
  return { found: true, valid: hasH1 && links > 0, hasH1, hasSummary, sections, links, size: txt.size, notes };
}

/** Site-level AI search readiness. `records` are crawl records after finalize. */
function analyzeSiteAI(site, records) {
  const home = site.startUrl || site.origin + '/';
  const parser = robotsParser(site.origin + '/robots.txt', site.robotsTxt || '');
  const pages = records.filter(r => r.internal && r.kind === 'html' && r.status === 200 && r.ai);
  const bots = AI_BOTS.map(b => {
    const allowedHome = parser.isAllowed(home, b.token) !== false;
    const explicit = parser.isExplicitlyDisallowed(home, b.token) === true;
    const named = new RegExp('^\\s*user-agent\\s*:\\s*' + b.token.replace(/[-]/g, '\\-') + '\\s*$', 'im').test(site.robotsTxt || '');
    let allowedPages = 0;
    for (const p of pages) if (parser.isAllowed(p.url, b.token) !== false) allowedPages++;
    return {
      token: b.token,
      owner: b.owner,
      purpose: b.purpose,
      critical: !!b.critical,
      allowedHome,
      explicit,
      named,
      pagesAllowedPct: pages.length ? Math.round((allowedPages / pages.length) * 100) : allowedHome ? 100 : 0,
      status: !allowedHome ? 'Blocked' : pages.length && allowedPages < pages.length ? 'Partially blocked' : 'Allowed',
    };
  });
  const avg = k => (pages.length ? Math.round(pages.reduce((a, p) => a + p.ai[k], 0) / pages.length) : 0);
  const allTypes = new Set();
  pages.forEach(p => (p.schemaTypes || []).forEach(t => allTypes.add(t)));
  const orgSchema = allTypes.has('Organization') || allTypes.has('LocalBusiness') || allTypes.has('Corporation');
  const websiteSchema = allTypes.has('WebSite');
  const recMap = new Map();
  for (const p of pages)
    for (const r of p.ai.recommendations) {
      const k = r.tip;
      if (!recMap.has(k)) recMap.set(k, { ...r, pages: 0, impactSum: 0 });
      const e = recMap.get(k);
      e.pages++;
      e.impactSum += r.impact;
    }
  const topRecommendations = [...recMap.values()].sort((a, b) => b.impactSum - a.impactSum).slice(0, 15);
  const bucket = k => {
    const b = [0, 0, 0, 0, 0];
    pages.forEach(p => b[Math.min(4, Math.floor(p.ai[k] / 20))]++);
    return b;
  };
  const criticalBlocked = bots.filter(b => b.critical && b.status !== 'Allowed').map(b => b.token);
  return {
    pagesAnalysed: pages.length,
    avgGeo: avg('geo'),
    avgAeo: avg('aeo'),
    avgAio: avg('aio'),
    distribution: { geo: bucket('geo'), aeo: bucket('aeo'), aio: bucket('aio') },
    bots,
    criticalBlocked,
    llmsTxt: validateLlms(site.llmsTxt),
    llmsFullTxt: validateLlms(site.llmsFullTxt),
    orgSchema,
    websiteSchema,
    schemaTypes: [...allTypes].sort(),
    faqPages: pages.filter(p => (p.schemaTypes || []).some(t => ['FAQPage', 'QAPage'].includes(t))).length,
    questionPages: pages.filter(p => (p.questionHeadings || 0) >= 2).length,
    authoredPages: pages.filter(p => p.author).length,
    datedPages: pages.filter(p => p.dateModified || p.datePublished).length,
    jsDependentPages: pages.filter(p => (p.jsDependency || 0) > 50 || (p.jsAppShell && (p.contentWordCount || 0) < 100)).length,
    snippetRestricted: pages.filter(p => p.nosnippet || (p.maxSnippet != null && p.maxSnippet >= 0 && p.maxSnippet < 160)).length,
    topRecommendations,
    best: [...pages]
      .sort((a, b) => b.ai.geo + b.ai.aeo + b.ai.aio - (a.ai.geo + a.ai.aeo + a.ai.aio))
      .slice(0, 10)
      .map(p => ({ id: p.id, url: p.url, geo: p.ai.geo, aeo: p.ai.aeo, aio: p.ai.aio })),
    worst: [...pages]
      .sort((a, b) => a.ai.geo + a.ai.aeo + a.ai.aio - (b.ai.geo + b.ai.aeo + b.ai.aio))
      .slice(0, 10)
      .map(p => ({ id: p.id, url: p.url, geo: p.ai.geo, aeo: p.ai.aeo, aio: p.ai.aio })),
  };
}

/** Generate a starter llms.txt from crawl data. */
function generateLlmsTxt(site, records) {
  const pages = records.filter(r => r.internal && r.kind === 'html' && r.indexable && r.status === 200);
  const home = pages.find(p => p.url === site.startUrl) || pages[0] || {};
  const name = (home.og && home.og.site_name) || (home.title || site.host || '').split(/[|\-–—]/)[0].trim() || site.host;
  const groups = new Map();
  for (const p of pages) {
    let seg = 'Main';
    try {
      const parts = new URL(p.url).pathname.split('/').filter(Boolean);
      if (parts.length > 1) seg = parts[0];
      else if (parts.length === 1) seg = 'Pages';
    } catch {}
    if (!groups.has(seg)) groups.set(seg, []);
    groups.get(seg).push(p);
  }
  const title = s => s.replace(/[-_]/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  let out = `# ${name}\n\n> ${home.metaDescription || 'Describe what this site offers in one or two sentences.'}\n\n`;
  const sorted = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
  for (const [seg, list] of sorted) {
    out += `## ${title(seg)}\n\n`;
    list
      .sort((a, b) => (b.inlinks || 0) - (a.inlinks || 0))
      .slice(0, 25)
      .forEach(p => {
        out += `- [${(p.title || p.url).replace(/[[\]]/g, '')}](${p.url})${p.metaDescription ? ': ' + p.metaDescription : ''}\n`;
      });
    out += '\n';
  }
  return out;
}

module.exports = { analyzePageAI, analyzeSiteAI, generateLlmsTxt, validateLlms };
