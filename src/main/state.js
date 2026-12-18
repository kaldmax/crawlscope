'use strict';
/**
 * State shared by the main-process modules: the window, the current crawl and its analysis,
 * and the search data joined to it. Everything else in src/main reads and writes it through `ctx`.
 */
const { EventEmitter } = require('events');

/** `--name=value` and `--flag` command-line switches. */
const args = Object.fromEntries(
  process.argv
    .slice(1)
    .filter(a => a.startsWith('--'))
    .map(a => {
      const [k, ...v] = a.slice(2).split('=');
      return [k, v.join('=') || true];
    }),
);

const emptySearchData = () => ({ gsc: null, ga: null, imports: [] });

const ctx = {
  args,
  win: null,
  crawler: null,
  /** Output of finalize() for the current crawl. */
  result: null,
  /** Records changed since the last flush to the renderer, by id. */
  pending: new Map(),
  flushTimer: null,
  jsRenderer: null,
  /** Report branding (logo, names, colour) set from Configuration. */
  brand: {},
  /** Search Console / Analytics / uploaded files. Kept across re-crawls of the same site. */
  sdata: emptySearchData(),
  /** The site `sdata` belongs to (host without www). */
  dataSite: '',
};

/**
 * Cross-module notifications:
 *  - 'crawl-done' (crawler): the crawl finished or was stopped, and its analysis is ready
 *  - 'crawl-changed' (crawler): data was added after the crawl (AI reviews, trust audits)
 */
const events = new EventEmitter();

function send(channel, data) {
  if (ctx.win && !ctx.win.isDestroyed()) ctx.win.webContents.send(channel, data);
}

module.exports = { ctx, events, send, args, emptySearchData };
