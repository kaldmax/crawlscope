'use strict';
/* Page explorer: click any URL to drill into it — the pages inside its section (e.g. all articles
   under /stories), the pages it links to, the pages linking to it, and its issues. Global: Explorer */
/* global cs, App, S, esc, ISSUE_META, tcls */

const EX = { stack: [], tab: 'section', q: '', out: {}, inn: {} };
const exPath = u => {
  try {
    const x = new URL(u);
    let p = x.pathname;
    try {
      p = decodeURI(p);
    } catch {}
    return { host: x.host, path: p.replace(/\/+$/, '') || '/' };
  } catch {
    return { host: '', path: u };
  }
};
const pageRows = () => S.rows.filter(r => r.internal);

const Explorer = {
  open(target) {
    EX.stack = [];
    Explorer.push(target);
  },
  push(target) {
    const t = typeof target === 'number' ? { id: target } : target;
    EX.stack.push(t);
    EX.tab = 'auto';
    EX.q = '';
    Explorer.render();
  },
  back() {
    EX.stack.pop();
    EX.tab = 'auto';
    EX.q = '';
    if (!EX.stack.length) return Explorer.close();
    Explorer.render();
  },
  close() {
    const el = document.querySelector('#explorer');
    if (el) el.remove();
    EX.stack = [];
  },
  async render() {
    const cur = EX.stack[EX.stack.length - 1];
    if (!cur) return;
    let el = document.querySelector('#explorer');
    if (!el) {
      el = document.createElement('div');
      el.id = 'explorer';
      el.innerHTML = '<div class="ex-shade"></div><aside class="ex-panel"></aside>';
      document.body.appendChild(el);
      el.querySelector('.ex-shade').onclick = Explorer.close;
      document.addEventListener('keydown', function esc(e) {
        if (e.key === 'Escape' && document.querySelector('#explorer')) {
          Explorer.close();
          document.removeEventListener('keydown', esc);
        }
      });
    }
    const panel = el.querySelector('.ex-panel');
    const r = cur.id != null ? S.byId.get(cur.id) : null;
    const url = r ? r.url : cur.url;
    const { host, path } = exPath(url || '');
    const prefix = r ? path : cur.path;
    // pages inside this section: same host, path below this one
    const section = pageRows().filter(x => {
      const p = exPath(x.url);
      return p.host === host && p.path !== prefix && (prefix === '/' ? p.path.split('/').length === 2 : p.path.startsWith(prefix + '/'));
    });
    if (r && EX.out[r.id] === undefined) {
      EX.out[r.id] = null;
      cs.links({ id: r.id, dir: 'out' }).then(l => {
        EX.out[r.id] = l;
        Explorer.render();
      });
    }
    if (r && EX.inn[r.id] === undefined) {
      EX.inn[r.id] = null;
      cs.links({ id: r.id, dir: 'in' }).then(l => {
        EX.inn[r.id] = l;
        Explorer.render();
      });
    }
    const uniq = (links, key) => {
      if (!links) return null;
      const seen = new Map();
      for (const l of links) {
        if (!l.internal || l.otherId === (r && r.id)) continue;
        if (!seen.has(l.otherId)) seen.set(l.otherId, { ...l, n: 0 });
        seen.get(l.otherId).n++;
      }
      return [...seen.values()]
        .map(l => ({ link: l, rec: S.byId.get(l.otherId) }))
        .filter(x => (key === 'out' ? x.rec && x.rec.kind === 'html' : x.rec));
    };
    const outs = r ? uniq(EX.out[r.id], 'out') : [];
    const ins = r ? uniq(EX.inn[r.id], 'in') : [];
    const issues = r ? (r.issues || []).map(id => ISSUE_META.find(m => m.id === id) || { id, name: id, priority: 'low' }) : [];
    if (EX.tab === 'auto')
      EX.tab = section.length ? 'section' : r && (outs === null || outs.length) ? 'out' : issues.length ? 'issues' : 'in';
    const tabs = [
      ['section', `Pages in this section`, section.length],
      ...(r
        ? [
            ['out', 'Links to', outs ? outs.length : '…'],
            ['in', 'Linked from', ins ? ins.length : '…'],
            ['issues', 'Issues', issues.length],
          ]
        : []),
    ];
    // breadcrumb of the URL path — each folder can be explored
    const segs = path.split('/').filter(Boolean);
    const crumbs = [
      `<a href="#" data-crumb="/">${esc(host)}</a>`,
      ...segs.map(
        (s, i) => `<a href="#" data-crumb="/${segs.slice(0, i + 1).join('/')}">${esc(s.length > 40 ? s.slice(0, 40) + '…' : s)}</a>`,
      ),
    ].join('<span>›</span>');
    const list = EX.tab === 'section' ? section.map(x => ({ rec: x })) : EX.tab === 'out' ? outs : EX.tab === 'in' ? ins : null;
    const q = EX.q.toLowerCase();
    const filtered = list ? list.filter(x => !q || (x.rec.url + ' ' + (x.rec.title || '')).toLowerCase().includes(q)) : null;
    const sub = x => {
      const p = exPath(x.url).path;
      return section.length && EX.tab === 'section' ? pageRows().filter(y => exPath(y.url).path.startsWith(p + '/')).length : 0;
    };
    const kpi = (l, v, cls) => `<div class="kpi"><div class="kv ${cls || ''}">${v}</div><div class="kl">${l}</div></div>`;
    const statusCls = s => (s >= 500 || s === 0 ? 'bad-t' : s >= 400 ? 'bad-t' : s >= 300 ? 'warn-t' : 'good-t');
    panel.innerHTML = `<div class="ex-h">
        <div class="ex-nav"><button class="btn small" data-x="back" title="Back">‹ Back</button><div class="ex-crumbs">${crumbs}</div><div class="spacer"></div>${r ? `<button class="btn small" data-x="browser">Open in browser</button><button class="btn small" data-x="grid">Show in grid</button>` : ''}<button class="btn small" data-x="close">✕</button></div>
        <h3>${r ? esc(r.title || exPath(r.url).path) : `Section ${esc(prefix)}`}</h3>
        <div class="muted small">${url ? lnk(url) : `<span class="u">${esc(host + prefix)}</span>`}</div>
        ${
          EX.stack.length > 1
            ? `<div class="ex-trail small muted">Path: ${EX.stack
                .map((s, i) => {
                  const x = s.id != null ? S.byId.get(s.id) : null;
                  return `<a href="#" data-trail="${i}">${esc(x ? exPath(x.url).path : s.path)}</a>`;
                })
                .join(' → ')}</div>`
            : ''
        }
      </div>
      ${r ? `<div class="kpis ex-k">${kpi('Status', `${r.status || '—'}`, statusCls(r.status))}${kpi('Indexable', r.indexable ? 'Yes' : 'No', r.indexable ? 'good-t' : 'warn-t')}${kpi('Words', r.wordCount ?? '–')}${kpi('Inlinks', r.inlinks ?? '–')}${kpi('Depth', r.depth ?? '–')}${kpi('Issues', (r.issues || []).length, (r.issues || []).length ? 'warn-t' : '')}${r.ai ? kpi('GEO · AEO · AIO', `${r.ai.geo} · ${r.ai.aeo} · ${r.ai.aio}`) : ''}${r.gscClicks != null ? kpi('Google clicks', r.gscClicks) : ''}${r.trust ? kpi('Trust', r.trust.score, tcls(r.trust.score)) : ''}</div>` : `<div class="kpis ex-k">${kpi('Pages', section.length)}${kpi('Errors (4xx/5xx)', section.filter(x => x.status >= 400 || x.status === 0).length, 'bad-t')}${kpi('Indexable', section.filter(x => x.indexable).length)}${kpi('With issues', section.filter(x => (x.issues || []).length).length, 'warn-t')}</div>`}
      <div class="ex-tabs">${tabs.map(([k, l, n]) => `<button class="${EX.tab === k ? 'active' : ''}" data-tab="${k}">${l} <b>${n}</b></button>`).join('')}${list ? `<input class="ex-q" placeholder="Filter…" value="${esc(EX.q)}">` : ''}</div>
      <div class="ex-body">${
        EX.tab === 'issues'
          ? issues.length
            ? issues
                .map(
                  m =>
                    `<div class="iss"><span class="pri ${m.priority}">${m.priority}</span><div><b>${esc(m.name)}</b><div class="muted">${esc(m.desc || '')}</div><div class="fix">Fix: ${esc(m.fix || '')}</div></div></div>`,
                )
                .join('')
            : '<div class="muted pad">No issues on this page.</div>'
          : filtered === null
            ? '<div class="muted pad">Loading…</div>'
            : filtered.length
              ? `<table class="tbl ex-t"><thead><tr><th>Page</th><th class="r">Status</th><th class="r">Words</th><th class="r">Issues</th>${EX.tab === 'section' ? '<th class="r">Sub-pages</th>' : '<th class="r">Links</th>'}<th></th></tr></thead><tbody>${filtered
                  .slice(0, 1000)
                  .map(x => {
                    const y = x.rec;
                    const n = EX.tab === 'section' ? sub(y) : x.link.n;
                    return `<tr class="click" data-go="${y.id}"><td><div class="ex-title">${esc(y.title || '(no title)')}</div><div class="small muted">${lnkDrill(y.url, exPath(y.url).path)}</div></td><td class="r"><span class="${statusCls(y.status)}">${y.status || '—'}</span></td><td class="r">${y.wordCount ?? ''}</td><td class="r ${(y.issues || []).length ? 'warn-t' : ''}">${(y.issues || []).length}</td><td class="r">${n || ''}</td><td class="r ex-go">›</td></tr>`;
                  })
                  .join(
                    '',
                  )}</tbody></table>${filtered.length > 1000 ? `<div class="muted small pad">Showing 1,000 of ${filtered.length}. Use the filter.</div>` : ''}`
              : `<div class="muted pad">${EX.tab === 'section' ? 'No crawled pages below this URL.' : 'None.'}</div>`
      }</div>`;
    const on = (sel, fn) =>
      panel.querySelectorAll(sel).forEach(
        b =>
          (b.onclick = e => {
            e.preventDefault();
            fn(b);
          }),
      );
    on('[data-x="back"]', Explorer.back);
    on('[data-x="close"]', Explorer.close);
    on('[data-x="browser"]', () => cs.openExternal(r.url));
    on('[data-x="grid"]', () => {
      Explorer.close();
      App.goToRecord(r.id, 'internal');
    });
    on('[data-tab]', b => {
      EX.tab = b.dataset.tab;
      Explorer.render();
    });
    on('[data-go]', b => Explorer.push(Number(b.dataset.go)));
    on('[data-trail]', b => {
      EX.stack = EX.stack.slice(0, Number(b.dataset.trail) + 1);
      EX.tab = 'auto';
      Explorer.render();
    });
    on('[data-crumb]', b => {
      const p = b.dataset.crumb;
      const rec = pageRows().find(x => {
        const e = exPath(x.url);
        return e.host === host && e.path === p && x.kind === 'html';
      });
      Explorer.push(rec ? { id: rec.id } : { path: p, url: `https://${host}${p}` });
    });
    const qi = panel.querySelector('.ex-q');
    if (qi) {
      qi.oninput = () => {
        EX.q = qi.value;
        const pos = qi.selectionStart;
        Explorer.render().then(() => {
          const n = document.querySelector('.ex-q');
          if (n) {
            n.focus();
            n.setSelectionRange(pos, pos);
          }
        });
      };
    }
  },
};
window.Explorer = Explorer;
App.explore = id => Explorer.open(id);
