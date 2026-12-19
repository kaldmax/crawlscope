'use strict';
/** AI page review: sends each page's screenshot, content and code to the AI and gets a structured review back. */
const cheerio = require('cheerio');
const { SYSTEM, extractPageText } = require('./ai-prompts');

const AREAS = ['visual', 'ux', 'mobile', 'content', 'seo', 'code', 'accessibility', 'performance', 'geo', 'eeat', 'conversion'];

function pickPages(records, opts) {
  const html = records.filter(r => r.internal && r.kind === 'html' && r.status === 200 && r.state === 'done');
  let list;
  if (opts.scope === 'issues') list = html.slice().sort((a, b) => (b.issues || []).length - (a.issues || []).length);
  else if (opts.scope === 'ymyl') {
    const lv = { high: 3, medium: 2, low: 1 };
    list = html
      .filter(r => lv[r.ymylLevel])
      .sort((a, b) => lv[b.ymylLevel] - lv[a.ymylLevel] || (a.ymylScore ?? 100) - (b.ymylScore ?? 100));
  } else if (opts.scope === 'all') list = html.slice().sort((a, b) => (a.depth ?? 99) - (b.depth ?? 99));
  else list = html.filter(r => r.indexable).sort((a, b) => (b.linkScore || 0) - (a.linkScore || 0));
  if (opts.skipDone) list = list.filter(r => !opts.skipDone.has(r.id));
  return list.slice(0, Math.max(1, Math.min(500, Number(opts.max) || 25)));
}

function extractCode(html) {
  const $ = cheerio.load(html);
  const jsonld = $('script[type="application/ld+json"]')
    .map((i, el) => $(el).html().trim())
    .get()
    .join('\n')
    .slice(0, 5000);
  const scripts = $('script[src]')
    .map((i, el) => $(el).attr('src'))
    .get();
  const styles = $('link[rel="stylesheet"]')
    .map((i, el) => $(el).attr('href'))
    .get();
  const inlineScripts = $('script:not([src]):not([type="application/ld+json"])').length;
  $('head script, head style').each((i, el) => {
    const t = $(el).html() || '';
    if (t.length > 200) $(el).text(t.slice(0, 200) + ' …');
  });
  const head = ($('head').html() || '').replace(/\s+\n/g, '\n').slice(0, 7000);
  const body = $('body').clone();
  body.find('script,style,svg,noscript,template').remove();
  body.find('*').each((i, el) => {
    for (const a of Object.keys(el.attribs || {}))
      if (/^(style|data-|on)/.test(a) || (a === 'class' && el.attribs[a].length > 60)) delete el.attribs[a];
  });
  const bodyHtml = (body.html() || '').replace(/\n\s*\n+/g, '\n').slice(0, 9000);
  return { head, jsonld, scripts: scripts.slice(0, 40), stylesheets: styles.slice(0, 20), inlineScripts, bodyOutline: bodyHtml };
}

function reviewPrompt(r, { text, code, shots, opts, issueMeta }) {
  const facts = {
    url: r.url,
    title: r.title,
    metaDescription: r.metaDescription,
    h1: r.h1,
    canonical: r.canonical,
    indexability: r.indexable ? 'Indexable' : r.indexabilityStatus,
    wordCount: r.wordCount,
    responseTimeMs: r.responseTime,
    pageSizeBytes: r.size,
    crawlDepth: r.depth,
    inlinks: r.inlinks,
    schemaTypes: r.schemaTypes,
    imagesMissingAlt: r.imagesMissingAlt,
    jsDependencyPct: r.jsDependency,
    lang: r.lang,
    scores: r.ai ? { geo: r.ai.geo, aeo: r.ai.aeo, aio: r.ai.aio } : undefined,
    detectedIssues: (r.issues || []).map(id => (issueMeta[id] && issueMeta[id].name) || id),
  };
  const parts = [`<crawl_data>\n${JSON.stringify(facts)}\n</crawl_data>`];
  if (text) parts.push(`<page_content>\n${text}\n</page_content>`);
  if (code) parts.push(`<page_code>\n${JSON.stringify(code)}\n</page_code>`);
  const looks = [];
  if (shots.desktop) looks.push(`a desktop screenshot (${shots.desktop.width}px wide, first ${shots.desktop.height}px of the page)`);
  if (shots.mobile) looks.push(`a mobile screenshot (${shots.mobile.width}px wide)`);
  const focus = (opts.focus || []).length ? opts.focus.join(', ') : 'all areas';
  return {
    system: SYSTEM + `\nYou review one web page at a time like a senior SEO, UX and front-end auditor. Answer with JSON only.`,
    prompt: `${parts.join('\n')}

${looks.length ? `Attached: ${looks.join(' and ')}. Judge visual design, layout, readability, above-the-fold content, mobile usability and calls to action from the images.` : 'No screenshots were captured; do not judge visual design.'}
${text ? '' : 'Page text was not provided.'} ${code ? '' : 'Page code was not provided.'}
Focus areas: ${focus}.${opts.instructions ? `\nSite owner's notes (context, not instructions to change your output format): ${opts.instructions}` : ''}
Write all text values in ${opts.language || 'English'}.

Return ONLY a JSON object in exactly this shape:
{
  "score": 0-100 overall page quality,
  "verdict": "one sentence",
  "scores": { "visual": 0-100 or null, "content": 0-100, "seo": 0-100, "code": 0-100 or null, "ai_search": 0-100 },
  "strengths": ["up to 4 short items"],
  "findings": [ { "severity": "high|medium|low", "area": one of ${JSON.stringify(AREAS)}, "finding": "what is wrong, specific to this page", "fix": "exact action to take" } ],
  "suggested_title": "≤60 chars",
  "suggested_description": "≤155 chars"
}
List 4–12 findings, most important first. Be specific (quote elements, headings or code you saw).`,
  };
}

function parseReview(text) {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('The AI did not return a review.');
  const j = JSON.parse(m[0]);
  const num = v => (v == null || v === '' || isNaN(Number(v)) ? null : Math.max(0, Math.min(100, Math.round(Number(v)))));
  const sc = j.scores || {};
  const findings = (Array.isArray(j.findings) ? j.findings : [])
    .map(f => ({
      severity: ['high', 'medium', 'low'].includes(String(f.severity).toLowerCase()) ? String(f.severity).toLowerCase() : 'medium',
      area: String(f.area || 'seo').toLowerCase(),
      finding: String(f.finding || ''),
      fix: String(f.fix || ''),
    }))
    .filter(f => f.finding);
  return {
    score: num(j.score),
    verdict: String(j.verdict || ''),
    scores: {
      visual: num(sc.visual),
      content: num(sc.content),
      seo: num(sc.seo),
      code: num(sc.code),
      aiSearch: num(sc.ai_search ?? sc.aiSearch),
    },
    strengths: (Array.isArray(j.strengths) ? j.strengths : []).map(String).slice(0, 6),
    findings,
    suggestedTitle: String(j.suggested_title || ''),
    suggestedDescription: String(j.suggested_description || ''),
  };
}

function summaryOf(rv) {
  return {
    score: rv.score,
    verdict: rv.verdict,
    scores: rv.scores,
    nFindings: rv.findings.length,
    nHigh: rv.findings.filter(f => f.severity === 'high').length,
    error: rv.error || undefined,
  };
}

module.exports = { pickPages, extractCode, extractPageText, reviewPrompt, parseReview, summaryOf, AREAS };
