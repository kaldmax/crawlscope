'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const fixture = require('./fixture-server');
const { compareSnapshots, urlMapper } = require('../src/core/compare');
const { evaluate, parseRules, nextRun, DEFAULT_RULES } = require('../src/core/rules');
const { compareReportHtml, compareSummaryText } = require('../src/core/compare-report');
const R = require('../src/core/runner');

let server;
test.before(async () => {
  server = await fixture.start(0);
});
test.after(() => server.close());

const page = (o = {}) => ({
  s: 200,
  i: true,
  ix: '',
  t: 'Title',
  d: 'Desc',
  h: 'H1',
  c: '',
  r: '',
  w: 400,
  rt: 100,
  in: 10,
  sc: ['Article'],
  is: [],
  to: '',
  ...o,
});
const snap = (startUrl, pages, extra = {}) => ({
  app: 'CrawlScope',
  kind: 'snapshot',
  label: '',
  at: 1,
  startUrl,
  host: new URL(startUrl).host,
  health: 80,
  summary: { htmlPages: Object.keys(pages).length, indexable: Object.values(pages).filter(p => p.i).length, status: {} },
  issues: [],
  pages,
  ...extra,
});

test('compare: finds regressions between two crawls of a site', () => {
  const u = 'https://a.com/';
  const A = snap(u, { [u]: page(), [u + 'x']: page(), [u + 'y']: page({ w: 1000 }), [u + 'gone']: page() });
  const B = snap(
    u,
    {
      [u]: page({ t: 'New title' }),
      [u + 'x']: page({ s: 500 }),
      [u + 'y']: page({ i: false, ix: 'noindex', r: 'noindex', w: 300, sc: [] }),
      [u + 'new']: page(),
    },
    { health: 70, issues: [{ id: 'noindex', name: 'Noindex', priority: 'high', type: 'issue', count: 1 }] },
  );
  const c = compareSnapshots(A, B);
  assert.equal(c.counts.titleChanged, 1);
  assert.equal(c.counts.newErrors, 1);
  assert.equal(c.counts.becameNonIndexable, 1);
  assert.equal(c.counts.robotsChanged, 1);
  assert.equal(c.counts.contentDropped, 1);
  assert.equal(c.counts.schemaLost, 1);
  assert.deepEqual(
    c.pages.removed.map(p => p.url),
    [u + 'gone'],
  );
  assert.deepEqual(
    c.pages.added.map(p => p.url),
    [u + 'new'],
  );
  assert.equal(c.issues.find(i => i.id === 'noindex').change, 'new');
  const v = evaluate(DEFAULT_RULES, B, c);
  const failed = v.failed.map(f => f.key);
  for (const k of ['new_5xx', 'newly_noindex', 'robots_changes', 'health_drop', 'new_high_issues']) assert.ok(failed.includes(k), k);
  assert.ok(!failed.includes('new_4xx'));
});

test('compare: staging vs production lines up pages across hosts and with mapping rules', () => {
  const P = 'https://www.example.com/',
    S = 'https://staging.example.com/';
  const prod = snap(P, { [P]: page({ c: P }), [P + 'blog/a']: page(), [P + 'p/7']: page() });
  const stg = snap(S, { [S]: page({ c: S }), [S + 'news/a']: page(), [S + 'product/7']: page() });
  const plain = compareSnapshots(prod, stg);
  assert.equal(plain.mapping.crossSite, true);
  assert.equal(plain.counts.removed, 2, 'without rules only the home page lines up');
  assert.equal(plain.counts.canonicalChanged, 0, 'canonicals are compared after mapping');
  const mapped = compareSnapshots(prod, stg, {
    mapRules: `${P}blog/ => ${S}news/\n/^https:\\/\\/www\\.example\\.com\\/p\\/(\\d+)$/ => ${S}product/$1`,
  });
  assert.equal(mapped.counts.removed, 0);
  assert.equal(mapped.counts.added, 0);
  assert.equal(urlMapper('bad line', P, S).errors.length, 1);
});

test('rules: parse errors, issue counts, and checks that need an earlier crawl', () => {
  const { rules, errors } = parseRules('health < 70\n# comment\nissue:broken_links >= 2\nnope > 1\nhealth <> 3');
  assert.equal(rules.length, 2);
  assert.equal(errors.length, 2);
  const s = snap('https://a.com/', {}, { health: 60, issues: [{ id: 'broken_links', count: 3, priority: 'high', type: 'issue' }] });
  const v = evaluate('health < 70\nissue:broken_links >= 2\nnew:broken_links > 0\nnew_5xx > 0', s, null);
  assert.deepEqual(
    v.results.map(r => (r.skipped ? 'skip' : r.failed)),
    [true, true, 'skip', 'skip'],
  );
});

test('schedule times: hourly, daily and weekly', () => {
  const from = new Date(2026, 11, 19, 10, 30).getTime(); // Saturday 10:30
  assert.equal(new Date(nextRun({ every: 'hourly', time: '00:15' }, from)).getHours(), 11);
  const d = new Date(nextRun({ every: 'daily', time: '06:00' }, from));
  assert.deepEqual([d.getDate(), d.getHours()], [20, 6]);
  const today = new Date(nextRun({ every: 'daily', time: '23:00' }, from));
  assert.equal(today.getDate(), 19);
  const w = new Date(nextRun({ every: 'weekly', weekday: 1, time: '07:30' }, from));
  assert.deepEqual([w.getDay(), w.getDate(), w.getHours(), w.getMinutes()], [1, 21, 7, 30]);
});

test('comparison report escapes page text', () => {
  const u = 'https://a.com/';
  const A = snap(u, { [u]: page() });
  const B = snap(u, { [u]: page({ t: '<script>alert(1)</script>' }) });
  const c = compareSnapshots(A, B);
  const html = compareReportHtml(c, evaluate('title_changes > 0', B, c));
  assert.ok(!html.includes('<script>alert'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.match(compareSummaryText(c, evaluate('title_changes > 0', B, c), 'a.com'), /1 check failed/);
});

test('headless crawl snapshot and saved crawl file give the same comparison input', async () => {
  const base = `http://localhost:${fixture.port()}/`;
  const { crawler, result } = await R.runCrawl({ startUrl: base, maxUrls: 30, checkExternal: false });
  const s = R.snapshot(crawler, result);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cs-')), 'a.cscrawl');
  R.saveCrawlFile(crawler, file);
  const back = R.loadSnapshot(file);
  assert.deepEqual(Object.keys(back.pages).sort(), Object.keys(s.pages).sort());
  assert.equal(back.health, s.health);
  assert.equal(compareSnapshots(back, s).counts.statusChanged, 0);
});

const cli = args =>
  new Promise(resolve =>
    execFile(process.execPath, [path.join(__dirname, '../bin/crawlscope.js'), ...args], { timeout: 60000 }, (err, stdout, stderr) =>
      resolve({ code: err ? err.code : 0, stdout, stderr }),
    ),
  );

test('command line: exit codes for passed, failed and broken checks', async () => {
  const base = `http://localhost:${fixture.port()}/`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-cli-'));
  const baseline = path.join(dir, 'base.json');
  const first = await cli(['crawl', base, '--max-urls', '30', '--baseline', baseline, '--quiet']);
  assert.equal(first.code, 0, first.stderr);
  assert.ok(fs.existsSync(baseline));
  const second = await cli([
    'crawl',
    base,
    '--max-urls',
    '30',
    '--baseline',
    baseline,
    '--fail-on',
    'issue:broken_links > 0',
    '--json',
    path.join(dir, 'r.json'),
    '--quiet',
  ]);
  assert.equal(second.code, 1);
  const out = JSON.parse(fs.readFileSync(path.join(dir, 'r.json'), 'utf8'));
  assert.ok(out.comparison && out.checks.failed.length === 1);
  assert.equal((await cli(['crawl', base, '--max-urls', '5', '--fail-on', 'nonsense > 1', '--quiet'])).code, 2);
  assert.equal((await cli(['crawl', 'http://localhost:1/', '--quiet'])).code, 2);
  assert.equal((await cli(['compare', baseline, baseline, '--quiet'])).code, 0);
});
