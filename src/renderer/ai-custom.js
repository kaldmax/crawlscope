/* Custom AI prompts: the user's own question asked of every page (classification, sentiment,
   summaries, extraction, image alt text…). Prompts are kept in the settings, so each project has
   its own; answers are kept with the crawl. */
const CU = {
  presets: null,
  outputs: {},
  sel: null, // selected prompt id
  draft: null, // prompt being edited
  st: null, // job progress
  data: null, // { def, results, distribution } of the selected prompt
};

const cuPrompts = () => S.cfg.aiCustomPrompts || [];
const cuSave = list => {
  S.cfg.aiCustomPrompts = list;
  saveCfg();
};

function cuOpts(def, redo) {
  const c = S.cfg;
  return {
    def,
    provider: AIUI.providerId(),
    model: c.aiModel || '',
    language: c.aiLanguage || 'English',
    scope: def.scope || 'top',
    max: def.max || 25,
    concurrency: c.aiConcurrency || 2,
    redo: !!redo,
  };
}

async function cuLoad() {
  if (!CU.presets) {
    const p = await cs.customPresets();
    CU.presets = p.presets;
    CU.outputs = p.outputs;
  }
  CU.data = CU.sel ? await cs.customResults(CU.sel) : null;
}

function cuEditor(d) {
  const outs = Object.entries(CU.outputs)
    .map(([k, v]) => `<option value="${k}" ${d.output === k ? 'selected' : ''}>${esc(v)}</option>`)
    .join('');
  return `<div class="cu-ed">
    <div class="g2"><label class="fl">Name<input id="cuName" value="${esc(d.name || '')}" placeholder="e.g. Page type"></label>
    <label class="fl">Answer<select id="cuOut">${outs}</select></label></div>
    <label class="fl" id="cuChoicesL" ${d.output === 'label' ? '' : 'hidden'}>Choices <span class="muted small">(separated by commas)</span><input id="cuChoices" value="${esc(d.choices || '')}"></label>
    <label class="fl">What should the AI do with each page?<textarea id="cuPrompt" rows="3">${esc(d.prompt || '')}</textarea></label>
    <div class="cmp-row">
      <label class="cb"><input type="checkbox" id="cuContent" ${d.content !== false ? 'checked' : ''}><span>Send the page text</span></label>
      <label class="fl inl">Pages<select id="cuScope">${[
        ['top', 'Most important'],
        ['issues', 'Most issues'],
        ['all', 'All HTML pages'],
      ]
        .map(([k, v]) => `<option value="${k}" ${(d.scope || 'top') === k ? 'selected' : ''}>${v}</option>`)
        .join('')}</select></label>
      <label class="fl inl">Up to<input id="cuMax" type="number" min="1" max="500" value="${d.max || 25}" style="width:80px"></label>
    </div>
    <p class="muted small">${d.output === 'alt' ? 'Up to 5 images per page are downloaded and sent to the AI, those without alt text first.' : 'The page’s URL, title, description and H1 are always sent.'} Answers are saved with the crawl. Each page is one AI request.</p>
  </div>`;
}

Views.aicustom = async function (el) {
  const hasCrawl = !!S.rows.length;
  const prompts = cuPrompts();
  if (!CU.sel && prompts.length) CU.sel = prompts[0].id;
  await cuLoad();
  const def = CU.draft || prompts.find(p => p.id === CU.sel);
  const st = CU.st;
  const running = st && st.running;
  const runningThis = running && st.promptId === (def && def.id);
  const pills = prompts
    .map(p => `<button class="cu-pill ${p.id === CU.sel && !CU.draft ? 'on' : ''}" data-sel="${esc(p.id)}">${esc(p.name)}</button>`)
    .join('');
  const presetBtns = CU.presets.map(p => `<button class="btn small" data-preset="${p.id}">${esc(p.name)}</button>`).join('');
  const d = CU.data;
  const results = (d && d.results) || [];
  const ok = results.filter(r => !r.error);
  const failed = results.filter(r => r.error);
  const dist = d && d.distribution ? Object.entries(d.distribution).sort((a, b) => b[1] - a[1]) : [];
  const isAlt = def && def.output === 'alt';
  const rows = isAlt
    ? ok.flatMap(r =>
        (r.images || []).map(
          im =>
            `<tr><td class="u">${lnkDrill(r.url, r.url)}</td><td class="u">${lnk(im.src, im.src.split('/').pop() || im.src)}</td><td>${esc(im.alt)}</td></tr>`,
        ),
      )
    : ok.map(
        r =>
          `<tr class="click" data-rid="${r.id}"><td class="u">${lnkDrill(r.url, r.url)}</td><td><b>${esc(String(r.answer))}</b></td><td class="muted">${esc(r.note || '')}</td></tr>`,
      );
  el.innerHTML = `<div class="dash">
    <div class="card"><div class="ai-res-h"><h4>✦ Custom AI prompts</h4><div class="spacer"></div><button class="btn small" data-act="ai-settings">AI settings…</button></div>
      <p class="muted">Ask ${esc(AIUI.ready() ? AIUI.name() : 'the AI')} your own question about every page: classify pages, read sentiment or intent, summarise, pull out facts, or write missing image alt text. Results can be exported to CSV.</p>
      ${prompts.length ? `<div class="cu-pills">${pills}</div>` : ''}
      <div class="cu-presets"><span class="muted small">${prompts.length ? 'Add another:' : 'Start from an example:'}</span>${presetBtns}<button class="btn small" data-preset="">Write your own…</button></div>
    </div>
    ${
      def
        ? `<div class="card"><h4>${CU.draft ? 'New prompt' : esc(def.name)}</h4>${cuEditor(def)}
      ${
        runningThis
          ? cuProgress(st)
          : `<div class="btnrow"><button class="btn primary" id="cuRun" ${hasCrawl && AIUI.ready() && !running ? '' : 'disabled'}>${ok.length ? 'Run on more pages' : 'Run on pages'}</button>${ok.length ? '<button class="btn" id="cuRedo">Run again from scratch</button>' : ''}${CU.draft ? '<button class="btn" id="cuCancel">Cancel</button>' : '<button class="btn" id="cuDel">Delete prompt</button>'}${running ? ' <span class="muted small">Another prompt is running.</span>' : ''}${!AIUI.ready() ? ' ' + AIUI.connectLink() : ''}${!hasCrawl ? ' <span class="muted small">Crawl a website first.</span>' : ''}</div>`
      }</div>`
        : ''
    }
    ${
      ok.length
        ? `<div class="card"><div class="ai-res-h"><h4>Answers <span class="muted small">(${ok.length} page${ok.length === 1 ? '' : 's'})</span></h4><div class="spacer"></div><button class="btn small" id="cuCsv">Export CSV</button></div>
      ${dist.length && !isAlt ? `<div class="cu-dist">${dist.map(([k, n]) => `<span class="chip">${esc(k)} <b>${n}</b></span>`).join('')}</div>` : ''}
      <table class="tbl"><thead><tr>${isAlt ? '<th>Page</th><th>Image</th><th>Suggested alt text</th>' : `<th>Page</th><th>${esc(def ? def.name : 'Answer')}</th><th>Note</th>`}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`
        : ''
    }
    ${failed.length ? `<div class="card"><h4>Failed (${failed.length})</h4>${failed.map(x => `<div class="small">${lnk(x.url, x.url)} — <span class="bad-t">${esc(x.error)}</span></div>`).join('')}</div>` : ''}
  </div>`;
  AIUI.bind(el);
  cuBind(el, def);
};

function cuProgress(st) {
  const pct = st.total ? Math.round((st.done / st.total) * 100) : 0;
  return `<div class="rv-prog"><div class="rv-bar"><div style="transform:scaleX(${pct / 100})"></div></div><div class="rv-meta"><span class="spin"></span><b>${st.done} / ${st.total}</b> pages${st.failed ? ` · <span class="bad-t">${st.failed} failed</span>` : ''}<span class="muted u">${st.current.map(esc).join(' · ')}</span><button class="btn small" id="cuStop">Stop</button></div></div>`;
}

function cuBind(el, def) {
  const q = s => el.querySelector(s);
  const redraw = () => Views.aicustom(el);
  el.querySelectorAll('[data-sel]').forEach(
    b =>
      (b.onclick = () => {
        CU.sel = b.dataset.sel;
        CU.draft = null;
        redraw();
      }),
  );
  el.querySelectorAll('[data-preset]').forEach(
    b =>
      (b.onclick = () => {
        const p = CU.presets.find(x => x.id === b.dataset.preset);
        CU.draft = p ? { ...p, id: '' } : { name: '', output: 'text', prompt: '' };
        redraw();
      }),
  );
  el.querySelectorAll('[data-rid]').forEach(n => (n.onclick = () => App.goToRecord(Number(n.dataset.rid), 'internal')));
  if (!def) return;
  const read = () => ({
    ...def,
    name: q('#cuName').value,
    output: q('#cuOut').value,
    choices: q('#cuChoices').value,
    prompt: q('#cuPrompt').value,
    content: q('#cuContent').checked,
    scope: q('#cuScope').value,
    max: Math.max(1, Math.min(500, Number(q('#cuMax').value) || 25)),
  });
  q('#cuOut').onchange = () => (q('#cuChoicesL').hidden = q('#cuOut').value !== 'label');
  // keep edits to a saved prompt
  if (!CU.draft)
    el.querySelectorAll('.cu-ed input, .cu-ed select, .cu-ed textarea').forEach(
      n =>
        (n.onchange = () => {
          const d = read();
          if (!d.name.trim() || !d.prompt.trim()) return;
          cuSave(cuPrompts().map(p => (p.id === def.id ? d : p)));
        }),
    );
  const run = async redo => {
    const d = read();
    if (CU.draft) {
      if (!d.name.trim()) return App.toast('Give the prompt a name.', 'bad');
      const taken = new Set(cuPrompts().map(p => p.name));
      for (let n = 2; taken.has(d.name); n++) d.name = `${d.name.replace(/ \d+$/, '')} ${n}`;
      d.id =
        (d.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .slice(0, 30) || 'p') +
        '-' +
        Date.now().toString(36);
      cuSave([...cuPrompts(), d]);
      CU.draft = null;
      CU.sel = d.id;
    }
    const r = await cs.customStart(cuOpts(d, redo));
    if (!r.ok) {
      App.toast(r.error, 'bad');
      return redraw();
    }
    App.toast(`Running “${d.name}” on ${r.total} page${r.total === 1 ? '' : 's'}`);
  };
  if (q('#cuRun')) q('#cuRun').onclick = () => run(false);
  if (q('#cuRedo')) q('#cuRedo').onclick = () => run(true);
  if (q('#cuStop')) q('#cuStop').onclick = () => cs.customStop();
  if (q('#cuCancel'))
    q('#cuCancel').onclick = () => {
      CU.draft = null;
      redraw();
    };
  if (q('#cuDel'))
    q('#cuDel').onclick = () => {
      if (!confirm(`Delete the prompt “${def.name}”? Answers already saved with this crawl stay in the crawl file.`)) return;
      cuSave(cuPrompts().filter(p => p.id !== def.id));
      CU.sel = null;
      redraw();
    };
  if (q('#cuCsv'))
    q('#cuCsv').onclick = async () => {
      const csv = await cs.customCsv(def.id);
      if (!csv) return;
      const f = await cs.exportCsv({ name: `${(def.name || 'ai').replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-answers.csv`, csv });
      if (f) App.toast('Saved ' + f, 'good');
    };
}

cs.onCustomProgress(st => {
  const was = CU.st && CU.st.running;
  CU.st = { ...st, promptId: CU.st && CU.st.promptId };
  if (!CU.st.promptId) cs.customState().then(s => (CU.st.promptId = s.promptId));
  if (st.finished && was) {
    CU.st.promptId = null;
    App.toast(
      st.stopped ? 'Stopped' : `Done: ${st.done - st.failed} page(s) answered${st.failed ? `, ${st.failed} failed` : ''}`,
      st.failed ? 'bad' : 'good',
    );
  }
  if (S.tab !== 'aicustom') return;
  const view = document.querySelector('#customView');
  const bar = view && view.querySelector('.rv-prog');
  // while it runs, only the progress bar changes, so typing in the form is not interrupted
  if (bar && st.running) {
    bar.outerHTML = cuProgress(st);
    const stop = view.querySelector('#cuStop');
    if (stop) stop.onclick = () => cs.customStop();
  } else Views.aicustom(view);
});
