'use strict';
/**
 * Headless crawls for the command line and scheduled crawls: crawl, analyse, snapshot, compare
 * with an earlier crawl and check regression rules. No window and no Electron needed (JavaScript
 * rendering is only available when a renderPage function is passed in).
 */
const fs = require('fs');
const zlib = require('zlib');
const { Crawler } = require('./crawler');
const { finalize } = require('./issues');
const { snapshot, compareSnapshots } = require('./compare');
const { evaluate } = require('./rules');

async function runCrawl(config, { renderPage = null, onProgress = null, signal = null } = {}) {
  const c = new Crawler(config, { renderPage });
  let timer = null;
  if (onProgress) timer = setInterval(() => onProgress(c.stats()), 2000);
  if (signal) signal.addEventListener('abort', () => c.stop(), { once: true });
  try {
    await c.start();
  } finally {
    if (timer) clearInterval(timer);
  }
  const result = finalize(c);
  return { crawler: c, result };
}

/** Reads a .cscrawl file (gzipped or plain JSON) or a snapshot (.json) and returns a snapshot. */
function loadSnapshot(file) {
  let buf = fs.readFileSync(file);
  if (buf[0] === 0x1f && buf[1] === 0x8b) buf = zlib.gunzipSync(buf);
  const data = JSON.parse(buf.toString('utf8'));
  if (!data || data.app !== 'CrawlScope') throw new Error(`${file} is not a CrawlScope crawl or snapshot`);
  if (data.kind === 'snapshot') return data;
  const c = Crawler.restore(data);
  return snapshot(c, finalize(c), require('path').basename(file));
}

function saveCrawlFile(crawler, file) {
  fs.writeFileSync(file, zlib.gzipSync(JSON.stringify(crawler.serialize())));
}

/** Crawl + compare + rules in one go. `before` is a snapshot (or null). */
function check(snap, before, { rules, mapRules } = {}) {
  const cmp = before ? compareSnapshots(before, snap, { mapRules }) : null;
  const verdict = evaluate(rules, snap, cmp);
  return { cmp, verdict };
}

module.exports = { runCrawl, loadSnapshot, saveCrawlFile, check, snapshot };
