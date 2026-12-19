/* AI visibility: does ChatGPT, Claude, Gemini or Perplexity mention your brand and cite your
   site when asked your customers' questions? Settings are kept per project; runs are saved in
   the project's history. */
const VIS = { st: null, runs: null, run: null, sel: null, note: '' };
const VIS_WEB = ['claude', 'codex', 'anthropic', 'openai', 'gemini', 'perplexity'];

function visCfg() {
  const c = S.cfg.aiVis || {};
  const p = (window.Gate && Gate.st && Gate.st.project) || {};
  let host = '';
  try {
    host = new URL(p.website || S.cfg.startUrl || urlEl.value).hostname.replace(/^www\./, '');
  } catch {}
  return {
    brands: c.brands ?? (p.name || ''),
    domain: c.domain ?? host,
    competitors: c.competitors ?? '',
    questions: c.questions ?? '',
    providers: c.providers || [],
  };
}

async function visLoad(force) {
  if (!AIS.providers) AIS.providers = await cs.aiProviders();
  if (!VIS.runs || force) {
    const r = await cs.visRuns();
    VIS.runs = r.runs || [];
    VIS.note = r.note || '';
    if (!VIS.sel && VIS.runs[0]) VIS.sel = VIS.runs[0].id;
  }
  if (VIS.sel && (!VIS.run || VIS.run.id !== VIS.sel || force)) {
    const r = await cs.visRun(VIS.sel);
    VIS.run = r.ok ? r.run : null;
  }
}

const pctCls = v => (v >= 60 ? 'good-t' : v >= 25 ? 'warn-t' : 'bad-t');

function visCell(a) {
  if (!a) return '<td class="muted">–</td>';
  if (a.error) return `<td class="vis-cell bad-t" data-ans="${a.id ?? ''}" title="${esc(a.error)}">failed</td>`;
  const parts = [
    a.mentioned ? `<b class="good-t">✓${a.position ? ' #' + a.position : ''}</b>` : '<span class="bad-t">✗</span>',
    a.cited ? '<span class="chip">cited</span>' : '',
  ];
  return `<td class="vis-cell" data-ans="${a.id ?? ''}">${parts.join(' ')}</td>`;
}

Views.aivis = async function (el) {
  await visLoad();
  const cfg = visCfg();
  const st = VIS.st;
  const running = st && st.running;
  const provs = PROVIDER_ORDER.map(id => (AIS.providers || []).find(p => p.id === id)).filter(p => p && p.installed && p.signedIn);
  const nQ = cfg.questions.split('\n').filter(q => q.trim()).length;
  const nP = cfg.providers.filter(id => provs.some(p => p.id === id)).length;
  const run = VIS.run;
  const sum = run && run.summary;
  const answers = (run && run.answers) || [];
  answers.forEach((a, i) => (a.id = a.id ?? i));
  const runProv = run ? [...new Set(answers.map(a => a.provider))] : [];
  const questions = run ? [...new Set(answers.map(a => a.question))] : [];
  const trend = (VIS.runs || []).slice(0, 20).reverse();
  el.innerHTML = `<div class="dash">
    <div class="card"><div class="ai-res-h"><h4>✦ AI visibility</h4></div>
      <p class="muted">Ask AI assistants the questions your customers ask and see whether they mention ${esc(cfg.brands || 'your brand')}, link to your site, and which competitors and sites they recommend instead. Each question goes to each AI once, with web search on where the AI supports it.</p>
      <div class="g2"><label class="fl">Brand names <span class="muted small">(comma separated, include other spellings)</span><input id="visBrands" value="${esc(cfg.brands)}" placeholder="Haddota, حدوتة"></label>
      <label class="fl">Your website<input id="visDomain" value="${esc(cfg.domain)}" placeholder="example.com" spellcheck="false"></label></div>
      <div class="g2"><label class="fl">Questions <span class="muted small">(one per line, as a customer would ask)</span><textarea id="visQs" rows="6" placeholder="What is the best app for Arabic children's stories?\nWhere can I read bedtime stories online for free?">${esc(cfg.questions)}</textarea></label>
      <label class="fl">Competitors <span class="muted small">(one per line, optionally with their site)</span><textarea id="visComp" rows="6" placeholder="Storyberries (storyberries.com)\nEpic">${esc(cfg.competitors)}</textarea></label></div>
      <div class="fl">Ask these AIs</div>
      <div class="cu-presets">${
        provs.length
          ? provs
              .map(
                p =>
                  `<label class="cb"><input type="checkbox" data-vprov="${p.id}" ${cfg.providers.includes(p.id) ? 'checked' : ''}><span>${esc(provName(p.id))}${VIS_WEB.includes(p.id) ? '' : ' <span class="muted small">(no web search)</span>'}</span></label>`,
              )
              .join('')
          : `<span class="muted">No AI is connected yet. ${AIUI.connectLink()}</span>`
      }</div>
      <p class="muted small">Google AI Overviews and Copilot have no API: Gemini with Google Search is the closest stand-in for AI Overviews. Answers vary from one ask to the next, so track the same questions over time and watch the trend.</p>
      ${
        running
          ? visProgress(st)
          : `<div class="btnrow"><button class="btn primary" id="visRun" ${nQ && nP && cfg.brands ? '' : 'disabled'}>Run check${nQ && nP ? ` (${nQ * nP} question${nQ * nP === 1 ? '' : 's'})` : ''}</button></div>`
      }
    </div>
    ${
      sum
        ? `<div class="kpis k4">
        <div class="kpi"><div class="kv ${pctCls(sum.mentionRate)}">${sum.mentionRate}%</div><div class="kl">Answers mentioning you</div></div>
        <div class="kpi"><div class="kv ${pctCls(sum.citeRate)}">${sum.citeRate}%</div><div class="kl">Answers citing your site</div></div>
        <div class="kpi"><div class="kv">${sum.shareOfVoice == null ? '–' : sum.shareOfVoice + '%'}</div><div class="kl">Share of voice vs competitors</div></div>
        <div class="kpi"><div class="kv">${sum.avgPosition ?? '–'}</div><div class="kl">Average position when mentioned</div></div></div>
      <div class="card"><h4>What to do</h4><ul>${(sum.recommendations || []).map(r => `<li>${esc(r)}</li>`).join('')}</ul>
        <p class="muted small">Checked ${new Date(run.run_at).toLocaleString()} · ${sum.answers} answer${sum.answers === 1 ? '' : 's'}${sum.failed ? ` · <span class="bad-t">${sum.failed} failed</span>` : ''}</p></div>
      <div class="card"><h4>Answers <span class="muted small">(✓ mentioned, #position among tracked brands, cited = links to your site; click for the full answer)</span></h4>
        <table class="tbl"><thead><tr><th>Question</th>${runProv.map(p => `<th>${esc(provName(p))}<div class="muted small">${sum.byProvider[p] ? sum.byProvider[p].mentionRate + '% mention' : ''}</div></th>`).join('')}</tr></thead>
        <tbody>${questions.map(q => `<tr><td>${esc(q)}</td>${runProv.map(p => visCell(answers.find(a => a.question === q && a.provider === p))).join('')}</tr>`).join('')}</tbody></table></div>
      <div class="g2">
        ${sum.competitors && sum.competitors.length ? `<div class="card"><h4>Competitors</h4><table class="tbl"><thead><tr><th>Brand</th><th>Answers mentioning</th></tr></thead><tbody><tr><td><b>${esc(run.brand)}</b> (you)</td><td>${sum.mentions ?? '–'} · ${sum.mentionRate}%</td></tr>${sum.competitors.map(c => `<tr><td>${esc(c.name)}</td><td>${c.mentions} · ${c.mentionRate}%</td></tr>`).join('')}</tbody></table></div>` : ''}
        ${sum.topSources && sum.topSources.length ? `<div class="card"><h4>Most cited sites</h4><table class="tbl"><thead><tr><th>Site</th><th>Answers</th></tr></thead><tbody>${sum.topSources.map(s => `<tr><td>${s.yours ? `<b class="good-t">${esc(s.host)}</b> (you)` : esc(s.host)}</td><td>${s.answers}</td></tr>`).join('')}</tbody></table></div>` : ''}
      </div>`
        : !running
          ? '<div class="card muted">No visibility checks yet. Add your questions and run the first check.</div>'
          : ''
    }
    ${
      trend.length
        ? `<div class="card"><h4>History</h4>${trend.length > 1 ? `<div class="vis-trend" title="Answers mentioning you, oldest to newest">${trend.map(r => `<div style="height:${Math.max(3, r.summary.mentionRate)}%" title="${new Date(r.run_at).toLocaleDateString()}: ${r.summary.mentionRate}% mention, ${r.summary.citeRate}% cited"></div>`).join('')}</div>` : ''}
        <table class="tbl"><thead><tr><th>Checked</th><th>Mentioned</th><th>Cited</th><th>Share of voice</th><th>AIs</th><th></th></tr></thead><tbody>${(
          VIS.runs || []
        )
          .map(
            r =>
              `<tr class="click ${r.id === VIS.sel ? 'sel' : ''}" data-run="${r.id}"><td>${new Date(r.run_at).toLocaleString()}</td><td>${r.summary.mentionRate}%</td><td>${r.summary.citeRate}%</td><td>${r.summary.shareOfVoice == null ? '–' : r.summary.shareOfVoice + '%'}</td><td>${(r.providers || []).map(provName).join(', ')}</td><td>${r.id === 'local' ? '' : `<a href="#" data-del="${r.id}">Delete</a>`}</td></tr>`,
          )
          .join('')}</tbody></table>${VIS.note ? `<p class="muted small">History is not being saved: ${esc(VIS.note)}</p>` : ''}</div>`
        : ''
    }
  </div>`;
  AIUI.bind(el);
  visBind(el, answers);
};

function visProgress(st) {
  const pct = st.total ? Math.round((st.done / st.total) * 100) : 0;
  return `<div class="rv-prog"><div class="rv-bar"><div style="transform:scaleX(${pct / 100})"></div></div><div class="rv-meta"><span class="spin"></span><b>${st.done} / ${st.total}</b> answers${st.failed ? ` · <span class="bad-t">${st.failed} failed</span>` : ''}<span class="muted u">${st.current.map(esc).join(' · ')}</span><button class="btn small" id="visStop">Stop</button></div></div>`;
}

function visBind(el, answers) {
  const q = s => el.querySelector(s);
  const save = () => {
    S.cfg.aiVis = {
      brands: q('#visBrands').value,
      domain: q('#visDomain').value,
      questions: q('#visQs').value,
      competitors: q('#visComp').value,
      providers: [...el.querySelectorAll('[data-vprov]')].filter(x => x.checked).map(x => x.dataset.vprov),
    };
    saveCfg();
    const b = q('#visRun');
    const n = S.cfg.aiVis.questions.split('\n').filter(x => x.trim()).length * S.cfg.aiVis.providers.length;
    if (b) {
      b.disabled = !n || !S.cfg.aiVis.brands.trim();
      b.textContent = `Run check${n ? ` (${n} question${n === 1 ? '' : 's'})` : ''}`;
    }
  };
  el.querySelectorAll('#visBrands, #visDomain, #visQs, #visComp').forEach(n => (n.oninput = save));
  el.querySelectorAll('[data-vprov]').forEach(n => (n.onchange = save));
  if (q('#visRun'))
    q('#visRun').onclick = async () => {
      save();
      const r = await cs.visStart(S.cfg.aiVis);
      if (!r.ok) return App.toast(r.error, 'bad');
      App.toast(`Asking ${r.total} question${r.total === 1 ? '' : 's'}…`);
    };
  if (q('#visStop')) q('#visStop').onclick = () => cs.visStop();
  el.querySelectorAll('[data-run]').forEach(
    n =>
      (n.onclick = e => {
        if (e.target.dataset.del) return;
        VIS.sel = isNaN(n.dataset.run) ? n.dataset.run : Number(n.dataset.run);
        Views.aivis(el);
      }),
  );
  el.querySelectorAll('[data-del]').forEach(
    a =>
      (a.onclick = async e => {
        e.preventDefault();
        if (!confirm('Delete this visibility check from the history?')) return;
        const r = await cs.visDelete(Number(a.dataset.del));
        if (!r.ok) return App.toast(r.error, 'bad');
        if (VIS.sel === Number(a.dataset.del)) VIS.sel = null;
        VIS.run = null;
        await visLoad(true);
        Views.aivis(el);
      }),
  );
  el.querySelectorAll('[data-ans]').forEach(
    c =>
      (c.onclick = () => {
        const a = answers.find(x => String(x.id) === c.dataset.ans);
        if (!a) return;
        App.modal(
          `${provName(a.provider)}: ${a.question}`,
          a.error
            ? `<p class="bad-t">${esc(a.error)}</p>`
            : `<p>${a.mentioned ? `<b class="good-t">Mentions you</b>${a.position ? ` (position ${a.position})` : ''}` : '<b class="bad-t">Does not mention you</b>'} · ${a.cited ? '<b class="good-t">cites your site</b>' : 'does not cite your site'}${(a.competitors || []).length ? ` · competitors: ${a.competitors.map(x => esc(x.name)).join(', ')}` : ''}</p>
          <div class="vis-answer">${esc(a.answer || '')}</div>
          ${(a.sources || []).length ? `<h4>Sources</h4><div class="cu-dist">${a.sources.map(h => `<span class="chip">${esc(h)}</span>`).join('')}</div>` : ''}
          <p class="muted small">${esc(a.model || '')}</p>`,
          [{ label: 'Close' }],
        );
      }),
  );
}

cs.onVisProgress(async st => {
  const was = VIS.st && VIS.st.running;
  VIS.st = st;
  if (st.finished && was) {
    App.toast(
      st.stopped ? 'Visibility check stopped' : `Visibility check done${st.failed ? `, ${st.failed} failed` : ''}`,
      st.failed || st.error ? 'bad' : 'good',
    );
    if (st.error) App.toast(st.error, 'bad');
    VIS.sel = st.runId || 'local';
    VIS.run = null;
    await visLoad(true);
  }
  if (S.tab !== 'aivis') return;
  const view = document.querySelector('#customView');
  const bar = view && view.querySelector('.rv-prog');
  if (bar && st.running) {
    bar.outerHTML = visProgress(st);
    const stop = view.querySelector('#visStop');
    if (stop) stop.onclick = () => cs.visStop();
  } else Views.aivis(view);
});
