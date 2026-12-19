# Advanced SEO topics: what CrawlScope covers

Each of the 249 topics in the 12 sections of the advanced SEO list, plus the 10 research topics at the end, is checked against the app (December 2026).

**Status:** ✅ in the app, with a report and fix advice · 🟡 partly there · ❌ missing, could be built · ☁️ needs data or a hosted service a desktop crawler does not have (SERP data, a backlink index, running all the time) · 📚 a concept to learn, not an app feature

## Totals

| Section | ✅ | 🟡 | ❌ | ☁️ | 📚 |
|---|---|---|---|---|---|
| 1. Technical SEO | 21 | 7 | 0 | 1 | 1 |
| 2. Crawling & auditing | 17 | 2 | 0 | 1 | 0 |
| 3. Search engine algorithms | 1 | 7 | 1 | 0 | 11 |
| 4. Content & semantic SEO | 8 | 12 | 5 | 0 | 0 |
| 5. AI SEO & GEO | 20 | 7 | 3 | 0 | 0 |
| 6. Structured data & knowledge graph | 4 | 10 | 2 | 0 | 2 |
| 7. Link building & off-page | 2 | 7 | 1 | 7 | 3 |
| 8. Enterprise & ecommerce | 7 | 9 | 3 | 1 | 0 |
| 9. Python, data science & automation | 9 | 5 | 4 | 1 | 1 |
| 10. Testing & experimentation | 1 | 1 | 10 | 1 | 1 |
| 11. SERP & competitor intelligence | 2 | 7 | 1 | 6 | 0 |
| 12. Architecture & development | 6 | 7 | 0 | 0 | 3 |
| **All 249** | **98** | **81** | **30** | **18** | **22** |

Where a report exists, each issue in the app comes with why it matters and how to fix it (Issues tab, the HTML/PDF report, and the AI summary and page reviews).

## 1. Technical SEO

| # | Topic | | In CrawlScope |
|---|---|---|---|
| 1 | Crawl budget optimization | ✅ | Logs tab: crawl budget and waste reports from server logs |
| 2 | Crawl efficiency vs. crawl demand | 🟡 | Bot hits per page from logs next to Search Console impressions; no combined demand score |
| 3 | Googlebot crawl behavior analysis | ✅ | Verified Googlebot hits, status codes, pages never visited |
| 4 | Log file analysis | ✅ | Log import with reverse-DNS bot verification, fake bot detection |
| 5 | Crawl waste identification | ✅ | Crawl waste share; Googlebot hits on non-indexable URLs |
| 6 | Crawl traps and infinite URL spaces | ✅ | Crawl trap check (repeating folders, very deep paths, many parameters, calendars) and paths with 25+ parameter variations |
| 7 | JavaScript SEO and rendering | ✅ | JavaScript rendering, raw vs rendered diff, 8 rendering checks |
| 8 | CSR vs. SSR | ✅ | Content that depends on JavaScript, links that only exist after rendering |
| 9 | Dynamic rendering and hydration | 🟡 | Crawl as Googlebot and compare raw vs rendered; no bot-vs-user comparison or hydration-mismatch check |
| 10 | Google Web Rendering Service | 🟡 | Rendering in Chromium approximates it; Google's own limits are not emulated |
| 11 | Rendering queue analysis | 📚 | Google's queue cannot be observed from outside |
| 12 | Indexability vs. crawlability | ✅ | Indexability status per URL: blocked, noindex, canonicalised, errors |
| 13 | Advanced indexation management | ✅ | Directives, X-Robots-Tag, canonicals, Search Console URL Inspection |
| 14 | Index bloat detection | 🟡 | Parameter inventory with indexable counts, no-impression, thin and duplicate pages; no single index-bloat report |
| 15 | Canonicalization at scale | ✅ | 6 canonical checks |
| 16 | Hreflang at scale | ✅ | 8 hreflang checks |
| 17 | Faceted navigation SEO | ✅ | Technical tab: parameter inventory (kind, URLs, values, indexable, canonicalised, advice) and parameter explosions per path |
| 18 | URL parameter management | ✅ | Technical tab › URL parameters: every parameter, what kind it is and what to do with it |
| 19 | Pagination SEO | ✅ | Paginated pages noindexed or canonicalised to page 1, rel=next to broken or unlinked pages |
| 20 | Infinite scroll SEO | ✅ | Infinite scroll / “Load more” without crawlable page links |
| 21 | XML sitemap optimization | ✅ | Sitemap checks, sitemap and image sitemap generation |
| 22 | HTTP status code management | ✅ | 4xx, 5xx, timeouts, redirects |
| 23 | Soft 404 detection | ✅ | 200 pages titled “not found”, pages matching the site's not-found page, and a made-up URL test (missing pages answering 200 or redirecting home) |
| 24 | Redirect chains and loops | ✅ | Chains, loops, meta refresh and JavaScript redirects |
| 25 | Website migration SEO | ✅ | Compare old and new crawls with URL mapping, plus the redirect map checker (hop by hop: 301/308, chains, wrong target, broken target, loops) |
| 26 | International website architecture | 🟡 | Hreflang and language checks; no ccTLD / subfolder structure report |
| 27 | Core Web Vitals optimization | ✅ | Real-user CrUX data and bulk Lighthouse |
| 28 | INP, LCP, CLS deep analysis | 🟡 | Values per page; no LCP element, layout-shift sources or long tasks |
| 29 | Edge SEO | ☁️ | Changes made at the CDN are outside a crawler; it can verify the result |
| 30 | CDN-level SEO | 🟡 | Caching, compression and security headers checked |

## 2. Advanced crawling & auditing

| # | Topic | | In CrawlScope |
|---|---|---|---|
| 1 | Large-scale crawling | 🟡 | Hundreds of thousands of URLs on a desktop; millions need a hosted crawler |
| 2 | Crawl configuration and custom extraction | ✅ | XPath, CSS, regex, custom JavaScript |
| 3 | Crawl comparison and history | ✅ | Compare tab, Progress history in PostgreSQL |
| 4 | Crawl segmentation | ✅ | Segments |
| 5 | Crawl data visualization | ✅ | Crawl graph, Site Structure, dashboards |
| 6 | Website architecture mapping | ✅ | Site Structure and depth |
| 7 | Internal link graph analysis | ✅ | Inlinks, outlinks, anchors, link score |
| 8 | Orphan page detection | ✅ | From sitemaps, Search Console, Analytics and logs |
| 9 | Crawl depth optimization | ✅ | Depth report and deep-page issue |
| 10 | Internal PageRank distribution | ✅ | Link Score per page |
| 11 | Link equity flow analysis | 🟡 | Link score, nofollow, links to redirects and noindex; no flow between segments |
| 12 | Automated technical audits | ✅ | 171 checks, scheduled crawls, alerts |
| 13 | Content quality auditing | ✅ | Thin, duplicate, readability, spelling, YMYL, AI page review |
| 14 | Automated issue detection | ✅ | Issues tab with priority and fixes |
| 15 | Search Console integration | ✅ | Clicks, impressions, queries, URL Inspection |
| 16 | Google Analytics integration | ✅ | GA4 sessions, engagement, key events |
| 17 | Custom JavaScript crawling | ✅ | Custom JavaScript per page |
| 18 | API-based crawling | ✅ | Command line with JSON output; MCP server |
| 19 | Distributed crawling | ☁️ | Needs several machines |
| 20 | Database-driven auditing | ✅ | Every crawl in PostgreSQL, queryable with SQL |

## 3. Search engine algorithms

These describe how Google works; the app helps where they turn into checks on your pages.

| # | Topic | | In CrawlScope |
|---|---|---|---|
| 1 | How Google Search systems work | 📚 | |
| 2 | Ranking systems vs. signals | 📚 | |
| 3 | Neural matching | 📚 | |
| 4 | RankBrain | 📚 | |
| 5 | BERT and NLP | 📚 | |
| 6 | MUM and multimodal search | 📚 | |
| 7 | Passage ranking | 🟡 | Checks for clear sections, question headings and short answers |
| 8 | Query understanding | 📚 | |
| 9 | Query Deserves Freshness | 🟡 | Dates, stale content, last-modified |
| 10 | Information retrieval models | 📚 | |
| 11 | BM25 and TF-IDF | 🟡 | Topics use TF-IDF; no relevance score per query |
| 12 | Semantic search | 📚 | |
| 13 | Vector search and embeddings | ❌ | Topics could use embeddings for better similarity |
| 14 | Entity-based search | 🟡 | Entity structured data checks |
| 15 | Knowledge graphs | 🟡 | Organization schema and sameAs |
| 16 | Topical authority | 🟡 | Topic clusters |
| 17 | Search intent classification | ✅ | Custom AI "Search intent" per page |
| 18 | Query rewriting and expansion | 📚 | |
| 19 | Search personalization | 📚 | |
| 20 | Result diversification | 🟡 | Pages competing for the same topic |

## 4. Content & semantic SEO

| # | Topic | | In CrawlScope |
|---|---|---|---|
| 1 | Semantic SEO | 🟡 | Topics, entity schema |
| 2 | Entity-based content optimization | 🟡 | Custom AI can extract entities; no built-in entity report |
| 3 | Topical authority engineering | 🟡 | Clusters and internal link opportunities |
| 4 | Topical map development | 🟡 | Maps topics you have; does not plan missing ones |
| 5 | Content clustering at scale | ✅ | Topics tab |
| 6 | Semantic content networks | 🟡 | Link opportunities between related pages |
| 7 | Knowledge-graph content planning | ❌ | |
| 8 | Search intent mapping | 🟡 | Intent per page (Custom AI), not per query |
| 9 | Intent cannibalization | ✅ | Competing pages, and queries where several URLs compete in Google |
| 10 | Content gap analysis | ❌ | Needs competitor or SERP data |
| 11 | Content decay analysis | ✅ | Pages losing clicks, stale content |
| 12 | Content pruning | 🟡 | Thin, no impressions, no traffic; no keep / improve / remove verdict per page |
| 13 | Content consolidation | 🟡 | Near duplicates and competing pages |
| 14 | Information gain | ❌ | Needs comparison with the pages that rank |
| 15 | Uniqueness and originality | 🟡 | Duplicates inside the site, not against the web |
| 16 | Search intent satisfaction | 🟡 | GA4 engagement, AI page review |
| 17 | Content relevance scoring | 🟡 | Custom AI score |
| 18 | Entity salience | ❌ | |
| 19 | Semantic distance | 🟡 | Similarity between your pages (TF-IDF) |
| 20 | Query-document relevance | ❌ | Could score pages against their Search Console queries |
| 21 | Content quality classification | ✅ | Helpfulness score, YMYL quality rating |
| 22 | Programmatic content quality control | ✅ | Checks plus Custom AI on every page |
| 23 | Content freshness signals | ✅ | Dates, stale content, copyright year |
| 24 | E-E-A-T optimization | ✅ | Authors, credentials, expert review, sources |
| 25 | Editorial authority and attribution | ✅ | Trust & Compliance checks |

## 5. AI SEO & GEO

| # | Topic | | In CrawlScope |
|---|---|---|---|
| 1 | Generative Engine Optimization | ✅ | GEO score per page |
| 2 | Answer Engine Optimization | ✅ | AEO score per page |
| 3 | AI search optimization | ✅ | AI Readiness tab |
| 4 | Google AI Overviews | ✅ | AIO readiness score; visibility approximated with Gemini + Google Search |
| 5 | Google AI Mode | 🟡 | Same readiness checks; no API to track AI Mode answers |
| 6 | ChatGPT search visibility | ✅ | AI Visibility |
| 7 | Perplexity | ✅ | AI Visibility |
| 8 | Gemini | ✅ | AI Visibility |
| 9 | Microsoft Copilot | 🟡 | Bot access checks; no API to track Copilot answers |
| 10 | AI citation optimization | ✅ | Citations tracked, plus citation and source checks |
| 11 | AI brand mention tracking | ✅ | AI Visibility |
| 12 | AI search share of voice | ✅ | AI Visibility |
| 13 | LLM visibility measurement | ✅ | AI Visibility with history |
| 14 | LLM citation analysis | ✅ | Most cited sites |
| 15 | LLM crawlers and user agents | ✅ | AI bot list, AI bots in logs |
| 16 | GPTBot, OAI-SearchBot, Google-Extended | ✅ | Access per bot |
| 17 | AI bot access management | ✅ | |
| 18 | robots.txt for AI crawlers | ✅ | robots.txt tester |
| 19 | llms.txt | ✅ | Check and generate |
| 20 | Entity recognition in LLMs | 🟡 | Shows whether you are mentioned, not whether the facts are right |
| 21 | Brand entity optimization | 🟡 | Organization schema, sameAs |
| 22 | Structured data for AI search | ✅ | |
| 23 | RAG and SEO | 🟡 | Chunkable sections, concise answers |
| 24 | Vector database retrieval | 🟡 | Same checks as 23 |
| 25 | Chunking and retrieval | ✅ | Paragraph and section checks |
| 26 | AI query fan-out | ❌ | Could generate the sub-questions an AI asks and check your pages answer them |
| 27 | Source selection and citation probability | 🟡 | Which sites get cited; no probability model |
| 28 | AI search traffic attribution | ❌ | Could split GA4 sessions from ChatGPT, Perplexity, Gemini and Copilot |
| 29 | AI hallucination and brand accuracy | ❌ | Could ask AIs about your brand and compare with facts you enter |
| 30 | Measuring GEO performance | ✅ | Visibility trend and GEO scores |

## 6. Structured data & knowledge graph

| # | Topic | | In CrawlScope |
|---|---|---|---|
| 1 | Advanced Schema.org | ✅ | Required and recommended properties |
| 2 | JSON-LD architecture | 🟡 | Parsing and types; no @graph / @id analysis |
| 3 | Nested structured data | 🟡 | Parsed, no nesting checks |
| 4 | Entity relationships in schema | ❌ | @id links across pages |
| 5 | sameAs optimization | 🟡 | sameAs counted |
| 6 | Organization entity | ✅ | |
| 7 | Person entity | 🟡 | Author schema |
| 8 | Product knowledge graph | 🟡 | Price, SKU, availability extracted |
| 9 | Schema graph architecture | ❌ | |
| 10 | Entity reconciliation | 📚 | |
| 11 | Wikidata connections | 🟡 | Wikidata sameAs links count |
| 12 | Semantic relationships between entities | 📚 | |
| 13 | Structured data at scale | ✅ | |
| 14 | Schema automation | 🟡 | AI page audit suggests JSON-LD per page; no bulk generation |
| 15 | Schema validation and monitoring | ✅ | Validation plus scheduled crawls and alerts |
| 16 | Structured data for ecommerce | 🟡 | Product checks |
| 17 | Structured data for publishers | 🟡 | Article, author, dates |
| 18 | Entity disambiguation | 🟡 | sameAs |

## 7. Link building & off-page

A crawler sees your own site. Backlink topics need a backlink index (Ahrefs, Majestic, Moz); CrawlScope pulls their numbers per page.

| # | Topic | | In CrawlScope |
|---|---|---|---|
| 1 | Link equity modeling | 🟡 | Internal only |
| 2 | Digital PR | 📚 | |
| 3 | Entity-based link building | 📚 | |
| 4 | Topical relevance in link building | 📚 | |
| 5 | Link neighborhood analysis | ☁️ | |
| 6 | Link graph analysis | ✅ | Internal link graph |
| 7 | PageRank modeling | ✅ | Internal Link Score |
| 8 | Link velocity | ☁️ | |
| 9 | Link risk assessment | ☁️ | |
| 10 | Toxic link identification | ☁️ | |
| 11 | Link reclamation | 🟡 | Broken pages plus backlink counts from Ahrefs / Majestic / Moz |
| 12 | Unlinked brand mentions | ❌ | |
| 13 | Competitor backlink gap | ☁️ | |
| 14 | Digital PR measurement | 🟡 | AI Visibility shows mentions in AI answers |
| 15 | Brand authority signals | 🟡 | Domain and URL ratings from the SEO tools |
| 16 | Editorial link acquisition | 🟡 | Most cited sites in AI answers show where to get listed |
| 17 | Link intersect | ☁️ | |
| 18 | Internal vs. external equity | 🟡 | Internal link score next to backlink counts |
| 19 | Anchor text distribution | 🟡 | Internal anchors; external needs a backlink index |
| 20 | Backlink history | ☁️ | |

## 8. Enterprise & ecommerce

| # | Topic | | In CrawlScope |
|---|---|---|---|
| 1 | Enterprise SEO architecture | 🟡 | Segments, structure, projects |
| 2 | Millions of URLs | ☁️ | |
| 3 | International at enterprise scale | 🟡 | Hreflang at scale |
| 4 | Ecommerce faceted navigation | ✅ | See 1.17 |
| 5 | Product variant indexation | 🟡 | Canonical and duplicate checks; no variant detection |
| 6 | Product page canonicalization | ✅ | |
| 7 | Product feed SEO | ✅ | Feed check: Merchant Center XML or CSV against the pages (not crawled, broken, not indexable, price or availability differs) |
| 8 | Category page optimization | 🟡 | Checks by segment |
| 9 | Out-of-stock products | ✅ | Products report: out of stock, discontinued (redirect or 410), no availability |
| 10 | Large-scale internal linking | ✅ | Link opportunities |
| 11 | Automated metadata generation | ✅ | AI titles and descriptions, Custom AI |
| 12 | SEO governance and workflows | 🟡 | Projects with owners and editors; no tickets |
| 13 | SEO change management | 🟡 | Compare and alerts |
| 14 | SEO release management | ✅ | Staging vs production, CI exit codes |
| 15 | SEO testing | ❌ | |
| 16 | SEO forecasting | ❌ | |
| 17 | Business case development | ❌ | |
| 18 | SEO impact measurement | 🟡 | History and Search Console changes; no change annotations |
| 19 | Revenue attribution | 🟡 | GA4 key events per page; no revenue |
| 20 | Enterprise dashboards | 🟡 | Progress tab, Looker Studio on PostgreSQL |

## 9. Python, data science & automation

| # | Topic | | In CrawlScope |
|---|---|---|---|
| 1 | Python for technical SEO | 📚 | The command line and JSON output work from Python |
| 2 | SEO APIs and data pipelines | ✅ | Command line, PostgreSQL, MCP server |
| 3 | Search Console API | ✅ | |
| 4 | GA4 API | ✅ | |
| 5 | Custom extraction | ✅ | |
| 6 | BigQuery | ❌ | PostgreSQL instead |
| 7 | SQL for SEO | ✅ | |
| 8 | Looker Studio | 🟡 | CSV and PostgreSQL connector |
| 9 | Machine learning for SEO | ❌ | |
| 10 | NLP | 🟡 | TF-IDF topics, readability, spelling, AI prompts |
| 11 | Keyword clustering with embeddings | ❌ | |
| 12 | Automated intent classification | ✅ | Per page |
| 13 | SERP data mining | ☁️ | |
| 14 | Automated content classification | ✅ | Custom AI |
| 15 | Organic traffic anomaly detection | ❌ | Could run on the daily Search Console data |
| 16 | Predictive SEO analytics | 🟡 | Striking-distance keywords |
| 17 | n8n automation | 🟡 | Webhooks and command line; no n8n node |
| 18 | LLM-powered auditing | ✅ | |
| 19 | Automated internal linking | 🟡 | Suggestions, not inserted |
| 20 | AI content quality scoring | ✅ | |

## 10. Testing & experimentation

| # | Topic | | In CrawlScope |
|---|---|---|---|
| 1 | SEO A/B testing | ❌ | |
| 2 | Split URL testing | ❌ | |
| 3 | Time-based testing | ❌ | Could compare Search Console before and after a date |
| 4 | Causal impact | ❌ | |
| 5 | Difference-in-differences | ❌ | |
| 6 | Statistical significance | ❌ | |
| 7 | Holdout experiments | ❌ | |
| 8 | Traffic forecasting | ❌ | |
| 9 | Algorithm update impact | ❌ | Could mark Google update dates on Search Console charts |
| 10 | SERP volatility | ☁️ | |
| 11 | Correlation vs. causation | 📚 | |
| 12 | Release impact monitoring | 🟡 | On the site (Compare, alerts), not on traffic |
| 13 | Automated regression testing | ✅ | Rules with CI exit codes |
| 14 | Search Console anomaly detection | ❌ | |

## 11. SERP & competitor intelligence

| # | Topic | | In CrawlScope |
|---|---|---|---|
| 1 | SERP feature analysis | ☁️ | |
| 2 | SERP volatility | ☁️ | |
| 3 | Search intent evolution | ☁️ | |
| 4 | Competitor content intelligence | 🟡 | You can crawl a competitor's site |
| 5 | Competitor architecture analysis | 🟡 | Crawl it; no side-by-side report |
| 6 | Competitor keyword portfolio | ☁️ | |
| 7 | Keyword cannibalization | ✅ | |
| 8 | SERP overlap | ☁️ | |
| 9 | Share of voice | 🟡 | In AI answers; not in Google results |
| 10 | Keyword difficulty | ☁️ | |
| 11 | Search demand forecasting | ❌ | |
| 12 | Zero-click search | 🟡 | High impressions, low CTR |
| 13 | Featured snippets | ✅ | AEO checks |
| 14 | People Also Ask | 🟡 | Question headings, FAQ schema |
| 15 | Video and image results | 🟡 | Image checks and image sitemaps |
| 16 | Local pack | 🟡 | LocalBusiness schema checks; rankings need SERP data |

## 12. Architecture & development

| # | Topic | | In CrawlScope |
|---|---|---|---|
| 1 | Headless CMS | 🟡 | Rendering checks apply |
| 2 | Headless ecommerce | 🟡 | Same |
| 3 | Next.js | 🟡 | Same; no framework-specific checks |
| 4 | Nuxt | 🟡 | Same |
| 5 | Laravel | 🟡 | General server-rendered checks |
| 6 | SSR and SSG | ✅ | Raw vs rendered shows what is served |
| 7 | ISR | 📚 | |
| 8 | Dynamic metadata | ✅ | Flags titles and descriptions JavaScript changes |
| 9 | SEO-friendly API design | 📚 | |
| 10 | SEO microservices | 📚 | |
| 11 | SEO at database level | 🟡 | History database |
| 12 | Automated sitemap generation | ✅ | |
| 13 | Dynamic canonicals | ✅ | Flags canonicals JavaScript changes |
| 14 | SEO deployment pipelines | ✅ | Command line in CI |
| 15 | SEO monitoring with CI/CD | ✅ | |
| 16 | SEO infrastructure as code | 🟡 | Config and rules files for the command line |

## The 10 research topics

| Topic | | In CrawlScope |
|---|---|---|
| Building a crawler like Googlebot | 📚 | CrawlScope's crawler is open source to study |
| Reconstructing internal PageRank | ✅ | Link Score |
| Googlebot log analysis | ✅ | Logs tab |
| A semantic knowledge graph of a website | ❌ | |
| Brand visibility across LLMs | ✅ | AI Visibility |
| How AI engines select and cite sources | 🟡 | Most cited sites |
| Automated auditing with LLMs | ✅ | |
| Indexation problems across millions of URLs | 🟡 | Desktop scale |
| Statistically valid SEO experiments | ❌ | |
| Optimizing content for RAG retrieval | 🟡 | Chunking checks |
