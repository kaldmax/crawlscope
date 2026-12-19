'use strict';
/** robots.txt tester: which URLs each bot may crawl, and the rule that decides it. */
const robotsParser = require('robots-parser');

function testRobots({ text, urls, agents }) {
  const list = (urls || []).map(u => String(u).trim()).filter(Boolean);
  if (!list.length) return [];
  let origin;
  try {
    origin = new URL(list[0]).origin;
  } catch {
    throw new Error('Enter full URLs, starting with https://');
  }
  const lines = String(text || '').split(/\r?\n/);
  const parser = robotsParser(origin + '/robots.txt', String(text || ''));
  const rows = [];
  for (const url of list.slice(0, 500)) {
    for (const agent of agents && agents.length ? agents : ['*']) {
      const ok = parser.isAllowed(url, agent) !== false;
      const line = parser.getMatchingLineNumber(url, agent);
      rows.push({ url, agent, allowed: ok, line, rule: line > 0 ? lines[line - 1].trim() : ok ? 'No rule matches: allowed' : '' });
    }
  }
  return rows;
}

module.exports = { testRobots };
