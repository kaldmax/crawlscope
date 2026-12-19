'use strict';
/** A standalone HTML report of a crawl comparison (and rule results), for files, email and the CLI. */

const h = s =>
  String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const SECTIONS = [
  ['newErrors', 'Pages that started returning errors', ['Before', 'After']],
  ['becameNonIndexable', 'Pages that became non-indexable', ['Before', 'After']],
  ['robotsChanged', 'Meta robots changed', ['Before', 'After']],
  ['canonicalChanged', 'Canonical changed', ['Before', 'After']],
  ['removed', 'Pages missing from the second crawl', null],
  ['added', 'New pages', null],
  ['statusChanged', 'Status code changed', ['Before', 'After']],
  ['titleChanged', 'Title changed', ['Before', 'After']],
  ['descriptionChanged', 'Meta description changed', ['Before', 'After']],
  ['h1Changed', 'H1 changed', ['Before', 'After']],
  ['contentDropped', 'Lost 30% or more of their words', ['Words before', 'Words after']],
  ['schemaLost', 'Lost structured data', ['Before', 'After']],
  ['slower', 'Much slower', ['ms before', 'ms after']],
  ['inlinksDropped', 'Lost half or more of their internal links', ['Before', 'After']],
  ['becameIndexable', 'Pages that became indexable', ['Before', 'After']],
];

function compareReportHtml(cmp, verdict, opts = {}) {
  const title = opts.title || (cmp.mapping.crossSite ? 'Site comparison' : 'Crawl comparison');
  const when = t => (t ? new Date(t).toLocaleString() : '');
  const failed = verdict ? verdict.failed : [];
  const metric = m =>
    `<tr><td>${h(m.label)}</td><td class="n">${m.a.toLocaleString()}</td><td class="n">${m.b.toLocaleString()}</td><td class="n ${m.delta > 0 ? 'up' : m.delta < 0 ? 'down' : ''}">${m.delta > 0 ? '+' : ''}${m.delta.toLocaleString()}</td></tr>`;
  const rules = verdict
    ? `<h2>Checks</h2><table><tr><th>Check</th><th>Rule</th><th class="n">Value</th><th>Result</th></tr>${verdict.results
        .map(
          r =>
            `<tr><td>${h(r.label)}</td><td><code>${h(r.text)}</code></td><td class="n">${r.skipped ? '–' : r.actual}</td><td>${r.skipped ? '<span class="muted">needs an earlier crawl</span>' : r.failed ? '<b class="bad">Failed</b>' : '<span class="good">Passed</span>'}</td></tr>`,
        )
        .join('')}</table>`
    : '';
  const changed = cmp.issues.filter(i => i.change !== 'same');
  const issues = changed.length
    ? `<h2>Issues that changed</h2><table><tr><th>Issue</th><th>Priority</th><th class="n">Before</th><th class="n">After</th><th>Change</th></tr>${changed
        .map(
          i =>
            `<tr><td>${h(i.name)}</td><td>${h(i.priority)}</td><td class="n">${i.before}</td><td class="n">${i.after}</td><td class="${i.change === 'new' || i.change === 'worse' ? 'bad' : 'good'}">${h(i.change)}</td></tr>`,
        )
        .join('')}</table>`
    : '<h2>Issues</h2><p class="muted">No issue got better or worse.</p>';
  const sections = SECTIONS.map(([k, label, cols]) => {
    const list = cmp.pages[k] || [];
    const n = cmp.counts[k] || 0;
    if (!n) return '';
    const rows = list
      .slice(0, opts.maxRows || 200)
      .map(p =>
        cols
          ? `<tr><td class="u">${h(p.url)}${p.from ? `<div class="muted">was ${h(p.from)}</div>` : ''}</td><td>${h(p.before)}</td><td>${h(p.after)}</td></tr>`
          : `<tr><td class="u">${h(p.url)}${p.mappedTo ? `<div class="muted">expected at ${h(p.mappedTo)}</div>` : ''}</td><td>${h(p.status)}</td><td>${h(p.title)}</td></tr>`,
      )
      .join('');
    const head = cols
      ? `<tr><th>URL</th><th>${cols[0]}</th><th>${cols[1]}</th></tr>`
      : '<tr><th>URL</th><th>Status</th><th>Title</th></tr>';
    return `<h3>${h(label)} <span class="muted">(${n.toLocaleString()})</span></h3><table>${head}${rows}</table>${n > list.length ? `<p class="muted">…and ${(n - list.length).toLocaleString()} more</p>` : ''}`;
  }).join('');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${h(title)}</title><style>
body{font:14px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;color:#0f172a;max-width:1100px;margin:32px auto;padding:0 24px}
h1{font-size:24px;margin:0 0 4px}h2{margin-top:32px;font-size:18px}h3{font-size:15px;margin:24px 0 6px}
table{border-collapse:collapse;width:100%;margin:6px 0}td,th{border-bottom:1px solid #e2e8f0;padding:6px 8px;text-align:left;vertical-align:top}
th{background:#f8fafc;font-weight:600}.n{text-align:right;font-variant-numeric:tabular-nums}.u{word-break:break-all}
.muted{color:#64748b;font-size:12px}.bad{color:#dc2626}.good{color:#059669}.up{color:#0f766e}.down{color:#b45309}
.banner{padding:12px 16px;border-radius:8px;margin:16px 0;font-weight:600}.banner.bad{background:#fef2f2;border:1px solid #fecaca}.banner.good{background:#f0fdf4;border:1px solid #bbf7d0;color:#065f46}
code{background:#f1f5f9;padding:1px 5px;border-radius:4px}
</style></head><body>
<h1>${h(title)}</h1>
<p class="muted">Before: ${h(cmp.a.startUrl)} (${h(when(cmp.a.at))})<br>After: ${h(cmp.b.startUrl)} (${h(when(cmp.b.at))})${cmp.mapping.rules ? `<br>${cmp.mapping.rules} URL mapping rule(s)` : ''}</p>
${verdict ? (failed.length ? `<div class="banner bad">${failed.length} check${failed.length === 1 ? '' : 's'} failed: ${failed.map(f => h(f.label)).join(', ')}</div>` : '<div class="banner good">All checks passed</div>') : ''}
<h2>Summary</h2><table><tr><th></th><th class="n">Before</th><th class="n">After</th><th class="n">Change</th></tr>${cmp.metrics.map(metric).join('')}</table>
${rules}${issues}<h2>Pages</h2>${sections || '<p class="muted">No page-level changes.</p>'}
<p class="muted">Generated by CrawlScope · ${h(new Date().toLocaleString())}</p></body></html>`;
}

/** A few lines of plain text: for notifications, webhooks and the terminal. */
function compareSummaryText(cmp, verdict, site) {
  const lines = [];
  if (verdict && verdict.failed.length) {
    lines.push(`${site}: ${verdict.failed.length} check${verdict.failed.length === 1 ? '' : 's'} failed`);
    for (const f of verdict.failed) lines.push(`• ${f.label}: ${f.actual} (rule: ${f.text})`);
  } else lines.push(`${site}: all checks passed`);
  if (cmp) {
    const hm = cmp.metrics.find(m => m.label === 'Health score');
    if (hm && hm.a !== hm.b) lines.push(`Health ${hm.a} → ${hm.b}`);
    const c = cmp.counts;
    const bits = [
      c.newErrors && `${c.newErrors} new errors`,
      c.becameNonIndexable && `${c.becameNonIndexable} became non-indexable`,
      c.removed && `${c.removed} pages missing`,
      c.added && `${c.added} new pages`,
      c.titleChanged && `${c.titleChanged} title changes`,
    ].filter(Boolean);
    if (bits.length) lines.push(bits.join(' · '));
  }
  return lines.join('\n');
}

module.exports = { compareReportHtml, compareSummaryText };
