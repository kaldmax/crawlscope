#!/usr/bin/env node
'use strict';
/**
 * CrawlScope on the command line: crawl a site, compare it with an earlier crawl or another site
 * (staging vs production), check regression rules, and write reports. Exit codes for CI:
 *   0 = all checks passed, 1 = a check failed, 2 = the crawl could not run.
 */
const fs = require('fs');
const R = require('../src/core/runner');
const { compareSnapshots } = require('../src/core/compare');
const { evaluate, DEFAULT_RULES, METRICS } = require('../src/core/rules');
const { compareReportHtml, compareSummaryText } = require('../src/core/compare-report');
const { buildHtmlReport, issuesToCsv } = require('../src/core/export');

const HELP = `CrawlScope command line

Usage:
  crawlscope crawl <url> [options]          Crawl a site, then compare and check it
  crawlscope compare <before> <after>       Compare two saved crawls (.cscrawl or snapshot .json)
  crawlscope metrics                        List the metrics you can use in rules

Crawl options:
  --max-urls <n>          Stop after n URLs (default 500)
  --depth <n>             Maximum click depth
  --threads <n>           Parallel requests (default 5)
  --rate <n>              Maximum URLs per second
  --user-agent <preset|string>  crawlscope, chrome, googlebot, googlebotSmartphone, bingbot, gptbot…
  --list <file>           Crawl the URLs in a text file (list mode)
  --config <file.json>    CrawlScope settings (any crawler option, e.g. {"includePatterns": ["/blog/"]})
  --header "Name: value"  Extra request header (repeatable)
  --no-robots             Ignore robots.txt
  --no-external           Do not check external links

Comparing and checking:
  --compare <file|url>    Compare with an earlier crawl file, or crawl another site (e.g. production)
  --baseline <file>       Compare with this snapshot if it exists; write it when it does not
  --update-baseline       Overwrite the baseline with this crawl after the checks
  --map "from => to"      URL mapping for comparing two sites (repeatable); /regex/ allowed
  --rules <file>          Regression rules, one per line (default rules when comparing)
  --fail-on "<rule>"      Add a rule, e.g. "new_5xx > 0" or "health < 70" (repeatable)

Output:
  --save <file.cscrawl>   Save the crawl (opens in the CrawlScope app)
  --snapshot <file.json>  Save a small snapshot for later comparisons
  --report <file.html>    SEO audit report
  --compare-report <file.html>  Comparison report
  --issues-csv <file.csv> All issues and their URLs
  --json <file.json>      Machine-readable results (checks, comparison counts, issue counts)
  --quiet                 Only print the result line

Examples:
  crawlscope crawl https://example.com --baseline seo-baseline.json --fail-on "health < 70"
  crawlscope crawl https://staging.example.com --compare https://www.example.com --compare-report diff.html
`;

function parseArgs(argv) {
  const o = { _: [], header: [], map: [], failOn: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) {
      o._.push(a);
      continue;
    }
    const key = a.slice(2).replace(/-([a-z])/g, (m, c) => c.toUpperCase());
    if (['noRobots', 'noExternal', 'quiet', 'updateBaseline', 'help'].includes(key)) {
      o[key] = true;
      continue;
    }
    const v = argv[++i];
    if (v === undefined) throw new Error(`${a} needs a value`);
    if (key === 'header') o.header.push(v);
    else if (key === 'map') o.map.push(v);
    else if (key === 'failOn') o.failOn.push(v);
    else o[key] = v;
  }
  return o;
}

function crawlConfig(url, o) {
  let cfg = {};
  if (o.config) cfg = JSON.parse(fs.readFileSync(o.config, 'utf8'));
  const { USER_AGENTS } = require('../src/core/aibots');
  cfg = { maxUrls: 500, ...cfg, startUrl: url };
  if (o.list) {
    cfg.mode = 'list';
    cfg.listUrls = fs
      .readFileSync(o.list, 'utf8')
      .split(/\r?\n/)
      .map(s => s.trim())
      .filter(s => /^https?:\/\//.test(s));
    if (!cfg.startUrl) cfg.startUrl = cfg.listUrls[0];
  }
  if (o.maxUrls) cfg.maxUrls = Number(o.maxUrls);
  if (o.depth) cfg.maxDepth = Number(o.depth);
  if (o.threads) cfg.concurrency = Number(o.threads);
  if (o.rate) cfg.maxUrlsPerSecond = Number(o.rate);
  if (o.userAgent) {
    if (USER_AGENTS[o.userAgent]) cfg.userAgentPreset = o.userAgent;
    else cfg.userAgent = o.userAgent;
  }
  if (o.noRobots) cfg.respectRobots = false;
  if (o.noExternal) cfg.checkExternal = false;
  if (o.header.length) {
    cfg.customHeaders = { ...(cfg.customHeaders || {}) };
    for (const h of o.header) {
      const m = /^([^:]+):\s*(.*)$/.exec(h);
      if (m) cfg.customHeaders[m[1].trim()] = m[2];
    }
  }
  // the command line has no browser: JavaScript rendering needs the app
  cfg.renderJs = false;
  return cfg;
}

async function crawlSite(url, o, log) {
  const t0 = Date.now();
  let last = 0;
  const { crawler, result } = await R.runCrawl(crawlConfig(url, o), {
    onProgress: s => {
      if (!o.quiet && Date.now() - last > 4000) {
        last = Date.now();
        log(`  ${s.crawled} crawled, ${s.queued} queued…`);
      }
    },
  });
  const start = crawler.records[0];
  if (!start || !start.status || start.status >= 400) {
    const why = !start ? 'nothing was crawled' : start.status ? `it answered ${start.status}` : start.error || 'no response';
    throw new Error(`Could not crawl ${url}: ${why}`);
  }
  if (!o.quiet) log(`  ${crawler.stats().crawled} URLs in ${Math.round((Date.now() - t0) / 1000)} s · health ${result.health}`);
  return { crawler, result, snap: R.snapshot(crawler, result, url) };
}

function loadRules(o, comparing) {
  let text = '';
  if (o.rules) text = fs.readFileSync(o.rules, 'utf8');
  else if (comparing) text = DEFAULT_RULES;
  if (o.failOn.length) text += '\n' + o.failOn.join('\n');
  return text;
}

function printVerdict(verdict, cmp, site, o) {
  for (const e of verdict.errors) console.error('Rule error: ' + e);
  if (verdict.errors.length) console.error('Fix the rules above: the checks did not run as written (exit code 2).');
  if (!o.quiet) {
    if (cmp) {
      console.log('\nChanges:' + (cmp.metrics.some(m => m.delta) || Object.values(cmp.counts).some(Boolean) ? '' : ' none'));
      for (const m of cmp.metrics) if (m.delta) console.log(`  ${m.label}: ${m.a} → ${m.b}`);
      const c = cmp.counts;
      for (const [k, label] of [
        ['newErrors', 'pages started returning errors'],
        ['becameNonIndexable', 'pages became non-indexable'],
        ['removed', 'pages missing'],
        ['added', 'new pages'],
        ['titleChanged', 'titles changed'],
        ['canonicalChanged', 'canonicals changed'],
        ['robotsChanged', 'meta robots changed'],
      ])
        if (c[k]) console.log(`  ${c[k]} ${label}`);
    }
    if (verdict.results.length) {
      console.log('\nChecks:');
      for (const r of verdict.results)
        console.log(`  ${r.skipped ? '–' : r.failed ? '✗' : '✓'} ${r.text}${r.skipped ? '  (needs an earlier crawl)' : `  (${r.actual})`}`);
    }
  }
  console.log('\n' + compareSummaryText(cmp, verdict, site).split('\n')[0]);
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const cmd = o._[0];
  const log = s => console.error(s);
  if (!cmd || o.help || cmd === 'help') {
    console.log(HELP);
    return 0;
  }
  if (cmd === 'metrics') {
    for (const [k, m] of Object.entries(METRICS)) console.log(`${k.padEnd(22)} ${m.label}${m.cmp ? ' (needs an earlier crawl)' : ''}`);
    console.log(`${'issue:<id>'.padEnd(22)} Pages with an issue, e.g. issue:broken_links`);
    console.log(`${'new:<id>'.padEnd(22)} Increase in pages with an issue (needs an earlier crawl)`);
    return 0;
  }
  const mapRules = o.map.join('\n');
  if (cmd === 'compare') {
    if (o._.length < 3) throw new Error('compare needs two files: crawlscope compare before.cscrawl after.cscrawl');
    const A = R.loadSnapshot(o._[1]);
    const B = R.loadSnapshot(o._[2]);
    const cmp = compareSnapshots(A, B, { mapRules });
    const verdict = evaluate(loadRules(o, true), B, cmp);
    if (o.compareReport || o.report) fs.writeFileSync(o.compareReport || o.report, compareReportHtml(cmp, verdict));
    if (o.json)
      fs.writeFileSync(o.json, JSON.stringify({ checks: verdict, counts: cmp.counts, metrics: cmp.metrics, issues: cmp.issues }, null, 2));
    printVerdict(verdict, cmp, B.host, o);
    return verdict.errors.length ? 2 : verdict.failed.length ? 1 : 0;
  }
  if (cmd !== 'crawl') throw new Error(`Unknown command "${cmd}". Run crawlscope --help`);
  const url = o._[1] || (o.list ? '' : null);
  if (url === null) throw new Error('crawl needs a URL: crawlscope crawl https://example.com');
  if (!o.quiet) log(`Crawling ${url || o.list}…`);
  const run = await crawlSite(url, o, log);

  let before = null;
  if (o.compare) {
    if (/^https?:\/\//.test(o.compare)) {
      if (!o.quiet) log(`Crawling ${o.compare} to compare…`);
      // the other site is "before" (e.g. production), this crawl is "after" (e.g. staging)
      before = (await crawlSite(o.compare, o, log)).snap;
    } else before = R.loadSnapshot(o.compare);
  } else if (o.baseline && fs.existsSync(o.baseline)) before = R.loadSnapshot(o.baseline);

  const cmp = before ? compareSnapshots(before, run.snap, { mapRules }) : null;
  const verdict = evaluate(loadRules(o, !!cmp), run.snap, cmp);

  if (o.save) R.saveCrawlFile(run.crawler, o.save);
  if (o.snapshot) fs.writeFileSync(o.snapshot, JSON.stringify(run.snap));
  if (o.baseline && (!fs.existsSync(o.baseline) || o.updateBaseline)) {
    fs.writeFileSync(o.baseline, JSON.stringify(run.snap));
    if (!o.quiet) log(`Baseline written to ${o.baseline}`);
  }
  if (o.report)
    fs.writeFileSync(
      o.report,
      buildHtmlReport({ site: run.crawler.site, records: run.crawler.records, result: run.result, config: run.crawler.config }),
    );
  if (o.compareReport && cmp) fs.writeFileSync(o.compareReport, compareReportHtml(cmp, verdict));
  if (o.issuesCsv) fs.writeFileSync(o.issuesCsv, issuesToCsv(run.result.issues, run.crawler.records));
  if (o.json)
    fs.writeFileSync(
      o.json,
      JSON.stringify(
        {
          url,
          crawledAt: new Date(run.snap.at).toISOString(),
          health: run.result.health,
          summary: run.result.summary,
          issues: run.result.issues.map(i => ({ id: i.id, name: i.name, priority: i.priority, type: i.type, count: i.count })),
          checks: verdict,
          comparison: cmp ? { counts: cmp.counts, metrics: cmp.metrics } : null,
        },
        null,
        2,
      ),
    );
  printVerdict(verdict, cmp, run.snap.host || url, o);
  return verdict.errors.length ? 2 : verdict.failed.length ? 1 : 0;
}

main()
  .then(code => process.exit(code))
  .catch(e => {
    console.error('crawlscope: ' + (e && e.message ? e.message : e));
    process.exit(2);
  });

module.exports = { parseArgs, crawlConfig };
