/* Accounts and projects: the screen shown before the app (connect the database, sign in or
   register, pick or create a project), the project chip in the header and the project window. */
const BRAND_KEYS = ['brandName', 'brandWebsite', 'brandLogo', 'brandColor', 'brandTitle', 'brandFooter'];
const Gate = {
  st: null,
  view: 'signin', // signin | register
  projects: null,
  saveTimer: null,
  el: null,

  async start() {
    const st = await cs.authState();
    this.st = st.ok === false ? { db: false, dbError: st.error } : st;
    if (this.st.skip) {
      this.hide();
      return offerRecovery();
    }
    if (this.st.db && this.st.user && this.st.project) {
      this.pid = this.st.project.id;
      this.hide();
      return offerRecovery();
    }
    if (this.st.db && this.st.user) this.projects = null;
    this.show();
  },

  show() {
    if (!this.el) {
      this.el = document.createElement('div');
      this.el.id = 'gate';
      document.body.appendChild(this.el);
    }
    this.el.hidden = false;
    $('#projChip').hidden = true;
    this.draw();
  },
  hide() {
    if (this.el) this.el.hidden = true;
    this.chip();
  },

  chip() {
    const c = $('#projChip');
    const st = this.st || {};
    if (!st.user || !st.project) return (c.hidden = true);
    c.hidden = false;
    c.innerHTML = `<span class="pc-name">${esc(st.project.name)}</span><span class="pc-caret">▾</span>`;
    c.onclick = () => this.menu();
    const site = st.project.website;
    if (site)
      cs.projectsLogo({ website: site }).then(r => {
        if (!r.ok || !r.logo || !this.st.project || this.st.project.website !== site) return;
        const img = new Image();
        img.className = 'pc-logo';
        img.alt = '';
        img.onload = () => c.prepend(img);
        img.src = r.logo;
      });
  },

  frame(inner) {
    return `<div class="gate-box"><div class="gate-brand"><img src="../assets/icon.png" width="44" height="44" alt=""><div><b>CrawlScope</b><span>SEO & AI search crawler</span></div></div>${inner}</div>`;
  },

  async draw() {
    const st = this.st;
    const el = this.el;
    if (!st.db) {
      // the server is fixed by the build: nothing to set up here, only to try again
      el.innerHTML = this.frame(`<h2>Can't reach the CrawlScope server</h2>
        <p class="muted">Your accounts, projects and crawl history are kept on the CrawlScope server. Check your internet connection and try again.</p>
        ${st.dbError ? `<p class="bad-t small">${esc(st.dbError)}</p>` : ''}
        <div class="btnrow"><button class="btn primary" id="gRetry">Try again</button></div>`);
      el.querySelector('#gRetry').onclick = () => this.start();
      return;
    }
    if (!st.user) return this.drawAuth();
    return this.drawProjects();
  },

  drawAuth() {
    const reg = this.view === 'register';
    this.el.innerHTML = this
      .frame(`<div class="gate-tabs"><button class="${reg ? '' : 'on'}" data-v="signin">Sign in</button><button class="${reg ? 'on' : ''}" data-v="register">Create account</button></div>
      <form class="gate-form" autocomplete="on">
        ${reg ? '<label class="fl">Your name<input id="gName" autocomplete="name" required></label>' : ''}
        <label class="fl">Email<input id="gEmail" type="email" autocomplete="username" required></label>
        <label class="fl">Password<input id="gPass" type="password" autocomplete="${reg ? 'new-password' : 'current-password'}" required minlength="${reg ? 10 : 1}"></label>
        ${reg ? '<label class="fl">Password again<input id="gPass2" type="password" autocomplete="new-password" required></label><p class="muted small">At least 10 characters. A short sentence is easy to remember and hard to guess.</p>' : ''}
        <p class="bad-t small" id="gErr"></p>
        <button class="btn primary gate-go" type="submit">${reg ? 'Create account' : 'Sign in'}</button>
      </form>
      <p class="muted small gate-foot">Database: ${esc(this.st.dbInfo.database)} on ${esc(this.st.dbInfo.host)}${this.st.dbInfo.fromEnv ? ' (development)' : ''} · <a href="#" id="gDb">Change</a></p>`);
    const q = s => this.el.querySelector(s);
    this.el.querySelectorAll('.gate-tabs button').forEach(b => (b.onclick = () => ((this.view = b.dataset.v), this.drawAuth())));
    q('#gDb').onclick = e => {
      e.preventDefault();
      this.st = { db: false };
      this.draw();
    };
    (reg ? q('#gName') : q('#gEmail')).focus();
    q('form').onsubmit = async e => {
      e.preventDefault();
      const err = t => (q('#gErr').textContent = t);
      if (reg && q('#gPass').value !== q('#gPass2').value) return err('The two passwords are different.');
      const btn = q('.gate-go');
      btn.disabled = true;
      btn.textContent = reg ? 'Creating…' : 'Signing in…';
      const a = { email: q('#gEmail').value, password: q('#gPass').value, name: reg ? q('#gName').value : undefined };
      const r = reg ? await cs.authRegister(a) : await cs.authSignIn(a);
      if (!r.ok) {
        btn.disabled = false;
        btn.textContent = reg ? 'Create account' : 'Sign in';
        return err(r.error);
      }
      this.st.user = r.user;
      this.projects = null;
      if (reg) this.drawSetup();
      else this.drawProjects();
    };
  },

  async drawProjects() {
    const el = this.el;
    if (!this.projects) {
      el.innerHTML = this.frame('<p class="muted">Loading your projects…</p>');
      const r = await cs.projectsList();
      if (!r.ok) {
        el.innerHTML = this.frame(`<p class="bad-t">${esc(r.error)}</p>`);
        return;
      }
      this.projects = r.projects;
    }
    const first = !this.projects.length;
    const tiles = this.projects.map((p, i) => this.tile(p, i)).join('');
    const user = this.st.user;
    el.innerHTML = `<div class="gate-box gx">
      <header class="gx-bar">
        <div class="gate-brand"><img src="../assets/icon.png" width="36" height="36" alt=""><div><b>CrawlScope</b><span>SEO & AI search crawler</span></div></div>
        <div class="gx-user"><span class="gx-av">${esc((user.name || user.email || '?').trim()[0].toUpperCase())}</span><div><b>${esc(user.name || '')}</b><span>${esc(user.email)}</span></div><a href="#" id="gOut">Sign out</a></div>
      </header>
      <div class="gx-head">
        <div><h2>${first ? `Welcome, ${esc(user.name)}` : 'Your projects'}</h2>
        <p class="muted">${first ? 'A project keeps one website’s crawls, settings, keywords, uploaded files, schedules and progress together.' : `${this.projects.length} website${this.projects.length === 1 ? '' : 's'} · open one to see its crawls and progress`}</p></div>
        ${this.projects.length > 6 ? '<input id="gxFind" class="gx-find" type="search" placeholder="Find a project" spellcheck="false">' : ''}
      </div>
      <div class="gx-grid">${tiles}
        <button class="gx-tile gx-add" id="gxAdd" style="--i:${this.projects.length}" ${first ? 'hidden' : ''}><span class="gx-plus">+</span><b>New project</b><span class="muted small">Another website</span></button>
      </div>
      <form class="gate-form gx-new" id="gNew" ${first ? '' : 'hidden'}>
        <div class="gx-new-h"><h4>New project</h4>${first ? '' : '<button type="button" class="btn small" id="gxCancel">Cancel</button>'}</div>
        <div class="g2"><label class="fl">Name<input id="gpName" placeholder="e.g. Haddota" required></label><label class="fl">Website<input id="gpSite" placeholder="https://www.example.com/" spellcheck="false"></label></div>
        <label class="cb"><input type="checkbox" id="gpCopy" ${first ? 'checked' : ''}><span>Start with my general settings <span class="muted small">(limits, speed, rendering and AI options; not another site’s patterns, segments or sign-in)</span></span></label>
        <p class="bad-t small" id="gpErr"></p>
        <button class="btn primary" type="submit">Create project</button></form>
    </div>`;
    el.querySelectorAll('.gx-tile[data-id]').forEach(b => (b.onclick = () => this.open(Number(b.dataset.id))));
    const form = el.querySelector('#gNew');
    const add = el.querySelector('#gxAdd');
    add.onclick = () => {
      form.hidden = false;
      add.hidden = true;
      el.querySelector('#gpName').focus();
      form.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    };
    const cancel = el.querySelector('#gxCancel');
    if (cancel) cancel.onclick = () => ((form.hidden = true), (add.hidden = false));
    const find = el.querySelector('#gxFind');
    if (find)
      find.oninput = () => {
        const q = find.value.trim().toLowerCase();
        el.querySelectorAll('.gx-tile[data-id]').forEach(t => (t.hidden = q && !t.dataset.q.includes(q)));
      };
    this.loadLogos(el);
    el.querySelector('#gOut').onclick = e => (e.preventDefault(), this.signOut());
    el.querySelector('#gNew').onsubmit = async e => {
      e.preventDefault();
      const settings = el.querySelector('#gpCopy').checked ? this.general(S.cfg) : {};
      const r = await cs.projectsCreate({ name: el.querySelector('#gpName').value, website: el.querySelector('#gpSite').value, settings });
      if (!r.ok) return (el.querySelector('#gpErr').textContent = r.error);
      this.onboard(r);
    };
  },

  /** The company brand belongs to the user, so every project and report gets it. */
  brandKey() {
    const u = this.st.user || {};
    return 'cs:brand:' + (u.id || u.email || '');
  },
  saveBrand(cfg) {
    const b = {};
    for (const k of BRAND_KEYS) b[k] = cfg[k] || '';
    localStorage.setItem(this.brandKey(), JSON.stringify(b));
  },
  brand() {
    try {
      return JSON.parse(localStorage.getItem(this.brandKey()) || '{}');
    } catch {
      return {};
    }
  },

  /** After sign-up: the company name and logo for reports, and the tools to connect. All optional. */
  drawSetup(draft) {
    const el = this.el;
    const b = draft || { ...this.brand(), brandName: this.brand().brandName || '' };
    const ai = AIUI.ready() ? AIUI.name() : '';
    el.innerHTML = this.frame(`<div class="gx-steps"><span class="on">1 · Your company</span><span>2 · First project</span></div>
      <h2>Set up your workspace</h2><p class="muted">Your name and logo go on every report and export. You can change all of this later in Configuration.</p>
      <form class="gate-form su" id="gSetup">
        <div class="su-logo"><div class="su-prev" id="suPrev">${b.brandLogo ? `<img src="${esc(b.brandLogo)}" alt="">` : '<span>Logo</span>'}</div>
          <div><button type="button" class="btn small" id="suPick">Upload logo…</button> <button type="button" class="btn small ghost" id="suClear" ${b.brandLogo ? '' : 'hidden'}>Remove</button><small class="muted">PNG, JPG or SVG, up to 1 MB</small></div>
          <input type="file" id="suFile" accept="image/png,image/jpeg,image/svg+xml,image/webp" hidden></div>
        <div class="g2"><label class="fl">Company name<input id="suName" value="${esc(b.brandName || '')}" placeholder="e.g. Acme Digital" dir="auto"></label>
        <label class="fl">Website or contact<input id="suSite" value="${esc(b.brandWebsite || '')}" placeholder="acme.com · hello@acme.com" spellcheck="false"></label></div>
        <label class="fl su-color">Report colour<input type="color" id="suColor" value="${esc(b.brandColor || '#0f766e')}"></label>
        <h4>Connect your tools</h4>
        <div class="su-tools">
          <div class="su-tool ${ai ? 'ok' : ''}"><div><b>AI assistant</b><span>${ai ? `${esc(ai)} is connected` : 'Claude or ChatGPT: explains issues, writes fixes, reads competitors'}</span></div><button type="button" class="btn small" data-cfg="ai">${ai ? 'Change' : 'Connect'}</button></div>
          <div class="su-tool"><div><b>Google Search Console & Analytics</b><span>Clicks, impressions, queries and traffic for every page</span></div><button type="button" class="btn small" data-cfg="google">Connect</button></div>
        </div>
        <div class="btnrow"><button class="btn primary gate-go" type="submit">Continue</button><button type="button" class="btn ghost" id="suSkip">Skip for now</button></div>
      </form>`);
    const q = s => el.querySelector(s);
    let logo = b.brandLogo || '';
    const values = () => ({
      brandName: q('#suName').value.trim(),
      brandWebsite: q('#suSite').value.trim(),
      brandColor: q('#suColor').value,
      brandLogo: logo,
    });
    q('#suFile').onchange = () => {
      const f = q('#suFile').files[0];
      if (!f) return;
      if (f.size > 1048576) return App.toast('The logo must be under 1 MB', 'bad');
      const rd = new FileReader();
      rd.onload = () => {
        logo = rd.result;
        q('#suPrev').innerHTML = `<img src="${esc(logo)}" alt="">`;
        q('#suClear').hidden = false;
      };
      rd.readAsDataURL(f);
    };
    q('#suPick').onclick = () => q('#suFile').click();
    q('#suClear').onclick = () => {
      logo = '';
      q('#suPrev').innerHTML = '<span>Logo</span>';
      q('#suClear').hidden = true;
    };
    // the connection panes open over this screen; it is drawn again when they close
    el.querySelectorAll('[data-cfg]').forEach(
      x =>
        (x.onclick = () => {
          const draft = values();
          openConfig(x.dataset.cfg);
          const m = $('#modal');
          const ob = new MutationObserver(() => {
            if (m.classList.contains('show')) return;
            ob.disconnect();
            if (!this.el.hidden && this.el.querySelector('#gSetup')) this.drawSetup(draft);
          });
          ob.observe(m, { attributes: true, attributeFilter: ['class'] });
        }),
    );
    q('#suSkip').onclick = () => this.drawProjects();
    q('form').onsubmit = e => {
      e.preventDefault();
      const v = values();
      this.saveBrand(v);
      Object.assign(S.cfg, v);
      localStorage.setItem('cs:config', JSON.stringify(S.cfg));
      syncBrand();
      this.drawProjects();
    };
  },

  /** A new project: its main keyword, your page for it and the competitors. All optional. */
  onboard(r) {
    const p = r.project;
    const el = this.el;
    let host = '';
    try {
      host = new URL(p.website).hostname.replace(/^www\./, '');
    } catch {}
    el.innerHTML = this
      .frame(`<div class="gx-steps"><span class="done">✓ Project created</span><span class="on">Keyword & competitors</span></div>
      <h2>Tell us about <bdi>${esc(p.name)}</bdi></h2><p class="muted">CrawlScope checks your keyword on every page, compares you with these competitors and watches whether AI assistants mention you. Skip anything you don't know yet.</p>
      <form class="gate-form" id="gOnb">
        <label class="fl">Main keyword<input id="obKw" placeholder="The search you most want to rank for" dir="auto"></label>
        <label class="fl">Other keywords <span class="muted small">(one per line)</span><textarea id="obKws" rows="2" dir="auto"></textarea></label>
        <label class="fl">Your page for the main keyword<input id="obPage" value="${esc(p.website || '')}" spellcheck="false"></label>
        <label class="fl">Competitors <span class="muted small">(one per line: the pages that rank for the keyword, or their sites)</span><textarea id="obComp" rows="4" spellcheck="false" placeholder="https://competitor.com/their-page"></textarea></label>
        <label class="fl">Brand names <span class="muted small">(comma separated, with other spellings; used to check AI answers)</span><input id="obBrand" value="${esc(p.name)}" dir="auto"></label>
        <p class="bad-t small" id="obErr"></p>
        <div class="btnrow"><button class="btn primary gate-go" type="submit">Finish and open the project</button><button type="button" class="btn ghost" id="obSkip">Skip</button></div>
      </form>`);
    const q = s => el.querySelector(s);
    const lines = id =>
      q(id)
        .value.split(/[\r\n]+/)
        .map(x => x.trim())
        .filter(Boolean);
    q('#obKw').focus();
    q('#obSkip').onclick = () => this.opened(r);
    q('form').onsubmit = async e => {
      e.preventDefault();
      const kw = q('#obKw').value.trim();
      const comp = lines('#obComp');
      const page = q('#obPage').value.trim() || p.website || '';
      let set = null;
      if (comp.length) {
        if (!page) return (q('#obErr').textContent = 'Add your page for the keyword, to compare it with the competitors.');
        const s = await cs.compSaveSet({ name: kw || 'Main competitors', keyword: kw, mySite: host, urls: [page, ...comp] });
        if (!s.ok) return (q('#obErr').textContent = s.error);
        set = s.set;
      }
      this.opened(r);
      const kws = [kw, ...lines('#obKws')].filter(Boolean);
      if (kws.length)
        S.cfg.keywords = [...new Set([...(S.cfg.keywords || '').split('\n').map(x => x.trim()), ...kws].filter(Boolean))].join('\n');
      const comps = comp.map(u => {
        try {
          return new URL(/^https?:\/\//i.test(u) ? u : 'https://' + u).hostname.replace(/^www\./, '');
        } catch {
          return u;
        }
      });
      S.cfg.aiVis = {
        ...(S.cfg.aiVis || {}),
        brands: q('#obBrand').value.trim(),
        domain: host,
        competitors: [...new Set(comps)].join('\n'),
      };
      saveCfg();
      if (typeof pdRefresh === 'function') pdRefresh();
      if (set) App.toast('Saved. Open Competitors and press “Compare now” to see who leads for your keyword.', 'good');
    };
  },

  async open(id) {
    const r = await cs.projectsOpen({ id });
    if (!r.ok) return App.toast(r.error, 'bad');
    this.opened(r);
  },

  /** A project was opened: load its settings into the window. */
  opened(r) {
    const p = r.project;
    this.st.project = { id: p.id, name: p.name, website: p.website, role: p.role };
    this.pid = p.id;
    const local = localStorage.getItem('cs:pass:' + p.id) || '';
    const s = p.settings || {};
    S.cfg = { ...DEFAULT_CFG, ...s, thresholds: { ...DEFAULT_CFG.thresholds, ...(s.thresholds || {}) }, basicAuthPass: local };
    for (const [k, v] of Object.entries(this.brand())) if (!S.cfg[k]) S.cfg[k] = v;
    localStorage.setItem('cs:config', JSON.stringify(S.cfg));
    syncBrand();
    if (!r.restored) {
      resetData();
      S.state = 'idle';
      updateButtons();
      updateStatus();
      renderMain(true);
    }
    urlEl.value = s.startUrl || p.website || '';
    localStorage.setItem('cs:url', urlEl.value);
    if (typeof refreshSegmentSelect === 'function') refreshSegmentSelect(true);
    PG.sites = null;
    PG.crawls = null;
    // AI visibility runs and custom prompts belong to the project
    VIS.runs = null;
    VIS.run = null;
    VIS.sel = null;
    CU.sel = null;
    CU.draft = null;
    Compare.state.result = null;
    if (typeof COMP !== 'undefined') Object.assign(COMP, { sets: [], cur: null, edit: null, runs: [], trend: null, run: null });
    if (typeof PD !== 'undefined') PD.comp = null;
    this.hide();
    // a project opens on its dashboard: every crawl session at a glance
    setTab('project');
    App.toast(r.restored ? `Opened ${p.name} with its last crawl` : `Opened ${p.name}`, 'good');
    offerRecovery();
  },

  /** One project tile: site logo, name, domain, SEO health ring and its last crawl. */
  tile(p, i) {
    const host = (p.website || '')
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .replace(/\/$/, '');
    const h = p.health;
    const tone = h == null ? 'none' : h >= 80 ? 'good' : h >= 50 ? 'warn' : 'bad';
    const arc = h == null ? 0 : (h / 100) * 113.1;
    const d = h != null && p.prev_health != null ? h - p.prev_health : null;
    const delta =
      d == null
        ? ''
        : d === 0
          ? '<span class="gx-d">±0</span>'
          : `<span class="gx-d ${d > 0 ? 'up' : 'down'}">${d > 0 ? '▲' : '▼'}${Math.abs(d)}</span>`;
    const ago = t => {
      if (!t) return '';
      const m = Math.round((Date.now() - new Date(t)) / 6e4);
      if (m < 60) return m <= 1 ? 'just now' : `${m} min ago`;
      const hrs = Math.round(m / 60);
      if (hrs < 24) return `${hrs} h ago`;
      const days = Math.round(hrs / 24);
      return days < 31 ? `${days} day${days === 1 ? '' : 's'} ago` : new Date(t).toLocaleDateString([], { dateStyle: 'medium' });
    };
    const init = (p.name || host || '?').trim()[0].toUpperCase();
    const hue = [...(host || p.name)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
    return `<button class="gx-tile" data-id="${p.id}" data-q="${esc((p.name + ' ' + host).toLowerCase())}" style="--i:${i}">
      <div class="gx-top">
        <span class="gx-logo" data-site="${esc(p.website || '')}" style="--h:${hue}"><span class="gx-init">${esc(init)}</span></span>
        <span class="gx-ring ${tone}" title="SEO health of the last crawl"><svg viewBox="0 0 44 44"><circle cx="22" cy="22" r="18"/>${h == null ? '' : `<circle cx="22" cy="22" r="18" class="v" stroke-dasharray="${arc} 113.1"/>`}</svg><b>${h == null ? '–' : h}</b></span>
      </div>
      <b class="gx-name">${esc(p.name)}</b>
      <span class="gx-site">${esc(host || 'no website set')}</span>
      <div class="gx-meta">
        ${p.crawls ? `<span><b>${p.crawls}</b> session${p.crawls === 1 ? '' : 's'}</span><span>${ago(p.last_crawl)}</span>` : '<span>Not crawled yet</span>'}
        ${delta ? `<span class="gx-dw" title="SEO health change since the crawl before">${delta}</span>` : ''}
      </div>
      ${p.high_issues ? `<span class="gx-flag">${p.high_issues} high-priority issue type${p.high_issues === 1 ? '' : 's'}</span>` : ''}
      ${p.role === 'owner' ? (p.members > 1 ? `<span class="gx-tag">${p.members} people</span>` : '') : '<span class="gx-tag">Shared with you</span>'}
    </button>`;
  },

  /** Swaps each tile's initial for the site's logo once it has been fetched (cached for a week). */
  loadLogos(root) {
    root.querySelectorAll('.gx-logo[data-site]').forEach(async box => {
      const site = box.dataset.site;
      if (!site) return;
      const r = await cs.projectsLogo({ website: site });
      if (!r.ok || !r.logo) return;
      const img = new Image();
      img.alt = '';
      img.onload = () => {
        box.classList.add('has');
        box.replaceChildren(img);
      };
      img.src = r.logo;
    });
  },

  /** Settings that make sense for any website: no other site's patterns, segments, headers, sign-in or AI setups. */
  general(cfg) {
    const c = this.shareable(cfg);
    for (const k of [
      'startUrl',
      'listUrls',
      'sitemapUrl',
      'includePatterns',
      'excludePatterns',
      'customHeaders',
      'basicAuthUser',
      'robotsCustomText',
      'robotsUseCustom',
      'segmentsText',
      'customSearch',
      'customExtraction',
      'customJsText',
      'spellIgnore',
      'aiVis',
    ])
      delete c[k];
    return c;
  },

  /** Settings without secrets, as stored with the project. */
  shareable(cfg) {
    const c = { ...cfg };
    delete c.basicAuthPass;
    return c;
  },

  settingsChanged() {
    if (this.st && this.st.user) this.saveBrand(S.cfg);
    if (!this.pid) return;
    localStorage.setItem('cs:pass:' + this.pid, S.cfg.basicAuthPass || '');
    clearTimeout(this.saveTimer);
    const settings = { ...this.shareable(S.cfg), startUrl: urlEl.value.trim() };
    this.pendingSave = async () => {
      this.pendingSave = null;
      const r = await cs.projectsSettings({ settings });
      if (!r.ok) App.toast('Settings were not saved to the project: ' + r.error, 'bad');
    };
    this.saveTimer = setTimeout(() => this.pendingSave && this.pendingSave(), 800);
  },

  /** Saves a settings change that is still waiting, before the project is closed. */
  async flushSettings() {
    clearTimeout(this.saveTimer);
    if (this.pendingSave) await this.pendingSave();
  },

  async signOut() {
    await this.flushSettings();
    await cs.authSignOut();
    this.st.user = null;
    this.st.project = null;
    this.pid = null;
    this.projects = null;
    this.view = 'signin';
    resetData();
    S.state = 'idle';
    updateButtons();
    updateStatus();
    renderMain(true);
    this.show();
  },

  async switchProject() {
    await this.flushSettings();
    await cs.projectsClose();
    this.st.project = null;
    this.pid = null;
    this.projects = null;
    resetData();
    S.state = 'idle';
    updateButtons();
    updateStatus();
    renderMain(true);
    this.show();
  },

  menu() {
    const p = this.st.project;
    const u = this.st.user;
    App.modal(
      p.name,
      `<div class="pm">
        <p class="muted small">${esc(p.website || 'No website set')} · you are ${p.role === 'owner' ? 'an owner' : 'an editor'} · signed in as ${esc(u.name)} (${esc(u.email)})</p>
        <div class="btnrow"><button class="btn" id="pmSwitch">Switch project</button><button class="btn" id="pmOut">Sign out</button></div>
        <h4>Project</h4>
        <div class="g2"><label class="fl">Name<input id="pmName" value="${esc(p.name)}"></label><label class="fl">Website<input id="pmSite" value="${esc(p.website || '')}" spellcheck="false"></label></div>
        <div class="btnrow"><button class="btn" id="pmSave">Save</button></div>
        <h4>People</h4>
        <p class="muted small">People you add can open this project from their own CrawlScope, connected to the same database. They need an account first. Owners can add and remove people and delete the project; editors can crawl and change settings.</p>
        <div id="pmMembers" class="muted small">Loading…</div>
        ${p.role === 'owner' ? `<div class="cmp-row"><input id="pmEmail" type="email" placeholder="teammate@example.com"><select id="pmRole"><option value="editor">Editor</option><option value="owner">Owner</option></select><button class="btn" id="pmAdd">Add</button></div>` : ''}
        <h4>Password</h4>
        <div class="g2"><label class="fl">Current password<input id="pwOld" type="password" autocomplete="current-password"></label><label class="fl">New password<input id="pwNew" type="password" autocomplete="new-password" minlength="10"></label></div>
        <div class="btnrow"><button class="btn" id="pwSave">Change password</button><span class="small muted">Signs you out on other computers.</span></div>
        ${p.role === 'owner' ? '<h4>Delete</h4><p class="muted small">Deletes the project with its saved crawl history, uploaded files and settings, for everyone in it.</p><div class="cmp-row"><input id="pmDelName" placeholder="Type the project name to confirm"><button class="btn danger" id="pmDel" disabled>Delete project</button></div>' : ''}
      </div>`,
      [{ label: 'Close' }],
    );
    const m = $('#modal');
    const q = s => m.querySelector(s);
    const close = () => m.classList.remove('show');
    q('#pmSwitch').onclick = () => (close(), this.switchProject());
    q('#pmOut').onclick = () => (close(), this.signOut());
    q('#pmSave').onclick = async () => {
      const r = await cs.projectsUpdate({ name: q('#pmName').value, website: q('#pmSite').value });
      if (!r.ok) return App.toast(r.error, 'bad');
      Object.assign(this.st.project, r.project);
      this.chip();
      App.toast('Project saved', 'good');
    };
    const drawMembers = list => {
      q('#pmMembers').innerHTML = `<table class="seg-t"><tbody>${list
        .map(
          x =>
            `<tr><td><b>${esc(x.name)}</b> <span class="muted">${esc(x.email)}</span></td><td>${x.role}</td><td>${
              p.role === 'owner' || x.id === u.id ? `<a href="#" data-rm="${x.id}">${x.id === u.id ? 'Leave' : 'Remove'}</a>` : ''
            }</td></tr>`,
        )
        .join('')}</tbody></table>`;
      q('#pmMembers')
        .querySelectorAll('[data-rm]')
        .forEach(
          a =>
            (a.onclick = async e => {
              e.preventDefault();
              const me = Number(a.dataset.rm) === u.id;
              if (!confirm(me ? `Leave ${p.name}? You will lose access to it.` : 'Remove this person from the project?')) return;
              const r = await cs.projectsRemoveMember({ userId: a.dataset.rm });
              if (!r.ok) return App.toast(r.error, 'bad');
              if (me) return (close(), this.switchProject());
              drawMembers(r.members);
            }),
        );
    };
    cs.projectsMembers().then(r => (r.ok ? drawMembers(r.members) : (q('#pmMembers').textContent = r.error)));
    if (q('#pmAdd'))
      q('#pmAdd').onclick = async () => {
        const r = await cs.projectsAddMember({ email: q('#pmEmail').value, role: q('#pmRole').value });
        if (!r.ok) return App.toast(r.error, 'bad');
        q('#pmEmail').value = '';
        drawMembers(r.members);
        App.toast('Added to the project', 'good');
      };
    q('#pwSave').onclick = async () => {
      const r = await cs.authPassword({ current: q('#pwOld').value, next: q('#pwNew').value });
      if (!r.ok) return App.toast(r.error, 'bad');
      q('#pwOld').value = q('#pwNew').value = '';
      App.toast('Password changed', 'good');
    };
    if (q('#pmDel')) q('#pmDelName').oninput = () => (q('#pmDel').disabled = q('#pmDelName').value.trim() !== p.name);
    if (q('#pmDel'))
      q('#pmDel').onclick = async () => {
        if (q('#pmDelName').value.trim() !== p.name) return;
        const r = await cs.projectsDelete({ id: p.id });
        if (!r.ok) return App.toast(r.error, 'bad');
        close();
        this.st.project = null;
        this.pid = null;
        this.projects = null;
        resetData();
        renderMain(true);
        this.show();
      };
  },
};
window.Gate = Gate;
cs.onAuthChanged(() => {
  Gate.st = null;
  Gate.pid = null;
  Gate.projects = null;
  Gate.start();
});
Gate.start();
