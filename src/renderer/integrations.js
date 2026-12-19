/* Configuration → Integrations: one place to connect AI models, Google, SEO data tools and alerts. */
const IS = { list: null, models: {}, linkJob: null, bing: null };

const INT_TEXT = {
  anthropic: 'Claude Opus, Sonnet and Haiku through the Anthropic API. Supports screenshots and live web search for fact checks.',
  openai: 'GPT models through the OpenAI API. Supports screenshots and web search.',
  gemini: 'Gemini Pro and Flash through Google AI Studio. Supports screenshots and Google Search grounding.',
  mistral: 'Mistral Large, Medium and Small through La Plateforme. Supports screenshots.',
  perplexity:
    'Sonar models, which always search the web and cite their sources. Used for AI visibility tracking; text only, no screenshots.',
  google_api:
    'Lighthouse scores in the PageSpeed tab without the shared quota, and real-user Core Web Vitals from the Chrome UX Report (CrUX). Enable the PageSpeed Insights API and the Chrome UX Report API for the key.',
  bing: 'Clicks, impressions and positions from Bing for each crawled page, plus top Bing queries.',
  ahrefs: 'Backlinks, linking domains and URL Rating for your most-linked pages (Ahrefs API v3, Enterprise plan).',
  semrush: 'Backlinks, linking domains and Authority Score per page (uses Semrush API units).',
  moz: 'Backlinks, linking domains, Page Authority and Domain Authority (Moz Links API; paste the API token).',
  majestic: 'External backlinks, referring domains, Trust Flow and Citation Flow (Majestic API).',
  languagetool:
    'Grammar and style checks, and spelling for languages other than English (Arabic, French, Spanish, German and 30 more). Works without a key on the free public service, which checks about 20 pages a minute. A Premium username and API key, or your own LanguageTool server, removes the limit. Only the text of the pages you check is sent.',
  slack: 'Posts a summary when a crawl finishes. Works with Slack, Microsoft Teams, Discord and Google Chat incoming webhooks.',
  smtp: 'Emails scheduled-crawl alerts with the comparison report. For Gmail or Outlook, use an app password, not your account password. Several addresses can be separated with commas.',
};

function intPaneHtml() {
  return `<div class="int-cfg" id="intPane">${intBody()}</div>`;
}

function intCard(id, extra = '') {
  const d = (IS.list || {})[id];
  if (!d) return '';
  const fld = Object.entries(d.fields)
    .map(([k, label]) =>
      k === 'key'
        ? `<label class="fl">${esc(label)}<input type="password" autocomplete="off" spellcheck="false" data-ik="${k}" placeholder="${d.fields[k] ? esc(d.fields[k]) + ' (saved, type to replace)' : 'Paste here'}"></label>`
        : `<label class="fl">${esc(label)}<input type="text" autocomplete="off" spellcheck="false" data-ik="${k}" value="${esc(d.fields[k] || '')}" placeholder="${k === 'server' ? 'https://languagetool.example.com' : ''}"></label>`,
    )
    .join('');
  return `<div class="int-card" data-int="${id}">
    <div class="int-h"><span class="pdot ${d.saved ? 'on' : id === 'languagetool' ? 'half' : 'off'}"></span><b>${esc(d.name)}</b><span class="muted small">${d.saved ? 'Connected' : id === 'languagetool' ? 'Using the free service' : 'Not connected'}</span><div class="spacer"></div><a href="#" class="small" data-url="${esc(d.url)}">${id === 'slack' ? 'How to get one' : 'Get a key'} ↗</a></div>
    <p class="muted small">${esc(INT_TEXT[id] || '')}</p>
    <div class="int-row">${fld}<button class="btn small primary" data-isave="${id}">Save</button>${d.saved ? `<button class="btn small" data-itest="${id}">Test</button><button class="btn small" data-iclear="${id}">Remove</button>` : ''}</div>
    <div class="int-res small" data-ires="${id}"></div>${extra}</div>`;
}

function modelSelect(id) {
  const st = IS.models[id];
  const cur = S.cfg.aiProvider === id ? S.cfg.aiModel || '' : '';
  if (!st) return `<span class="muted small">Loading models…</span>`;
  if (st.error) return `<span class="bad-t small">${esc(st.error)}</span>`;
  const opts = API_PROVIDERS.includes(id) ? [{ id: '', name: 'Newest flagship (automatic)' }, ...st.models] : st.models;
  return `<select data-imodel="${id}">${opts.map(m => `<option value="${esc(m.id)}" ${m.id === cur ? 'selected' : ''}>${esc(m.name)}${m.name !== m.id && m.id ? ` (${esc(m.id)})` : ''}</option>`).join('')}</select>`;
}

/** How to install and sign in to a subscription AI that is not ready yet. */
function subHelp(id, p) {
  if (p.signedIn || !AIS.providers) return '';
  if (id === 'ollama')
    return p.installed
      ? '<p class="small">Ollama is running but has no models. Run <code>ollama pull llama3.1</code> in Terminal, then click <b>Check again</b>.</p>'
      : '<p class="small">Install Ollama from <a href="#" data-url="https://ollama.com/download">ollama.com/download</a>, open it, then run <code>ollama pull llama3.1</code>.</p>';
  if (p.installed) return '';
  const what = id === 'claude' ? 'Claude Code' : 'the Codex CLI';
  return `<div class="small">1. Install ${what} in Terminal:<div class="cmd"><code>${esc(p.install || '')}</code><button class="btn small" data-copy="${esc(p.install || '')}">Copy</button></div>2. Sign in with your ${id === 'claude' ? 'Claude Pro / Max' : 'ChatGPT Plus / Pro'} account:<div class="cmd"><code>${esc(p.login || '')}</code><button class="btn small" data-copy="${esc(p.login || '')}">Copy</button></div>3. Click <b>Check again</b>.</div>`;
}

function intBody() {
  if (!IS.list) return '<div class="muted">Loading integrations…</div>';
  const prov = AIS.providers || [];
  const cur = AIUI.providerId();
  const ready = prov.filter(p => p.signedIn);
  const sub = id => {
    const p = prov.find(x => x.id === id) || { id, name: provName(id) };
    return `<div class="int-card"><div class="int-h"><span class="pdot ${p.signedIn ? 'on' : p.installed ? 'half' : 'off'}"></span><b>${esc(p.name || id)}</b><span class="muted small">${esc(p.via || '')}</span><div class="spacer"></div>${
      p.signedIn ? '' : p.installed && id !== 'ollama' ? `<button class="btn small primary" data-signin="${id}">Sign in…</button>` : ''
    }</div><p class="muted small">${esc(p.detail || 'Checking…')}</p>${subHelp(id, p)}</div>`;
  };
  const g = (typeof SD !== 'undefined' && SD.state && SD.state.google) || {};
  const linkOpts = ['ahrefs', 'semrush', 'moz', 'majestic'].filter(id => IS.list[id].saved);
  const lj = IS.linkJob;
  const s = IS.list.slack;
  return `
  <h4>AI model used for every AI feature</h4>
  <p class="muted small">AI Insights, page reviews, the trust audit and YMYL ratings all use this provider and model.</p>
  <div class="g2"><label class="fl">Provider<select id="intProv">${PROVIDER_ORDER.map(id => {
    const p = prov.find(x => x.id === id) || {};
    return `<option value="${id}" ${id === cur ? 'selected' : ''}>${esc(p.name || provName(id))}${p.signedIn ? '' : ' (not connected)'}</option>`;
  }).join('')}</select></label>
  <label class="fl">Model<span id="intModelBox">${(prov.find(p => p.id === cur) || {}).signedIn ? modelSelect(cur) : '<span class="muted small">Connect this provider first.</span>'}</span></label></div>
  <p class="muted small">${ready.length ? `Connected: ${ready.map(p => esc(p.name)).join(', ')}.` : 'Nothing connected yet.'} <a href="#" data-act="int-refresh">Check again</a></p>

  <h4>AI with your subscription (no API key)</h4>
  <div class="int-grid">${sub('claude')}${sub('codex')}${sub('ollama')}</div>

  <h4>AI with an API key</h4>
  <p class="muted small">Keys are encrypted in your system keychain and only sent to that provider. Usage is billed to your account by the provider.</p>
  <div class="int-grid">${API_PROVIDERS.map(id => intCard(id)).join('')}</div>

  <h4>Google</h4>
  <div class="int-grid">
    <div class="int-card"><div class="int-h"><span class="pdot ${g.connected ? 'on' : 'off'}"></span><b>Search Console, URL Inspection & Analytics 4</b><span class="muted small">${g.connected ? 'Connected' : 'Not connected'}</span><div class="spacer"></div><button class="btn small" data-cfgpane="google">${g.connected ? 'Manage' : 'Set up…'}</button></div>
      <p class="muted small">Clicks, impressions, queries and index status from Search Console, and sessions, engagement and key events from GA4, joined to every crawled URL.</p></div>
    ${intCard('google_api', `<label class="fl small">PageSpeed key override (optional)<input data-k="psiKey" value="${esc(S.cfg.psiKey || '')}" placeholder="Leave empty to use the key above"></label>`)}
    <div class="int-card"><div class="int-h"><span class="pdot on"></span><b>Looker Studio & Google Sheets</b><span class="muted small">Ready</span></div>
      <p class="muted small"><b>Google Sheets:</b> send the crawl (URLs, issues and links) to a new spreadsheet in your Google Drive. It uses the Google connection above and can only open spreadsheets CrawlScope created.</p>
      <div class="btnrow"><button class="btn small" data-actbtn="export-sheets">Export to Google Sheets</button></div>
      <p class="muted small"><b>Looker Studio:</b> add a CSV export with the <b>File Upload</b> connector.</p>
      <div class="btnrow"><button class="btn small" data-actbtn="export-all">Export all crawl data (CSV)</button><button class="btn small" data-actbtn="export-issues">Export issues (CSV)</button><a href="#" class="small" data-url="https://lookerstudio.google.com/datasources/create">Open Looker Studio ↗</a></div></div>
  </div>

  <h4>Use your crawls in AI tools (MCP)</h4>
  <div class="int-grid"><div class="int-card" id="mcpCard"><div class="int-h"><span class="pdot on"></span><b>CrawlScope MCP server</b><span class="muted small">Read-only</span></div>
    <p class="muted small">Lets Claude Desktop, Claude Code, Cursor and other AI tools that support MCP read your saved crawls: ask “which pages lost their canonical since last week?” or “list the 404s and the pages linking to them”. It reads each project’s last crawl and your scheduled crawls from <span id="mcpFolder">Documents/CrawlScope</span>; it cannot crawl, change or send anything. The AI tool sends what it reads to its own AI provider.</p>
    <div class="btnrow"><button class="btn small" data-mcp="desktop">Copy Claude Desktop settings</button><button class="btn small" data-mcp="code">Copy Claude Code command</button></div>
    <p class="muted small">Claude Desktop: Settings → Developer → Edit Config, paste into <code>claude_desktop_config.json</code> (merge with any servers already there), then restart Claude. Claude Code: run the command in a terminal.</p></div></div>

  <h4>SEO data tools</h4>
  <div class="int-grid">${intCard(
    'bing',
    IS.list.bing.saved
      ? `<div class="btnrow"><button class="btn small" data-act="int-bing">Fetch Bing data for this crawl</button><span class="small muted" id="intBingRes">${IS.bing ? esc(IS.bing) : ''}</span></div>`
      : '',
  )}${['ahrefs', 'semrush', 'moz', 'majestic'].map(id => intCard(id)).join('')}</div>
  <div class="int-card"><div class="int-h"><b>Link metrics for crawled pages</b></div>
    ${
      linkOpts.length
        ? `<div class="int-row"><label class="fl">From<select id="intLinkProv">${linkOpts.map(id => `<option value="${id}">${esc(IS.list[id].name)}</option>`).join('')}</select></label>
      <label class="fl">Pages (most linked first)<input type="number" id="intLinkMax" min="1" max="500" value="50"></label>
      <button class="btn small primary" data-act="int-links" ${lj && lj.running ? 'disabled' : ''}>Fetch link metrics</button></div>
      <div class="small muted">${lj ? (lj.running ? `Fetching… ${lj.done} / ${lj.total}` : lj.error ? `<span class="bad-t">${esc(lj.error)}</span>` : `Done: ${lj.done} pages. See the Backlinks, Linking Domains and Link Authority columns in <b>Search Data</b>.`) : 'Results appear as columns in the Search Data tab and in exports.'}</div>`
        : '<p class="muted small">Connect Ahrefs, Semrush, Moz or Majestic above to add backlinks, linking domains and authority to your pages.</p>'
    }</div>

  <h4>Content checks</h4>
  <div class="int-grid">${intCard('languagetool')}</div>

  <h4>Alerts</h4>
  <div class="int-grid">${intCard(
    'slack',
    s.saved
      ? `<label class="cb"><input type="checkbox" id="intAlerts" ${s.alerts === 'on' ? 'checked' : ''}><span><b>Post a summary when a crawl finishes</b><small>URLs crawled, health score and the top high-priority issues.</small></span></label>`
      : '',
  )}${intCard('smtp')}</div>`;
}

const IntUI = {
  async load() {
    IS.list = await cs.intList();
    if (!AIS.providers) await AIUI.refreshProviders();
    IntUI.render();
    const cur = AIUI.providerId();
    if ((AIUI.provider() || {}).signedIn) IntUI.loadModels(cur);
  },
  async loadModels(id, fresh) {
    if (IS.models[id] && !fresh) return;
    const r = await cs.intModels({ id, fresh: !!fresh });
    IS.models[id] = r.ok ? { models: r.models } : { error: r.error };
    const box = document.querySelector('#intModelBox');
    if (box && AIUI.providerId() === id) {
      box.innerHTML = modelSelect(id);
      IntUI.bind(document.querySelector('#intPane'));
    }
  },
  render() {
    const el = document.querySelector('#intPane');
    if (!el) return;
    el.innerHTML = intBody();
    IntUI.bind(el);
  },
  bind(el) {
    if (!el) return;
    el.querySelectorAll('a[data-url]').forEach(
      a =>
        (a.onclick = e => {
          e.preventDefault();
          cs.openExternal(a.dataset.url);
        }),
    );
    const prov = el.querySelector('#intProv');
    if (prov)
      prov.onchange = () => {
        S.cfg.aiProvider = prov.value;
        S.cfg.aiModel = '';
        saveCfg();
        AIUI.updateButton();
        IntUI.render();
        if ((AIUI.provider() || {}).signedIn) IntUI.loadModels(prov.value);
      };
    el.querySelectorAll('[data-imodel]').forEach(
      sel =>
        (sel.onchange = () => {
          S.cfg.aiModel = sel.value;
          saveCfg();
          App.toast(`${provName(sel.dataset.imodel)} will use ${sel.value || 'its newest flagship model'}`, 'good');
        }),
    );
    el.querySelectorAll('[data-isave]').forEach(
      b =>
        (b.onclick = async () => {
          const id = b.dataset.isave;
          const card = b.closest('[data-int]');
          const vals = Object.fromEntries(
            [...card.querySelectorAll('[data-ik]')].filter(i => i.type !== 'password' || i.value.trim()).map(i => [i.dataset.ik, i.value]),
          );
          if (!Object.values(vals).some(v => v.trim())) return App.toast('Paste the key first', 'bad');
          IS.list = await cs.intSave({ id, values: vals });
          IS.models[id] = null;
          await AIUI.refreshProviders();
          IntUI.render();
          IntUI.test(id);
        }),
    );
    el.querySelectorAll('[data-itest]').forEach(b => (b.onclick = () => IntUI.test(b.dataset.itest)));
    el.querySelectorAll('[data-iclear]').forEach(
      b =>
        (b.onclick = async () => {
          const id = b.dataset.iclear;
          const d = IS.list[id];
          IS.list = await cs.intSave({
            id,
            values: Object.fromEntries([...Object.keys(d.fields), 'model', 'site', 'alerts'].map(k => [k, ''])),
          });
          IS.models[id] = null;
          await AIUI.refreshProviders();
          IntUI.render();
          App.toast(`${d.name} key removed`);
        }),
    );
    el.querySelectorAll('[data-signin]').forEach(
      b =>
        (b.onclick = () => {
          cs.aiSignIn(b.dataset.signin);
          App.toast('Finish signing in, then click “Check again”.');
        }),
    );
    el.querySelectorAll('[data-act="int-refresh"]').forEach(
      a =>
        (a.onclick = async e => {
          e.preventDefault();
          await AIUI.refreshProviders();
          IntUI.render();
        }),
    );
    el.querySelectorAll('[data-cfgpane]').forEach(
      b => (b.onclick = () => document.querySelector(`#modal .cfg nav button[data-p="${b.dataset.cfgpane}"]`).click()),
    );
    el.querySelectorAll('[data-actbtn]').forEach(b => (b.onclick = () => action(b.dataset.actbtn)));
    el.querySelectorAll('[data-copy]').forEach(
      b =>
        (b.onclick = () => {
          cs.copyText(b.dataset.copy);
          App.toast('Copied', 'good');
        }),
    );
    if (el.querySelector('#mcpCard'))
      cs.mcpConfig().then(m => {
        const f = el.querySelector('#mcpFolder');
        if (f) f.textContent = m.dataFolder;
        el.querySelectorAll('[data-mcp]').forEach(
          b =>
            (b.onclick = async () => {
              await cs.copyText(b.dataset.mcp === 'desktop' ? m.desktopJson : m.claudeCode);
              App.toast(b.dataset.mcp === 'desktop' ? 'Claude Desktop settings copied' : 'Claude Code command copied', 'good');
            }),
        );
      });
    const alerts = el.querySelector('#intAlerts');
    if (alerts) alerts.onchange = async () => (IS.list = await cs.intSave({ id: 'slack', values: { alerts: alerts.checked ? 'on' : '' } }));
    el.querySelectorAll('[data-act="int-links"]').forEach(
      b =>
        (b.onclick = async () => {
          if (!S.rows.length) return App.toast('Crawl a site first', 'bad');
          const r = await cs.intLinks({
            provider: el.querySelector('#intLinkProv').value,
            max: Number(el.querySelector('#intLinkMax').value),
          });
          App.toast(r.ok ? `Link metrics added to ${r.done} pages` : r.error, r.ok ? 'good' : 'bad');
        }),
    );
    el.querySelectorAll('[data-act="int-bing"]').forEach(
      b =>
        (b.onclick = async () => {
          if (!S.rows.length) return App.toast('Crawl a site first', 'bad');
          b.disabled = true;
          const r = await cs.intBing({});
          b.disabled = false;
          IS.bing = r.ok
            ? `${r.site}: ${r.clicks.toLocaleString()} clicks, ${r.impressions.toLocaleString()} impressions · matched ${r.matched} of ${r.pages} pages`
            : r.error;
          App.toast(r.ok ? 'Bing data added to the Search Data tab' : r.error, r.ok ? 'good' : 'bad');
          IntUI.render();
        }),
    );
  },
  async test(id) {
    const box = document.querySelector(`[data-ires="${id}"]`);
    if (box) box.innerHTML = '<span class="spin"></span> Testing…';
    const r = await cs.intTest(id);
    if (r.ok && r.models) IS.models[id] = { models: r.models };
    const b2 = document.querySelector(`[data-ires="${id}"]`);
    if (b2)
      b2.innerHTML = r.ok ? `<span class="good-t">✓ ${esc(r.detail || 'Works')}</span>` : `<span class="bad-t">✗ ${esc(r.error)}</span>`;
    if (r.ok && AIUI.providerId() === id) IntUI.render();
  },
  onLinks(j) {
    IS.linkJob = j;
    if (!j.running) IntUI.render();
    else {
      const el = document.querySelector('#intPane');
      if (el) IntUI.render();
    }
  },
};
cs.onLinksProgress(j => IntUI.onLinks(j));
window.IntUI = IntUI;
