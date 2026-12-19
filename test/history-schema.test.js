'use strict';
/**
 * History database migrations. Needs a PostgreSQL to run against:
 *   CRAWLSCOPE_TEST_DB_URL=postgres://user:pass@localhost:5440/crawlscope npm test
 * Each test works in its own throwaway schema. Without the variable the tests are skipped.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { migrate, MIGRATIONS, LATEST, ident } = require('../src/main/history-schema');

const url = process.env.CRAWLSCOPE_TEST_DB_URL;
const skip = url ? false : 'set CRAWLSCOPE_TEST_DB_URL to run the database tests';

let pool;
let n = 0;
test.before(() => {
  if (url) pool = new (require('pg').Pool)({ connectionString: url, max: 4 });
});
test.after(async () => {
  if (pool) await pool.end();
});

/** Runs `fn(schema)` in a new schema and drops it afterwards. */
async function inSchema(fn) {
  const schema = `cs_test_${process.pid}_${++n}`;
  try {
    await fn(schema);
  } finally {
    await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  }
}
const tables = async schema =>
  (await pool.query('SELECT table_name FROM information_schema.tables WHERE table_schema = $1 ORDER BY 1', [schema])).rows.map(
    r => r.table_name,
  );
const version = async schema => (await pool.query(`SELECT coalesce(max(version), 0)::int v FROM "${schema}".schema_version`)).rows[0].v;

test('ident only accepts plain schema names', () => {
  assert.equal(ident('crawlscope'), '"crawlscope"');
  assert.throws(() => ident('x"; DROP TABLE crawls; --'));
  assert.throws(() => ident(''));
});

test('migration versions are consecutive from 1', () => {
  assert.deepEqual(
    MIGRATIONS.map(m => m.version),
    MIGRATIONS.map((_, i) => i + 1),
  );
  assert.equal(LATEST, MIGRATIONS.length);
});

test('creates the schema in an empty database', { skip }, () =>
  inSchema(async schema => {
    assert.deepEqual(await migrate(pool, schema), { from: 0, to: LATEST });
    assert.deepEqual(await tables(schema), [
      'ai_visibility_answers',
      'ai_visibility_runs',
      'competitor_runs',
      'crawl_data',
      'crawl_issues',
      'crawl_pages',
      'crawls',
      'project_files',
      'project_members',
      'projects',
      'schema_version',
      'sessions',
      'users',
    ]);
    assert.equal(await version(schema), LATEST);
    // running it again changes nothing
    assert.deepEqual(await migrate(pool, schema), { from: LATEST, to: LATEST });
  }),
);

test('adopts a database created before the schema was versioned, keeping its data', { skip }, () =>
  inSchema(async schema => {
    // what CrawlScope 1.0 created: the tables, but no schema_version
    await pool.query(`CREATE SCHEMA "${schema}"`);
    await MIGRATIONS[0].up(sql => pool.query(sql), `"${schema}"`);
    await pool.query(`INSERT INTO "${schema}".crawls (site, health) VALUES ('site.example', 71)`);

    assert.deepEqual(await migrate(pool, schema), { from: 0, to: LATEST });
    const rows = (await pool.query(`SELECT site, health FROM "${schema}".crawls`)).rows;
    assert.deepEqual(rows, [{ site: 'site.example', health: 71 }]);
  }),
);

test('applies only the migrations the database is missing', { skip }, () =>
  inSchema(async schema => {
    await migrate(pool, schema);
    const ran = [];
    const next = [
      ...MIGRATIONS.map(m => ({
        ...m,
        up: async () => {
          ran.push(m.version);
        },
      })),
      {
        version: LATEST + 1,
        name: 'crawls.note',
        async up(query, S) {
          ran.push(LATEST + 1);
          await query(`ALTER TABLE ${S}.crawls ADD COLUMN note text`);
        },
      },
    ];
    assert.deepEqual(await migrate(pool, schema, next), { from: LATEST, to: LATEST + 1 });
    assert.deepEqual(ran, [LATEST + 1], 'earlier migrations are not run again');
    await pool.query(`INSERT INTO "${schema}".crawls (site, note) VALUES ('site.example', 'works')`);
  }),
);

test('a failed migration is rolled back completely', { skip }, () =>
  inSchema(async schema => {
    await migrate(pool, schema);
    const broken = [
      ...MIGRATIONS,
      {
        version: LATEST + 1,
        name: 'broken',
        async up(query, S) {
          await query(`CREATE TABLE ${S}.half_done (id int)`);
          await query(`ALTER TABLE ${S}.no_such_table ADD COLUMN x int`);
        },
      },
    ];
    await assert.rejects(migrate(pool, schema, broken), /no_such_table/);
    assert.equal(await version(schema), LATEST, 'the version is unchanged');
    assert.ok(!(await tables(schema)).includes('half_done'), 'the partial change is gone');
  }),
);

test('refuses a database last used by a newer CrawlScope', { skip }, () =>
  inSchema(async schema => {
    await migrate(pool, schema);
    await pool.query(`INSERT INTO "${schema}".schema_version (version, name) VALUES ($1, 'from the future')`, [LATEST + 5]);
    await assert.rejects(migrate(pool, schema), /newer version of CrawlScope/);
  }),
);

test('two copies of the app connecting together migrate once', { skip }, () =>
  inSchema(async schema => {
    const results = await Promise.all([migrate(pool, schema), migrate(pool, schema), migrate(pool, schema)]);
    assert.equal(results.filter(r => r.from === 0).length, 1, 'exactly one of them ran the migrations');
    assert.equal((await pool.query(`SELECT count(*)::int n FROM "${schema}".schema_version`)).rows[0].n, LATEST);
  }),
);
