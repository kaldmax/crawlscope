'use strict';
/**
 * AI visibility: ask AI assistants the questions your customers ask, with web search on, and
 * measure whether they mention your brand, cite your website, how early you appear next to
 * competitors, and which sites they cite instead. Plain Node, no Electron.
 */

const SYSTEM =
  'Answer the question the way you would for any member of the public. Search the web when it helps, recommend specific brands, products, companies or websites where that is useful, and cite your sources.';

const MAX_QUESTIONS = 50;

const list = v => (Array.isArray(v) ? v : String(v || '').split(/[,\n]/)).map(s => String(s).trim()).filter(Boolean);

/** The run settings from the user, cleaned. Throws on what cannot run. */
function cleanSetup(s) {
  const brands = list(s.brands).slice(0, 10);
  const domain = String(s.domain || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/\/.*$/, '')
    .toLowerCase();
  const competitors = list(s.competitors)
    .slice(0, 20)
    .map(c => {
      // "Name (domain.com)" or "Name"
      const m = c.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
      return m
        ? {
            name: m[1].trim(),
            domain: m[2]
              .trim()
              .replace(/^www\./, '')
              .toLowerCase(),
          }
        : { name: c, domain: '' };
    });
  const qs = Array.isArray(s.questions) ? s.questions : String(s.questions || '').split('\n');
  const questions = [...new Set(qs.map(q => String(q).trim()).filter(Boolean))].slice(0, MAX_QUESTIONS);
  const providers = list(s.providers);
  if (!brands.length) throw new Error('Enter your brand name.');
  if (!questions.length) throw new Error('Add at least one question, one per line.');
  if (!providers.length) throw new Error('Choose at least one AI to ask.');
  return { brands, domain, competitors, questions, providers };
}

const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Where a name first appears as a whole word (or -1). Case-insensitive; works for non-Latin names. */
function firstIndex(text, name) {
  const re = new RegExp(`(^|[^\\p{L}\\p{N}])${escRe(name)}(?=$|[^\\p{L}\\p{N}])`, 'iu');
  const m = re.exec(text);
  return m ? m.index + m[1].length : -1;
}

const hostOf = u => {
  try {
    return new URL(u).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
};
const onDomain = (host, domain) => !!domain && (host === domain || host.endsWith('.' + domain));

/** The sites an answer relies on: its cited sources plus links written in the text. */
function sourceHosts(text, sources = []) {
  const hosts = [];
  for (const s of sources) {
    let h = hostOf(s.url);
    // Gemini's grounding links are redirects on vertexaisearch; the title is the site
    if (/vertexaisearch|googleusercontent/.test(h) && s.title) h = s.title.replace(/^www\./, '').toLowerCase();
    if (h) hosts.push(h);
  }
  for (const m of String(text).matchAll(/https?:\/\/[^\s)\]>"'”]+/g)) {
    const h = hostOf(m[0]);
    if (h) hosts.push(h);
  }
  return [...new Set(hosts)];
}

/** How one answer treats the brand. */
function analyzeAnswer(text, sources, setup) {
  const t = String(text || '');
  const brandAt = Math.min(...setup.brands.map(b => firstIndex(t, b)).map(i => (i < 0 ? Infinity : i)));
  const mentioned = brandAt !== Infinity;
  const hosts = sourceHosts(t, sources);
  const cited = hosts.some(h => onDomain(h, setup.domain)) || (!!setup.domain && firstIndex(t, setup.domain) >= 0);
  const comp = setup.competitors
    .map(c => {
      const at = firstIndex(t, c.name);
      const site = !!c.domain && hosts.some(h => onDomain(h, c.domain));
      return at >= 0 || site ? { name: c.name, at: at >= 0 ? at : Infinity, cited: site } : null;
    })
    .filter(Boolean);
  // position: 1 when the brand is the first of the tracked names the answer mentions
  const position = mentioned ? 1 + comp.filter(c => c.at < brandAt).length : null;
  let excerpt = '';
  if (mentioned) {
    const a = Math.max(0, t.lastIndexOf('\n', brandAt) + 1, brandAt - 160);
    const nl = t.indexOf('\n', brandAt);
    const b = Math.min(t.length, nl < 0 ? t.length : nl, brandAt + 220);
    excerpt = (a > 0 ? '…' : '') + t.slice(a, b).trim() + (b < t.length ? '…' : '');
  }
  return {
    mentioned,
    cited,
    position,
    competitors: comp.map(c => ({ name: c.name, cited: c.cited })),
    sources: hosts.slice(0, 30),
    excerpt: excerpt.slice(0, 500),
  };
}

const pct = (n, d) => (d ? Math.round((n / d) * 100) : 0);

/** Totals for a run: overall, per AI, per question, competitors and the most cited sites. */
function summarize(answers, setup) {
  const ok = answers.filter(a => !a.error);
  const block = xs => {
    const pos = xs.filter(a => a.position).map(a => a.position);
    return {
      answers: xs.length,
      mentions: xs.filter(a => a.mentioned).length,
      mentionRate: pct(xs.filter(a => a.mentioned).length, xs.length),
      citeRate: pct(xs.filter(a => a.cited).length, xs.length),
      avgPosition: pos.length ? Math.round((pos.reduce((s, p) => s + p, 0) / pos.length) * 10) / 10 : null,
    };
  };
  const by = key => {
    const out = {};
    for (const a of ok) (out[a[key]] = out[a[key]] || []).push(a);
    return Object.fromEntries(Object.entries(out).map(([k, xs]) => [k, block(xs)]));
  };
  // share of voice: of all the answers' mentions of tracked brands, how many are yours
  const own = ok.filter(a => a.mentioned).length;
  const compCounts = {};
  for (const a of ok) for (const c of a.competitors || []) compCounts[c.name] = (compCounts[c.name] || 0) + 1;
  const totalMentions = own + Object.values(compCounts).reduce((s, n) => s + n, 0);
  const siteCounts = {};
  for (const a of ok) for (const h of a.sources || []) siteCounts[h] = (siteCounts[h] || 0) + 1;
  return {
    ...block(ok),
    failed: answers.length - ok.length,
    shareOfVoice: totalMentions ? pct(own, totalMentions) : null,
    byProvider: by('provider'),
    byQuestion: by('question'),
    competitors: setup.competitors
      .map(c => ({ name: c.name, mentions: compCounts[c.name] || 0, mentionRate: pct(compCounts[c.name] || 0, ok.length) }))
      .sort((a, b) => b.mentions - a.mentions),
    topSources: Object.entries(siteCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 15)
      .map(([host, n]) => ({ host, answers: n, yours: onDomain(host, setup.domain) })),
  };
}

/** Plain-language next steps from a run's summary. */
function recommendations(sum, setup) {
  const out = [];
  if (!sum.answers) return out;
  const weakQ = Object.entries(sum.byQuestion)
    .filter(([, b]) => b.mentionRate === 0)
    .map(([q]) => q);
  if (sum.mentionRate < 30)
    out.push(
      `AI assistants rarely mention ${setup.brands[0]} (${sum.mentionRate}% of answers). Publish clear pages that answer these questions directly, name your brand in them, and earn mentions on the sites the AIs cite below.`,
    );
  if (weakQ.length)
    out.push(
      `No AI mentioned you for ${weakQ.length} question${weakQ.length === 1 ? '' : 's'}, such as “${weakQ[0]}”. Each needs a page on your site that answers it in its first paragraph.`,
    );
  if (sum.mentionRate > 0 && sum.citeRate < sum.mentionRate / 2)
    out.push(
      'You are mentioned more often than your website is cited. Make the pages that answer these questions crawlable by AI bots (check the AI Readiness tab), add concise answers, facts with sources and structured data, so the AIs link to you.',
    );
  const ahead = (sum.competitors || []).filter(c => c.mentions > sum.mentions);
  if (ahead.length)
    out.push(
      `${ahead
        .slice(0, 3)
        .map(c => c.name)
        .join(
          ', ',
        )} ${ahead.length === 1 ? 'is' : 'are'} mentioned more often than you. Compare their pages for these questions with yours.`,
    );
  const third = (sum.topSources || []).filter(s => !s.yours).slice(0, 5);
  if (third.length)
    out.push(
      `The most cited sites are ${third.map(s => s.host).join(', ')}. Being listed, reviewed or quoted there is the fastest way into AI answers.`,
    );
  if (sum.avgPosition && sum.avgPosition > 2)
    out.push(`When you are mentioned, competitors usually come first (average position ${sum.avgPosition}).`);
  if (!out.length) out.push('Strong visibility. Keep these questions tracked so you notice if it drops.');
  return out;
}

/* ---- Saved runs (PostgreSQL; db = { query, S }) ---- */
async function saveRun(db, { projectId, userId, setup, answers, summary }) {
  const r = await db.query(
    `INSERT INTO ${db.S}.ai_visibility_runs (project_id, brand, domain, competitors, providers, summary, run_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, run_at`,
    [
      projectId || null,
      setup.brands.join(', '),
      setup.domain,
      JSON.stringify(setup.competitors),
      JSON.stringify(setup.providers),
      JSON.stringify(summary),
      userId || null,
    ],
  );
  const id = r.rows[0].id;
  for (const a of answers)
    await db.query(
      `INSERT INTO ${db.S}.ai_visibility_answers (run_id, provider, model, question, mentioned, cited, position, competitors, sources, excerpt, answer, error)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        id,
        a.provider,
        a.model || null,
        a.question,
        !!a.mentioned,
        !!a.cited,
        a.position || null,
        JSON.stringify(a.competitors || []),
        JSON.stringify(a.sources || []),
        a.excerpt || null,
        (a.answer || '').slice(0, 20000) || null,
        a.error || null,
      ],
    );
  return { id, run_at: r.rows[0].run_at };
}

async function listRuns(db, projectId, limit = 30) {
  const r = await db.query(
    `SELECT id, run_at, brand, domain, providers, summary FROM ${db.S}.ai_visibility_runs
     WHERE project_id IS NOT DISTINCT FROM $1 ORDER BY run_at DESC LIMIT $2`,
    [projectId || null, limit],
  );
  return r.rows;
}

async function getRun(db, projectId, runId) {
  const r = await db.query(`SELECT * FROM ${db.S}.ai_visibility_runs WHERE id = $1 AND project_id IS NOT DISTINCT FROM $2`, [
    Number(runId),
    projectId || null,
  ]);
  if (!r.rows[0]) throw new Error('That visibility check is not in this project.');
  const a = await db.query(`SELECT * FROM ${db.S}.ai_visibility_answers WHERE run_id = $1 ORDER BY id`, [Number(runId)]);
  return { ...r.rows[0], answers: a.rows };
}

async function deleteRun(db, projectId, runId) {
  await db.query(`DELETE FROM ${db.S}.ai_visibility_runs WHERE id = $1 AND project_id IS NOT DISTINCT FROM $2`, [
    Number(runId),
    projectId || null,
  ]);
}

module.exports = {
  saveRun,
  listRuns,
  getRun,
  deleteRun,
  SYSTEM,
  MAX_QUESTIONS,
  cleanSetup,
  analyzeAnswer,
  summarize,
  recommendations,
  sourceHosts,
  firstIndex,
};
