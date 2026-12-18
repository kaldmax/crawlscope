'use strict';
/** Headless end-to-end test of the crawl engine against the fixture site. Run: node test/engine.test.js */
const assert = require('assert');
const fixture = require('./fixture-server');
const { Crawler } = require('../src/core/crawler');
const { finalize } = require('../src/core/issues');
const { generateLlmsTxt } = require('../src/core/ai');
const { buildHtmlReport, buildSitemapXml } = require('../src/core/export');

(async () => {
  const server = await fixture.start(0);
  const base = `http://localhost:${fixture.port()}`;
  const c = new Crawler({ startUrl: base + '/', concurrency: 4, checkExternal: false, maxDepth: 3 });
  let count = 0;
  c.on('record', () => count++);
  await c.start();
  const res = finalize(c);
  const get = p => c.byUrl.get(base + p);
  const has = id => res.issues.find(i => i.id === id);
  const urlsOf = id => (has(id) ? has(id).urls.map(i => c.records[i].url.replace(base, '')) : []);

  console.log('records emitted:', count, '| total:', c.records.length, '| health:', res.health);
  console.log('issues:', res.issues.map(i => `${i.id}(${i.count})`).join(' '));
  console.log(
    'AI site:',
    JSON.stringify({
      geo: res.siteAI.avgGeo,
      aeo: res.siteAI.avgAeo,
      aio: res.siteAI.avgAio,
      blocked: res.siteAI.criticalBlocked,
      llms: res.siteAI.llmsTxt.found,
    }),
  );

  assert.strictEqual(get('/').status, 200);
  assert.strictEqual(get('/broken-page').status, 404);
  assert.ok(get('/private/secret').blockedByRobots, 'robots block');
  assert.strictEqual(get('/old-1').status, 301);
  assert.deepStrictEqual(
    get('/old-1').redirectChain.map(u => u.replace(base, '')),
    ['/old-1', '/old-2', '/about'],
  );
  assert.ok(urlsOf('redirect_chain').includes('/old-1'));
  assert.ok(urlsOf('broken_links').includes('/'));
  assert.ok(urlsOf('orphan').includes('/orphan'), 'orphan detected');
  assert.strictEqual(get('/noindex-page').indexabilityStatus, 'Noindex');
  assert.ok(urlsOf('sitemap_nonindexable').includes('/noindex-page'));
  assert.ok(urlsOf('title_duplicate').includes('/blog/post-1'));
  assert.ok(urlsOf('near_duplicate').includes('/blog/post-2') || urlsOf('exact_duplicate').includes('/blog/post-2'), 'near dup');
  assert.ok(urlsOf('h1_multiple').includes('/privacy'));
  assert.ok(urlsOf('lorem').includes('/privacy'));
  assert.ok(urlsOf('sd_parse').includes('/faq'));
  assert.ok(urlsOf('nosnippet').includes('/Products_Page'));
  assert.ok(urlsOf('url_upper').includes('/Products_Page'));
  assert.ok(urlsOf('ai_js_dependent').includes('/app'), 'js app shell');
  assert.ok(!fixture.requests.some(r => r.startsWith('GET /members/')), 'unlinked pages are not requested');
  assert.ok(urlsOf('img_broken').includes('/img/missing.png'));
  assert.ok(urlsOf('img_large').includes('/img/hero.jpg'));
  assert.ok(urlsOf('img_alt_missing').includes('/'));
  assert.ok(urlsOf('ai_bots_blocked').includes('/blog/post-1'), 'PerplexityBot blocked on /blog/');
  assert.ok(has('ai_llms_missing'));
  assert.ok(urlsOf('nondescriptive_anchor').includes('/'));
  assert.ok(
    get('/blog/page-3/deeper') === undefined || get('/blog/page-3/deeper').state !== 'done' || get('/blog/page-3/deeper').depth <= 3,
  );
  const gpt = res.siteAI.bots.find(b => b.token === 'GPTBot');
  assert.strictEqual(gpt.status, 'Blocked');
  const faq = get('/faq');
  assert.ok(faq.ai.aeo > get('/about').ai.aeo, 'FAQ page scores higher on AEO');
  console.log(
    'faq AI',
    faq.ai.geo,
    faq.ai.aeo,
    faq.ai.aio,
    '| post-1 AI',
    get('/blog/post-1').ai.geo,
    get('/blog/post-1').ai.aeo,
    get('/blog/post-1').ai.aio,
  );

  const llms = generateLlmsTxt(c.site, c.records);
  assert.ok(llms.startsWith('# '));
  const html = buildHtmlReport({ site: c.site, records: c.records, result: res, config: c.config });
  assert.ok(html.includes('AI Search Readiness'));
  const xml = buildSitemapXml(c.records);
  assert.ok(xml.includes('<urlset') && !xml.includes('noindex-page'));

  // list mode
  const l = new Crawler({ mode: 'list', listUrls: [base + '/faq', base + '/about'], checkExternal: false, checkImages: false });
  await l.start();
  assert.strictEqual(l.records.filter(r => r.state === 'done').length, 2);
  // sitemap mode
  const s = new Crawler({ mode: 'sitemap', sitemapUrl: base + '/sitemap.xml', checkExternal: false, checkImages: false });
  await s.start();
  assert.ok(s.records.filter(r => r.state === 'done').length >= 4);

  console.log('\nALL ENGINE TESTS PASSED');
  server.close();
  process.exit(0);
})().catch(e => {
  console.error(e);
  process.exit(1);
});
