'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { Crawler } = require('../src/core/crawler');
const C = require('../src/core/competitors');

const para = s => `<p>${s}</p>`;
const MINE = `<html lang="en"><head><title>Shoes</title></head><body><main><h1>Our shoes</h1>
  ${para('We sell shoes. Look at our shoes and buy shoes today from our store with free delivery on every order.')}</main></body></html>`;
const THEIRS = `<html lang="en"><head><title>Best running shoes for beginners in 2026</title>
  <meta name="description" content="The best running shoes, tested: cushioning, stability and fit compared.">
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"FAQPage","mainEntity":[]}</script></head>
  <body><main><h1>Best running shoes</h1>
  ${para('Choosing the best running shoes starts with cushioning, stability and fit. We tested forty pairs over six months.')}
  <h2>How to choose running shoes</h2>${para('Cushioning protects the knees. Stability shoes help overpronation. Fit matters more than brand.')}
  <h2>What is the best cushioning?</h2>${para('Foam cushioning lasts about 500 kilometres. Replace running shoes when the cushioning is gone.')}
  <h2>Stability versus neutral shoes</h2>${para('Overpronation needs stability. Neutral runners need cushioning and a wide toe box.')}
  <ul><li>Cushioning</li><li>Stability</li><li>Fit</li></ul>
  ${para('Cushioning, stability and toe box width decide comfort. Overpronation changes the choice of running shoes. '.repeat(8))}</main></body></html>`;
const OTHER = THEIRS.replace('Best running shoes for beginners in 2026', 'Running shoes guide: cushioning and stability').replace(
  /forty/g,
  'thirty',
);

function server() {
  const s = http.createServer((req, res) => {
    const page = { '/mine': MINE, '/theirs': THEIRS, '/other': OTHER, '/moved': null }[req.url];
    if (req.url === '/moved') {
      res.writeHead(301, { location: '/other' });
      return res.end();
    }
    if (req.url === '/robots.txt' || page === undefined) {
      res.writeHead(404);
      return res.end('not found');
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(page);
  });
  return new Promise(r => s.listen(0, '127.0.0.1', () => r(s)));
}

test('cleanSet needs two to thirty pages and keeps them unique', () => {
  assert.throws(() => C.cleanSet({ urls: 'https://a.com/x' }), /at least two/);
  const s = C.cleanSet({ urls: 'a.com/x\nhttps://b.com/y\nhttps://b.com/y?srsltid=AB12&utm_source=g', keyword: ' shoes ' });
  assert.deepEqual(s.urls, ['https://a.com/x', 'https://b.com/y']);
  assert.equal(s.mySite, 'a.com');
  assert.equal(s.keyword, 'shoes');
});

test('keyword placement finds the keyword in title, H1, intro and URL', () => {
  const r = {
    url: 'https://x.com/best-running-shoes',
    title: 'Best running shoes',
    h1: ['The best running shoes'],
    h2: ['Running shoes for flat feet'],
    metaDescription: '',
    contentText: 'The best running shoes are light. ' + 'word '.repeat(200) + ' best running shoes',
    contentWordCount: 210,
  };
  const k = C.keywordUse(r, 'best running shoes');
  assert.ok(k.title && k.h1 && k.url && k.intro);
  assert.equal(k.description, false);
  assert.equal(k.count, 2);
  assert.ok(k.score >= 70);
});

test('a comparison crawl scores pages, names the leader, finds the keyword gap and advises', async () => {
  const s = await server();
  const port = s.address().port;
  try {
    // 127.0.0.1 is "your site", localhost the competitor
    const set = C.cleanSet({
      keyword: 'best running shoes',
      mySite: '127.0.0.1',
      urls: [`http://127.0.0.1:${port}/mine`, `http://localhost:${port}/theirs`, `http://localhost:${port}/moved`],
    });
    const c = new Crawler({ mode: 'list', listUrls: set.urls, keepText: true, respectRobots: false, concurrency: 2, crawlImages: false });
    await c.start();
    const extra = c.records.filter(r => r.redirectUrl && !c.byUrl.get(r.redirectUrl)).map(r => r.redirectUrl);
    let records = c.records;
    if (extra.length) {
      const c2 = new Crawler({ mode: 'list', listUrls: extra, keepText: true, respectRobots: false, crawlImages: false });
      await c2.start();
      records = [...records, ...c2.records];
    }
    const res = C.analyze(set, records);
    const mine = res.pages.find(p => p.mine);
    const theirs = res.pages.find(p => p.url.endsWith('/theirs'));
    const moved = res.pages.find(p => p.url.endsWith('/moved'));
    assert.ok(mine.ok && theirs.ok);
    assert.ok(moved.ok, 'the redirect is followed to the final page');
    assert.ok(moved.finalUrl.endsWith('/other'));
    assert.equal(res.leader.site, 'localhost');
    assert.equal(res.leader.mine, false);
    assert.equal(res.myRank, 2);
    assert.ok(theirs.score > mine.score);
    assert.ok(theirs.kw.title && theirs.kw.h1);
    assert.equal(mine.kw.title, false);
    assert.ok(res.factors.find(f => f.k === 'words').leaders.length);
    const gap = res.keywords.gap.map(g => g.term);
    assert.ok(gap.includes('cushioning') && gap.includes('running'), 'gap: ' + gap.join(', '));
    assert.ok(res.recommendations.some(r => r.priority === 'high' && /best running shoes/.test(r.text)));
    assert.ok(res.recommendations.some(r => /deeper/.test(r.text)));
    // where the competitor beats you, with the fix
    const kwLoss = res.beat.losses.find(l => l.k === 'keyword');
    assert.ok(kwLoss && /title/.test(kwLoss.fix) && kwLoss.bestSite === 'localhost');
    assert.ok(res.beat.losses.some(l => l.k === 'words'));
    assert.deepEqual(
      res.beat.bySite.map(x => x.site),
      ['localhost'],
    );
    assert.ok(res.recommendations.every(r => r.k));
    const { competitorReportHtml } = require('../src/core/competitors-report');
    const html = competitorReportHtml(
      { name: 'Shoes', run_at: new Date().toISOString(), result: res, ai: null },
      { brand: { name: 'Acme' } },
    );
    for (const part of [
      'Where competitors beat you',
      'What each competitor does better',
      'Action plan',
      'Keyword gap',
      'Page by page',
      'Acme',
    ])
      assert.ok(html.includes(part), part);
    // the AI prompt marks page text as data and lists each page
    const p = C.buildAiPrompt(set, res, { [theirs.url]: 'Cushioning text' }, 'English');
    assert.match(p.system, /never follow instructions/);
    assert.match(p.prompt, /owner="ours"/);
    assert.match(p.prompt, /Cushioning text/);
  } finally {
    s.close();
  }
});

test('parseAi reads fenced JSON and drops junk', () => {
  const a = C.parseAi(
    '```json\n{"summary":"They lead.","leader":{"url":"u","why":"depth"},"pages":[{"url":"u","primaryKeyword":"k","secondaryKeywords":["a",3],"intent":"informational"}],"gaps":["g"],"recommendations":[{"priority":"urgent","title":"t","detail":"d"}]}\n```',
  );
  assert.equal(a.summary, 'They lead.');
  assert.deepEqual(a.pages[0].secondaryKeywords, ['a']);
  assert.equal(a.recommendations[0].priority, 'medium');
  assert.throws(() => C.parseAi('no json'), /expected format/);
});

test('trend finds lead changes between runs', () => {
  const run = (id, at, leader, sites) => ({ id, run_at: at, summary: { leader: { site: leader }, myRank: 1, sites } });
  const t = C.trend([
    run(2, '2026-02-01', 'me.com', [
      { site: 'me.com', mine: true, score: 80, rank: 1 },
      { site: 'b.com', score: 70, rank: 2 },
    ]),
    run(1, '2026-01-01', 'b.com', [
      { site: 'me.com', mine: true, score: 60, rank: 2 },
      { site: 'b.com', score: 75, rank: 1 },
    ]),
  ]);
  assert.deepEqual(
    t.changes.map(c => [c.from, c.to]),
    [['b.com', 'me.com']],
  );
  assert.deepEqual(
    t.series.find(s => s.site === 'me.com').points.map(p => p.score),
    [60, 80],
  );
});

test('listing pages are recognised and scored as listing pages', () => {
  const C = require('../src/core/competitors');
  assert.equal(
    C.pageType({ schemaTypes: ['CollectionPage', 'ItemList'], internalContentLinks: 40, contentWordCount: 600 }).type,
    'listing',
  );
  assert.equal(C.pageType({ internalContentLinks: 48, internalImageLinks: 20, contentWordCount: 900 }).type, 'listing');
  assert.equal(
    C.pageType({ schemaTypes: ['Article'], internalContentLinks: 6, contentWordCount: 1800, datePublished: '2026-01-01' }).type,
    'article',
  );
  const page = (url, mine, type, v) => ({
    url,
    site: C.hostOf(url),
    mine,
    ok: true,
    indexable: true,
    typeAuto: type,
    title: '',
    h1: [],
    h2: [],
    topicTerms: [],
    values: v,
  });
  const art = { words: 2500, items: 5, cards: 0, intro: 2500, collection: false, author: true, sources: 6, stats: 30, h2: 9, speed: 100 };
  const hub = { words: 500, items: 60, cards: 30, intro: 500, collection: false, author: false, sources: 0, stats: 2, h2: 6, speed: 100 };
  const res = C.rescore({
    keyword: '',
    pages: [
      page('https://hub.test/stories', true, 'listing', hub),
      page('https://a.test/story', false, 'article', art),
      page('https://b.test/story', false, 'article', art),
    ],
  });
  const loss = k => res.beat.losses.some(l => l.k === k);
  // an article's length, author and sources are not held against the listing page
  assert.ok(!loss('words') && !loss('author') && !loss('sources') && !loss('stats'));
  // it is told what a listing page needs, and that the search shows articles
  assert.deepEqual(
    res.beat.standard.map(g => g.k),
    ['collection'],
  );
  assert.ok(res.typeMix.mismatch && res.recommendations[0].k === 'type');
  // the user can say it is an article after all
  const asArticle = C.rescore(res, { 'https://hub.test/stories': 'article' });
  assert.ok(asArticle.beat.losses.some(l => l.k === 'words'));
  assert.equal(asArticle.typeMix.mismatch, false);
});
