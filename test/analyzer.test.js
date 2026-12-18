'use strict';
/** The HTML analyzer: what it extracts from a page, and that large pages stay fast. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { analyzeHtml } = require('../src/core/analyzer');
const { DEFAULT_CONFIG } = require('../src/core/crawler');
const { countSentences, fleschReadingEase, errorMessage } = require('../src/core/utils');

const URL_ = 'https://site.example/dir/page';
const analyze = (html, headers = {}) => analyzeHtml(html, URL_, { headers, config: DEFAULT_CONFIG });
const page = (head, body) => `<!doctype html><html lang="en"><head>${head}</head><body>${body}</body></html>`;

test('extracts title, description, headings and language', () => {
  const { data } = analyze(
    page(
      '<title>  Hello world page title </title><meta name="description" content="A description.">',
      '<h1>Main heading</h1><h2>First</h2><h2>Second</h2><p>Some text here for words.</p>',
    ),
  );
  assert.equal(data.title, 'Hello world page title');
  assert.equal(data.titleLength, 22);
  assert.equal(data.titleCount, 1);
  assert.equal(data.metaDescription, 'A description.');
  assert.deepEqual(data.h1, ['Main heading']);
  assert.deepEqual(data.h2, ['First', 'Second']);
  assert.equal(data.h1Count, 1);
  assert.equal(data.lang, 'en');
  assert.ok(data.wordCount >= 5, 'counts the words of the paragraph');
});

test('resolves the canonical and reads robots directives from meta and header', () => {
  const meta = analyze(
    page('<title>T</title><link rel="canonical" href="/canon"><meta name="robots" content="noindex, nofollow">', '<p>x</p>'),
  ).data;
  assert.equal(meta.canonical, 'https://site.example/canon');
  assert.equal(meta.noindex, true);
  assert.equal(meta.nofollow, true);

  const header = analyze(page('<title>T</title>', '<p>x</p>'), { 'x-robots-tag': 'noindex' }).data;
  assert.equal(header.noindex, true);
  assert.equal(header.nofollow, false);

  const plain = analyze(page('<title>T</title>', '<p>x</p>')).data;
  assert.equal(plain.noindex, false);
  assert.equal(plain.canonical, '');
});

test('collects links with their attributes, skipping non-web schemes', () => {
  const { links } = analyze(
    page(
      '<title>T</title>',
      `
    <a href="/a">A link</a>
    <a href="other">relative</a>
    <a href="https://other.example/x" rel="nofollow" target="_blank">click here</a>
    <a href="mailto:hi@site.example">mail</a><a href="javascript:void(0)">js</a><a href="#top">top</a>`,
    ),
  );
  const byUrl = Object.fromEntries(links.map(l => [l.url, l]));
  assert.ok(byUrl['https://site.example/a']);
  assert.ok(byUrl['https://site.example/dir/other'], 'relative links resolve against the page URL');
  assert.equal(byUrl['https://site.example/a'].anchor, 'A link');
  assert.equal(byUrl['https://site.example/a'].nofollow, false);
  const ext = byUrl['https://other.example/x'];
  assert.equal(ext.nofollow, true);
  assert.equal(ext.nonDescriptive, true, '"click here" is a non-descriptive anchor');
  assert.equal(ext.targetBlankUnsafe, true, 'target=_blank without rel=noopener');
  assert.ok(!links.some(l => /^(mailto|javascript):/.test(l.url)));
});

test('reports images and missing alt text', () => {
  const { data, images } = analyze(
    page('<title>T</title>', '<img src="/i.png"><img src="/j.png" alt="J" width="10" height="10"><img src="/k.png" alt="">'),
  );
  assert.equal(data.imageCount, 3);
  assert.equal(data.imagesMissingAlt, 1);
  assert.equal(data.imagesEmptyAlt, 1);
  assert.deepEqual(
    images.map(i => i.url),
    ['https://site.example/i.png', 'https://site.example/j.png', 'https://site.example/k.png'],
  );
  assert.equal(images[0].altMissing, true);
  assert.equal(images[1].altMissing, false);
});

test('parses JSON-LD and reports blocks that are not valid JSON', () => {
  const { data } = analyze(
    page(
      `<title>T</title><script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"H"}</script>
     <script type="application/ld+json">{ not json </script>`,
      '<p>x</p>',
    ),
  );
  assert.ok(data.schemaTypes.includes('Article'));
  assert.equal(data.jsonLdErrors.length, 1);
});

test('counts sentences the way the readability score expects', () => {
  assert.equal(countSentences('One. Two! Three?'), 3);
  assert.equal(countSentences('No terminator here'), 0);
  assert.equal(countSentences('Version 1.2 is out. See example.com for more.'), 2, 'a dot inside a token does not end a sentence');
  assert.equal(countSentences('Wait... what?! Yes.'), 3);
  assert.equal(countSentences(''), 0);
  // it replaced this pattern (quadratic on long text) and must count exactly what it matched
  const original = t => (t.match(/[^.!?]+[.!?]+(\s|$)/g) || []).length;
  for (const odd of ['. . .', '...', 'a.b. c', ' . x.', 'Hi.  .', '?!', 'end.\n\nNext!\t', 'a . b ? c']) {
    assert.equal(countSentences(odd), original(odd), JSON.stringify(odd));
  }
  const text = Array.from({ length: 40 }, (_, i) => `This is sentence number ${i} of the sample text.`).join(' ');
  assert.equal(countSentences(text), 40);
  assert.equal(typeof fleschReadingEase(text), 'number');
});

test('large pages are analysed in linear time', () => {
  const words = n => Array.from({ length: n }, (_, i) => 'word' + (i % 977)).join(' ');
  // ~550 KB of ordinary text in a few very long paragraphs: took about a minute before the sentence counter was made linear
  const longText = page('<title>Long</title>', Array.from({ length: 8 }, () => `<p>${words(9000)}.</p>`).join(''));
  // one long unbroken string, as left behind by inlined data: took seconds in the e-mail check
  const unbroken = page('<title>Blob</title>', `<p>${'x'.repeat(256 * 1024)}</p>`);
  const t0 = Date.now();
  assert.equal(analyze(longText).data.title, 'Long');
  assert.equal(analyze(unbroken).data.title, 'Blob');
  const ms = Date.now() - t0;
  assert.ok(ms < 5000, `analysis took ${ms} ms`);
});

test('every failure has a message, so it cannot be mistaken for success', async () => {
  assert.equal(errorMessage(new Error('boom')), 'boom');
  // what a refused database connection looks like: no message of its own
  const refused = new AggregateError([new Error('connect ECONNREFUSED ::1:5440'), new Error('connect ECONNREFUSED 127.0.0.1:5440')]);
  assert.equal(refused.message, '');
  assert.equal(errorMessage(refused), 'connect ECONNREFUSED ::1:5440; connect ECONNREFUSED 127.0.0.1:5440');
  assert.equal(errorMessage(Object.assign(new Error(''), { code: 'ETIMEDOUT' })), 'ETIMEDOUT');
  assert.ok(errorMessage(undefined));
});
