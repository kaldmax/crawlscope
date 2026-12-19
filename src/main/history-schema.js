'use strict';
/**
 * The crawl-history database schema and its migrations.
 *
 * The schema carries a version number (table `schema_version`). To change it, append a
 * migration with the next number; never edit one that has shipped. On connect, CrawlScope
 * applies whatever the database is missing, in one transaction. A database last used by a
 * newer CrawlScope is refused rather than written to with an older idea of its columns.
 *
 * No Electron dependency, so it can be tested against any PostgreSQL.
 */

/** Quotes a schema name, allowing only plain identifiers. */
function ident(s) {
  if (!/^[a-z_][a-z0-9_]{0,40}$/i.test(s || '')) throw new Error('Schema name may only contain letters, numbers and _');
  return '"' + s + '"';
}

const MIGRATIONS = [
  {
    version: 1,
    name: 'crawls, crawl_issues, crawl_pages',
    // IF NOT EXISTS: databases created before the schema was versioned already have these tables.
    async up(query, S) {
      await query(`CREATE TABLE IF NOT EXISTS ${S}.crawls (
        id serial PRIMARY KEY, site text NOT NULL, start_url text, started_at timestamptz, finished_at timestamptz DEFAULT now(),
        urls int, html_pages int, indexable int, health int, geo int, aeo int, aio int, trust int,
        issue_types int, issue_urls int, high_issues int, gsc_clicks int, gsc_impressions int, ga_sessions int, ai_review_avg int,
        label text, config jsonb, summary jsonb)`);
      await query(`CREATE INDEX IF NOT EXISTS crawls_site_time ON ${S}.crawls (site, finished_at DESC)`);
      await query(`CREATE TABLE IF NOT EXISTS ${S}.crawl_issues (
        crawl_id int REFERENCES ${S}.crawls(id) ON DELETE CASCADE, issue_id text, name text, category text, type text, priority text,
        url_count int, site_wide boolean, PRIMARY KEY (crawl_id, issue_id))`);
      await query(`CREATE TABLE IF NOT EXISTS ${S}.crawl_pages (
        crawl_id int REFERENCES ${S}.crawls(id) ON DELETE CASCADE, url text, status int, indexable boolean, title text, words int, depth int,
        inlinks int, geo int, aeo int, aio int, trust int, gsc_clicks int, gsc_impressions int, gsc_position real, ga_sessions int, ai_score int,
        issues text[], PRIMARY KEY (crawl_id, url))`);
    },
  },
  {
    version: 2,
    name: 'users, sessions, projects, project_members, project_files; crawls.project_id',
    async up(query, S) {
      await query(`CREATE TABLE ${S}.users (
        id serial PRIMARY KEY, email text NOT NULL, name text NOT NULL, pass_hash text NOT NULL,
        created_at timestamptz DEFAULT now(), last_login timestamptz, failed_logins int NOT NULL DEFAULT 0, locked_until timestamptz)`);
      await query(`CREATE UNIQUE INDEX users_email ON ${S}.users (lower(email))`);
      // only a hash of each session token is stored: a copy of the database cannot sign anyone in
      await query(`CREATE TABLE ${S}.sessions (
        token_hash text PRIMARY KEY, user_id int NOT NULL REFERENCES ${S}.users(id) ON DELETE CASCADE,
        created_at timestamptz DEFAULT now(), last_seen timestamptz DEFAULT now(), expires_at timestamptz NOT NULL, device text)`);
      await query(`CREATE INDEX sessions_user ON ${S}.sessions (user_id)`);
      await query(`CREATE TABLE ${S}.projects (
        id serial PRIMARY KEY, name text NOT NULL, website text, created_by int REFERENCES ${S}.users(id) ON DELETE SET NULL,
        settings jsonb NOT NULL DEFAULT '{}', created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now())`);
      await query(`CREATE TABLE ${S}.project_members (
        project_id int REFERENCES ${S}.projects(id) ON DELETE CASCADE, user_id int REFERENCES ${S}.users(id) ON DELETE CASCADE,
        role text NOT NULL DEFAULT 'editor' CHECK (role IN ('owner', 'editor')), added_at timestamptz DEFAULT now(),
        PRIMARY KEY (project_id, user_id))`);
      await query(`CREATE INDEX project_members_user ON ${S}.project_members (user_id)`);
      await query(`CREATE TABLE ${S}.project_files (
        id serial PRIMARY KEY, project_id int NOT NULL REFERENCES ${S}.projects(id) ON DELETE CASCADE, name text NOT NULL, kind text,
        data jsonb NOT NULL, added_by int REFERENCES ${S}.users(id) ON DELETE SET NULL, added_at timestamptz DEFAULT now())`);
      await query(`CREATE INDEX project_files_project ON ${S}.project_files (project_id)`);
      await query(`ALTER TABLE ${S}.crawls ADD COLUMN project_id int REFERENCES ${S}.projects(id) ON DELETE CASCADE`);
      await query(`CREATE INDEX crawls_project_time ON ${S}.crawls (project_id, finished_at DESC)`);
    },
  },
  {
    version: 3,
    name: 'ai_visibility_runs, ai_visibility_answers',
    async up(query, S) {
      // one run = every question asked of every chosen AI once
      await query(`CREATE TABLE ${S}.ai_visibility_runs (
        id serial PRIMARY KEY, project_id int REFERENCES ${S}.projects(id) ON DELETE CASCADE, run_at timestamptz DEFAULT now(),
        brand text, domain text, competitors jsonb, providers jsonb, summary jsonb, run_by int REFERENCES ${S}.users(id) ON DELETE SET NULL)`);
      await query(`CREATE INDEX ai_visibility_runs_project ON ${S}.ai_visibility_runs (project_id, run_at DESC)`);
      await query(`CREATE TABLE ${S}.ai_visibility_answers (
        id serial PRIMARY KEY, run_id int NOT NULL REFERENCES ${S}.ai_visibility_runs(id) ON DELETE CASCADE,
        provider text, model text, question text, mentioned boolean, cited boolean, position int,
        competitors jsonb, sources jsonb, excerpt text, answer text, error text)`);
      await query(`CREATE INDEX ai_visibility_answers_run ON ${S}.ai_visibility_answers (run_id)`);
    },
  },
  {
    version: 4,
    name: 'crawl_data (the full data of each saved crawl, so it can be opened again)',
    async up(query, S) {
      // gzipped .cscrawl JSON; kept apart from crawls so listing crawls never reads it
      await query(`CREATE TABLE ${S}.crawl_data (
        crawl_id int PRIMARY KEY REFERENCES ${S}.crawls(id) ON DELETE CASCADE, data bytea NOT NULL, bytes int, updated_at timestamptz DEFAULT now())`);
    },
  },
  {
    version: 5,
    name: 'competitor_runs (competitor comparisons, to follow who leads over time)',
    async up(query, S) {
      await query(`CREATE TABLE ${S}.competitor_runs (
        id serial PRIMARY KEY, project_id int REFERENCES ${S}.projects(id) ON DELETE CASCADE, run_at timestamptz DEFAULT now(),
        set_id text, name text, keyword text, urls jsonb, summary jsonb, result jsonb, ai jsonb,
        run_by int REFERENCES ${S}.users(id) ON DELETE SET NULL)`);
      await query(`CREATE INDEX competitor_runs_project ON ${S}.competitor_runs (project_id, set_id, run_at DESC)`);
    },
  },
];

const LATEST = MIGRATIONS[MIGRATIONS.length - 1].version;

/**
 * Brings the schema up to date. `pool` is a pg Pool. Resolves { from, to }: the version the
 * database was at and the version it is at now.
 */
async function migrate(pool, schema, migrations = MIGRATIONS) {
  const S = ident(schema);
  const latest = migrations[migrations.length - 1].version;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // One migrator at a time, in case two copies of the app connect together. The lock is released at COMMIT / ROLLBACK.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['crawlscope-schema:' + schema]);
    await client.query(`CREATE SCHEMA IF NOT EXISTS ${S}`);
    await client.query(
      `CREATE TABLE IF NOT EXISTS ${S}.schema_version (version int PRIMARY KEY, name text, applied_at timestamptz DEFAULT now())`,
    );
    const from = (await client.query(`SELECT coalesce(max(version), 0)::int AS v FROM ${S}.schema_version`)).rows[0].v;
    if (from > latest) {
      throw new Error(
        `This database was last used by a newer version of CrawlScope (schema version ${from}; this version understands up to ${latest}). Update CrawlScope to use it.`,
      );
    }
    for (const m of migrations) {
      if (m.version <= from) continue;
      await m.up((sql, params) => client.query(sql, params), S);
      await client.query(`INSERT INTO ${S}.schema_version (version, name) VALUES ($1, $2)`, [m.version, m.name]);
    }
    await client.query('COMMIT');
    return { from, to: latest };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

module.exports = { ident, migrate, MIGRATIONS, LATEST };
