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

## Crawling
- **Modes:** Spider (follow links + XML sitemaps), List (paste or upload URLs), Sitemap (every URL in a sitemap)
- **JavaScript rendering:** renders React / Next.js / Vue / Angular pages in Chromium. Compares raw HTML with the rendered DOM and reports the % of content that depends on JS (most AI crawlers don't run JS).
- robots.txt (respect or ignore), user-agent presets (Googlebot, Bingbot, GPTBot, ClaudeBot, PerplexityBot, Chrome…), custom headers, basic auth
- Threads, URL/s rate limit, timeouts, max URLs, max depth, include/exclude regex, query-parameter stripping
- Follows redirects hop by hop, plus canonicals, hreflang, rel next/prev and meta refresh; checks images, external links, CSS and JS
- Pause / resume / stop; save and open crawls (`.cscrawl`)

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

All AI options live in **Configuration › AI Assistant**: provider and model, report language, what the AI looks at, focus areas (visual, mobile, UX, content & E-E-A-T, SEO, code, accessibility, performance, AI search, conversion), which pages to review, and context about your site.

**PDF report** (Reports › SEO & AI audit report (PDF), or Cmd+Shift+P): an A4 report with a cover page, scores, the AI executive summary, title and description rewrites, issues, AI search readiness, and the AI page reviews with screenshots.

Safety: crawled pages are untrusted, so Claude Code runs with all tools disabled and Codex runs in a read-only sandbox, both in an empty temporary folder.
Personal use only: these sign-ins use your own subscription. If you distribute the app to other people, they need their own sign-in (or you need API keys).

## Trust, sources & compliance
Every page is checked for copyright and licence notices, image credits, references and how authoritative they are (journals, .gov, .edu, DOIs), study claims without a source, quotes without attribution, privacy / terms / cookie pages, trackers without a consent banner, trackers on children's content, affiliate links without disclosure, and health or money topics without a disclaimer. See the **Trust & Compliance** tab.
**AI trust audit** (Configuration › AI Assistant): Claude or ChatGPT fact-checks the claims on chosen pages, checks that each reference really supports what the page says (with optional live web search), and flags copyright, licence, legal, originality and bias risks.

## Search data: Google, files and keywords
- **Google Search Console and GA4** (Configuration › Google): sign in with your own Google Cloud "Desktop app" OAuth client — the screen walks you through the 5 steps. Read-only access; the sign-in is stored encrypted.
- **Import files** (Reports › Import SEO data, Cmd+I, or drag files onto the Search Performance tab): GSC CSV or ZIP exports, GA4 CSV, XML sitemaps, URL lists, Ahrefs / Semrush / Keyword Planner keyword exports, backlink exports, any CSV with a URL column.
- **Keywords**: add your most important keywords (optionally pinned to a page) in the Keywords tab. Each one gets a status (top 3, striking distance, cannibalised, not targeted…), an on-page score and a to-do list.
- Data is joined to the crawled pages: no impressions, striking distance, low CTR, losing clicks, no traffic, traffic pages the crawl did not reach.

## Progress history (PostgreSQL)
Every finished crawl is saved to PostgreSQL (scores, issues and pages). The **Progress** tab shows score trends, and between any two crawls: issues fixed, new, improving, getting worse, and still open (with how long), pages fixed, pages with new issues, status code changes, new and removed pages. CrawlScope creates its own tables in a `crawlscope` schema.

**Development: Docker.** The dev database runs in Docker (`docker-compose.yml`), on port 5440 and reachable from this Mac only. Its generated password is in `.env`, which is never packaged into the app.
```bash
npm run db:up      # start (Docker Desktop must be running)
npm run db:down    # stop, keeps the data
npm run db:psql    # SQL shell
npm run db:reset   # delete the container and all its data
```
In development (`npm start`) the app uses this database automatically, as long as no other database is saved in Configuration › Database.

**Live: your server.** In the app, open Configuration › Database and enter your server's host, port, database, user and password (or a connection string), set SSL to *Required*, and click Connect. That connection is stored encrypted in the macOS keychain and replaces the Docker one. On the server, give CrawlScope its own login that can only touch its own schema:
```sql
CREATE ROLE crawlscope LOGIN PASSWORD 'choose-a-strong-password';
CREATE SCHEMA crawlscope AUTHORIZATION crawlscope;   -- run inside the database you want to use
```
Only allow your own IP address to reach the Postgres port (firewall / `pg_hba.conf`), and keep SSL on.

## Drill-down
Click any URL in an issue list, the Inlinks / Outlinks tabs, or right-click › Explore, to open the page explorer: the page's scores, the pages below it in the site structure (e.g. all articles under /stories), what it links to, what links to it, and its issues. Click any row to go deeper; the breadcrumb goes back up.

## Crash recovery
While a crawl runs, CrawlScope saves a checkpoint of it every minute (in its settings folder, not your documents). If the app crashes, is force-quit, or is closed while a crawl is still running, the next launch offers to restore it. A crawl that was interrupted comes back paused: press **Resume** and it carries on with the URLs that were still queued. Quitting normally with a finished crawl removes the checkpoint, so save the crawl (Cmd+S) if you want to keep it.

The crawl is still held in memory, so very large sites are limited by RAM.

## Busy servers
Answers of 429, 502, 503 and 504 are retried up to 3 times with back-off (honouring Retry-After), and the crawler slows itself down while the server is struggling (Configuration › Limits & Speed).

## Reports
HTML and PDF audit reports (SEO, AI readiness, trust and sources) with your logo, company name, client name and colour (Configuration › Report branding), CSV exports (any tab, all data, all issues, all links), XML sitemap generator, llms.txt generator.

## Project layout
- `src/core/`: crawl engine, HTML analyzer, issue rules, AI scoring, exports (plain Node, no Electron dependency)
- `src/main/`: Electron main process
  - `main.js` creates the window; `state.js` holds what the modules share (window, current crawl, search data)
  - `crawl-session.js` runs the current crawl and streams it to the UI; `recovery.js` writes and restores checkpoints
  - `ipc/` has one file per area of the UI: `crawl`, `exports`, `search-data`, `history`, `ai`
  - `history.js` and `history-schema.js` are the PostgreSQL history and its migrations
  - `js-renderer.js` and `screenshotter.js` drive hidden Chromium windows; `ai-providers.js` runs Claude / Codex / Ollama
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
- **Auto-update.** `src/main/updater.js` uses electron-updater, and stays off until you say where releases live. Add a `publish` entry under `build` in `package.json` (for example `{ "provider": "github", "owner": "…", "repo": "…" }` or a `generic` URL) and publish the files from `./dist` there. Packaged builds then check for updates at launch, download in the background and install on quit. macOS updates require a signed app.

## Contributing
Contributions are welcome: bug reports, fixes, new SEO checks and documentation. Read [CONTRIBUTING.md](CONTRIBUTING.md) to get set up, and please follow the [Code of Conduct](CODE_OF_CONDUCT.md). Report security problems privately as described in [SECURITY.md](SECURITY.md).

## License
[MIT](LICENSE)
