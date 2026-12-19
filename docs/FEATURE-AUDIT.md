# CrawlScope feature audit

Checked against the feature lists for Screaming Frog, Sitebulb, JetOctopus, Oncrawl, Lumar and Botify (19 Dec 2026).
Many bullets repeat across tools, so they are merged into one row each.

**Status:** ✅ in the app · 🟡 partly there · ❌ missing, to build · ☁️ needs a hosted service, not a desktop app

See also [SEO-TOPICS-MAP.md](SEO-TOPICS-MAP.md): the advanced SEO topics list (technical, GEO, semantic, links, testing…) mapped item by item.

## 1. Crawling

| Feature | Status | Notes |
|---|---|---|
| URL discovery, internal / external crawling, HTML crawling | ✅ | Spider, List and Sitemap modes |
| JavaScript crawling with Chromium (React, Angular, Vue) | ✅ | Rendering → render JavaScript |
| Raw vs rendered HTML comparison | ✅ | Words, links, title, description, H1, canonical, robots, language, hreflang and structured data, side by side |
| Rendering errors, zero-content pages after rendering | ✅ | JavaScript console errors, failed requests, pages that fail to render or are blank after rendering |
| Rendered page screenshots | ✅ | AI page review captures desktop + mobile |
| Crawl configuration, scope, depth, limits, include / exclude, speed | ✅ | Configuration → Spider, Limits & Speed, Include / Exclude |
| Password-protected sites (HTTP auth) | ✅ | Basic auth fields |
| Forms-based login | ✅ | Configuration › User-Agent, HTTP & Sign-in: you sign in in a CrawlScope window; the crawl sends that session's cookies to the site only (memory only, never saved) and skips log-out links |
| Custom robots.txt testing / override | ✅ | Configuration → robots.txt: test URLs per bot, or crawl with your own robots.txt |
| Crawl segmentation (by URL pattern) | ✅ | Configuration › Segments (or automatic by folder); segment picker filters every tab; Segments tab and report section compare sections |
| Crawl scheduling, recurring crawls | ✅ | Reports › Scheduled crawls & alerts: hourly, daily or weekly while the app is open; optional open at login |
| Command-line interface | ✅ | `crawlscope crawl <url>` / `crawlscope compare a b` (bin/crawlscope.js), HTML / CSV / JSON output |
| Crawl save / reopen, history | ✅ | .crawl files + PostgreSQL progress history |
| Crawl comparison (crawl over crawl) | ✅ | Compare tab: issues new / worse / better / fixed; pages added, removed, status, indexability, title, description, H1, canonical, robots, words, speed, structured data, inlinks |
| Staging vs production comparison, URL mapping | ✅ | Compare tab › Crawl & compare; hosts swapped automatically, plus "from => to" prefix or regex rules |
| AMP crawling and validation | ✅ | AMP pages are crawled and checked for required markup, broken AMP links, and AMP/regular pages that do not point to each other (not the full AMP validator) |
| Large-scale cloud crawling (millions of URLs) | ☁️ | Desktop crawls are limited by this computer |

## 2. Technical SEO

| Feature | Status | Notes |
|---|---|---|
| Status codes 2xx–5xx, broken links, broken images | ✅ | |
| Redirects, chains, loops, internal / external redirects, meta refresh, JS redirects | ✅ | |
| Indexability, robots.txt, meta robots, X-Robots-Tag, noindex | ✅ | |
| Canonicals: missing, multiple, non-indexable, conflicts | ✅ | |
| Blocked URLs and blocked resources | ✅ | |
| Orphan pages (sitemap, GSC, GA, logs) | ✅ | Sitemap, GSC and GA sources, plus URLs bots request in server logs that the crawl did not find |
| XML sitemap crawling, index files, non-indexable / redirected URLs, sitemap vs crawl | ✅ | |
| URL structure checks | ✅ | |
| Crawl depth, internal PageRank (Link Score) | ✅ | |
| Security headers, mixed content, HTTPS | ✅ | |
| Issue prioritisation, health score, hints | ✅ | |
| Crawl budget and crawl waste | ✅ | From imported server logs (Logs tab) |

## 3. On-page and content

| Feature | Status | Notes |
|---|---|---|
| Titles, meta descriptions, H1, H2: missing, duplicate, length, multiple | ✅ | |
| Meta keywords, Open Graph, Twitter cards | ✅ | |
| Content length, thin content, readability | ✅ | |
| Exact and near-duplicate content | ✅ | |
| Images: alt text, size, dimensions | ✅ | |
| Spelling checks | ✅ | Offline for English (US and UK); other languages through LanguageTool. Each word listed with suggestion, context and page |
| Grammar checks | ✅ | LanguageTool: free public service, Premium key or your own server (Reports › Spelling & grammar check) |
| Semantic similarity, content clustering | ✅ | Topics tab: topic clusters with their main page, and pages competing for the same topic (English and Arabic) |
| Keyword cannibalisation | ✅ | From Search Console data |
| Content understanding, YMYL rating | ✅ | Content & YMYL tab |
| Sentiment analysis | ✅ | Custom AI prompt (Sentiment example) |

## 4. Internal linking and architecture

| Feature | Status | Notes |
|---|---|---|
| Inlinks, outlinks, anchor text, link attributes | ✅ | |
| Site structure, directory tree, crawl graph | ✅ | Site Structure and Crawl Graph tabs |
| Internal link opportunities (strong page → weak page on the same topic) | ✅ | Suggested source page, target and link text, in the Topics tab and as an issue |
| Links to non-indexable pages, bottlenecks | ✅ | Links to redirects, broken, noindex and canonicalised pages; each issue lists the exact links, their page, text and position |

## 5. Performance, mobile and accessibility

| Feature | Status | Notes |
|---|---|---|
| Lighthouse / PageSpeed per page | ✅ | Detail pane → PageSpeed |
| Core Web Vitals field data (CrUX) | ✅ | New: Integrations → PageSpeed Insights & CrUX |
| Bulk Lighthouse for many pages, performance budgets | ✅ | Reports › Bulk Lighthouse: four scores, lab timings and real-user Core Web Vitals per page (needs a Google API key for more than a few pages) |
| Unused CSS / JavaScript (code coverage) | ✅ | Per page and per file, from Chromium coverage |
| Mobile: viewport | ✅ | |
| Mobile usability (tap targets, font size, content wider than screen) | ✅ | Rendered on a 412 px phone screen |
| Accessibility audit with axe-core (WCAG 2.2), image and form accessibility | ✅ | Every rule, impact, element and WCAG reference |

## 6. Structured data and international

| Feature | Status | Notes |
|---|---|---|
| JSON-LD, Microdata extraction and validation, rich-result checks | ✅ | |
| RDFa | ✅ | |
| Hreflang: return tags, self, x-default, invalid codes, non-200 | ✅ | |
| Canonical vs hreflang consistency | ✅ | Hreflang to non-indexable pages, hreflang on canonicalised pages, hreflang vs html lang |

## 7. Extraction, AI and integrations

| Feature | Status | Notes |
|---|---|---|
| CSS selector and regex extraction, custom source search | ✅ | |
| XPath extraction | ✅ | |
| Custom JavaScript per page | ✅ | Configuration › Rendering; each snippet's result becomes a column |
| Price, SKU, product data | ✅ | Price, currency, SKU, GTIN, brand, availability, rating columns (JSON-LD, Microdata, RDFa) |
| Claude, ChatGPT (subscriptions), Claude API, OpenAI, Gemini, Mistral, Ollama | ✅ | New: Integrations tab with model picker |
| AI custom prompts per page (classification, sentiment, alt text, extraction) | ✅ | Custom AI tab: text, list, number or yes/no answers; alt text from the images; CSV export |
| AI summaries, page reviews, fact checks, YMYL rating | ✅ | |
| MCP server so AI tools can query crawl data | ✅ | Read-only stdio server, 7 tools; copy-paste setup for Claude Desktop and Claude Code |
| Search Console, URL Inspection, GA4 | ✅ | |
| Bing Webmaster Tools, Ahrefs, Semrush, Moz, Majestic | ✅ | New: Integrations tab |
| Looker Studio | 🟡 | CSV + PostgreSQL connector; no native connector |
| Google Sheets export | ✅ | Reports › Google Sheets (URLs, issues, links) |
| AI visibility (brand mentions and citations in ChatGPT, Gemini, Perplexity, AI Overviews) | ✅ | Mentions, citations, position, share of voice, cited sites and history; AI Overviews approximated with Gemini + Google Search |

## 8. Log file analysis

| Feature | Status | Notes |
|---|---|---|
| Import access logs (Nginx, Apache, IIS, Cloudflare, CloudFront, Fastly, Vercel exports) | ✅ | Reports › Import server logs: combined, W3C, JSON lines and CSV, plain or .gz, several files at once |
| Googlebot, Bingbot, GPTBot, ClaudeBot, PerplexityBot activity | ✅ | About 30 search, AI and SEO-tool bots: requests per day, URLs, status codes |
| Fake-bot detection (reverse DNS) | ✅ | Published IP lists (Google, Bing, OpenAI, Perplexity) and reverse DNS (Google, Bing, Apple, Yandex, Baidu) |
| Crawl frequency, status codes served to bots, crawl waste, pages bots never visit | ✅ | Logs tab, Internal tab columns and issues |
| Live log streaming from CDNs | ☁️ | Imports of exported logs are possible on the desktop |

## 9. Monitoring, reporting and teams

| Feature | Status | Notes |
|---|---|---|
| PDF / HTML reports with your branding, CSV exports | ✅ | |
| Excel (.xlsx) export | ✅ | Workbook with URLs, Issues, Issue URLs and Links sheets |
| Alerts | ✅ | Desktop notification, email, Slack / Teams / Discord / Google Chat webhook after scheduled crawls |
| Email notifications | ✅ | Integrations › Email (SMTP, password encrypted); the comparison report in the email |
| Threshold alerts, SEO regression checks between crawls | ✅ | Alert rules such as `new_5xx > 0`, `health < 70`, `issue:noindex > 5`, `new:broken_links > 0` |
| CI/CD release checks (fail a build on regressions) | ✅ | CLI exit codes: 0 passed, 1 a check failed, 2 could not run; `--baseline` keeps the last good crawl |
| Team collaboration, tickets, multi-user dashboards | 🟡 | Accounts and shared projects in your PostgreSQL (owners and editors); no tickets yet |
| Deploying fixes to a live site (PageWorkers, SpeedWorkers), product feeds for AI (ACP / UCP) | ☁️ | |
| Free technical support | — | A service, not an app feature |

## Build order for the missing items

1. ✅ **Quick wins:** XPath extraction, custom robots.txt tester, RDFa, links to non-indexable pages, canonical vs hreflang check, price / SKU columns, Excel export, image sitemap with lastmod / priority / changefreq, URL segments.
2. ✅ **Content:** spelling and grammar, topic clusters and similar pages, internal link opportunities.
3. ✅ **Rendering:** raw vs rendered diff, rendering errors, custom JavaScript, axe-core accessibility, mobile usability, unused CSS / JS, AMP checks, bulk Lighthouse.
4. ✅ **Logs:** log import with bot verification, crawl budget and waste reports, orphan pages from logs.
5. ✅ **Automation:** crawl comparison, staging vs production with URL mapping, scheduling, threshold alerts, email, command-line tool with CI exit codes, forms-based login.
6. ✅ **AI and data:** AI custom prompts (alt text, sentiment, classification), AI visibility tracking, MCP server, Google Sheets export.
