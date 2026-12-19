'use strict';
/* Virtualised, sortable, resizable data grid. Global: Grid, getVal, fmtCell */

function getVal(r, k) {
  if (typeof k === 'function') return k(r);
  if (k.indexOf('.') > 0) {
    const [a, b] = k.split('.');
    return r[a] == null ? null : r[a][b];
  }
  return r[k];
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}

/* ---- Links in lists ----
 * lnk(url, label)      the link itself opens in the browser, with a copy button
 * lnkDrill(url, label) for rows whose click opens a drill-down: plain text plus "open in browser" and "copy" buttons
 * A capture-phase handler runs these buttons before any row click handler, so they never trigger the drill-down. */
const isWebUrl = u => /^https?:\/\//i.test(u || '');
function prettyUrl(u) {
  try {
    return decodeURI(u);
  } catch {
    return u;
  }
}
const lnkCopyBtn = u => `<button type="button" class="lk-b" data-lk-copy="${esc(u)}" title="Copy link" aria-label="Copy link">⧉</button>`;
const lnkOpenBtn = u =>
  `<button type="button" class="lk-b" data-lk-open="${esc(u)}" title="Open in browser" aria-label="Open in browser">↗</button>`;
function lnk(u, label) {
  const text = esc(label == null ? prettyUrl(u) : label);
  if (!isWebUrl(u)) return `<span class="u">${text}</span>`;
  return `<span class="lk"><a href="#" class="u lk-a" data-lk-open="${esc(u)}" title="Open in browser: ${esc(prettyUrl(u))}">${text}</a>${lnkCopyBtn(u)}</span>`;
}
function lnkDrill(u, label) {
  const text = esc(label == null ? prettyUrl(u) : label);
  if (!isWebUrl(u)) return `<span class="u">${text}</span>`;
  return `<span class="lk drill"><span class="u lk-t">${text}</span><span class="lk-acts">${lnkOpenBtn(u)}${lnkCopyBtn(u)}</span></span>`;
}
document.addEventListener(
  'click',
  e => {
    const b = e.target.closest && e.target.closest('[data-lk-open],[data-lk-copy]');
    if (!b) return;
    e.preventDefault();
    e.stopPropagation();
    if (b.dataset.lkOpen) return cs.openExternal(b.dataset.lkOpen);
    Promise.resolve(cs.copyText(b.dataset.lkCopy))
      .then(ok => {
        if (!ok) throw new Error('copy refused');
      })
      .then(
        () => {
          b.classList.add('done');
          b.textContent = '✓';
          setTimeout(() => {
            b.classList.remove('done');
            b.textContent = '⧉';
          }, 1200);
          if (window.App && App.toast) App.toast('Link copied', 'good');
        },
        () => window.App && App.toast && App.toast('Could not copy the link', 'bad'),
      );
  },
  true,
);
// keep a double-click on these buttons from opening the row
document.addEventListener('dblclick', e => e.target.closest && e.target.closest('.lk-b') && e.stopPropagation(), true);

function fmtBytes(n) {
  if (n == null || n === '') return '';
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1048576).toFixed(2) + ' MB';
}

function scoreClass(s) {
  return s >= 80 ? 'good' : s >= 50 ? 'ok' : 'bad';
}

function fmtCell(v, f) {
  if (v == null || v === '') return '';
  switch (f) {
    case 'status': {
      const c = v === 0 ? 'bad' : v < 300 ? 'good' : v < 400 ? 'warn' : 'bad';
      return `<span class="pill ${c}">${v === 0 ? '0' : v}</span>`;
    }
    case 'score':
      return `<span class="score ${scoreClass(v)}">${v}</span>`;
    case 'bool':
      return v ? '<span class="yes">Yes</span>' : '<span class="no">No</span>';
    case 'ms':
      return v + ' ms';
    case 'bytes':
      return fmtBytes(v);
    case 'pct':
      return v + '%';
    case 'idx':
      return `<span class="${v === 'Indexable' ? 'yes' : 'no'}">${v}</span>`;
    case 'url':
      return lnkDrill(v, v);
    default:
      return Array.isArray(v) ? esc(v.join(' | ')) : esc(v);
  }
}

class Grid {
  constructor(el, opts = {}) {
    this.el = el;
    this.opts = opts;
    this.rowH = 26;
    this.rows = [];
    this.cols = [];
    this.sort = null;
    this.selected = null;
    this.key = 'default';
    el.classList.add('grid');
    el.innerHTML =
      '<div class="g-head"></div><div class="g-body" tabindex="0"><div class="g-spacer"></div><div class="g-rows"></div></div>';
    this.head = el.querySelector('.g-head');
    this.body = el.querySelector('.g-body');
    this.spacer = el.querySelector('.g-spacer');
    this.rowsEl = el.querySelector('.g-rows');
    this.body.addEventListener('scroll', () => {
      this.head.scrollLeft = this.body.scrollLeft;
      this.paint();
    });
    this.rowsEl.addEventListener('click', e => {
      if (opts.onClick) {
        const t = e.target.closest('[data-i]');
        if (t && this.rows[Number(t.dataset.i)]) opts.onClick(this.rows[Number(t.dataset.i)], e);
      }
      const tr = e.target.closest('.g-row');
      if (!tr) return;
      this.select(Number(tr.dataset.i));
    });
    this.rowsEl.addEventListener('dblclick', e => {
      const tr = e.target.closest('.g-row');
      if (!tr) return;
      opts.onOpen && opts.onOpen(this.rows[Number(tr.dataset.i)]);
    });
    this.rowsEl.addEventListener('contextmenu', e => {
      const tr = e.target.closest('.g-row');
      if (!tr) return;
      e.preventDefault();
      this.select(Number(tr.dataset.i));
      opts.onContext && opts.onContext(this.rows[Number(tr.dataset.i)], e);
    });
    this.body.addEventListener('keydown', e => {
      if (!this.rows.length) return;
      const i = this.selIndex();
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        this.select(Math.min(this.rows.length - 1, i + 1), true);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        this.select(Math.max(0, i - 1), true);
      } else if (e.key === 'PageDown') {
        e.preventDefault();
        this.select(Math.min(this.rows.length - 1, i + 20), true);
      } else if (e.key === 'PageUp') {
        e.preventDefault();
        this.select(Math.max(0, i - 20), true);
      } else if ((e.metaKey || e.ctrlKey) && e.key === 'c' && i >= 0) {
        navigator.clipboard.writeText(this.rows[i].url || '');
      }
    });
    new ResizeObserver(() => this.paint()).observe(this.body);
  }

  rowId(r) {
    return r.id != null ? r.id : r.key;
  }
  selIndex() {
    return this.selected == null ? -1 : this.rows.findIndex(r => this.rowId(r) === this.selected);
  }

  setColumns(cols, key) {
    this.key = key || 'default';
    const saved = JSON.parse(localStorage.getItem('cw:' + this.key) || '{}');
    this.cols = cols.map(c => ({ ...c, w: saved[c.t] || c.w || 120 }));
    this.renderHead();
  }

  renderHead() {
    const total = this.cols.reduce((a, c) => a + c.w, 0) + 46;
    this.totalW = total;
    this.head.innerHTML =
      `<div class="g-hrow" style="width:${total}px"><div class="g-cell g-num">#</div>` +
      this.cols
        .map((c, i) => {
          const s = this.sort && this.sort.i === i ? (this.sort.dir > 0 ? ' ▲' : ' ▼') : '';
          return `<div class="g-cell${c.f === 'num' || c.f === 'ms' || c.f === 'bytes' || c.f === 'score' ? ' r' : ''}" data-i="${i}" style="width:${c.w}px" title="${esc(c.t)}">${esc(c.t)}${s}<span class="g-rz" data-i="${i}"></span></div>`;
        })
        .join('') +
      '</div>';
    this.head.querySelectorAll('.g-cell[data-i]').forEach(h =>
      h.addEventListener('click', e => {
        if (e.target.classList.contains('g-rz')) return;
        const i = Number(h.dataset.i);
        this.sort = this.sort && this.sort.i === i ? (this.sort.dir > 0 ? { i, dir: -1 } : null) : { i, dir: 1 };
        this.applySort();
        this.renderHead();
        this.paint(true);
      }),
    );
    this.head.querySelectorAll('.g-rz').forEach(rz =>
      rz.addEventListener('mousedown', e => {
        e.preventDefault();
        e.stopPropagation();
        const i = Number(rz.dataset.i);
        const x0 = e.clientX;
        const w0 = this.cols[i].w;
        const mm = ev => {
          this.cols[i].w = Math.max(40, w0 + ev.clientX - x0);
          this.renderHead();
          this.paint(true);
        };
        const mu = () => {
          document.removeEventListener('mousemove', mm);
          document.removeEventListener('mouseup', mu);
          const saved = JSON.parse(localStorage.getItem('cw:' + this.key) || '{}');
          saved[this.cols[i].t] = this.cols[i].w;
          localStorage.setItem('cw:' + this.key, JSON.stringify(saved));
        };
        document.addEventListener('mousemove', mm);
        document.addEventListener('mouseup', mu);
      }),
    );
  }

  applySort() {
    if (!this.sort) return;
    const c = this.cols[this.sort.i];
    const d = this.sort.dir;
    this.rows.sort((a, b) => {
      let x = getVal(a, c.k),
        y = getVal(b, c.k);
      if (x == null || x === '') return 1;
      if (y == null || y === '') return -1;
      if (typeof x === 'number' && typeof y === 'number') return (x - y) * d;
      if (typeof x === 'boolean') return ((x ? 1 : 0) - (y ? 1 : 0)) * d;
      return String(x).localeCompare(String(y), undefined, { numeric: true }) * d;
    });
  }

  setRows(rows) {
    this.rows = rows;
    this.applySort();
    this.spacer.style.height = rows.length * this.rowH + 'px';
    this.spacer.style.width = (this.totalW || 0) + 'px';
    this.paint(true);
  }

  paint(force) {
    const top = this.body.scrollTop;
    const h = this.body.clientHeight || 600;
    const start = Math.max(0, Math.floor(top / this.rowH) - 5);
    const end = Math.min(this.rows.length, Math.ceil((top + h) / this.rowH) + 5);
    if (!force && this._range && this._range[0] === start && this._range[1] === end) return;
    this._range = [start, end];
    let html = '';
    for (let i = start; i < end; i++) {
      const r = this.rows[i];
      const sel = this.rowId(r) === this.selected ? ' sel' : '';
      html += `<div class="g-row${sel}${i % 2 ? ' odd' : ''}" data-i="${i}" style="top:${i * this.rowH}px;width:${this.totalW}px"><div class="g-cell g-num">${i + 1}</div>`;
      for (const c of this.cols) {
        const v = getVal(r, c.k);
        html += `<div class="g-cell${c.f === 'num' || c.f === 'ms' || c.f === 'bytes' || c.f === 'score' ? ' r' : ''}" style="width:${c.w}px">${fmtCell(v, c.f)}</div>`;
      }
      html += '</div>';
    }
    this.rowsEl.innerHTML = html;
    if (!this.rows.length && this.opts.empty) this.rowsEl.innerHTML = `<div class="g-empty">${this.opts.empty}</div>`;
  }

  select(i, scroll) {
    const r = this.rows[i];
    if (!r) return;
    this.selected = this.rowId(r);
    if (scroll) {
      const y = i * this.rowH;
      if (y < this.body.scrollTop) this.body.scrollTop = y;
      else if (y + this.rowH > this.body.scrollTop + this.body.clientHeight)
        this.body.scrollTop = y - this.body.clientHeight + this.rowH * 2;
    }
    this.paint(true);
    this.opts.onSelect && this.opts.onSelect(r);
  }

  toCsv() {
    const q = v => {
      const s = v == null ? '' : Array.isArray(v) ? v.join(' | ') : String(v);
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    return [this.cols.map(c => q(c.t)).join(','), ...this.rows.map(r => this.cols.map(c => q(getVal(r, c.k))).join(','))].join('\r\n');
  }
}
