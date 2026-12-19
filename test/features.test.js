'use strict';
const test = require('node:test');
const assert = require('node:assert');
const zlib = require('zlib');
const { analyzeHtml } = require('../src/core/analyzer');
const { testRobots } = require('../src/core/robots');
const { buildSitemapXml } = require('../src/core/export');
const { buildXlsx } = require('../src/core/xlsx');
const { issueLinkRows } = require('../src/core/issues');

const page = (html, config = {}) => analyzeHtml(html, 'https://e.com/p', { config });

test('XPath extraction: nodes, attributes, counts and bad expressions', () => {
  const html =
    '<html><body><h2>A</h2><h2>B</h2><span itemprop="sku">SKU-9</span><a href="/x">x</a><img src=a.png><img src=b.png></body></html>';
  const { data } = page(html, {
    customExtraction: [
      { name: 'h2', type: 'xpath', selector: '//h2' },
      { name: 'sku', type: 'xpath', selector: '//span[@itemprop="sku"]' },
      { name: 'imgs', type: 'xpath', selector: 'count(//img)' },
      { name: 'href', type: 'xpath', selector: '//a/@href' },
      { name: 'bad', type: 'xpath', selector: '//[' },
    ],
  });
  assert.strictEqual(data.custom['extract:h2'], 'A | B');
  assert.strictEqual(data.custom['extract:sku'], 'SKU-9');
  assert.strictEqual(data.custom['extract:imgs'], '2');
  assert.strictEqual(data.custom['extract:href'], '/x');
  assert.strictEqual(data.custom['extract:bad'], '[invalid selector]');
});

test('robots.txt tester names the deciding rule per bot', () => {
  const rows = testRobots({
    text: 'User-agent: *\nDisallow: /admin/\n\nUser-agent: GPTBot\nDisallow: /\n',
    urls: ['https://e.com/admin/x', 'https://e.com/blog'],
    agents: ['Googlebot', 'GPTBot'],
  });
  const get = (u, a) => rows.find(r => r.url.endsWith(u) && r.agent === a);
  assert.deepStrictEqual([get('/admin/x', 'Googlebot').allowed, get('/admin/x', 'Googlebot').rule], [false, 'Disallow: /admin/']);
  assert.strictEqual(get('/blog', 'Googlebot').allowed, true);
  assert.strictEqual(get('/blog', 'GPTBot').allowed, false);
});

test('product price / SKU from JSON-LD and Microdata; RDFa format detected', () => {
  const a = page(
    '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Shoe","sku":"S1","brand":{"@type":"Brand","name":"Acme"},"offers":{"@type":"Offer","price":"49.90","priceCurrency":"SAR","availability":"https://schema.org/InStock"}}</script><div vocab="https://schema.org/" typeof="Event"></div>',
  ).data;
  assert.deepStrictEqual(
    [a.productPrice, a.productCurrency, a.productSku, a.productBrand, a.productAvailability],
    ['49.90', 'SAR', 'S1', 'Acme', 'InStock'],
  );
  assert.deepStrictEqual(a.sdFormats, ['JSON-LD', 'RDFa']);
  const b = page(
    '<div itemscope itemtype="https://schema.org/Product"><meta itemprop="sku" content="H-2"><div itemprop="offers" itemscope itemtype="https://schema.org/Offer"><span itemprop="price" content="12.00">12</span><meta itemprop="priceCurrency" content="USD"></div></div>',
  ).data;
  assert.deepStrictEqual([b.productPrice, b.productCurrency, b.productSku], ['12.00', 'USD', 'H-2']);
});

test('links: position on the page; Cloudflare email links are not crawled', () => {
  const r = page(
    '<nav><a href="/menu">Menu</a></nav><main><a href="/in">In</a><a href="/cdn-cgi/l/email-protection#x">[email protected]</a></main><footer><a href="/f">F</a></footer>',
  );
  assert.deepStrictEqual(
    r.links.map(l => [new URL(l.url).pathname, l.where]),
    [
      ['/menu', 'Navigation'],
      ['/in', 'Content'],
      ['/f', 'Footer'],
    ],
  );
  assert.strictEqual(r.data.emailProtectionLinks, 1);
});

test('sitemap: images, change frequency, priority and URL filters', () => {
  const p = (url, depth, extra) => ({ internal: true, kind: 'html', status: 200, indexable: true, url, depth, ...extra });
  const xml = buildSitemapXml(
    [
      p('https://e.com/', 0, { images: [{ url: 'https://e.com/a.jpg' }, { url: 'https://e.com/i.svg' }] }),
      p('https://e.com/blog/x', 2),
      p('https://e.com/tag/y', 1),
    ],
    {
      images: true,
      changefreq: 'auto',
      priority: true,
      exclude: '/tag/',
    },
  );
  assert.match(xml, /xmlns:image=/);
  assert.match(xml, /<image:loc>https:\/\/e\.com\/a\.jpg<\/image:loc>/);
  assert.doesNotMatch(xml, /i\.svg|tag\/y/);
  assert.match(xml, /<changefreq>daily<\/changefreq>\s*<priority>1\.0<\/priority>/);
  assert.match(xml, /blog\/x<\/loc>\s*<changefreq>monthly<\/changefreq>\s*<priority>0\.6<\/priority>/);
});

test('xlsx: a valid zip with the workbook, sheets and typed cells', () => {
  const buf = buildXlsx([
    {
      name: 'URLs',
      rows: [
        ['Address', 'Status'],
        ['https://e.com/', 200],
      ],
    },
  ]);
  assert.strictEqual(buf.readUInt32LE(0), 0x04034b50);
  // read the entries back
  const names = [];
  let off = 0;
  const files = {};
  while (buf.readUInt32LE(off) === 0x04034b50) {
    const comp = buf.readUInt32LE(off + 18);
    const nlen = buf.readUInt16LE(off + 26);
    const name = buf.slice(off + 30, off + 30 + nlen).toString();
    const data = zlib.inflateRawSync(buf.slice(off + 30 + nlen, off + 30 + nlen + comp)).toString();
    names.push(name);
    files[name] = data;
    off += 30 + nlen + comp;
  }
  assert.ok(names.includes('xl/workbook.xml') && names.includes('xl/worksheets/sheet1.xml'));
  assert.match(files['xl/worksheets/sheet1.xml'], /<c r="B2"><v>200<\/v><\/c>/);
  assert.match(files['xl/worksheets/sheet1.xml'], /<t xml:space="preserve">https:\/\/e\.com\/<\/t>/);
});

test('issue link rows: where each broken link is, and who links to a 404', () => {
  const records = [
    { id: 0, url: 'https://e.com/', internal: true, kind: 'html', status: 200, state: 'done' },
    { id: 1, url: 'https://e.com/gone', internal: true, kind: 'html', status: 404, state: 'done', statusText: 'Not Found' },
    { id: 2, url: 'https://e.com/ok', internal: true, kind: 'html', status: 200, state: 'done' },
  ];
  const links = [
    { from: 0, to: 1, type: 'hyperlink', anchor: 'Old page', where: 'Content' },
    { from: 0, to: 2, type: 'hyperlink', anchor: 'Fine', where: 'Navigation' },
  ];
  const src = issueLinkRows('broken_links', records, links, [0]);
  assert.strictEqual(src.mode, 'source');
  assert.deepStrictEqual(
    src.rows.map(r => [r.fromUrl, r.toUrl, r.status, r.anchor, r.where]),
    [['https://e.com/', 'https://e.com/gone', 404, 'Old page', 'Content']],
  );
  const tgt = issueLinkRows('resp_4xx', records, links, [1]);
  assert.strictEqual(tgt.mode, 'target');
  assert.strictEqual(tgt.rows[0].fromUrl, 'https://e.com/');
  assert.strictEqual(issueLinkRows('title_missing', records, links, [0]), null);
});

test('segments: folder grouping, language folders and named rules', () => {
  const S = require('../src/core/segments');
  const auto = S.segmenter('', 'https://e.com/');
  assert.deepStrictEqual(
    ['https://e.com/', 'https://e.com/about', 'https://e.com/en/stories/x', 'https://e.com/blog/a/b', 'https://other.com/x'].map(auto),
    ['Home', 'Root pages', '/en/stories/', '/blog/', 'External'],
  );
  const named = S.segmenter('Blog: ^/blog/\nShop: /products?/', 'https://e.com/');
  assert.deepStrictEqual(['https://e.com/blog/a', 'https://e.com/product/1', 'https://e.com/x'].map(named), ['Blog', 'Shop', 'Other']);
  assert.strictEqual(S.parseRules('bad: (').errors.length, 1);
  const sum = S.summarize(
    [
      { url: 'https://e.com/blog/a', internal: true, kind: 'html', status: 200, indexable: true, wordCount: 100, issues: ['x'] },
      { url: 'https://e.com/blog/b', internal: true, kind: 'html', status: 404, indexable: false, wordCount: 0, issues: [] },
    ],
    named,
  );
  assert.deepStrictEqual([sum[0].name, sum[0].pages, sum[0].indexablePct, sum[0].errors, sum[0].withIssues], ['Blog', 2, 50, 1, 1]);
});

test('spelling: real typos only, not names, jargon, British spellings or code', () => {
  const sp = require('../src/core/spelling');
  const r = sp.checkSpelling([
    'Haddota helps children recieve calm. We definately read togther every night, teh end.',
    'The café sells yoghurt. Read the oesophageal and paediatric guide at haddota.com or hi@x.com; risperidone and pre-exposure care.',
    'x'.repeat(5000),
  ]);
  assert.deepStrictEqual(r.words.map(w => [w.word, w.near]).sort(), [
    ['definately', 'definitely'],
    ['recieve', 'receive'],
    ['teh', 'the'],
    ['togther', 'together'],
  ]);
  assert.strictEqual(sp.isEnglishPage('ar', 'the and of'), false);
  const recs = ['a', 'b', 'c', 'd', 'e'].map(id => ({
    spellingChecked: true,
    spellingWords: [{ word: 'acmeword', count: 1 }],
    spellingErrors: 1,
    id,
  }));
  assert.deepStrictEqual(sp.siteVocabulary(recs), [{ word: 'acmeword', pages: 5 }]);
  assert.strictEqual(recs[0].spellingErrors, 0);
});

test('topics: clusters, competing pages and link opportunities', () => {
  const T = require('../src/core/topics');
  const mk = (id, title, text, extra = {}) => ({
    id,
    url: 'https://e.com/' + id,
    state: 'done',
    internal: true,
    kind: 'html',
    status: 200,
    indexable: true,
    inlinks: 1,
    linkScore: 10,
    title,
    topicTerms: T.pageTerms({ title, h1: title, text }),
    ...extra,
  });
  const recs = [
    mk(0, 'Bedtime stories for toddlers', 'bedtime stories toddlers sleep routine calm night reading', { linkScore: 90, inlinks: 40 }),
    mk(1, 'Short bedtime stories for toddlers', 'bedtime stories toddlers sleep short night reading calm'),
    mk(2, 'Healthy breakfast recipes', 'breakfast recipes oats eggs fruit healthy morning'),
    mk(3, 'Quick breakfast recipes', 'breakfast recipes quick oats eggs toast morning'),
    mk(4, 'Garden tools guide', 'garden tools spade rake hoe soil planting'),
    mk(5, 'Bedtime stories page 2', 'bedtime stories toddlers sleep routine calm night reading', { url: 'https://e.com/s?page=2' }),
  ];
  const out = T.analyzeTopics(recs, [{ from: 0, to: 5, type: 'hyperlink' }]);
  assert.ok(out.clusters.length >= 2);
  assert.strictEqual(recs[0].topicCluster, recs[1].topicCluster);
  assert.notStrictEqual(recs[0].topicCluster, recs[2].topicCluster);
  assert.ok(
    out.pairs.some(p => [p.a, p.b].sort().join() === '0,1'),
    'the two bedtime pages compete',
  );
  assert.ok(!out.pairs.some(p => p.a === 5 || p.b === 5), 'pagination is not competition');
  assert.ok(
    (recs[1].linkOpps || []).some(o => o.id === 0),
    'the strong page should link to its weak sibling',
  );
  assert.deepStrictEqual(T.tokens('قصص فلسطين للأطفال'), ['قصص', 'فلسطين', 'اطفال']);
});

test('grammar: language codes and text size limits', () => {
  const Module = require('module');
  const orig = Module._load;
  Module._load = function (req, ...a) {
    if (req === 'electron') return { app: { getPath: () => require('os').tmpdir() }, safeStorage: { isEncryptionAvailable: () => false } };
    return orig.call(this, req, ...a);
  };
  try {
    const g = require('../src/main/grammar');
    assert.deepStrictEqual(['en', 'en-GB', 'en_us', 'ar', 'pt-BR', ''].map(g.langCode), ['en', 'en-GB', 'en-US', 'ar', 'pt-BR', 'auto']);
    const { text, cut } = g.joinBlocks(Array.from({ length: 400 }, () => 'x'.repeat(100)));
    assert.ok(text.length <= 18000 && cut);
  } finally {
    Module._load = orig;
  }
});

test('rendering: what JavaScript changed between the HTML and the rendered page', () => {
  const { analyzeHtml } = require('../src/core/analyzer');
  const { renderDiff, parseCustomJs } = require('../src/core/crawler');
  const raw = analyzeHtml(
    '<html><head><title>Loading</title><meta name="robots" content="noindex"></head><body><div id="root"></div></body></html>',
    'https://e.com/',
  );
  const ren = analyzeHtml(
    '<html><head><title>Bedtime stories</title><link rel="canonical" href="https://e.com/"></head><body><h1>Stories</h1><a href="/a">A</a><a href="/b">B</a></body></html>',
    'https://e.com/',
  );
  const d = renderDiff(raw, ren);
  assert.deepStrictEqual(Object.keys(d.changed).sort(), ['canonical', 'h1', 'metaRobots', 'title']);
  assert.strictEqual(d.changed.metaRobots.raw, 'noindex');
  assert.strictEqual(d.jsOnlyLinks, 2);
  const js = parseCustomJs({ customJsText: '// name: Forms\nreturn document.forms.length;\n\n// name: Empty\n\n//name:Cards\nreturn 1;' });
  assert.deepStrictEqual(
    js.map(s => s.name),
    ['Forms', 'Cards'],
  );
});

test('rendering: unused JavaScript bytes from V8 block coverage', () => {
  const { usedJsBytes } = (() => {
    const Module = require('module');
    const orig = Module._load;
    Module._load = function (req, ...a) {
      return req === 'electron' ? {} : orig.call(this, req, ...a);
    };
    try {
      return require('../src/main/js-renderer');
    } finally {
      Module._load = orig;
    }
  })();
  // a 100-byte script: the whole script ran, but a 40-byte function inside it never did
  const fns = [{ ranges: [{ startOffset: 0, endOffset: 100, count: 1 }] }, { ranges: [{ startOffset: 30, endOffset: 70, count: 0 }] }];
  assert.strictEqual(usedJsBytes(fns, 100), 60);
});

test('AMP: required markup and the AMP pair', () => {
  const { analyzeHtml } = require('../src/core/analyzer');
  const good = analyzeHtml(
    '<html amp><head><meta charset="utf-8"><script async src="https://cdn.ampproject.org/v0.js"></script><link rel="canonical" href="https://e.com/a"><meta name="viewport" content="width=device-width"><style amp-boilerplate>body{}</style></head><body>Hi</body></html>',
    'https://e.com/amp/a',
  ).data;
  assert.strictEqual(good.isAmp, true);
  assert.deepStrictEqual(good.ampProblems, []);
  const bad = analyzeHtml('<html ⚡><head><script src="/app.js"></script></head><body>Hi</body></html>', 'https://e.com/amp/b').data;
  assert.ok(bad.ampProblems.length >= 5);
  assert.ok(bad.ampProblems.some(p => /custom JavaScript/.test(p)));
  const page = analyzeHtml('<html><head><link rel="amphtml" href="/amp/a"></head><body>x</body></html>', 'https://e.com/a').data;
  assert.strictEqual(page.amphtml, 'https://e.com/amp/a');
  assert.strictEqual(page.isAmp, false);
});

test('logs: formats, bots, fake bots and joining to the crawl', () => {
  const L = require('../src/core/logs');
  const G = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
  const lines = [
    `66.249.66.1 - - [10/Dec/2026:10:00:00 +0000] "GET /a HTTP/1.1" 200 10 "-" "${G}"`,
    `66.249.66.1 - - [11/Dec/2026:10:00:00 +0000] "GET /a HTTP/1.1" 200 10 "-" "${G}"`,
    `66.249.66.1 - - [11/Dec/2026:11:00:00 +0000] "GET /old HTTP/1.1" 301 0 "-" "${G}"`,
    `66.249.66.1 - - [11/Dec/2026:12:00:00 +0000] "GET /orphan HTTP/1.1" 200 10 "-" "${G}"`,
    `66.249.66.1 - - [11/Dec/2026:12:00:00 +0000] "GET /gone HTTP/1.1" 404 10 "-" "${G}"`,
    `9.9.9.9 - - [11/Dec/2026:12:00:00 +0000] "GET /b HTTP/1.1" 200 10 "-" "${G}"`,
    `1.1.1.1 - - [11/Dec/2026:12:00:00 +0000] "GET /a HTTP/1.1" 200 10 "-" "Mozilla/5.0 ClaudeBot/1.0"`,
    `2.2.2.2 - - [11/Dec/2026:12:00:00 +0000] "GET /a HTTP/1.1" 200 10 "-" "Mozilla/5.0 Safari"`,
  ];
  const data = L.parseLogText(lines.join('\n'), 'access.log');
  assert.strictEqual(data.files[0].format, 'Combined (Nginx/Apache)');
  assert.deepStrictEqual([data.botHits, data.humanHits], [7, 1]);
  data.verify = { 'googlebot 66.249.66.1': 'verified', 'googlebot 9.9.9.9': 'fake' };
  const rec = (id, path, extra) => ({
    id,
    url: 'https://e.com' + path,
    internal: true,
    kind: 'html',
    status: 200,
    indexable: true,
    state: 'done',
    ...extra,
  });
  const records = [rec(0, '/a'), rec(1, '/b'), rec(2, '/c'), rec(3, '/old', { status: 301, indexable: false })];
  const s = L.applyLogs(records, { host: 'e.com', searchData: { logs: data } });
  assert.deepStrictEqual([records[0].logGoogle, records[0].logAi, records[0].logLastGoogle], [2, 1, '2026-12-11']);
  assert.strictEqual(records[1].logGoogle, undefined, 'hits from a fake Googlebot are left out');
  assert.strictEqual(records[2].logGoogle, undefined);
  assert.deepStrictEqual([s.pagesTotal, s.pagesGoogle], [3, 1]);
  assert.deepStrictEqual(
    s.logOnly.map(u => u.url),
    ['https://e.com/orphan'],
  );
  assert.deepStrictEqual(s.waste.map(w => w.why).sort(), ['clientError', 'redirect']);
  assert.strictEqual(s.fakeHits, 1);
  const claude = s.bots.find(b => b.id === 'claudebot');
  assert.deepStrictEqual([claude.verifiable, claude.unknown], [false, 1]);
  // other formats
  const w3c = L.parseLogText(
    '#Fields: date time c-ip cs-method cs-uri-stem cs-uri-query sc-status cs(User-Agent)\n2026-12-10 01:00:00 1.2.3.4 GET /x a=1 200 Mozilla/5.0+(compatible;+bingbot/2.0)',
    'iis.log',
  );
  assert.deepStrictEqual(Object.keys(w3c.urls), [' /x?a=1']);
  const json = L.parseLogText(
    JSON.stringify({
      ClientIP: '1.2.3.4',
      ClientRequestHost: 'e.com',
      ClientRequestURI: '/y',
      ClientRequestUserAgent: 'GPTBot/1.2',
      EdgeResponseStatus: 200,
      EdgeStartTimestamp: 1796000000000000000,
    }),
    'cf.json',
  );
  assert.deepStrictEqual([json.files[0].format, Object.keys(json.bots)[0]], ['JSON lines', 'gptbot']);
});

test('logs: bot IP ranges (IPv4 and IPv6)', () => {
  const Module = require('module');
  const orig = Module._load;
  Module._load = function (req, ...a) {
    return req === 'electron' ? {} : orig.call(this, req, ...a);
  };
  try {
    const { cidrMatcher } = require('../src/main/logs-verify');
    const m = cidrMatcher(['66.249.64.0/27', '2001:4860:4801:10::/64']);
    assert.deepStrictEqual(['66.249.64.31', '66.249.64.32', '2001:4860:4801:10::abcd', '2001:4860:4801:11::1', 'nonsense'].map(m), [
      true,
      false,
      true,
      false,
      false,
    ]);
  } finally {
    Module._load = orig;
  }
});
