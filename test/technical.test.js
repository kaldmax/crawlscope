'use strict';
/** Technical checks: soft 404s, crawl traps, parameters, pagination, infinite scroll, products, feeds, redirect maps, site logos. */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const T = require('../src/core/technical');
const { logoCandidates, imageType, findLogo } = require('../src/core/site-logo');
const { Crawler } = require('../src/core/crawler');
const { finalize } = require('../src/core/issues');

test('soft 404 wording, page numbers and crawl traps', () => {
  assert.ok(T.looksNotFound({ title: 'Page not found – Shop', h1: [] }));
  assert.ok(T.looksNotFound({ title: 'Shop', h1: ['الصفحة غير موجودة'] }));
  assert.ok(!T.looksNotFound({ title: 'Blue running shoes', h1: ['Blue running shoes'] }));

  assert.equal(T.pageNumber('https://x.com/shoes?page=3'), 3);
  assert.equal(T.pageNumber('https://x.com/blog/page/2/'), 2);
  assert.equal(T.pageNumber('https://x.com/shoes'), null);
  assert.equal(T.firstPageOf('https://x.com/shoes?page=3'), 'https://x.com/shoes');
  assert.equal(T.firstPageOf('https://x.com/shoes?color=red&page=3'), 'https://x.com/shoes?color=red');
  assert.equal(T.firstPageOf('https://x.com/blog/page/2/'), 'https://x.com/blog/');

  assert.match(T.trapReason('https://x.com/a/b/a/b/a/b/'), /repeats/);
  assert.match(T.trapReason('https://x.com/shop/shop/item'), /repeats "shop\/"/);
  assert.match(T.trapReason('https://x.com/p?a=1&b=2&c=3&d=4&e=5'), /5 parameters/);
  assert.match(T.trapReason('https://x.com/events?date=2026-12-01'), /calendar/);
  assert.equal(T.trapReason('https://x.com/blog/2026/12/my-post'), '');
  assert.equal(T.trapReason('https://x.com/shoes?page=2'), '');
});

test('parameter inventory and product report', () => {
  const rec = (id, url, extra = {}) => ({
    id,
    url,
    internal: true,
    state: 'done',
    kind: 'html',
    status: 200,
    indexable: true,
    inlinks: 1,
    ...extra,
  });
  const records = [
    rec(0, 'https://x.com/shoes?sort=price'),
    rec(1, 'https://x.com/shoes?sort=name', { indexable: false, canonical: 'https://x.com/shoes' }),
    rec(2, 'https://x.com/shoes?utm_source=mail'),
    rec(3, 'https://x.com/shoes?page=2'),
    rec(4, 'https://x.com/p/a', { schemaTypes: ['Product'], productPrice: '10', productAvailability: 'https://schema.org/OutOfStock' }),
    rec(5, 'https://x.com/p/b', { schemaTypes: ['Product'], productPrice: '12', productAvailability: 'Discontinued' }),
    rec(6, 'https://x.com/p/c', { schemaTypes: ['Product'], productPrice: '15', productAvailability: 'InStock' }),
    rec(7, 'https://x.com/p/d', { schemaTypes: ['Product'], productPrice: '15' }),
  ];
  const inv = T.paramInventory(records);
  const sort = inv.find(p => p.name === 'sort');
  assert.equal(sort.kind, 'sort');
  assert.equal(sort.urls, 2);
  assert.equal(sort.values, 2);
  assert.equal(sort.indexable, 1);
  assert.equal(sort.canonicalised, 1);
  assert.equal(inv.find(p => p.name === 'utm_source').kind, 'tracking');
  assert.equal(inv.find(p => p.name === 'page').kind, 'pagination');

  const P = T.productReport(records);
  assert.equal(P.products, 4);
  assert.equal(P.inStock, 1);
  assert.deepEqual(
    P.outOfStock.map(r => r.url),
    ['https://x.com/p/a'],
  );
  assert.deepEqual(
    P.discontinued.map(r => r.url),
    ['https://x.com/p/b'],
  );
  assert.deepEqual(
    P.noAvailability.map(r => r.url),
    ['https://x.com/p/d'],
  );
});

test('reads XML and CSV product feeds and compares them with the pages', () => {
  const xml = `<?xml version="1.0"?><rss xmlns:g="http://base.google.com/ns/1.0"><channel>
    <item><g:id>A1</g:id><title><![CDATA[Shoe & sock]]></title><link>https://x.com/p/a</link><g:price>10.00 USD</g:price><g:availability>in_stock</g:availability></item>
    <item><g:id>B2</g:id><g:title>Hat</g:title><g:link>https://x.com/p/b</g:link><g:price>1.299,00 EUR</g:price><g:availability>out_of_stock</g:availability></item>
    <item><g:id>C3</g:id><g:title>Gone</g:title><g:link>https://x.com/p/missing</g:link><g:price>5 USD</g:price></item>
  </channel></rss>`;
  const items = T.parseFeed(xml);
  assert.equal(items.length, 3);
  assert.equal(items[0].title, 'Shoe & sock');
  assert.equal(items[0].priceValue, 10);
  assert.equal(items[1].priceValue, 1299);
  assert.equal(items[1].currency, 'EUR');

  const csv = 'id,title,link,price,availability\nA1,"Shoe, blue",https://x.com/p/a,10.00 USD,in stock\n';
  const c = T.parseFeed(csv);
  assert.equal(c.length, 1);
  assert.equal(c[0].title, 'Shoe, blue');
  assert.equal(T.parseFeed('id\tlink\tprice\nA1\thttps://x.com/p/a\t10 USD\n')[0].priceValue, 10);

  const page = (url, extra) => ({ url, state: 'done', status: 200, indexable: true, kind: 'html', schemaTypes: ['Product'], ...extra });
  const report = T.compareFeed(items, [
    page('https://x.com/p/a', { productPrice: '12.00', productAvailability: 'https://schema.org/InStock' }),
    page('https://x.com/p/b', { productPrice: '1299', productAvailability: 'InStock', indexable: false, indexabilityStatus: 'noindex' }),
  ]);
  assert.equal(report.items, 3);
  assert.equal(report.priceMismatch, 1);
  assert.equal(report.availabilityMismatch, 1);
  assert.equal(report.notIndexable, 1);
  assert.equal(report.notCrawled, 1);
  assert.equal(report.ok, 0);
});

test('checks a redirect map hop by hop', async () => {
  const rows = T.parseRedirectMap(
    'old,new\nhttps://old.test/a, https://new.test/a\nhttps://old.test/b\thttps://new.test/b\nhttps://old.test/c -> /c-new\nhttps://old.test/d,https://new.test/d\nhttps://old.test/e,https://new.test/e\nhttps://old.test/loop',
  );
  assert.equal(rows.length, 6);
  assert.equal(rows[2].to, 'https://old.test/c-new');
  const web = {
    'https://old.test/a': { status: 301, location: 'https://new.test/a' },
    'https://new.test/a': { status: 200 },
    'https://old.test/b': { status: 302, location: 'https://new.test/b' },
    'https://new.test/b': { status: 200 },
    'https://old.test/c': { status: 301, location: '/c-mid' },
    'https://old.test/c-mid': { status: 301, location: '/c-new' },
    'https://old.test/c-new': { status: 200 },
    'https://old.test/d': { status: 200 },
    'https://old.test/e': { status: 301, location: 'https://new.test/other' },
    'https://new.test/other': { status: 404 },
    'https://old.test/loop': { status: 301, location: 'https://old.test/loop2' },
    'https://old.test/loop2': { status: 301, location: 'https://old.test/loop' },
  };
  let calls = 0;
  const res = await T.checkRedirects(rows, async u => (calls++, web[u] || { status: 404 }), { concurrency: 3, onProgress: () => {} });
  const by = u => res.find(r => r.from === u);
  assert.ok(by('https://old.test/a').ok);
  assert.ok(by('https://old.test/b').problems.some(p => /temporary/.test(p)));
  assert.ok(by('https://old.test/c').problems.some(p => /2 redirects in a chain/.test(p)));
  assert.equal(by('https://old.test/c').final, 'https://old.test/c-new');
  assert.ok(by('https://old.test/d').problems.some(p => /does not redirect/.test(p)));
  const e = by('https://old.test/e');
  assert.ok(e.problems.some(p => /different URL/.test(p)));
  assert.ok(e.problems.some(p => /final URL returns 404/.test(p)));
  assert.ok(by('https://old.test/loop').problems.includes('redirect loop'));
  const s = T.redirectSummary(res);
  assert.equal(s.total, 6);
  assert.equal(s.ok, 1);
  assert.ok(calls >= 12);
});

test('the logo in the page header comes before app icons, and image proxies give the original', () => {
  const html = `<link rel="apple-touch-icon" href="/apple-icon.png">
    <script type="application/ld+json">{"@type":"Organization","logo":"https://x.com/logo.png"}</script>
    <header><a href="/"><img alt="Brand" class="h-10" src="/_next/image?url=%2Fbrand-logo.png&amp;w=640&amp;q=75"></a></header>`;
  assert.deepEqual(
    logoCandidates(html, 'https://x.com/').map(c => c.url),
    ['https://x.com/logo.png', 'https://x.com/brand-logo.png', 'https://x.com/apple-icon.png', 'https://x.com/favicon.ico'],
  );
});

test('finds a site logo: structured data, touch icon, favicon', async () => {
  const html = `<link rel="icon" href="/f.png" sizes="32x32"><link rel="apple-touch-icon" href="/t.png">
    <script type="application/ld+json">{"@graph":[{"@type":"Organization","logo":{"url":"/logo.png"}}]}</script>`;
  assert.deepEqual(
    logoCandidates(html, 'https://x.com/').map(c => c.url),
    ['https://x.com/logo.png', 'https://x.com/t.png', 'https://x.com/f.png', 'https://x.com/favicon.ico'],
  );
  assert.equal(imageType('', Buffer.from([0x89, 0x50, 0x4e, 0x47])), 'image/png');
  assert.equal(imageType('text/html', Buffer.from('<html>')), '');
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  // the structured-data logo is missing, so the touch icon is used
  const get = async u =>
    u === 'https://x.com/'
      ? { status: 200, contentType: 'text/html', body: Buffer.from(html) }
      : u === 'https://x.com/t.png'
        ? { status: 200, contentType: 'image/png', body: png }
        : { status: 404, body: Buffer.alloc(0) };
  const r = await findLogo('x.com', get);
  assert.equal(r.source, 'https://x.com/t.png');
  assert.match(r.dataUrl, /^data:image\/png;base64,/);
  assert.equal(await findLogo('x.com', async () => ({ status: 404, body: Buffer.alloc(0) })), null);
});

/* ---- a small site with the problems these checks look for ---- */
const page = (title, body, head = '') =>
  `<!doctype html><html><head><title>${title}</title>${head}</head><body><h1>${title}</h1>${body}<p>${'Plenty of real words about this subject here. '.repeat(30)}</p></body></html>`;
const NOT_FOUND = `<!doctype html><html><head><title>Oops</title></head><body><h1>Sorry</h1><p>We looked everywhere but this address leads nowhere on our shop today.</p></body></html>`;
const product = (name, availability) =>
  page(
    name,
    '',
    `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'Product', name, offers: { '@type': 'Offer', price: '9.99', priceCurrency: 'USD', availability: `https://schema.org/${availability}` } })}</script>`,
  );
const SITE = {
  '/': page(
    'Home',
    '<a href="/list">List</a><a href="/feed">Feed</a><a href="/old-item">Old</a><a href="/p/out">Out</a><a href="/p/gone">Gone</a><a href="/p/ok">Ok</a><a href="/a/b/a/b/a/b/">Loop</a><a href="/missing-thing">Broken link</a>',
  ),
  '/list': page('List', '<a href="/list?page=2">2</a>'),
  '/list?page=2': page('List page 2', '', '<meta name="robots" content="noindex"><link rel="next" href="/list?page=3">'),
  '/list?page=3': page('List page 3', '', '<link rel="canonical" href="/list">'),
  '/feed': page('Feed', '<div class="items"></div><button class="js-more">Load more</button>'),
  '/old-item': page('Page not found', ''),
  '/p/out': product('Out shoe', 'OutOfStock'),
  '/p/gone': product('Gone shoe', 'Discontinued'),
  '/p/ok': product('Ok shoe', 'InStock'),
  '/a/b/a/b/a/b/': page('Loop', ''),
};

test('a crawl finds soft 404s, traps, pagination, load-more and product problems', async () => {
  const server = http.createServer((req, res) => {
    const body = SITE[req.url];
    if (req.url === '/robots.txt' || req.url === '/llms.txt' || req.url.startsWith('/sitemap')) {
      res.writeHead(404);
      return res.end();
    }
    // every unknown URL answers 200 with the shop's "not found" page: a soft 404 site
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(body || NOT_FOUND);
  });
  await new Promise(r => server.listen(0, r));
  const base = `http://localhost:${server.address().port}`;
  try {
    const c = new Crawler({ startUrl: base + '/', checkExternal: false, checkImages: false, maxUrls: 50 });
    await c.start();
    assert.equal(c.site.notFoundProbe.status, 200);
    const res = finalize(c);
    const ids = id => {
      const i = res.issues.find(x => x.id === id);
      return i ? i.urls.map(u => c.records[u].url.replace(base, '')).sort() : [];
    };
    const flags = res.issues.filter(i => i.siteWide).map(i => i.id);
    assert.ok(flags.includes('soft_404_site'));
    // by its title, and by looking like the site's "not found" page
    assert.deepEqual(ids('soft_404'), ['/missing-thing', '/old-item']);
    assert.ok(ids('crawl_trap').includes('/a/b/a/b/a/b/'));
    assert.deepEqual(ids('pag_noindex'), ['/list?page=2']);
    assert.deepEqual(ids('pag_canonical_first'), ['/list?page=3']);
    assert.deepEqual(ids('pag_next_not_linked'), ['/list?page=2']);
    assert.deepEqual(ids('infinite_scroll'), ['/feed']);
    assert.deepEqual(ids('prod_out_of_stock'), ['/p/out']);
    assert.deepEqual(ids('prod_discontinued'), ['/p/gone']);
    assert.equal(res.technical.products.products, 3);
    assert.equal(res.technical.probe.status, 200);
    assert.ok(res.technical.params.some(p => p.name === 'page'));
  } finally {
    server.close();
  }
});
