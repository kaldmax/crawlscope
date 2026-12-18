'use strict';
/** The issue catalogue and the per-URL rules. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { ISSUES, ISSUE_BY_ID, recordIssues } = require('../src/core/issues');
const { DEFAULT_CONFIG } = require('../src/core/crawler');

const issuesOf = (rec, hasSitemap = false) => recordIssues(rec, DEFAULT_CONFIG, hasSitemap);
/** A healthy indexable internal page; tests override what they need. */
const pageRec = extra => ({
  internal: true,
  kind: 'html',
  status: 200,
  state: 'done',
  indexable: true,
  depth: 1,
  url: 'https://site.example/page',
  title: 'A perfectly reasonable page title here',
  titleLength: 38,
  titlePixels: 320,
  titleCount: 1,
  metaDescription: 'x'.repeat(120),
  metaDescLength: 120,
  metaDescPixels: 700,
  metaDescCount: 1,
  h1: ['Heading'],
  h1Count: 1,
  h2: ['Sub'],
  h2Count: 1,
  wordCount: 600,
  contentWordCount: 600,
  canonical: 'https://site.example/page',
  headers: {},
  ...extra,
});

test('every issue is well formed and has a unique id', () => {
  const ids = new Set();
  for (const i of ISSUES) {
    assert.match(i.id, /^[a-z0-9_]+$/, `id ${i.id}`);
    assert.ok(!ids.has(i.id), `duplicate id ${i.id}`);
    ids.add(i.id);
    assert.ok(i.name && i.desc && i.fix && i.cat, `${i.id} needs name, desc, fix and cat`);
    assert.ok(['issue', 'warning', 'opportunity'].includes(i.type), `${i.id} type`);
    assert.ok(['high', 'medium', 'low'].includes(i.priority), `${i.id} priority`);
    assert.ok(typeof i.check === 'function' || i.site === true, `${i.id} needs a check or to be site-wide`);
    assert.equal(ISSUE_BY_ID[i.id], i);
  }
});

test('response code rules', () => {
  assert.ok(issuesOf({ internal: true, status: 404, kind: 'html' }).includes('resp_4xx'));
  assert.ok(issuesOf({ internal: true, status: 503, kind: 'html' }).includes('resp_5xx'));
  assert.ok(issuesOf({ internal: true, status: 0, kind: 'html' }).includes('resp_noresp'));
  assert.ok(!issuesOf({ internal: true, status: 0, kind: 'html', blockedByRobots: true }).includes('resp_noresp'));
  assert.ok(issuesOf({ internal: true, status: 0, kind: 'html', blockedByRobots: true }).includes('resp_blocked'));
  assert.ok(issuesOf({ internal: true, status: 302, kind: 'html' }).includes('resp_302'));
  assert.ok(issuesOf({ internal: false, status: 404 }).includes('ext_broken'));
  assert.ok(!issuesOf({ internal: false, status: 404 }).includes('resp_4xx'), 'external errors are not internal 4xx');
});

test('title and description rules', () => {
  assert.ok(issuesOf(pageRec({ title: '', titleLength: 0, titleCount: 0 })).includes('title_missing'));
  assert.ok(issuesOf(pageRec({ title: 'Short', titleLength: 5, titlePixels: 40 })).includes('title_short'));
  assert.ok(issuesOf(pageRec({ title: 'x'.repeat(90), titleLength: 90, titlePixels: 800 })).includes('title_long'));
  assert.ok(issuesOf(pageRec({ metaDescription: '', metaDescLength: 0, metaDescCount: 0 })).includes('desc_missing'));
  const healthy = issuesOf(pageRec());
  for (const id of ['title_missing', 'title_short', 'title_long', 'desc_missing'])
    assert.ok(!healthy.includes(id), `${id} on a healthy page`);
});

test('JavaScript redirects and oversized pages are reported', () => {
  assert.ok(issuesOf(pageRec({ jsRedirectUrl: 'https://site.example/new' })).includes('js_redirect'));
  assert.ok(!issuesOf(pageRec()).includes('js_redirect'));
  assert.ok(issuesOf({ internal: true, status: 200, kind: 'html', tooLarge: true }).includes('page_too_large'));
  assert.ok(!issuesOf(pageRec()).includes('page_too_large'));
});

test('a rule that throws on an incomplete record is skipped, not fatal', () => {
  assert.doesNotThrow(() => issuesOf({}));
  assert.doesNotThrow(() => issuesOf({ internal: true, kind: 'html', status: 200 }));
});
