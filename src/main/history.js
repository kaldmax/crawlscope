'use strict';
/**
 * Crawl history in the user's PostgreSQL database: every finished crawl is saved with its
 * scores, issues and pages, so CrawlScope can show what got fixed, what is new and what is
 * still open, and how the scores move over time.
 * The database is fixed by the build (server-config.js), never chosen by the user.
 */
const zlib = require('zlib');
const { promisify } = require('util');
const { ident, migrate } = require('./history-schema');
const { serverConfig } = require('./server-config');

let pg = null;
let poolReady = null; // the pool once its schema is up to date
let settings = null; // { connectionString, host, port, database, user, ssl, schema, autoSave }
// the open project: crawls are saved to it, and the Progress tab only shows its crawls
let projectId = null;
const setProject = id => (projectId = id || null);

/** The fixed server (see server-config.js): users cannot choose or change the database. */
function loadSettings() {
  if (settings) return settings;
  const c = serverConfig();
  if (!c.dbUrl) return null;
  try {
    const u = new URL(c.dbUrl);
    settings = {
      connectionString: c.dbUrl,
      host: u.hostname,
      port: Number(u.port) || 5432,
      database: u.pathname.slice(1),
      user: decodeURIComponent(u.username),
      ssl: c.dbSsl,
      schema: c.dbSchema || 'crawlscope',
      autoSave: true,
      dev: !!c.dev,
    };
  } catch {
    settings = null;
  }
  return settings;
}

function makePool(s) {
  if (!pg) pg = require('pg');
  const ssl = s.ssl === 'require' ? { rejectUnauthorized: false } : s.ssl === 'verify' ? { rejectUnauthorized: true } : false;
  const cfg = s.connectionString
    ? { connectionString: s.connectionString, ssl: ssl || undefined }
    : {
        host: s.host || 'localhost',
        port: Number(s.port) || 5432,
        database: s.database,
        user: s.user,
        password: s.password || undefined,
        ssl,
      };
  return new pg.Pool({ ...cfg, max: 4, connectionTimeoutMillis: 8000, idleTimeoutMillis: 30000, application_name: 'CrawlScope' });
}
async function getPool() {
  const s = loadSettings();
  if (!s)
    throw new Error(
      'This copy of CrawlScope has no server configured. Ask whoever gave it to you for a build made with npm run configure.',
    );
  if (!poolReady) {
    const p = makePool(s);
    p.on('error', () => {});
    // create or upgrade the tables before the pool is used (see history-schema.js)
    poolReady = migrate(p, s.schema || 'crawlscope').then(
      () => p,
      e => {
        poolReady = null;
        p.end().catch(() => {});
        throw e;
      },
    );
  }
  return { pool: await poolReady, S: ident(s.schema || 'crawlscope') };
}

function status() {
  const s = loadSettings();
  return s
    ? {
        connected: true,
        fixed: true,
        dev: s.dev,
        host: `${s.host}:${s.port}`,
        database: s.database,
        schema: s.schema,
        autoSave: s.autoSave !== false,
      }
    : { connected: false, fixed: true };
}
/** Only for this run of the app (crawls of a project are always saved). */
function setAutoSave(v) {
  const s = loadSettings();
  if (s) s.autoSave = !!v;
  return status();
}

const siteOf = c => (c.site.host || '').replace(/^www\./, '').toLowerCase();
const avg = a => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : null);

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);
// Crawls bigger than this (compressed) keep their summary and page metrics but not their full data.
const MAX_DATA_BYTES = 500 * 1024 * 1024;
const packCrawl = async c => {
  const buf = await gzip(JSON.stringify(c.serialize()));
  return buf.length <= MAX_DATA_BYTES ? buf : null;
};

/** Saves a finished crawl, with its full data so it can be opened again. Returns the new crawl id. */
async function saveCrawl(c, result, label, forProject = projectId) {
  const { pool: p, S } = await getPool();
  const packed = await packCrawl(c);
  const R = c.records;
  const pages = R.filter(r => r.internal && r.kind === 'html' && r.state === 'done');
  const ok = pages.filter(r => r.status === 200);
  const sm = c.site.searchSummary || {};
  const issues = result.issues || [];
  const client = await p.connect();
  try {
    await client.query('BEGIN');
    const ins = await client.query(
      `INSERT INTO ${S}.crawls (site, start_url, started_at, finished_at, urls, html_pages, indexable, health, geo, aeo, aio, trust,
      issue_types, issue_urls, high_issues, gsc_clicks, gsc_impressions, ga_sessions, ai_review_avg, label, config, summary, project_id)
      VALUES ($1,$2,to_timestamp($3/1000.0),now(),$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) RETURNING id`,
      [
        siteOf(c),
        c.site.startUrl || '',
        c.site.startedAt || Date.now(),
        R.filter(r => r.state === 'done').length,
        pages.length,
        ok.filter(r => r.indexable).length,
        result.health,
        result.siteAI ? result.siteAI.avgGeo : null,
        result.siteAI ? result.siteAI.avgAeo : null,
        result.siteAI ? result.siteAI.avgAio : null,
        avg(ok.filter(r => r.trust).map(r => r.trust.score)),
        issues.length,
        issues.reduce((a, i) => a + i.count, 0),
        issues.filter(i => i.priority === 'high').length,
        sm.gscTotals ? sm.gscTotals.clicks : null,
        sm.gscTotals ? sm.gscTotals.impressions : null,
        sm.gaTotals ? sm.gaTotals.sessions : null,
        avg(ok.filter(r => r.aiReview && r.aiReview.score != null).map(r => r.aiReview.score)),
        label || null,
        JSON.stringify({
          maxUrls: c.config.maxUrls,
          renderJs: c.config.renderJs,
          userAgent: c.config.userAgentPreset,
          mode: c.config.mode,
        }),
        JSON.stringify({ summary: result.summary, gsc: sm.gscTotals || null, ga: sm.gaTotals || null }),
        forProject,
      ],
    );
    const id = ins.rows[0].id;
    if (issues.length) {
      await client.query(
        `INSERT INTO ${S}.crawl_issues (crawl_id, issue_id, name, category, type, priority, url_count, site_wide)
        SELECT $1, * FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::int[], $8::boolean[])`,
        [
          id,
          issues.map(i => i.id),
          issues.map(i => i.name),
          issues.map(i => i.cat),
          issues.map(i => i.type),
          issues.map(i => i.priority),
          issues.map(i => i.count),
          issues.map(i => !!i.siteWide),
        ],
      );
    }
    for (let i = 0; i < pages.length; i += 2000) {
      const b = pages.slice(i, i + 2000);
      const n = v => (v == null || isNaN(v) ? null : Math.round(v));
      await client.query(
        `INSERT INTO ${S}.crawl_pages (crawl_id, url, status, indexable, title, words, depth, inlinks, geo, aeo, aio, trust, gsc_clicks, gsc_impressions, gsc_position, ga_sessions, ai_score, issues)
        SELECT $1, u, s, ix, t, w, d, il, g, ae, ai, tr, gc, gi, gp, gs, sc, string_to_array(iss, ',') FROM unnest($2::text[], $3::int[], $4::boolean[], $5::text[], $6::int[], $7::int[], $8::int[], $9::int[], $10::int[], $11::int[], $12::int[], $13::int[], $14::int[], $15::real[], $16::int[], $17::int[], $18::text[])
        AS x(u, s, ix, t, w, d, il, g, ae, ai, tr, gc, gi, gp, gs, sc, iss) ON CONFLICT DO NOTHING`,
        [
          id,
          b.map(r => r.url),
          b.map(r => r.status),
          b.map(r => !!r.indexable),
          b.map(r => (r.title || '').slice(0, 500)),
          b.map(r => n(r.wordCount)),
          b.map(r => n(r.depth)),
          b.map(r => n(r.inlinks)),
          b.map(r => (r.ai ? n(r.ai.geo) : null)),
          b.map(r => (r.ai ? n(r.ai.aeo) : null)),
          b.map(r => (r.ai ? n(r.ai.aio) : null)),
          b.map(r => (r.trust ? n(r.trust.score) : null)),
          b.map(r => n(r.gscClicks)),
          b.map(r => n(r.gscImpr)),
          b.map(r => r.gscPos ?? null),
          b.map(r => n(r.gaSessions)),
          b.map(r => (r.aiReview ? n(r.aiReview.score) : null)),
          b.map(r => (r.issues || []).join(',')),
        ],
      );
    }
    if (packed) await client.query(`INSERT INTO ${S}.crawl_data (crawl_id, data, bytes) VALUES ($1, $2, $3)`, [id, packed, packed.length]);
    await client.query('COMMIT');
    return { id, site: siteOf(c) };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** Replaces a saved crawl's full data, e.g. after AI reviews were added to it. */
async function updateCrawlData(id, c) {
  const { pool: p, S } = await getPool();
  const packed = await packCrawl(c);
  if (!packed) return false;
  const r = await p.query(
    `INSERT INTO ${S}.crawl_data (crawl_id, data, bytes) SELECT id, $2, $3 FROM ${S}.crawls WHERE id = $1 AND project_id IS NOT DISTINCT FROM $4
     ON CONFLICT (crawl_id) DO UPDATE SET data = EXCLUDED.data, bytes = EXCLUDED.bytes, updated_at = now()`,
    [id, packed, packed.length, projectId],
  );
  return r.rowCount > 0;
}

/** The full data of a saved crawl of the open project, as serialize() gave it. */
async function loadCrawlData(id) {
  const { pool: p, S } = await getPool();
  const r = await p.query(
    `SELECT d.data FROM ${S}.crawl_data d JOIN ${S}.crawls c ON c.id = d.crawl_id WHERE d.crawl_id = $1 AND c.project_id IS NOT DISTINCT FROM $2`,
    [id, projectId],
  );
  if (!r.rows.length) throw new Error('This crawl was saved before CrawlScope kept the full data of each crawl, so it cannot be opened.');
  return JSON.parse((await gunzip(r.rows[0].data)).toString('utf8'));
}

/**
 * Run by run: for each crawl of a site, what changed since the crawl before it.
 * fixed / added = issue types that went away / appeared; urlsFixed / urlsAdded = affected URLs that went down / up.
 */
async function steps(site) {
  const { pool: p, S } = await getPool();
  const rows = (
    await p.query(
      `SELECT c.id, i.issue_id, i.url_count, i.priority FROM ${S}.crawls c LEFT JOIN ${S}.crawl_issues i ON i.crawl_id = c.id
       WHERE c.site = $1 AND c.project_id IS NOT DISTINCT FROM $2 ORDER BY c.finished_at, c.id`,
      [site, projectId],
    )
  ).rows;
  const seq = [];
  for (const r of rows) {
    if (!seq.length || seq[seq.length - 1].id !== r.id) seq.push({ id: r.id, issues: new Map() });
    if (r.issue_id) seq[seq.length - 1].issues.set(r.issue_id, { n: r.url_count, priority: r.priority });
  }
  const out = {};
  for (let i = 1; i < seq.length; i++) {
    const A = seq[i - 1].issues;
    const B = seq[i].issues;
    const s = { prev: seq[i - 1].id, fixed: 0, fixedHigh: 0, added: 0, addedHigh: 0, urlsFixed: 0, urlsAdded: 0 };
    for (const [k, a] of A) {
      const b = B.get(k);
      if (!b) {
        s.fixed++;
        if (a.priority === 'high') s.fixedHigh++;
      }
      const d = (b ? b.n : 0) - a.n;
      if (d < 0) s.urlsFixed -= d;
    }
    for (const [k, b] of B) {
      const a = A.get(k);
      if (!a) {
        s.added++;
        if (b.priority === 'high') s.addedHigh++;
      }
      const d = b.n - (a ? a.n : 0);
      if (d > 0) s.urlsAdded += d;
    }
    out[seq[i].id] = s;
  }
  return out;
}

async function sites() {
  const { pool: p, S } = await getPool();
  return (
    await p.query(
      `SELECT site, count(*)::int crawls, max(finished_at) last FROM ${S}.crawls WHERE project_id IS NOT DISTINCT FROM $1 GROUP BY site ORDER BY max(finished_at) DESC`,
      [projectId],
    )
  ).rows;
}
async function crawls(site) {
  const { pool: p, S } = await getPool();
  return (
    await p.query(
      `SELECT id, site, start_url, finished_at, urls, html_pages, indexable, health, geo, aeo, aio, trust, issue_types, issue_urls, high_issues, gsc_clicks, gsc_impressions, ga_sessions, ai_review_avg, label,
      EXISTS (SELECT 1 FROM ${S}.crawl_data d WHERE d.crawl_id = crawls.id) AS has_data
    FROM ${S}.crawls WHERE site = $1 AND project_id IS NOT DISTINCT FROM $2 ORDER BY finished_at ASC`,
      [site, projectId],
    )
  ).rows;
}
async function removeCrawl(id) {
  const { pool: p, S } = await getPool();
  await p.query(`DELETE FROM ${S}.crawls WHERE id = $1 AND project_id IS NOT DISTINCT FROM $2`, [id, projectId]);
  return true;
}

/** What changed between two crawls (a = older, b = newer), plus how long each open issue has been open. */
async function compare(site, aId, bId) {
  const { pool: p, S } = await getPool();
  // both crawls must belong to the open project
  const own = await p.query(`SELECT count(*)::int n FROM ${S}.crawls WHERE id = ANY($1) AND project_id IS NOT DISTINCT FROM $2`, [
    [aId, bId],
    projectId,
  ]);
  if (own.rows[0].n !== (Number(aId) === Number(bId) ? 1 : 2)) throw new Error('Those crawls are not in this project.');
  const [ia, ib, pa, pb, all] = await Promise.all([
    p.query(`SELECT * FROM ${S}.crawl_issues WHERE crawl_id = $1`, [aId]),
    p.query(`SELECT * FROM ${S}.crawl_issues WHERE crawl_id = $1`, [bId]),
    p.query(`SELECT url, status, indexable, title, issues, geo, aeo, aio, trust, gsc_clicks FROM ${S}.crawl_pages WHERE crawl_id = $1`, [
      aId,
    ]),
    p.query(`SELECT url, status, indexable, title, issues, geo, aeo, aio, trust, gsc_clicks FROM ${S}.crawl_pages WHERE crawl_id = $1`, [
      bId,
    ]),
    p.query(
      `SELECT c.id, c.finished_at, i.issue_id FROM ${S}.crawls c LEFT JOIN ${S}.crawl_issues i ON i.crawl_id = c.id WHERE c.site = $1 AND c.id <= $2 AND c.project_id IS NOT DISTINCT FROM $3 ORDER BY c.finished_at`,
      [site, bId, projectId],
    ),
  ]);
  const A = new Map(ia.rows.map(r => [r.issue_id, r]));
  const B = new Map(ib.rows.map(r => [r.issue_id, r]));
  // first crawl of the current unbroken streak for each open issue
  const byCrawl = new Map();
  for (const r of all.rows) {
    if (!byCrawl.has(r.id)) byCrawl.set(r.id, { at: r.finished_at, set: new Set() });
    if (r.issue_id) byCrawl.get(r.id).set.add(r.issue_id);
  }
  const seq = [...byCrawl.values()];
  const openSince = id => {
    let since = null;
    for (let i = seq.length - 1; i >= 0; i--) {
      if (seq[i].set.has(id)) since = seq[i].at;
      else break;
    }
    return since;
  };
  const issues = [];
  for (const [id, b] of B) {
    const a = A.get(id);
    issues.push({
      id,
      name: b.name,
      category: b.category,
      priority: b.priority,
      type: b.type,
      before: a ? a.url_count : 0,
      after: b.url_count,
      change: !a ? 'new' : b.url_count < a.url_count ? 'improved' : b.url_count > a.url_count ? 'worse' : 'same',
      openSince: openSince(id),
      siteWide: b.site_wide,
    });
  }
  for (const [id, a] of A)
    if (!B.has(id))
      issues.push({
        id,
        name: a.name,
        category: a.category,
        priority: a.priority,
        type: a.type,
        before: a.url_count,
        after: 0,
        change: 'fixed',
      });
  // pages
  const PA = new Map(pa.rows.map(r => [r.url, r]));
  const PB = new Map(pb.rows.map(r => [r.url, r]));
  const pages = { fixed: [], broke: [], added: [], removed: [], statusChanged: [] };
  for (const [u, b] of PB) {
    const a = PA.get(u);
    if (!a) {
      pages.added.push({ url: u, status: b.status, title: b.title });
      continue;
    }
    const sa = new Set(a.issues || []),
      sb = new Set(b.issues || []);
    const gone = [...sa].filter(x => !sb.has(x)),
      came = [...sb].filter(x => !sa.has(x));
    if (gone.length) pages.fixed.push({ url: u, title: b.title, issues: gone });
    if (came.length) pages.broke.push({ url: u, title: b.title, issues: came });
    if (a.status !== b.status) pages.statusChanged.push({ url: u, before: a.status, after: b.status });
  }
  for (const [u, a] of PA) if (!PB.has(u)) pages.removed.push({ url: u, status: a.status, title: a.title });
  for (const k of Object.keys(pages)) pages[k] = { count: pages[k].length, items: pages[k].slice(0, 300) };
  return { issues, pages };
}

module.exports = {
  status,
  setAutoSave,
  saveCrawl,
  updateCrawlData,
  loadCrawlData,
  steps,
  sites,
  crawls,
  compare,
  removeCrawl,
  getPool,
  setProject,
};
