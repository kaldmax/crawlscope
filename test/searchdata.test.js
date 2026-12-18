'use strict';
/** Importing search data files, and keeping search data with the site it belongs to. */
const test = require('node:test');
const assert = require('node:assert/strict');
const searchData = require('../src/core/searchdata');
const { ctx, emptySearchData } = require('../src/main/state');
const { scopeSearchData, configHost } = require('../src/main/search-scope');

test('parseCsv handles quotes, embedded commas and newlines', () => {
  const { header, rows } = searchData.parseCsv('name,note\n"Smith, J","said ""hi"""\nplain,"two\nlines"\n');
  assert.deepEqual(header, ['name', 'note']);
  assert.deepEqual(rows, [
    { name: 'Smith, J', note: 'said "hi"' },
    { name: 'plain', note: 'two\nlines' },
  ]);
});

test('urlKey treats www, trailing slashes and host case as the same page', () => {
  const key = searchData.urlKey('https://site.example/blog/post');
  assert.equal(searchData.urlKey('https://WWW.Site.Example/blog/post/'), key);
  assert.equal(searchData.urlKey('/blog/post', 'https://site.example/'), key);
  assert.notEqual(searchData.urlKey('https://site.example/blog/post?page=2'), key);
  assert.notEqual(searchData.urlKey('https://other.example/blog/post'), key);
});

test('imports a Search Console pages export', () => {
  const csv = 'Top pages,Clicks,Impressions,CTR,Position\nhttps://site.example/a,10,100,10%,3.2\nhttps://site.example/b,0,50,0%,18\n';
  const imported = searchData.importFile('Pages.csv', Buffer.from(csv));
  assert.equal(imported.kind, 'gsc-pages');
  assert.equal(imported.count, 2);
  assert.deepEqual(imported.rows[0], { url: 'https://site.example/a', clicks: 10, impressions: 100, ctr: 10, position: 3.2 });
});

test('a file with unrecognised columns is reported, not guessed at', () => {
  const imported = searchData.importFile('notes.csv', Buffer.from('colour,size\nred,3\n'));
  assert.equal([].concat(imported)[0].kind, 'unknown');
});

test('parseKeywordList reads one keyword per line with an optional target page', () => {
  assert.deepEqual(searchData.parseKeywordList('seo tools\n\n  bedtime stories | https://x.example/stories \n'), [
    { keyword: 'seo tools', target: '' },
    { keyword: 'bedtime stories', target: 'https://x.example/stories' },
  ]);
});

test('configHost finds the host a crawl is about to visit', () => {
  assert.equal(configHost({ startUrl: 'https://Example.com/shop' }), 'example.com');
  assert.equal(configHost({ startUrl: 'example.com' }), 'example.com');
  assert.equal(configHost({ mode: 'sitemap', sitemapUrl: 'https://a.example/sitemap.xml', startUrl: 'https://b.example' }), 'a.example');
  assert.equal(configHost({ mode: 'list', listUrls: ['https://c.example/x', 'https://d.example/y'] }), 'c.example');
  assert.equal(configHost({}), '');
});

test('search data stays with its site and is dropped for a different one', () => {
  const load = () => {
    ctx.sdata = { gsc: { property: 'sc-domain:client-a.example' }, ga: null, imports: [{ name: 'Pages.csv' }] };
  };
  const reset = () => {
    ctx.sdata = emptySearchData();
    ctx.dataSite = '';
  };

  // data loaded before any crawl belongs to the first site crawled
  reset();
  load();
  scopeSearchData('client-a.example');
  assert.ok(ctx.sdata.gsc, 'kept for the first crawl');

  // re-crawls of the same site, its www host and its subdomains keep it
  for (const host of ['client-a.example', 'www.client-a.example', 'blog.client-a.example']) {
    scopeSearchData(host);
    assert.ok(ctx.sdata.gsc, `kept for ${host}`);
  }

  // a different site must start clean, so client A's data cannot end up in client B's crawl file
  scopeSearchData('client-b.example');
  assert.deepEqual(ctx.sdata, emptySearchData());

  // a host that merely ends with the same letters is a different site
  reset();
  load();
  scopeSearchData('a.example');
  scopeSearchData('data.example');
  assert.deepEqual(ctx.sdata, emptySearchData());

  // an unknown host changes nothing
  reset();
  load();
  scopeSearchData('client-a.example');
  scopeSearchData('');
  assert.ok(ctx.sdata.gsc);
  reset();
});
