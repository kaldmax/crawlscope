'use strict';
/**
 * Regression rules: "metric operator number", one per line, e.g. `new_5xx > 0` or `health < 70`.
 * Used by scheduled crawls (alerts) and the command line (exit code 1 when a rule fails).
 */

const DEFAULT_RULES = `# Alert when any of these is true. One rule per line: metric, operator, number.
new_5xx > 0
new_4xx > 0
newly_noindex > 0
robots_changes > 0
canonical_changes > 5
pages_removed > 10
health_drop > 5
new_high_issues > 0`;

const METRICS = {
  health: { label: 'Health score', get: c => c.snap.health },
  pages: { label: 'HTML pages', get: c => (c.snap.summary || {}).htmlPages || 0 },
  indexable: { label: 'Indexable pages', get: c => (c.snap.summary || {}).indexable || 0 },
  errors_4xx: { label: 'Pages with 4xx', get: c => ((c.snap.summary || {}).status || {})['4xx'] || 0 },
  errors_5xx: { label: 'Pages with 5xx', get: c => ((c.snap.summary || {}).status || {})['5xx'] || 0 },
  avg_response: { label: 'Average response (ms)', get: c => (c.snap.summary || {}).avgResponse || 0 },
  issue_types: { label: 'Issue types', get: c => c.snap.issues.length },
  high_issues: {
    label: 'High-priority issue types',
    get: c => c.snap.issues.filter(i => i.priority === 'high' && i.type === 'issue').length,
  },
  // these need a previous crawl
  health_drop: { label: 'Health score drop', cmp: true, get: c => (c.cmp.a.health || 0) - (c.cmp.b.health || 0) },
  pages_removed: { label: 'Pages removed', cmp: true, get: c => c.cmp.counts.removed },
  pages_added: { label: 'Pages added', cmp: true, get: c => c.cmp.counts.added },
  new_4xx: { label: 'Pages that became 4xx', cmp: true, get: c => c.cmp.pages.newErrors.filter(p => p.after < 500).length },
  new_5xx: { label: 'Pages that became 5xx', cmp: true, get: c => c.cmp.pages.newErrors.filter(p => p.after >= 500).length },
  status_changes: { label: 'Status code changes', cmp: true, get: c => c.cmp.counts.statusChanged },
  newly_noindex: { label: 'Pages that became non-indexable', cmp: true, get: c => c.cmp.counts.becameNonIndexable },
  title_changes: { label: 'Title changes', cmp: true, get: c => c.cmp.counts.titleChanged },
  description_changes: { label: 'Meta description changes', cmp: true, get: c => c.cmp.counts.descriptionChanged },
  h1_changes: { label: 'H1 changes', cmp: true, get: c => c.cmp.counts.h1Changed },
  canonical_changes: { label: 'Canonical changes', cmp: true, get: c => c.cmp.counts.canonicalChanged },
  robots_changes: { label: 'Meta robots changes', cmp: true, get: c => c.cmp.counts.robotsChanged },
  content_drops: { label: 'Pages that lost 30%+ of their words', cmp: true, get: c => c.cmp.counts.contentDropped },
  schema_lost: { label: 'Pages that lost structured data', cmp: true, get: c => c.cmp.counts.schemaLost },
  slower_pages: { label: 'Pages that got much slower', cmp: true, get: c => c.cmp.counts.slower },
  new_issues: { label: 'New issue types', cmp: true, get: c => c.cmp.issues.filter(i => i.change === 'new').length },
  new_high_issues: {
    label: 'New high-priority issue types',
    cmp: true,
    get: c => c.cmp.issues.filter(i => i.change === 'new' && i.priority === 'high' && i.type === 'issue').length,
  },
  indexable_drop_pct: {
    label: 'Drop in indexable pages (%)',
    cmp: true,
    get: c => {
      const m = c.cmp.metrics.find(x => x.label === 'Indexable pages');
      return m && m.a ? Math.round(((m.a - m.b) / m.a) * 1000) / 10 : 0;
    },
  },
};

const OPS = {
  '>': (a, b) => a > b,
  '>=': (a, b) => a >= b,
  '<': (a, b) => a < b,
  '<=': (a, b) => a <= b,
  '==': (a, b) => a === b,
  '=': (a, b) => a === b,
  '!=': (a, b) => a !== b,
};

function parseRules(text) {
  const rules = [];
  const errors = [];
  for (const raw of String(text == null ? DEFAULT_RULES : text).split('\n')) {
    const l = raw.replace(/#.*/, '').trim();
    if (!l) continue;
    const m = /^([a-z0-9_:.-]+)\s*(>=|<=|==|!=|>|<|=)\s*(-?\d+(?:\.\d+)?)$/i.exec(l);
    if (!m) {
      errors.push(`Not understood: "${l}" (write metric, operator, number, e.g. new_5xx > 0)`);
      continue;
    }
    const key = m[1].toLowerCase();
    if (!METRICS[key] && !/^(issue|new):[a-z0-9_]+$/.test(key)) {
      errors.push(`Unknown metric "${m[1]}"`);
      continue;
    }
    rules.push({ text: l, key, op: m[2], value: Number(m[3]) });
  }
  return { rules, errors };
}

/** Checks rules against a snapshot and (optionally) a comparison with the previous crawl. */
function evaluate(rulesText, snap, cmp) {
  const { rules, errors } = parseRules(rulesText);
  const ctx = { snap, cmp };
  const results = rules.map(r => {
    let label, value;
    if (r.key.startsWith('issue:') || r.key.startsWith('new:')) {
      const id = r.key.split(':')[1];
      const now = (snap.issues.find(i => i.id === id) || {}).count || 0;
      if (r.key.startsWith('new:')) {
        if (!cmp) return { ...r, skipped: true, label: `Increase in "${id}"` };
        const before = (cmp.issues.find(i => i.id === id) || {}).before || 0;
        value = now - before;
        label = `Increase in "${id}"`;
      } else {
        value = now;
        label = `Pages with "${id}"`;
      }
    } else {
      const m = METRICS[r.key];
      label = m.label;
      if (m.cmp && !cmp) return { ...r, label, skipped: true };
      value = m.get(ctx);
    }
    return { ...r, label, actual: value, failed: OPS[r.op](value, r.value) };
  });
  return { results, failed: results.filter(r => r.failed), errors };
}

/** Next time a schedule is due, after `from`. */
function nextRun(s, from = Date.now()) {
  const [hh, mm] = String(s.time || '06:00')
    .split(':')
    .map(Number);
  const d = new Date(from);
  if (s.every === 'hourly') {
    d.setMinutes(mm || 0, 0, 0);
    if (d.getTime() <= from) d.setHours(d.getHours() + 1);
    return d.getTime();
  }
  d.setHours(hh || 0, mm || 0, 0, 0);
  if (s.every === 'weekly') {
    const want = Number(s.weekday ?? 1);
    let add = (want - d.getDay() + 7) % 7;
    if (add === 0 && d.getTime() <= from) add = 7;
    d.setDate(d.getDate() + add);
    return d.getTime();
  }
  if (d.getTime() <= from) d.setDate(d.getDate() + 1);
  return d.getTime();
}

module.exports = { DEFAULT_RULES, METRICS, parseRules, evaluate, nextRun };
