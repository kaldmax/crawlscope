'use strict';
/** A small local website with deliberate SEO / GEO / AEO issues, for testing. */
const http = require('http');

const layout = (title, body, head = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>${head}</head>
<body><header><nav><a href="/">Home</a> <a href="/about">About us</a> <a href="/contact">Contact</a> <a href="/blog/">Blog</a></nav></header>
<main>${body}</main><footer><a href="/privacy">Privacy</a></footer></body></html>`;

const longText = seed =>
  Array.from(
    { length: 12 },
    (_, i) =>
      `<p>Paragraph ${i} about crawling ${seed}. Search engines discover pages by following links, and in 2025 about 58% of searches ended without a click. Good site architecture helps crawlers reach every page quickly and helps users too.</p>`,
  ).join('\n');

const pages = {
  '/': () =>
    layout(
      'CrawlScope Test Site – Home of SEO testing examples',
      `<h1>Welcome to the test site</h1>
    <p>CrawlScope is a desktop SEO crawler that audits websites for search engines and AI answer engines alike.</p>
    <a href="/blog/post-1">Post one</a> <a href="/blog/post-2">Post two</a> <a href="/faq">FAQ</a>
    <a href="/broken-page">click here</a> <a href="/old-1">Old link</a> <a href="/Products_Page">Products</a>
    <a href="/noindex-page">Hidden</a> <a href="/app">App</a> <a href="/private/secret">Private</a> <a href="/js-redirect">Moved</a>
    <a href="https://example.com/" target="_blank">Example</a> <a href="/about" rel="nofollow">About nofollow</a>
    <img src="/img/logo.png" alt="Logo" width="100" height="40"><img src="/img/hero.jpg"><img src="/img/missing.png" alt="gone">`,
      `<meta name="description" content="Test site home page used to validate the CrawlScope crawler, its SEO audits and AI search readiness checks.">
     <link rel="canonical" href="http://localhost:${PORT}/">
     <script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"CrawlScope Test","url":"/","sameAs":["https://en.wikipedia.org/wiki/Web_crawler"]}</script>`,
    ),
  '/about': () => layout('About', `<h1>About</h1><p>Short.</p>`),
  '/contact': () =>
    layout('Contact us – CrawlScope Test Site', `<h1>Contact</h1><p>Email us.</p>`, '<meta name="description" content="Contact">'),
  '/privacy': () => layout('Privacy', `<h1>Privacy</h1><h1>Second H1</h1><p>Lorem ipsum dolor sit amet.</p>`),
  '/blog/': () =>
    layout(
      'Blog',
      `<h1>Blog</h1><a href="/blog/post-1">Read more</a><a href="/blog/post-2">Read more</a><a href="/blog/page-2/deep">Deep</a>`,
    ),
  '/blog/post-1': () =>
    layout(
      'How web crawlers work: a complete guide for 2026 (and a very long title)',
      `<article><h1>How web crawlers work</h1>
    <p>A web crawler is a program that systematically browses the web to index pages for search engines.</p>
    <h2>What is a web crawler?</h2><p>A web crawler is an automated bot that downloads pages, extracts links and queues them for later visits, building an index used by search engines.</p>
    <h2>How do crawlers find pages?</h2><p>They follow links and read XML sitemaps. According to studies, 30% of pages are discovered via sitemaps.</p>
    <ul><li>Links</li><li>Sitemaps</li></ul><table><tr><td>a</td></tr></table>
    <blockquote>"Crawl budget matters for large sites" — an engineer</blockquote>
    ${longText('alpha')}<p>Source: <a href="https://www.nist.gov/">NIST</a></p></article>`,
      `<meta name="description" content="Learn how web crawlers discover, fetch and index pages."><meta name="author" content="Jane Doe">
     <meta property="article:modified_time" content="${new Date().toISOString()}">
     <script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"How web crawlers work","author":{"@type":"Person","name":"Jane Doe"}}</script>`,
    ),
  '/blog/post-2': () =>
    layout(
      'How web crawlers work: a complete guide for 2026 (and a very long title)',
      `<article><h1>How web crawlers work</h1>${longText('alpha')}<p>extra closing sentence here.</p></article>`,
      `<meta name="description" content="Learn how web crawlers discover, fetch and index pages.">`,
    ),
  '/blog/page-2/deep': () => layout('Deep', `<h1>Deep</h1><a href="/blog/page-3/deeper">deeper</a>`),
  '/blog/page-3/deeper': () => layout('Deeper', `<h1>Deeper</h1>`),
  '/faq': () =>
    layout(
      'Frequently asked questions about crawling',
      `<h1>FAQ</h1>
    <h2>What is crawl budget?</h2><p>Crawl budget is the number of URLs a search engine will crawl on your site in a given time, set by crawl capacity and crawl demand.</p>
    <h2>Why is my page not indexed?</h2><p>Common reasons include noindex tags, canonicals pointing elsewhere, robots.txt blocks, thin content or poor internal linking.</p>
    <h3>How long does indexing take?</h3><p>Anywhere from a few days to several weeks depending on site authority and freshness.</p>`,
      `<meta name="description" content="Answers to common questions about crawling and indexing, from crawl budget to indexing delays and fixes.">
     <script type="application/ld+json">{"@context":"https://schema.org","@type":"FAQPage","mainEntity":[]}</script>
     <script type="application/ld+json">{ bad json </script>`,
    ),
  '/Products_Page': () => layout('Products', `<h1>Products</h1>`, `<meta name="robots" content="nosnippet">`),
  '/noindex-page': () => layout('Hidden page', `<h1>Hidden</h1>`, `<meta name="robots" content="noindex, follow">`),
  '/app': () =>
    `<!doctype html><html><head><title>App</title></head><body><div id="root"></div><script src="/app.js"></script></body></html>`,
  '/orphan': () => layout('Orphan page only in sitemap', `<h1>Orphan</h1><p>Nobody links here.</p>`),
  '/private/secret': () => layout('Secret', '<h1>Secret</h1>'),
  // redirects with JavaScript only: the raw HTML is a normal 200 page
  '/js-redirect': () => layout('Moved with JavaScript', `<h1>Moved</h1><p>This page moved.</p><script>location.replace('/about')</script>`),
  // behind HTTP basic auth (see AUTH below)
  '/members/': () =>
    layout(
      'Members area for signed-in testers',
      `<h1>Members</h1><p>Only visible with the right credentials.</p><a href="/members/page">Members page</a>`,
    ),
  '/members/page': () => layout('Members page', `<h1>Members page</h1>`),
};

/** Credentials for /members/ (HTTP basic auth). */
const AUTH = { user: 'tester', pass: 's3cret' };
const AUTH_HEADER = 'Basic ' + Buffer.from(`${AUTH.user}:${AUTH.pass}`).toString('base64');
/** Every request the server received, as "METHOD path". */
const requests = [];

let PORT = Number(process.env.PORT) || 4789;
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  requests.push(`${req.method} ${p}`);
  if (p.startsWith('/members/') && req.headers.authorization !== AUTH_HEADER) {
    res.writeHead(401, { 'content-type': 'text/html', 'www-authenticate': 'Basic realm="members"' });
    return res.end(layout('Sign in required', '<h1>401</h1>'));
  }
  // an account area behind a login form and a session cookie (not linked from the rest of the site)
  if (p.startsWith('/account/')) {
    const signedIn = /(^|;\s*)sid=ok(;|$)/.test(req.headers.cookie || '');
    if (p === '/account/login' && req.method === 'POST') {
      let body = '';
      req.on('data', d => (body += d));
      return req.on('end', () => {
        const f = new URLSearchParams(body);
        const ok = f.get('user') === AUTH.user && f.get('pass') === AUTH.pass;
        res.writeHead(
          302,
          ok ? { location: '/account/', 'set-cookie': 'sid=ok; Path=/; HttpOnly' } : { location: '/account/login?failed=1' },
        );
        res.end();
      });
    }
    if (p === '/account/login') {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end(
        layout(
          'Sign in',
          '<h1>Sign in</h1><form method="post" action="/account/login"><input name="user"><input name="pass" type="password"><button>Sign in</button></form>',
        ),
      );
    }
    if (p === '/account/logout') {
      res.writeHead(302, { location: '/account/login', 'set-cookie': 'sid=; Path=/; Max-Age=0' });
      return res.end();
    }
    if (!signedIn) {
      res.writeHead(302, { location: '/account/login' });
      return res.end();
    }
    res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'sid=ok; Path=/; HttpOnly' });
    if (p === '/account/')
      return res.end(
        layout('Your account', '<h1>Your account</h1><a href="/account/orders">Orders</a> <a href="/account/logout">Log out</a>'),
      );
    return res.end(layout('Your orders', '<h1>Your orders</h1><a href="/account/">Account</a>'));
  }
  // a large page sent without Content-Length (chunked), to test the page size limit
  if (p === '/huge') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.write('<!doctype html><html><head><title>Huge</title></head><body>');
    for (let i = 0; i < 40; i++) res.write('<p>' + 'x'.repeat(64 * 1024) + '</p>');
    return res.end('</body></html>');
  }
  if (p === '/robots.txt') {
    res.writeHead(200, { 'content-type': 'text/plain' });
    return res.end(
      `User-agent: *\nDisallow: /private/\n\nUser-agent: GPTBot\nDisallow: /\n\nUser-agent: PerplexityBot\nDisallow: /blog/\n\nSitemap: http://localhost:${PORT}/sitemap.xml\n`,
    );
  }
  if (p === '/sitemap.xml') {
    res.writeHead(200, { 'content-type': 'application/xml' });
    return res.end(
      `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>http://localhost:${PORT}/</loc></url><url><loc>http://localhost:${PORT}/orphan</loc></url><url><loc>http://localhost:${PORT}/noindex-page</loc></url><url><loc>http://localhost:${PORT}/old-1</loc></url></urlset>`,
    );
  }
  if (p === '/old-1') {
    res.writeHead(301, { location: '/old-2' });
    return res.end();
  }
  if (p === '/old-2') {
    res.writeHead(302, { location: '/about' });
    return res.end();
  }
  if (p.startsWith('/img/')) {
    if (p === '/img/missing.png') {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, {
      'content-type': p.endsWith('.png') ? 'image/png' : 'image/jpeg',
      'content-length': p.includes('hero') ? 250000 : 2000,
    });
    return res.end(req.method === 'HEAD' ? undefined : Buffer.alloc(p.includes('hero') ? 250000 : 2000));
  }
  if (p === '/app.js') {
    res.writeHead(200, { 'content-type': 'application/javascript' });
    return res.end('document.getElementById("root").innerHTML="<h1>Rendered by JS</h1>"+"<p>word </p>".repeat(200)');
  }
  const page = pages[p];
  if (!page) {
    res.writeHead(404, { 'content-type': 'text/html' });
    return res.end(layout('Not found', '<h1>404</h1>'));
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(page());
});

if (require.main === module) server.listen(PORT, () => console.log('Fixture site on http://localhost:' + PORT));
/** Starts the site. Pass 0 for a free port; the pages then use whichever port was assigned. */
function start(port) {
  return new Promise(resolve => {
    server.listen(port === 0 ? 0 : port || PORT, () => {
      PORT = server.address().port;
      resolve(server);
    });
  });
}

module.exports = { start, AUTH, requests, port: () => PORT };
