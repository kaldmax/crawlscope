# CrawlScope — SEO & AI Search Crawler (desktop)

[![CI](https://github.com/kaldmax/crawlscope/actions/workflows/ci.yml/badge.svg)](https://github.com/kaldmax/crawlscope/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A desktop website crawler in the style of Screaming Frog. It audits technical and on-page SEO and scores every page for
**GEO** (Generative Engine Optimization: ChatGPT, Claude, Perplexity, Gemini), **AEO** (Answer Engine Optimization: featured snippets, voice)
and **AIO** (readiness for Google AI Overviews).

## Run it
```bash
npm install
npm start            # launch the app
npm test             # unit and engine tests against a local fixture site (no window)
npm run smoke        # launch the real app, crawl the fixture site, save screenshots to ./screenshots
npm run dist:mac     # build an installer into ./dist
```
See [Development](#development) for linting, the database tests and releasing.

## Accounts and projects
The project screen shows each website as a tile: its logo (from the site's structured data, touch icon or favicon, refreshed weekly and kept in the settings folder), its SEO health with the change since the crawl before, how many crawl sessions it has and when it was last crawled.

CrawlScope needs a PostgreSQL database (see [Progress history](#progress-history-postgresql)). On first start it asks you to connect one, then to create an account and a project.
- **Accounts** live in that database. Passwords are hashed with scrypt and a random salt; only a hash of each session token is stored. Five wrong passwords lock an account for 5 minutes. You stay signed in on a computer for 30 days.
- **Projects** each keep one website's settings (including keywords and report branding), uploaded Search Console / Analytics / keyword files, crawl history (Progress tab), schedules, Compare settings, and its last crawl, which reopens when you open the project (kept in `Documents/CrawlScope/projects/`). Switch with the project button next to the logo. A new project takes over earlier crawls of its website that no project owns.
- **Sharing**: owners add teammates by email (they register first, in their own CrawlScope connected to the same database). Owners share and delete; editors crawl and change settings.
- Basic-auth passwords stay on the computer they were typed on, and sign-in cookies for crawling behind a login are never saved.

Accounts control what the app shows. Anyone who has the database's own username and password can read the tables directly, so give the database login only to people who should see every project, and keep the database reachable only from your team's IP addresses.

## Crawling
- **Modes:** Spider (follow links + XML sitemaps), List (paste or upload URLs), Sitemap (every URL in a sitemap)
- **JavaScript rendering:** renders React / Next.js / Vue / Angular pages in Chromium, on a phone-sized screen by default (Configuration › Rendering). The **Rendering** tab and each page's Rendering panel show:
  - the HTML the server sends next to the page after JavaScript: words, links that only JavaScript adds, and a title, description, H1, canonical or robots tag that JavaScript changes (most AI crawlers don't run JS)
  - JavaScript errors and failed requests, pages that fail to render or are blank
  - mobile usability: content wider than the screen, text under 12 px, tap targets under 24×24 px
  - optional: an **accessibility audit** (axe-core, WCAG 2.2 AA), **unused CSS and JavaScript** per file, and your own **custom JavaScript** whose results become columns
- **Bulk Lighthouse** (Reports): Lighthouse scores, lab timings and real-user Core Web Vitals for many pages through PageSpeed Insights (add a Google API key in Integrations)
- **AMP**: AMP versions are crawled and checked for required markup and for pairing with the regular page
- robots.txt (respect or ignore), user-agent presets (Googlebot, Bingbot, GPTBot, ClaudeBot, PerplexityBot, Chrome…), custom headers, basic auth
- Threads, URL/s rate limit, timeouts, max URLs, max depth, include/exclude regex, query-parameter stripping
- Follows redirects hop by hop, plus canonicals, hreflang, rel next/prev and meta refresh; checks images, external links, CSS and JS
- Pause / resume / stop; save and open crawls (`.cscrawl`)
- **robots.txt tester** (Configuration › robots.txt): see which line allows or blocks each URL for Googlebot, Bingbot and AI crawlers, and crawl with an edited robots.txt before you publish it
- **Custom extraction** with CSS selectors, XPath or regex; product price, currency, SKU, GTIN, brand and stock from JSON-LD, Microdata and RDFa
- **Segments** (Configuration › Segments): name sections of the site (`Blog: ^/blog/`), or let CrawlScope group pages by folder. The segment picker next to the filter narrows every tab, and the Segments tab and report compare sections
- **Sites that block crawlers:** links to Telegram (t.me), WhatsApp, LinkedIn, Instagram, Facebook, X, TikTok and Snapchat aren't requested; they count as working, marked “Not checked”. These sites refuse crawlers or time out, so their working links would otherwise show as broken. Edit the list in Configuration › Spider.

## SEO audit (about 100 checks)
Response codes, redirect chains and loops, broken links and images, titles and meta descriptions (character and pixel width), H1/H2,
duplicate and near-duplicate content (SimHash), thin content, readability, canonicals, directives (noindex, nofollow, nosnippet, X-Robots-Tag),
hreflang (return links, x-default, invalid codes), structured data (JSON-LD parse errors, required and recommended properties), Open Graph and Twitter,
security headers, mixed content, HTTP vs HTTPS, URL hygiene, crawl depth, orphan pages, internal Link Score (PageRank-style),
sitemap coverage, response time, compression, caching, and viewport. PageSpeed Insights / Core Web Vitals is available per URL.

## AI search (GEO · AEO · AIO)
- AI crawler access matrix from robots.txt for 20 bots (OAI-SearchBot, GPTBot, ChatGPT-User, Claude-SearchBot, ClaudeBot, PerplexityBot, Google-Extended, Applebot, CCBot…)
- Detects `llms.txt` / `llms-full.txt`, validates them, and can **generate** an `llms.txt` from the crawl
- Per-page signals: JS dependency, statistics, citations, quotes, author / E-E-A-T, freshness, entity schema and sameAs, chunkable sections,
  question headings with concise answers, FAQ/HowTo/QA schema, lists and tables, TL;DR, paragraph and sentence length, nosnippet restrictions, speakable
- Recommendations ranked by impact, per page and site-wide

## AI assistant (no API keys)
Connect AI through the sign-in of tools you already have, under **AI Insights › AI connection**:

| Provider | How it connects | Account |
|---|---|---|
| **Claude** | Official Claude Code CLI (`claude auth login`) | Claude Pro / Max subscription |
| **ChatGPT** | Official OpenAI Codex CLI (`codex login`) | ChatGPT Plus / Pro account |
| **Ollama** | Local models at `localhost:11434` | None, free and offline |

What it can do:
- **Executive summary & action plan:** top 10 prioritised actions (impact and effort), quick wins, GEO/AEO/AIO strategy, 30/60/90-day roadmap. Shown on the Overview dashboard and included in the HTML report.
- **Rewrite titles & meta descriptions:** for up to 40 pages with title or description issues, exported as CSV.
- **Improve llms.txt:** turns the generated draft into a curated file.
- **Ask about this crawl:** free-form questions answered from the crawl data.
- **AI page audit** (detail pane › AI Assistant): title and description options, a fix list, the question the page should answer with a ready-to-paste answer paragraph, follow-up questions, E-E-A-T tips, and suggested JSON-LD.

- **AI page review** (AI Page Review tab, or detail pane › AI Assistant): for each page the AI looks at a **desktop screenshot**, a **mobile screenshot**, the **content** and the **code** (head, structured data, scripts, HTML outline), then returns an AI score, sub-scores (visual, content, SEO, code, AI search), strengths, and prioritised findings with fixes. Reviews run 1–4 pages in parallel, can run automatically after each crawl, and are saved with the crawl.

- **Custom AI** tab: ask your own question of every page and get one answer per page, exportable to CSV. Examples to start from: page type, sentiment, search intent, one-line summary, target audience, extracting facts (author, date, topic), a 0–100 helpfulness score, and **image alt text** (up to 5 images per page are downloaded and shown to the AI, images without alt text first). Answers can be free text, one of a list you define, a number or yes/no. Prompts are saved with the project; answers are saved with the crawl.
- **AI Visibility** tab: enter your brand names, website, competitors and the questions your customers ask. Each question goes to each AI you choose (Claude, ChatGPT, Gemini, Perplexity; with web search where the AI supports it) and CrawlScope measures how many answers mention you, how many link to your site, your position next to competitors, your share of voice, and which sites the AIs cite, with recommendations. Each check is saved to the project's history in PostgreSQL so you can follow the trend. Google AI Overviews and Copilot have no API; Gemini with Google Search is the closest stand-in. AI answers vary between asks, so compare trends rather than single checks.

API keys (Configuration › Integrations) add the Claude API, OpenAI, Gemini, Mistral and **Perplexity**; API answers that searched the web report the pages they cite.

All AI options live in **Configuration › AI Assistant**: provider and model, report language, what the AI looks at, focus areas (visual, mobile, UX, content & E-E-A-T, SEO, code, accessibility, performance, AI search, conversion), which pages to review, and context about your site.

**PDF report** (Reports › SEO & AI audit report (PDF), or Cmd+Shift+P): an A4 report with a cover page, scores, the AI executive summary, title and description rewrites, issues, AI search readiness, and the AI page reviews with screenshots.

Safety: crawled pages are untrusted, so Claude Code runs with all tools disabled and Codex runs in a read-only sandbox, both in an empty temporary folder.
Personal use only: these sign-ins use your own subscription. If you distribute the app to other people, they need their own sign-in (or you need API keys).

## Content: YMYL, spelling, grammar and topics
- **YMYL** (Content & YMYL tab): detects health, money, legal and safety content, rates how well each page shows expertise, sources and review dates, and can ask the AI for a rating with page-specific recommendations.
- **Spelling**: English pages are spell-checked offline during the crawl (US and UK spelling). Names, brands, acronyms and words used on many pages of the site are skipped; add your own words in Configuration › Content checks. The issue lists every word with a suggestion, the sentence and the page.
- **Grammar** (Reports › Spelling & grammar check): LanguageTool checks grammar and style, and spelling in Arabic and 30 more languages. It uses the free public service by default; add a Premium key or your own server in Integrations. Only the text of the pages you choose is sent.
- **Topics** tab: pages grouped into topic clusters with their main page, pages competing for the same topic, and **internal link opportunities** (a related, stronger page that should link to a weak one, with suggested link text). Works offline, in English and Arabic.

## Trust, sources & compliance
Every page is checked for copyright and licence notices, image credits, references and how authoritative they are (journals, .gov, .edu, DOIs), study claims without a source, quotes without attribution, privacy / terms / cookie pages, trackers without a consent banner, trackers on children's content, affiliate links without disclosure, and health or money topics without a disclaimer. See the **Trust & Compliance** tab.
**AI trust audit** (Configuration › AI Assistant): Claude or ChatGPT fact-checks the claims on chosen pages, checks that each reference really supports what the page says (with optional live web search), and flags copyright, licence, legal, originality and bias risks.

## Search data: Google, files and keywords
- **Google Search Console and GA4** (Configuration › Google): sign in with your own Google Cloud "Desktop app" OAuth client — the screen walks you through the 5 steps. Read-only access; the sign-in is stored encrypted.
- **Import files** (Reports › Import SEO data, Cmd+I, or drag files onto the Search Performance tab): GSC CSV or ZIP exports, GA4 CSV, XML sitemaps, URL lists, Ahrefs / Semrush / Keyword Planner keyword exports, backlink exports, any CSV with a URL column.
- **Keywords**: add your most important keywords (optionally pinned to a page) in the Keywords tab. Each one gets a status (top 3, striking distance, cannibalised, not targeted…), an on-page score and a to-do list.
- Data is joined to the crawled pages: no impressions, striking distance, low CTR, losing clicks, no traffic, traffic pages the crawl did not reach.

## Server logs
**Reports › Import server logs** (or the **Logs** tab) reads access logs: Nginx and Apache, IIS and CloudFront (W3C), Cloudflare, Fastly and Vercel (JSON lines) and CSV exports, plain or `.gz`, several files at once. A million lines take a few seconds.
- What Googlebot, Bingbot and about 30 AI and SEO bots request each day, the status codes they get and the pages they visit
- **Fake bots**: IPs that claim to be Googlebot, Bingbot, GPTBot or PerplexityBot are checked against the IP lists those companies publish, or by reverse DNS. Anthropic publishes no list, so ClaudeBot visits are shown as not checked
- **Crawl budget**: where bot requests go (indexable pages, redirects, errors, parameter URLs, non-indexable pages, files) and the worst wasted URLs
- Indexable pages Googlebot never visited, URLs bots visit that the crawl did not find, and errors Googlebot gets
- Googlebot hits, last Googlebot visit and AI bot hits as columns in the Internal tab

Logs are read on this computer. Only bot visits are kept, as totals per bot, day, URL and bot IP; people's visits are only counted.

## Comparing crawls, schedules and alerts
- **Compare tab**: compare the open crawl with a saved crawl, or crawl another site and compare (staging against production). Pages are matched across hosts automatically; add `from => to` rules (URL prefixes or `/regex/`) when paths differ. Shows issues that are new, worse, better or fixed, and pages that broke, became noindex, lost their title, canonical, words or structured data, disappeared or appeared. Save it as an HTML report, or save the crawl as a small baseline file.
- **Alert rules**, one per line: `new_5xx > 0`, `newly_noindex > 0`, `health < 70`, `health_drop > 5`, `pages_removed > 10`, `issue:broken_links > 0`, `new:noindex > 0`… (`crawlscope metrics` lists them all).
- **Scheduled crawls** (Reports › Scheduled crawls & alerts): hourly, daily or weekly while CrawlScope is open. Each run is saved to `Documents/CrawlScope/scheduled/` (last 10 kept), compared with the previous run, checked against the rules, saved to PostgreSQL when connected, and reported by desktop notification, email (Integrations › Email) or a Slack / Teams / Discord / Google Chat webhook.
- **Crawling behind a login form**: Configuration › User-Agent, HTTP & Sign-in › Open login page. You sign in yourself; the crawl sends that session's cookies to that site only, skips log-out links, and never saves the cookies.

### Google Sheets
**Reports › Google Sheets** sends the crawl (all URLs, issues, issue URLs and, for crawls under 20,000 URLs, every link) to a new spreadsheet in your Google Drive and opens it. It uses your Google connection (Configuration › Google) and asks only for access to spreadsheets CrawlScope creates. If you connected Google before this version, disconnect and connect again to allow it, and enable the Google Sheets API in your Google Cloud project.

### AI tools (MCP server)
CrawlScope includes a read-only [Model Context Protocol](https://modelcontextprotocol.io) server, so Claude Desktop, Claude Code, Cursor and other MCP clients can query your crawls: “list the 404s and the pages linking to them”, “what changed between the last two scheduled crawls?”. It reads each project's last crawl and your scheduled crawls from `Documents/CrawlScope` (or `CRAWLSCOPE_DATA_DIR`), plus any `.cscrawl` files passed as arguments. Tools: `list_crawls`, `crawl_overview`, `list_issues`, `issue_pages`, `find_pages`, `get_page`, `compare_crawls`. It cannot crawl, change or send anything; the AI tool sends what it reads to its own provider.

Set it up from **Configuration › Integrations › Use your crawls in AI tools**, which copies the Claude Desktop settings or the Claude Code command for this computer. From a checkout you can also run `npx crawlscope-mcp`.

### Command line (CI)
```bash
npx crawlscope crawl https://www.example.com --baseline seo-baseline.json --fail-on "health < 70"
npx crawlscope crawl https://staging.example.com --compare https://www.example.com --compare-report diff.html
npx crawlscope compare before.cscrawl after.cscrawl --json result.json
```
Exit code 0: all checks passed; 1: a check failed; 2: the crawl could not run or a rule is wrong. With `--baseline` the first run writes the baseline and later runs compare with it (`--update-baseline` to move it). Other options: `--max-urls`, `--depth`, `--threads`, `--rate`, `--user-agent`, `--list`, `--config`, `--header`, `--map`, `--rules`, `--save`, `--snapshot`, `--report`, `--issues-csv` (`crawlscope --help`). The command line does not render JavaScript.

## Progress history (PostgreSQL)
Every finished crawl is saved to PostgreSQL (scores, issues and pages). Inside a project every crawl is saved, a stopped one too (marked *Stopped early*), with its full data, compressed. The **Crawl sessions** table in the **Progress** tab lists them newest first: **Open** loads a session with all its pages, issues and reports as they were then, and each row shows what changed since the crawl before it (SEO health, high-priority issues, affected URLs, issue types fixed and new, GEO / AEO / AIO, Google clicks). Teammates on the same project see and open the same sessions. Crawls saved before this version keep their summary but cannot be opened. AI reviews added to a crawl later are saved into its session too.

The Progress tab also shows score trends, and between any two crawls: issues fixed, new, improving, getting worse, and still open (with how long), pages fixed, pages with new issues, status code changes, new and removed pages. CrawlScope creates its own tables in a `crawlscope` schema.

**Development: Docker.** The dev database runs in Docker (`docker-compose.yml`), on port 5440 and reachable from this Mac only. Its generated password is in `.env`, which is never packaged into the app.
```bash
npm run db:up      # start (Docker Desktop must be running)
npm run db:down    # stop, keeps the data
npm run db:psql    # SQL shell
npm run db:reset   # delete the container and all its data
```
In development (`npm start`) the app always uses this database.

**Live: your server.** Users cannot choose or change the database: it is built into the app. Before `npm run dist`:
```bash
CRAWLSCOPE_LIVE_DB_URL=postgres://crawlscope:password@host:5432/db CRAWLSCOPE_LIVE_DB_SSL=require npm run configure
```
This writes `server.json` (kept out of git), which is packaged into the app. On the server, give CrawlScope its own login that can only touch its own schema:
```sql
CREATE ROLE crawlscope LOGIN PASSWORD 'choose-a-strong-password';
CREATE SCHEMA crawlscope AUTHORIZATION crawlscope;   -- run inside the database you want to use
```
Keep SSL on. Note that anyone who has the app can read the connection details packaged in it, so this login must only reach CrawlScope's own schema; for public distribution, put an API in front of the database instead.

## Getting started
- **Sign-up:** after creating an account you set up your workspace: company name, website, logo and report colour (used on every report and export, for all your projects), and connect your AI assistant and Google Search Console / Analytics. Every step can be skipped and changed later in Configuration.
- **New project:** after naming the project and its website, enter the main keyword (and others), your page for it, your competitors and your brand names. CrawlScope adds the keywords to Keywords, creates a comparison in Competitors and fills in AI Visibility.

## Competitor analysis
The **Competitors** tab compares your pages with competitors' pages for a keyword:
- **A comparison** is a name, an optional target keyword, your site, and up to 30 pages from any sites. Comparisons are kept per project.
- **Compare now** crawls just those pages in the background (your open crawl is not touched, and your sign-in cookies are never sent to other sites) and scores each page 0–100 on keyword placement, content depth, structure, AI-search readiness (GEO / AEO / AIO), technical and trust factors.
- **Who leads:** the leading site, your position and score change, a scoreboard, and a chart of every site's score across runs with the dates the lead changed.
- **Page types:** each page is recognised as an **article** or a **listing page** (a hub or category that links to many items), from its structured data, the links in its content and its length; change it under the page's name if it's wrong. Pages are scored as what they are: articles on depth, facts, author and sources; listing pages on the items they link to, item cards, intro text and ItemList / CollectionPage structured data. When most competing pages are another kind than yours, CrawlScope says so: for example, a listing page up against articles should stay the hub and the keyword should get its own article.
- **Where they beat you:** every factor where a competitor page does better than yours: your value, the best competitor's, how many sites are ahead, the priority and exactly what to do. Also what each competitor does better, and where you're strong.
- **Audit report (PDF / HTML):** the whole comparison as a branded report: summary, scoreboard, where competitors beat you with fixes, what each competitor does better, a single prioritised action plan (AI and measured advice merged), keywords, page-by-page factors and the method.
- **Page by page:** every factor side by side, with the best value highlighted. Exports to CSV.
- **Keywords:** where each page uses the target keyword (title, H1, first 100 words, URL, description, density), each page's top terms, the **keyword gap** (terms competitors focus on that your pages don't), shared terms and terms only you use.
- **Advice:** measured recommendations without AI. With Claude or ChatGPT connected, each run also gets the AI's reading: each page's primary keyword and search intent, why the leader leads, content gaps, keywords to target and what to change. Page text is sent to the AI as data, never as instructions.
- Runs are saved to the project's PostgreSQL history (or the last 10 per comparison on this computer without it).

## Technical checks
The **Technical** tab gathers the checks that look across the whole site:
- **Missing pages:** each crawl requests a made-up URL. If it answers 200 (or redirects to the home page), every broken link is a soft 404. Pages titled “not found” and pages matching the site's not-found page are listed as **soft 404s**.
- **Crawl traps:** repeating folders, very deep paths, many parameters, calendars, and paths reachable under 25 or more parameter combinations.
- **URL parameters:** every query parameter on the crawled URLs, what kind it is (tracking, session, sorting, filter, pagination, search, language), how many URLs and values it creates, how many of those are indexable, and what to do with it.
- **Pagination:** page 2+ set to noindex or canonicalised to page 1, rel="next" to a broken page or not backed by a real link, and **infinite scroll / “Load more”** with no crawlable page links.
- **Products:** out of stock, discontinued but still indexable, and no availability in the structured data.
- **Feed check:** load your Google Merchant Center feed (XML or CSV / TSV) and see which products' pages were not crawled, are broken or not indexable, or show another price or availability than the feed.
- **Redirect map (migrations):** paste or load “old URL, new URL” pairs; each old URL is followed hop by hop and checked for a 301 / 308 in one hop to the right URL, which must return 200. Chains, temporary redirects, wrong targets, broken targets and loops are listed and can be exported.

## Drill-down
Click any URL in an issue list, the Inlinks / Outlinks tabs, or right-click › Explore, to open the page explorer: the page's scores, the pages below it in the site structure (e.g. all articles under /stories), what it links to, what links to it, and its issues. Click any row to go deeper; the breadcrumb goes back up.

## Crash recovery
While a crawl runs, CrawlScope saves a checkpoint of it every minute (in its settings folder, not your documents), one per project: a project only ever offers its own unsaved crawl, when it is opened. If the app crashes, is force-quit, or is closed while a crawl is still running, the next launch offers to restore it. A crawl that was interrupted comes back paused: press **Resume** and it carries on with the URLs that were still queued. Quitting normally with a finished crawl removes the checkpoint, so save the crawl (Cmd+S) if you want to keep it.

The crawl is still held in memory, so very large sites are limited by RAM.

## Busy servers
Answers of 429, 502, 503 and 504 are retried up to 3 times with back-off (honouring Retry-After), and the crawler slows itself down while the server is struggling (Configuration › Limits & Speed).

## Reports
HTML and PDF audit reports (SEO, AI readiness, trust and sources) with your logo, company name, client name and colour (Configuration › Report branding), CSV exports (any tab, all data, all issues, all links), an **Excel workbook** (URLs, issues, the URLs behind each issue, links), XML sitemap generator (with images, change frequency and URL filters), llms.txt generator.

Link issues (broken links, redirects, links to non-indexable pages…) list each link: the page it is on, where it points, its status, its text and where it sits on the page.

## Project layout
- `src/core/`: crawl engine, HTML analyzer, issue rules, AI scoring, exports, crawl comparison and alert rules (plain Node, no Electron dependency)
- `bin/crawlscope.js`: the command-line tool; `bin/crawlscope-mcp.js` and `src/mcp/server.js`: the MCP server for AI tools
- `src/main/`: Electron main process
  - `main.js` creates the window; `state.js` holds what the modules share (window, current crawl, search data)
  - `crawl-session.js` runs the current crawl and streams it to the UI; `recovery.js` writes and restores checkpoints
  - `ipc/` has one file per area of the UI: `crawl`, `exports`, `search-data`, `history`, `ai`, `logs`, `compare`…
  - `accounts.js` (with `src/core/accounts.js`) holds the signed-in user and open project; `scheduler.js` runs scheduled crawls and alerts; `login.js` is the sign-in window for crawling behind a login form
  - `history.js` and `history-schema.js` are the PostgreSQL history and its migrations
  - `js-renderer.js` and `screenshotter.js` drive hidden Chromium windows; `ai-providers.js` runs Claude / Codex / Ollama (and `ai-api.js` the API-key providers); `ai-visibility.js` runs AI visibility checks
  - `smoke.js` holds the hooks for the automated app test (only loaded with `--smoke`)
- `src/renderer/`: UI (virtualised grid, tabs, dashboards, crawl graph)
- `test/`: fixture website with deliberate issues, unit and engine tests, app smoke tests

## Development
```bash
npm test                 # unit and engine tests (node:test)
npm run lint             # ESLint
npm run format           # Prettier (npm run format:check only checks)
npm run smoke            # the real app against the fixture site; add e.g. -- --render for JS rendering
npm run smoke:recovery   # kills the app mid-crawl, then checks the restored crawl matches an uninterrupted one
```
The migration tests need a PostgreSQL and are skipped without one. To run them against the Docker database:
```bash
npm run db:up
CRAWLSCOPE_TEST_DB_URL="$(grep '^CRAWLSCOPE_DB_URL=' .env | cut -d= -f2-)" npm test
```
They work in throwaway schemas (`cs_test_…`) and leave the `crawlscope` schema alone. `.github/workflows/ci.yml` runs lint, the format check and the tests (with PostgreSQL) on every push and pull request.

**Changing the history database.** The schema has a version number. Add a migration with the next number to `MIGRATIONS` in `src/main/history-schema.js`; never edit one that has shipped. It is applied the next time the app connects.

## Releasing
`npm run dist:mac` (or `dist:win`, `dist`) builds installers into `./dist` with electron-builder. Out of the box the macOS build is unsigned, which is fine on your own Mac but triggers Gatekeeper warnings anywhere else.

- **Signing and notarisation (macOS).** With a Developer ID Application certificate in your keychain, electron-builder signs the app with the hardened runtime and `build/entitlements.mac.plist`. It notarises the build when `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID` (or an App Store Connect API key) are set in the environment.
- **Updates.** The app checks `latest.json` on the update server (`http://seo.nathre.com/` by default, or `CRAWLSCOPE_UPDATE_URL` when you run `npm run configure`) at launch and every 4 hours. An app older than the manifest's `minVersion` is blocked until it updates; an app older than `version` gets a notice it can put off. If the server can't be reached, nothing is blocked. The installer is downloaded and checked against its SHA-256 before anything runs. On macOS the new app replaces the old one and reopens; on Windows the installer runs; on Linux the new AppImage is shown in its folder.
  1. Once: `npm run release -- keygen` makes `update-private.pem` (secret: back it up, never commit or upload it) and `update-public.pem`. `npm run configure` builds the public key into the app, and from then on the app refuses any update that isn't signed with your private key.
  2. Each release: raise `version` in `package.json`, run `npm run dist`, then `npm run release -- manifest --notes "What changed"`. Add `--min <version>` to force every older version to update.
  3. Upload `dist/latest.json` and the installers to the same folder on the server.
  - **Use https.** Over plain http, anyone on the network path can see which version people run, block updates or serve an old manifest. The signature stops them from installing a changed file, but https stops the rest.

## Contributing
Contributions are welcome: bug reports, fixes, new SEO checks and documentation. Read [CONTRIBUTING.md](CONTRIBUTING.md) to get set up, and please follow the [Code of Conduct](CODE_OF_CONDUCT.md). Report security problems privately as described in [SECURITY.md](SECURITY.md).

## License
[MIT](LICENSE)
