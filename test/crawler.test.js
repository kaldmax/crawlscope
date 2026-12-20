'use strict';
/** Crawl engine behaviour: pause / resume / stop, limits, auth, JS redirects and checkpoints. */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fixture = require('./fixture-server');
const { Crawler } = require('../src/core/crawler');
const { finalize } = require('../src/core/issues');

let server;
let base;
test.before(async () => {
  server = await fixture.start(0);
  base = `http://localhost:${fixture.port()}`;
});
test.after(() => server.close());

const sleep = ms => new Promise(r => setTimeout(r, ms));
const doneUrls = c =>
  c.records
    .filter(r => r.state === 'done')
    .map(r => r.url)
    .sort();
const spider = (config, opts) => new Crawler({ startUrl: base + '/', checkExternal: false, ...config }, opts);
const list = (paths, config, opts) =>
  new Crawler({ mode: 'list', listUrls: paths.map(p => base + p), checkExternal: false, checkImages: false, ...config }, opts);
const get = (c, p) => c.byUrl.get(base + p);

/** Fails instead of hanging the test run when a crawl never finishes. */
function within(promise, ms, what) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} did not finish within ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function until(cond, ms = 5000) {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('condition not met in time');
    await sleep(10);
  }
}

test('pause then resume finishes the crawl', async () => {
  const reference = spider();
  await reference.start();

  const c = spider({ concurrency: 4, maxUrlsPerSecond: 40 });
  let doneEvents = 0;
  c.on('done', () => doneEvents++);
  const run = c.start();
  await until(() => c.stats().crawled >= 3);
  c.pause();
  await sleep(300); // every worker reaches the pause point
  assert.equal(c.state, 'paused');
  const crawledWhilePaused = c.stats().crawled;
  await sleep(200);
  assert.equal(c.stats().crawled, crawledWhilePaused, 'nothing is crawled while paused');
  c.resume();
  await within(run, 15000, 'the resumed crawl');
  assert.equal(c.state, 'finished');
  assert.equal(doneEvents, 1);
  assert.deepEqual(doneUrls(c), doneUrls(reference));
});

test('stop while paused ends the crawl', async () => {
  const c = spider({ concurrency: 4, maxUrlsPerSecond: 40 });
  let doneEvents = 0;
  c.on('done', () => doneEvents++);
  const run = c.start();
  await until(() => c.stats().crawled >= 3);
  c.pause();
  await sleep(300);
  c.stop();
  await within(run, 5000, 'the stopped crawl');
  assert.equal(c.state, 'stopped');
  assert.equal(doneEvents, 1);
  assert.ok(c.stats().queued > 0, 'the rest of the queue was left alone');
});

test('a body sent without Content-Length is cut off at the page size limit', async () => {
  // /huge streams about 2.6 MB with chunked encoding
  const capped = list(['/huge'], { maxPageSizeMb: 1 });
  await capped.start();
  assert.equal(get(capped, '/huge').status, 200);
  assert.equal(get(capped, '/huge').tooLarge, true);
  assert.equal(get(capped, '/huge').title, undefined, 'an oversized page is not analysed');
  assert.ok(finalize(capped).issues.some(i => i.id === 'page_too_large'));

  const allowed = list(['/huge'], { maxPageSizeMb: 15 });
  await allowed.start();
  assert.equal(get(allowed, '/huge').tooLarge, undefined);
  assert.equal(get(allowed, '/huge').title, 'Huge');
});

test('robots.txt is fetched for the crawled site but not for external hosts', async () => {
  const hits = { site: [], external: [] };
  // "localhost" and "127.0.0.1" are different hosts to the crawler
  const external = http.createServer((req, res) => {
    hits.external.push(req.url);
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<title>External</title>');
  });
  await new Promise(r => external.listen(0, '127.0.0.1', r));
  const externalUrl = `http://127.0.0.1:${external.address().port}/page`;
  const site = http.createServer((req, res) => {
    hits.site.push(req.url);
    if (req.url !== '/') {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`<html><head><title>Site</title></head><body><a href="${externalUrl}">out</a></body></html>`);
  });
  await new Promise(r => site.listen(0, 'localhost', r));
  try {
    const c = new Crawler({ startUrl: `http://localhost:${site.address().port}/`, checkExternal: true, crawlSitemaps: false });
    await c.start();
    assert.equal(c.byUrl.get(externalUrl).status, 200, 'the external link was checked');
    assert.ok(hits.site.includes('/robots.txt'));
    assert.deepEqual(hits.external, ['/page'], 'only the linked URL was requested on the external host');
  } finally {
    site.close();
    external.close();
  }
});

test('basic auth and custom headers reach the crawled site only', async () => {
  const open = list(['/members/']);
  await open.start();
  assert.equal(get(open, '/members/').status, 401);

  const { user, pass } = fixture.AUTH;
  const c = list(['/members/'], { basicAuthUser: user, basicAuthPass: pass, customHeaders: { 'X-Staging': 'yes' } });
  await c.start();
  assert.equal(get(c, '/members/').status, 200);
  assert.equal(get(c, '/members/').title, 'Members area for signed-in testers');

  // what JS rendering, screenshots and AI page fetches send
  const expected = 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64');
  assert.deepEqual(c.extraHeaders(base + '/members/page'), { 'X-Staging': 'yes', Authorization: expected });
  assert.deepEqual(c.extraHeaders('https://cdn.example.net/app.js'), {}, 'nothing is sent to other hosts');
});

test('a URL that changes after rendering is reported as a JavaScript redirect', async () => {
  const rendered = '<html><head><title>Rendered title</title></head><body><h1>Rendered</h1></body></html>';
  const renderPage = async url => {
    // the browser was sent to /about by a script on /js-redirect
    if (url.endsWith('/js-redirect')) return { html: rendered, loadedUrl: url, finalUrl: base + '/about' };
    // a server-side difference (loadedUrl already differs) is not a JavaScript redirect
    if (url.endsWith('/contact')) return { html: rendered, loadedUrl: base + '/contact-us', finalUrl: base + '/contact-us' };
    return { html: rendered, loadedUrl: url, finalUrl: url + '#section' };
  };
  const c = list(['/js-redirect', '/contact', '/faq'], { renderJs: true }, { renderPage });
  await c.start();

  const moved = get(c, '/js-redirect');
  assert.equal(moved.jsRedirectUrl, base + '/about');
  assert.equal(moved.title, 'Moved with JavaScript', 'analysed from its own raw HTML, not the destination');
  assert.ok(!moved.rendered);
  assert.ok(c.links.some(l => l.type === 'js-redirect' && l.from === moved.id && c.records[l.to].url === base + '/about'));

  assert.equal(get(c, '/contact').jsRedirectUrl, undefined);
  assert.equal(get(c, '/faq').jsRedirectUrl, undefined, 'a changed #fragment is not a redirect');
  assert.equal(get(c, '/faq').title, 'Rendered title');

  const issue = finalize(c).issues.find(i => i.id === 'js_redirect');
  assert.deepEqual(issue.urls, [moved.id]);
});

test('a checkpoint taken mid-crawl restores and resumes to the same result', async () => {
  const reference = spider();
  await reference.start();

  // rate limited, so some URLs are off the queue and waiting for a slot when the snapshot is taken
  const c = spider({ concurrency: 3, maxUrlsPerSecond: 40 });
  const run = c.start();
  await until(() => c.stats().crawled >= 6);
  const snapshot = JSON.parse(JSON.stringify(c.serialize()));
  c.stop();
  await run;
  assert.ok(snapshot.records.filter(r => r.state === 'done').length < doneUrls(reference).length, 'the snapshot is of an unfinished crawl');

  const restored = Crawler.restore(snapshot, {}, { resumable: true });
  assert.equal(restored.state, 'paused');
  const finished = new Promise(r => restored.once('done', r));
  restored.resume();
  await within(finished, 15000, 'the restored crawl');
  assert.equal(restored.state, 'finished');
  assert.deepEqual(doneUrls(restored), doneUrls(reference));
  assert.equal(restored.links.length, reference.links.length, 'no link is recorded twice');
});

test('a saved crawl opens as finished unless it is being recovered', async () => {
  const c = spider({ maxUrlsPerSecond: 40 });
  const run = c.start();
  await until(() => c.stats().crawled >= 3);
  const snapshot = JSON.parse(JSON.stringify(c.serialize()));
  c.stop();
  await run;

  assert.equal(Crawler.restore(snapshot).state, 'finished');

  // a recovered crawl that the user stops instead of resuming still reports that it is done
  const recovered = Crawler.restore(snapshot, {}, { resumable: true });
  let doneEvents = 0;
  recovered.on('done', () => doneEvents++);
  recovered.stop();
  assert.equal(recovered.state, 'stopped');
  assert.equal(doneEvents, 1);
});

test('signed-in crawl: sends the session cookie to the site only and skips log-out links', async () => {
  const fixture = require('./fixture-server');
  const base = `http://localhost:${fixture.port()}`;
  const { Crawler } = require('../src/core/crawler');
  // without a session the account area redirects to the login page
  const anon = new Crawler({ startUrl: base + '/account/', maxUrls: 20, checkExternal: false, crawlSitemaps: false });
  await anon.start();
  assert.equal(anon.records[0].status, 302);
  const c = new Crawler(
    { startUrl: base + '/account/', maxUrls: 20, checkExternal: false, crawlSitemaps: false },
    { cookiesFor: u => (new URL(u).hostname === 'localhost' ? 'sid=ok' : null) },
  );
  await c.start();
  const urls = c.records.map(r => r.url.replace(base, ''));
  assert.equal(c.records[0].status, 200);
  assert.ok(urls.includes('/account/orders'), 'pages behind the login are crawled');
  assert.ok(!fixture.requests.includes('GET /account/logout'), 'the log-out link is not followed');
  assert.equal(c.records.find(r => r.url.endsWith('/account/logout')).state, 'new');
  assert.equal(c.extraHeaders(base + '/x').Cookie, 'sid=ok');
  assert.equal(c.extraHeaders('https://other.example/x').Cookie, undefined);
  // the cookie is not in the saved crawl
  assert.ok(!JSON.stringify(c.serialize()).includes('sid=ok'));
  assert.equal(c.records[0].headers['set-cookie'], 'sid=(hidden: signed-in crawl)');
});

test('links to sites that block crawlers count as working without a request', async () => {
  const { Crawler, domainList } = require('../src/core/crawler');
  assert.deepEqual(domainList('https://t.me/x\nwww.LinkedIn.com, *.example.org\nnot a domain'), ['t.me', 'linkedin.com', 'example.org']);
  const c = new Crawler({ startUrl: 'https://site.test/' });
  assert.ok(c.isAssumedOk('https://t.me/forsadotco'));
  assert.ok(c.isAssumedOk('https://www.linkedin.com/company/x'));
  assert.ok(c.isAssumedOk('https://uk.linkedin.com/in/x'));
  assert.ok(!c.isAssumedOk('https://notlinkedin.com/'));
  assert.ok(!new Crawler({ startUrl: 'https://site.test/', assumeOkDomains: '' }).isAssumedOk('https://t.me/x'));
  // the link is recorded as working, with no request made
  const rec = { id: 0, url: 'https://t.me/forsadotco', internal: false, expected: 'page', state: 'new', status: null };
  c.records.push(rec);
  c.request = () => {
    throw new Error('no request should be made');
  };
  await c.process(rec);
  assert.equal(rec.status, 200);
  assert.ok(rec.assumedOk && /blocks crawlers/.test(rec.statusText));
});
