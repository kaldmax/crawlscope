# Contributing to CrawlScope

Thanks for helping. Bug reports, fixes, new SEO checks and documentation are all welcome.

## Before you start

- **Bugs:** open an issue with the steps to reproduce it. If you can, include the URL (or a small HTML page) that triggers it.
- **Small fixes** (typos, an obviously wrong check, a crash): send a pull request straight away.
- **Bigger changes** (new features, new dependencies, changes to the crawl file or database format): open an issue first so we can agree on the approach before you spend time on it.
- **Security problems:** do not open a public issue. See [SECURITY.md](SECURITY.md).

## Set up

You need Node.js 20.19 or later. Docker is only needed for the crawl history features.

```bash
git clone https://github.com/kaldmax/crawlscope.git
cd crawlscope
npm install
npm start            # run the app
```

To work on the PostgreSQL crawl history, copy `.env.example` to `.env`, set a password, and run `npm run db:up`.

## Where things live

| Folder | What it is |
|---|---|
| `src/core/` | Crawl engine, HTML analyzer, issue rules, AI scoring, exports. Plain Node with no Electron dependency, so it can be tested headless. |
| `src/main/` | Electron main process. `ipc/` has one file per area of the UI. |
| `src/renderer/` | The UI: plain browser scripts, no build step. |
| `test/` | A fixture website with deliberate SEO problems, plus the tests. |

Most contributions touch `src/core/`. The README's [Project layout](README.md#project-layout) section has more detail.

### Adding an SEO check

Checks live in the `ISSUES` list in [`src/core/issues.js`](src/core/issues.js). Each entry has an `id`, a category, a type (`issue`, `warning` or `opportunity`), a priority, a name, a description, a fix, and a `check(record, ctx)` function that returns true when a URL has the problem. If the check needs a value from the HTML, extract it in [`src/core/analyzer.js`](src/core/analyzer.js) first.

Add a test in [`test/issues.test.js`](test/issues.test.js) that shows the check firing on a bad page and staying quiet on a healthy one. If it needs a real page, add one to [`test/fixture-server.js`](test/fixture-server.js).

### Changing the history database

Add a migration with the next version number to `MIGRATIONS` in [`src/main/history-schema.js`](src/main/history-schema.js). Never edit a migration that has already been released.

## Checks to run before a pull request

```bash
npm run lint
npm run format       # Prettier rewrites the files; CI runs format:check
npm test
```

If you changed `src/main/` or `src/renderer/`, also run the app tests, which open a real window:

```bash
npm run smoke
npm run smoke:recovery
```

CI runs lint, the format check and `npm test` (including the database migration tests) on every pull request.

## Pull requests

- Keep each pull request to one change, and explain what it fixes or adds and why.
- Add or update tests for behaviour you change.
- Update the README when you change something users see.
- Don't commit `.env`, crawl files (`.cscrawl`), screenshots or anything containing data from sites you crawled.

By contributing, you agree that your contribution is licensed under the [MIT License](LICENSE).

## Code of conduct

Everyone taking part is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
