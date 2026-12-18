'use strict';
/* AI assistant UI: provider connection (Claude / ChatGPT sign-in, Ollama), AI Insights tab, page assistant. Global: AIUI */
/* global cs, Views, App, S, esc */

const AIS = {
  gen: 0,
  review: null,
  reviews: {},
  reviewList: null,
  providers: null,
  checking: false,
  busy: null,
  summary: null,
  meta: null,
  qa: [],
  llms: null,
  pageCache: {},
  error: null,
};
const PROVIDER_ORDER = ['claude', 'codex', 'ollama'];
const TASKS = {
  summary: {
    label: 'Executive summary & action plan',
    desc: 'A prioritised audit write-up: top 10 actions with impact and effort, quick wins, GEO/AEO/AIO strategy and a 30/60/90-day roadmap.',
    btn: 'Generate report',
  },
  meta: {
    label: 'Rewrite titles & meta descriptions',
    desc: 'New titles and descriptions for up to 40 indexable pages that have title or description issues. Export as CSV.',
    btn: 'Generate rewrites',
  },
  llms: {
    label: 'Write a better llms.txt',
    desc: 'Turns the auto-generated llms.txt into a curated, well-described map of your key content for AI assistants.',
    btn: 'Improve llms.txt',
  },
};

const AIUI = {
  providerId() {
    const want = S.cfg.aiProvider;
    const list = AIS.providers || [];
    const w = list.find(p => p.id === want);
    // fall back to a signed-in provider when the chosen one is not installed
    if (w && !w.installed) {
      const ready = PROVIDER_ORDER.map(id => list.find(p => p.id === id)).find(p => p && p.signedIn);
      if (ready) return ready.id;
    }
    if (w) return want;
    const ready = PROVIDER_ORDER.map(id => list.find(p => p.id === id)).find(p => p && p.signedIn);
    return ready ? ready.id : want || 'claude';
  },
  provider() {
    return (AIS.providers || []).find(p => p.id === AIUI.providerId());
  },
  ready() {
    const p = AIUI.provider();
    return !!(p && p.installed && p.signedIn);
  },
  name() {
    const p = AIUI.provider();
    return p ? p.name : 'AI';
  },

  async refreshProviders() {
    AIS.checking = true;
    rerender();
    try {
      AIS.providers = await cs.aiProviders();
    } catch (e) {
      AIS.error = e.message;
    }
    AIS.checking = false;
    rerender();
    AIUI.updateButton();
  },
  updateButton() {
    const b = document.querySelector('#btnAI');
    if (!b) return;
    const p = AIUI.provider();
    const on = AIUI.ready();
    b.querySelector('.pdot').className = 'pdot ' + (on ? 'on' : AIS.providers ? 'off' : 'half');
    b.querySelector('.ai-lbl').textContent = on ? `✦ ${p.name} connected` : AIS.providers ? '✦ Connect AI' : '✦ AI…';
    b.title = on ? `${p.name}: ${p.detail}. Click to open AI Insights.` : 'Connect Claude or ChatGPT with your subscription (no API key)';
  },
  async load() {
    const a = await cs.aiGet();
    AIS.summary = a && a.summary;
    AIS.meta = a && a.meta;
    AIS.qa = (a && a.qa) || [];
    AIS.llms = a && a.llms;
    AIS.pageCache = {};
    rerender();
  },
  reset() {
    AIS.gen++;
    Object.assign(AIS, {
      reviews: {},
      reviewList: null,
      busy: null,
      summary: null,
      meta: null,
      qa: [],
      llms: null,
      pageCache: {},
      error: null,
    });
  },

  async run(task, extra = {}) {
    if (AIS.busy) return;
    if (!S.rows.length) return App.toast('Crawl a website first', 'bad');
    if (!AIUI.ready()) {
      setTab('aiinsights');
      return App.toast(`Connect ${AIUI.name()} first`, 'bad');
    }
    const gen = AIS.gen;
    AIS.busy = { task, t0: Date.now(), id: extra.id };
    AIS.error = null;
    rerender();
    const timer = setInterval(
      () =>
        document.querySelectorAll('.ai-elapsed').forEach(n => {
          n.textContent = Math.round((Date.now() - AIS.busy.t0) / 1000) + 's';
        }),
      1000,
    );
    const res = await cs.aiRun({ task, provider: AIUI.providerId(), model: S.cfg.aiModel || '', ...extra });
    clearInterval(timer);
    if (gen !== AIS.gen) return; // a new crawl started meanwhile
    AIS.busy = null;
    if (!res.ok) {
      AIS.error = res.error;
      App.toast(res.error, 'bad');
    } else if (task === 'summary') AIS.summary = res;
    else if (task === 'meta') AIS.meta = res;
    else if (task === 'llms') AIS.llms = res;
    else if (task === 'ask') AIS.qa = [res, ...AIS.qa];
    else if (task === 'page') AIS.pageCache[extra.id] = res;
    if (res.ok) App.toast(`${AIUI.name()} finished in ${Math.round((res.ms || 0) / 1000)}s`, 'good');
    rerender();
    if (task === 'page' && S.detailTab === 'aiassist') renderDetail();
  },

  providerCard() {
    const list = AIS.providers;
    if (!list) return `<div class="card"><h4>AI connection</h4><div class="muted">Checking Claude, ChatGPT and Ollama…</div></div>`;
    const sel = AIUI.providerId();
    const p = AIUI.provider() || {};
    const modelHint = {
      claude: 'default · or sonnet, opus, haiku',
      codex: 'default · or a model your ChatGPT plan allows',
      ollama: (p.models || [])[0] || 'model name',
    }[sel];
    let help = '';
    if (!p.installed) {
      help =
        sel === 'ollama'
          ? `<div class="ai-help"><b>Install Ollama</b> from <a data-url="https://ollama.com/download" href="#">ollama.com/download</a>, open it, then pull a model: <code>ollama pull llama3.1</code>.</div>`
          : `<div class="ai-help"><b>1. Install ${sel === 'claude' ? 'Claude Code' : 'the Codex CLI'}</b> in Terminal:<div class="cmd"><code>${esc(p.install)}</code><button class="btn small" data-copy="${esc(p.install)}">Copy</button></div><b>2. Sign in</b> with your ${sel === 'claude' ? 'Claude Pro / Max' : 'ChatGPT Plus / Pro'} account: <div class="cmd"><code>${esc(p.login)}</code><button class="btn small" data-copy="${esc(p.login)}">Copy</button></div><b>3.</b> Click <b>Check again</b>.</div>`;
    } else if (!p.signedIn) {
      help =
        sel === 'ollama'
          ? `<div class="ai-help">Ollama is running but has no models. Run <code>ollama pull llama3.1</code>, then click <b>Check again</b>.</div>`
          : `<div class="ai-help">Sign in with your ${sel === 'claude' ? 'Claude' : 'ChatGPT'} account — a Terminal window opens and your browser handles the login. No API key needed.<div class="btnrow"><button class="btn primary" data-signin="${sel}">Sign in to ${esc(p.name)}…</button></div></div>`;
    }
    return `<div class="card ai-conn"><div class="ai-conn-h"><h4>AI connection</h4><span class="muted small">Uses your own subscription through the official app sign-in — no API keys. Crawl data is sent to the provider you pick.</span><div class="spacer"></div><button class="btn small" data-act="ai-settings">AI settings…</button><button class="btn small" data-act="ai-refresh">${AIS.checking ? 'Checking…' : 'Check again'}</button></div>
      <div class="provs">${PROVIDER_ORDER.map(id => {
        const x = list.find(q => q.id === id) || { id };
        const st = x.signedIn ? 'on' : x.installed ? 'half' : 'off';
        return `<button class="prov ${id === sel ? 'active' : ''}" data-prov="${id}"><span class="pdot ${st}"></span><span class="pn">${esc(x.name || id)}</span><span class="pv">${esc(x.via || '')}</span><span class="pd">${esc(x.detail || '')}</span></button>`;
      }).join('')}</div>
      ${help}
      ${p.installed && p.signedIn ? `<label class="fl ai-model">Model (optional)${sel === 'ollama' && (p.models || []).length ? `<select data-k="aiModel">${p.models.map(m => `<option ${S.cfg.aiModel === m ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select>` : `<input data-k="aiModel" value="${esc(S.cfg.aiModel || '')}" placeholder="${esc(modelHint)}">`}</label>` : ''}</div>`;
  },

  busyBox(task) {
    if (!AIS.busy || AIS.busy.task !== task) return '';
    return `<div class="ai-busy"><span class="spin"></span>${esc(AIUI.name())} is working… <span class="ai-elapsed">0s</span><button class="btn small" data-act="ai-cancel">Cancel</button></div>`;
  },

  mdCard(title, item, actions) {
    return `<div class="card ai-res"><div class="ai-res-h"><h4>${title}</h4><span class="muted small">${esc(provName(item.provider))} · ${esc(item.model || '')} · ${new Date(item.at).toLocaleString()}</span><div class="spacer"></div>${actions || ''}</div><div class="md">${item.html}</div></div>`;
  },

  dashCard() {
    if (!S.result) return '';
    if (AIS.summary) {
      const first = AIS.summary.html.split(/<h3>/).filter(Boolean)[0] || AIS.summary.html;
      return `<div class="card ai-dash"><div class="ai-res-h"><h4>✦ AI executive summary</h4><span class="muted small">${esc(provName(AIS.summary.provider))}</span><div class="spacer"></div><button class="btn small" data-goto="aiinsights">Full AI report →</button></div><div class="md">${first.startsWith('<') ? '' : '<h3>'}${first}</div></div>`;
    }
    return `<div class="card ai-dash cta"><div><h4>✦ Get an AI-written audit</h4><div class="muted">Turn this crawl into an executive summary, a prioritised action plan and GEO/AEO/AIO strategy using your ${esc(AIUI.ready() ? AIUI.name() : 'Claude or ChatGPT')} account.</div></div>${AIS.busy && AIS.busy.task === 'summary' ? AIUI.busyBox('summary') : `<button class="btn primary" data-task="summary">${AIUI.ready() ? `Generate with ${esc(AIUI.name())}` : 'Connect AI…'}</button>`}</div>`;
  },

  renderPage(el, r) {
    const cached = AIS.pageCache[r.id];
    const busy = AIS.busy && AIS.busy.task === 'page' && AIS.busy.id === r.id;
    const canRun = r.kind === 'html' && r.status === 200;
    let body;
    if (busy) body = AIUI.busyBox('page');
    else if (cached)
      body = `<div class="ai-res-h"><span class="muted small">${esc(provName(cached.provider))} · ${esc(cached.model || '')} · ${new Date(cached.at).toLocaleString()}</span><div class="spacer"></div><button class="btn small" data-task="page">Re-run</button><button class="btn small" data-savemd="page">Save .md</button></div><div class="md">${cached.html}</div>`;
    else if (!canRun) body = '<div class="muted">AI page analysis is available for HTML pages that return 200.</div>';
    else
      body = `<div class="ai-empty"><b>Analyse this page with AI</b><div class="muted">Gets rewritten titles and descriptions, a fix list, the question this page should answer with a ready-to-paste answer paragraph, follow-up questions, E-E-A-T tips and suggested JSON-LD.</div>
      <button class="btn primary" data-task="page" ${AIUI.ready() ? '' : 'disabled'}>Analyse with ${esc(AIUI.name())}</button>${AIUI.ready() ? '' : ' <a href="#" data-goto="aiinsights">Connect Claude or ChatGPT →</a>'}</div>`;
    el.innerHTML = `<div class="ai-page"><div id="aiRevBox">${AIUI.reviewBox(r)}</div><h4 class="ai-sec">Rewrite-ready page audit</h4>${body}</div>`;
    if (AIS.reviews[r.id] === undefined)
      cs.reviewGet(r.id).then(x => {
        AIS.reviews[r.id] = x;
        const b = el.querySelector('#aiRevBox');
        if (b && S.record && S.record.id === r.id) {
          b.innerHTML = AIUI.reviewBox(r);
          AIUI.bind(b, { id: r.id, url: r.url });
        }
      });
    if (!cached && !busy)
      cs.aiPage(r.id).then(x => {
        if (x && !AIS.pageCache[r.id]) {
          AIS.pageCache[r.id] = x;
          if (S.record && S.record.id === r.id && S.detailTab === 'aiassist') AIUI.renderPage(el, r);
        }
      });
    AIUI.bind(el, { id: r.id, url: r.url });
  },

  bind(el, ctx = {}) {
    el.querySelectorAll('[data-task]').forEach(
      b => (b.onclick = () => (b.dataset.task === 'page' ? AIUI.run('page', { id: ctx.id }) : AIUI.run(b.dataset.task))),
    );
    el.querySelectorAll('[data-prov]').forEach(
      b =>
        (b.onclick = () => {
          S.cfg.aiProvider = b.dataset.prov;
          S.cfg.aiModel = '';
          saveCfg();
          rerender();
          AIUI.updateButton();
        }),
    );
    el.querySelectorAll('[data-signin]').forEach(
      b =>
        (b.onclick = () => {
          cs.aiSignIn(b.dataset.signin);
          App.toast('Finish signing in, then click “Check again”.');
        }),
    );
    el.querySelectorAll('[data-copy]').forEach(
      b =>
        (b.onclick = () => {
          navigator.clipboard.writeText(b.dataset.copy);
          App.toast('Copied');
        }),
    );
    el.querySelectorAll('[data-goto]').forEach(
      b =>
        (b.onclick = e => {
          e.preventDefault();
          setTab(b.dataset.goto);
        }),
    );
    el.querySelectorAll('[data-act="ai-refresh"]').forEach(b => (b.onclick = () => AIUI.refreshProviders()));
    el.querySelectorAll('[data-act="ai-settings"]').forEach(
      b =>
        (b.onclick = () => {
          if (!document.querySelector('#modal .ai-cfg')) openConfig('ai');
        }),
    );
    el.querySelectorAll('[data-review]').forEach(
      b => (b.onclick = () => AIUI.startReview(b.dataset.review === 'page' ? [ctx.id] : null, b.dataset.review === 'redo')),
    );
    el.querySelectorAll('[data-act="review-stop"]').forEach(b => (b.onclick = () => cs.reviewStop()));
    el.querySelectorAll('[data-shot]').forEach(
      im => (im.onclick = () => App.modal('Screenshot', `<div class="shot-full"><img src="${im.src}"></div>`)),
    );
    el.querySelectorAll('[data-act="ai-cancel"]').forEach(b => (b.onclick = () => cs.aiCancel()));
    el.querySelectorAll('[data-k="aiModel"]').forEach(
      i =>
        (i.onchange = () => {
          S.cfg.aiModel = i.value.trim();
          saveCfg();
        }),
    );
    el.querySelectorAll('.md a[data-url], .ai-help a[data-url]').forEach(
      a =>
        (a.onclick = e => {
          e.preventDefault();
          cs.openExternal(a.dataset.url);
        }),
    );
    el.querySelectorAll('.md-copy').forEach(
      b =>
        (b.onclick = () => {
          navigator.clipboard.writeText(b.closest('.md-code').querySelector('code').textContent);
          App.toast('Copied');
        }),
    );
    el.querySelectorAll('[data-savemd]').forEach(
      b =>
        (b.onclick = () => {
          const k = b.dataset.savemd;
          const item = k === 'summary' ? AIS.summary : k === 'page' ? AIS.pageCache[ctx.id] : AIS.qa[Number(k.slice(3))];
          if (item)
            cs.aiSaveMd({
              name: k === 'summary' ? 'ai-seo-report.md' : k === 'page' ? 'ai-page-audit.md' : 'ai-answer.md',
              md: item.md,
            }).then(p => p && App.toast('Saved ' + p));
        }),
    );
  },
};

Object.assign(AIUI, {
  reviewOpts(ids, redo) {
    const c = S.cfg;
    return {
      provider: AIUI.providerId(),
      model: c.aiModel || '',
      screenshot: !!c.aiShotDesktop,
      mobile: !!c.aiShotMobile,
      content: !!c.aiSendContent,
      code: !!c.aiSendCode,
      focus: c.aiFocus || [],
      language: c.aiLanguage || 'English',
      instructions: c.aiInstructions || '',
      scope: c.aiReviewScope || 'top',
      max: c.aiReviewMax || 20,
      concurrency: c.aiConcurrency || 2,
      ids: ids || null,
      redo: !!redo,
    };
  },
  async startReview(ids, redo) {
    if (!S.rows.length) return App.toast('Crawl a website first', 'bad');
    if (!AIUI.ready()) {
      setTab('aiinsights');
      return App.toast(`Connect ${AIUI.name()} first`, 'bad');
    }
    if (ids) {
      AIS.reviews[ids[0]] = undefined;
    }
    const res = await cs.reviewStart(AIUI.reviewOpts(ids, redo || !!ids));
    if (!res.ok) return App.toast(res.error, 'bad');
    App.toast(`AI review started for ${res.total} page${res.total > 1 ? 's' : ''}`);
  },
  onProgress(st) {
    const wasRunning = AIS.review && AIS.review.running;
    AIS.review = st;
    if (st.finished && wasRunning) {
      AIS.reviewList = null;
      AIS.reviews = {};
      App.toast(
        st.stopped
          ? 'AI review stopped'
          : `AI review finished — ${st.done - st.failed} page(s) reviewed${st.failed ? `, ${st.failed} failed` : ''}`,
        st.failed ? 'bad' : 'good',
      );
    }
    if (S.tab === 'aireview') Views.aireview(document.querySelector('#customView'));
    const b = document.querySelector('#aiRevBox');
    if (b && S.record && S.detailTab === 'aiassist') {
      if (st.finished) AIS.reviews[S.record.id] = undefined;
      AIUI.renderPage(document.querySelector('#dview'), S.record);
    }
  },
  progressBar() {
    const st = AIS.review;
    if (!st || !st.running) return '';
    const pct = st.total ? Math.round((st.done / st.total) * 100) : 0;
    return `<div class="rv-prog"><div class="rv-bar"><div style="transform:scaleX(${pct / 100})"></div></div><div class="rv-meta"><span class="spin"></span><b>${st.done} / ${st.total}</b> pages reviewed${st.failed ? ` · <span class="bad-t">${st.failed} failed</span>` : ''}<span class="muted u">${st.current.map(esc).join(' · ')}</span><button class="btn small" data-act="review-stop">Stop</button></div></div>`;
  },
  reviewBox(r) {
    const rv = AIS.reviews[r.id];
    const st = AIS.review;
    const busy = st && st.running && st.current.includes(r.url);
    if (busy)
      return `<div class="ai-busy"><span class="spin"></span>Taking screenshots and reviewing this page with ${esc(AIUI.name())}…</div>`;
    if (rv === undefined) return '<div class="muted">Loading…</div>';
    const canRun = r.kind === 'html' && r.status === 200;
    if (!rv || rv.error)
      return `<div class="ai-empty"><b>AI page review</b><div class="muted">${rv && rv.error ? `<span class="bad-t">Last attempt failed: ${esc(rv.error)}</span><br>` : ''}${esc(AIUI.name())} looks at this page's ${inputsText()} and returns a score, a verdict and a prioritised list of findings with fixes.</div>
      <button class="btn primary" data-review="page" ${canRun && AIUI.ready() && !(st && st.running) ? '' : 'disabled'}>Review this page</button></div>`;
    return (
      reviewHtml(rv) +
      `<div class="btnrow"><button class="btn small" data-review="page" ${st && st.running ? 'disabled' : ''}>Review again</button></div>`
    );
  },
});
window.AIUI = AIUI;
cs.onReviewProgress(st => AIUI.onProgress(st));

function tcls(v) {
  return v == null ? 'muted' : v >= 80 ? 'good-t' : v >= 50 ? 'warn-t' : 'bad-t';
}
function inputsText() {
  const c = S.cfg;
  const x = [
    c.aiShotDesktop && 'desktop screenshot',
    c.aiShotMobile && 'mobile screenshot',
    c.aiSendContent && 'content',
    c.aiSendCode && 'code',
  ].filter(Boolean);
  return x.length ? x.join(', ').replace(/, ([^,]*)$/, ' and $1') : 'crawl data';
}
const AREA_LABEL = {
  visual: 'Visual',
  ux: 'UX',
  mobile: 'Mobile',
  content: 'Content',
  seo: 'SEO',
  code: 'Code',
  accessibility: 'Accessibility',
  performance: 'Performance',
  geo: 'AI search',
  eeat: 'E-E-A-T',
  conversion: 'Conversion',
};
function chip(label, v) {
  return `<span class="sc-chip"><span>${label}</span><b class="${v == null ? 'muted' : tcls(v)}">${v == null ? '–' : v}</b></span>`;
}
function reviewHtml(rv) {
  const s = rv.scores || {};
  const shots = rv.screenshots || {};
  return `<div class="rv">
    <div class="rv-head">${Charts.ring(rv.score || 0, 'AI score', '')}<div class="rv-sum"><div class="rv-verdict">${esc(rv.verdict)}</div>
      <div class="sc-chips">${chip('Visual', s.visual)}${chip('Content', s.content)}${chip('SEO', s.seo)}${chip('Code', s.code)}${chip('AI search', s.aiSearch)}</div>
      <div class="muted small">${esc(provName(rv.provider))} · ${esc(rv.model || '')} · ${Math.round((rv.ms || 0) / 1000)}s · looked at ${
        Object.entries(rv.inputs || {})
          .filter(([, v]) => v)
          .map(([k]) => k)
          .join(', ') || 'crawl data'
      }${(rv.shotErrors || []).length ? ` · <span class="bad-t">${esc(rv.shotErrors.join('; '))}</span>` : ''}</div></div></div>
    ${shots.desktop || shots.mobile ? `<div class="rv-shots">${shots.desktop ? `<figure><img data-shot src="data:${shots.desktop.mime};base64,${shots.desktop.data}"><figcaption>Desktop</figcaption></figure>` : ''}${shots.mobile ? `<figure class="m"><img data-shot src="data:${shots.mobile.mime};base64,${shots.mobile.data}"><figcaption>Mobile</figcaption></figure>` : ''}</div>` : ''}
    ${rv.strengths && rv.strengths.length ? `<div class="rv-str"><b>Strengths</b><ul>${rv.strengths.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
    <table class="tbl rv-f"><thead><tr><th>Priority</th><th>Area</th><th>Finding</th><th>Fix</th></tr></thead><tbody>${rv.findings.map(f => `<tr><td><span class="pri ${f.severity}">${f.severity}</span></td><td>${esc(AREA_LABEL[f.area] || f.area)}</td><td>${esc(f.finding)}</td><td>${esc(f.fix)}</td></tr>`).join('')}</tbody></table>
    ${rv.suggestedTitle || rv.suggestedDescription ? `<div class="rv-sugg"><b>Suggested snippet</b><div class="serp-t">${esc(rv.suggestedTitle)}</div><div class="serp-d">${esc(rv.suggestedDescription)}</div></div>` : ''}
  </div>`;
}
window.reviewHtml = reviewHtml;

Views.aireview = async function (el) {
  const st = AIS.review;
  const c = S.cfg;
  const hasCrawl = !!S.rows.length;
  if (!AIS.reviewList && hasCrawl) {
    AIS.reviewList = [];
    cs.reviewsList().then(l => {
      AIS.reviewList = l;
      if (S.tab === 'aireview') Views.aireview(el);
    });
  }
  const list = (AIS.reviewList || []).filter(x => !x.error).sort((a, b) => (a.score ?? 101) - (b.score ?? 101));
  const failed = (AIS.reviewList || []).filter(x => x.error);
  const avg = list.length ? Math.round(list.reduce((a, x) => a + (x.score || 0), 0) / list.length) : 0;
  const scopeText = { top: 'most important pages', issues: 'pages with the most issues', all: 'all HTML pages' }[c.aiReviewScope || 'top'];
  const running = st && st.running;
  el.innerHTML = `<div class="dash">
    <div class="card rv-ctl"><div class="ai-res-h"><h4>✦ AI page review</h4><div class="spacer"></div>${list.length ? '<button class="btn small" data-act="pdf-report">PDF report…</button>' : ''}<button class="btn small" data-act="ai-settings">AI settings…</button></div>
      <p class="muted">${esc(AIUI.ready() ? AIUI.name() : 'The AI')} reviews each page's <b>${inputsText()}</b> — focus: ${(c.aiFocus || []).map(f => AREA_LABEL[f] || f).join(', ') || 'all areas'}. Next run: up to <b>${c.aiReviewMax || 20}</b> ${scopeText}, ${c.aiConcurrency || 2} at a time, written in ${esc(c.aiLanguage || 'English')}.</p>
      ${running ? AIUI.progressBar() : `<div class="btnrow"><button class="btn primary" data-review="run" ${hasCrawl && AIUI.ready() ? '' : 'disabled'}>Review ${list.length ? 'more ' : ''}pages</button>${list.length ? '<button class="btn" data-review="redo">Review again from scratch</button>' : ''}${!AIUI.ready() ? ' <a href="#" data-goto="aiinsights">Connect Claude or ChatGPT →</a>' : ''}${!hasCrawl ? ' <span class="muted">Crawl a website first.</span>' : ''}</div>`}
    </div>
    ${
      list.length
        ? `<div class="kpis k3"><div class="kpi"><div class="kv ${tcls(avg)}">${avg}</div><div class="kl">Average AI score</div></div><div class="kpi"><div class="kv">${list.length}</div><div class="kl">Pages reviewed</div></div><div class="kpi"><div class="kv bad-t">${list.reduce((a, x) => a + (x.nHigh || 0), 0)}</div><div class="kl">High-priority findings</div></div></div>
    <div class="card"><h4>Reviewed pages <span class="muted small">(lowest score first — click a row for screenshots and findings)</span></h4><table class="tbl rv-t"><thead><tr><th>Page</th><th>AI score</th><th>Visual</th><th>Content</th><th>SEO</th><th>Code</th><th>AI search</th><th>Findings</th><th>Verdict</th></tr></thead><tbody>
      ${list.map(x => `<tr class="click" data-rid="${x.id}"><td class="u">${esc(x.url)}</td><td><b class="${tcls(x.score)}">${x.score ?? '–'}</b></td>${['visual', 'content', 'seo', 'code', 'aiSearch'].map(k => `<td class="${x.scores[k] == null ? 'muted' : tcls(x.scores[k])}">${x.scores[k] ?? '–'}</td>`).join('')}<td>${x.nFindings}${x.nHigh ? ` <span class="pri high">${x.nHigh} high</span>` : ''}</td><td class="vd">${esc(x.verdict)}</td></tr>`).join('')}
    </tbody></table></div>`
        : hasCrawl && !running
          ? '<div class="card muted">No pages reviewed yet.</div>'
          : ''
    }
    ${failed.length ? `<div class="card"><h4>Failed (${failed.length})</h4>${failed.map(x => `<div class="small"><span class="u">${esc(x.url)}</span> — <span class="bad-t">${esc(x.error)}</span></div>`).join('')}</div>` : ''}
  </div>`;
  AIUI.bind(el);
  const pr = el.querySelector('[data-act="pdf-report"]');
  if (pr)
    pr.onclick = () => {
      App.toast('Building PDF report…');
      cs.exportPdf({}).then(p => p && App.toast('Saved ' + p));
    };
  el.querySelectorAll('[data-rid]').forEach(
    n =>
      (n.onclick = () => {
        S.detailTab = 'aiassist';
        App.goToRecord(Number(n.dataset.rid), 'internal');
      }),
  );
};

function provName(id) {
  return { claude: 'Claude', codex: 'ChatGPT', ollama: 'Ollama' }[id] || id || '';
}
function rerender() {
  const t = S.tab;
  const cfgPane = document.querySelector('#modal .ai-cfg .ai-conn');
  if (cfgPane) {
    const tmp = document.createElement('div');
    tmp.innerHTML = AIUI.providerCard();
    const n = tmp.firstElementChild;
    cfgPane.replaceWith(n);
    AIUI.bind(n);
  }
  if (t === 'aireview') {
    Views.aireview(document.querySelector('#customView'));
  }
  if (t === 'aiinsights' || t === 'dashboard') {
    const el = document.querySelector('#customView');
    Views[t](el, S);
  }
  if (S.detailTab === 'aiassist' && S.record && S.tab !== 'issues') AIUI.renderPage(document.querySelector('#dview'), S.record);
}

Views.aiinsights = function (el) {
  const hasCrawl = !!S.result;
  const dis = !hasCrawl || !AIUI.ready() || !!AIS.busy ? 'disabled' : '';
  const examples = [
    'Which 5 pages should I fix first and why?',
    'Why might my site not appear in ChatGPT or Perplexity answers?',
    'Write a robots.txt that allows AI search bots but blocks AI training bots',
    'Which pages are good candidates for FAQ schema?',
  ];
  el.innerHTML = `<div class="dash">
    ${AIUI.providerCard()}
    ${!hasCrawl ? '<div class="card muted">Crawl a website (or open a saved crawl) to use the AI tools. The full analysis runs when the crawl finishes.</div>' : ''}
    <div class="cards3">${Object.entries(TASKS)
      .map(
        ([k, t]) =>
          `<div class="card ai-task"><h4>${t.label}</h4><p class="muted">${t.desc}</p>${AIUI.busyBox(k) || `<button class="btn primary" data-task="${k}" ${dis}>${t.btn}</button>`}</div>`,
      )
      .join('')}</div>
    <div class="card ai-ask"><h4>Ask about this crawl</h4>
      <div class="ask-row"><textarea id="aiQ" rows="2" placeholder="e.g. Which pages have the most serious indexing problems?" ${hasCrawl ? '' : 'disabled'}></textarea><button class="btn primary" id="aiAsk" ${dis}>Ask ${esc(AIUI.name())}</button></div>
      <div class="ex">${examples.map(x => `<button class="chipbtn" data-ex="${esc(x)}">${esc(x)}</button>`).join('')}</div>${AIUI.busyBox('ask')}</div>
    ${AIS.summary ? AIUI.mdCard('Executive summary & action plan', AIS.summary, '<button class="btn small" data-savemd="summary">Save .md</button><button class="btn small" data-act="ai-report">HTML report…</button>') : ''}
    ${AIS.meta ? metaCard() : ''}
    ${AIS.llms ? `<div class="card ai-res"><div class="ai-res-h"><h4>Improved llms.txt</h4><span class="muted small">${esc(provName(AIS.llms.provider))}</span><div class="spacer"></div><button class="btn small" data-copy="${esc(AIS.llms.text)}">Copy</button><button class="btn small primary" data-act="ai-save-llms">Save llms.txt…</button></div><pre class="code">${esc(AIS.llms.text)}</pre></div>` : ''}
    ${AIS.qa.map((q, i) => AIUI.mdCard('Q: ' + esc(q.question), q, `<button class="btn small" data-savemd="qa-${i}">Save .md</button>`)).join('')}
  </div>`;
  AIUI.bind(el);
  el.querySelectorAll('[data-ex]').forEach(
    b =>
      (b.onclick = () => {
        el.querySelector('#aiQ').value = b.dataset.ex;
        el.querySelector('#aiQ').focus();
      }),
  );
  const ask = () => {
    const q = el.querySelector('#aiQ').value;
    if (q.trim()) AIUI.run('ask', { question: q });
  };
  el.querySelector('#aiAsk').onclick = ask;
  el.querySelector('#aiQ').onkeydown = e => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) ask();
  };
  const rep = el.querySelector('[data-act="ai-report"]');
  if (rep) rep.onclick = () => cs.exportReport().then(p => p && App.toast('Saved ' + p));
  const sl = el.querySelector('[data-act="ai-save-llms"]');
  if (sl) sl.onclick = () => cs.aiSaveLlms().then(p => p && App.toast('Saved ' + p));
  const mx = el.querySelector('[data-act="ai-meta-csv"]');
  if (mx)
    mx.onclick = () => {
      const q = v => (/[",\n]/.test(v) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v));
      const csv = [
        'Address,Problems,Current Title,New Title,New Title Length,Current Description,New Description,New Description Length',
        ...AIS.meta.rows.map(r =>
          [r.url, r.problems, r.oldTitle, r.title, r.titleLength, r.oldDescription, r.metaDescription, r.descLength].map(q).join(','),
        ),
      ].join('\r\n');
      cs.exportCsv({ name: 'ai-titles-meta.csv', csv }).then(p => p && App.toast('Exported ' + p));
    };
  el.querySelectorAll('[data-rid]').forEach(n => (n.onclick = () => App.goToRecord(Number(n.dataset.rid), 'titles')));
};

function metaCard() {
  const m = AIS.meta;
  if (!m.rows || !m.rows.length)
    return `<div class="card"><h4>Titles & meta descriptions</h4><div class="muted">${esc(m.note || 'Nothing to rewrite.')}</div></div>`;
  const len = (n, max, min) => `<span class="${n > max || n < min ? 'warn-t' : 'good-t'}">${n}</span>`;
  return `<div class="card ai-res"><div class="ai-res-h"><h4>Titles & meta descriptions (${m.rows.length} pages)</h4><span class="muted small">${esc(provName(m.provider))} · ${esc(m.model || '')}</span><div class="spacer"></div><button class="btn small primary" data-act="ai-meta-csv">Export CSV</button></div>
    <table class="tbl meta-t"><thead><tr><th>Page</th><th>Current</th><th>Suggested</th></tr></thead><tbody>${m.rows
      .map(
        r => `<tr><td class="u click" data-rid="${r.id}">${esc(r.url)}<div class="muted small">${esc(r.problems)}</div></td>
      <td><div>${esc(r.oldTitle) || '<i class="muted">missing title</i>'}</div><div class="muted small">${esc(r.oldDescription) || '<i>missing description</i>'}</div></td>
      <td><div><b>${esc(r.title)}</b> ${len(r.titleLength, 60, 30)}</div><div class="small">${esc(r.metaDescription)} ${len(r.descLength, 160, 70)}</div></td></tr>`,
      )
      .join('')}</tbody></table></div>`;
}
