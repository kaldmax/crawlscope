'use strict';
/* Trust & Compliance: crawl-time signals + AI fact / reference / study / licence / legal audit. Global: TrustUI */
/* global cs, Views, App, S, esc, AIUI, Charts, tcls, provName, setTab, renderDetail, ISSUE_META */

const TS = { job: null, list: null, audits: {}, pages: {} };
const TRUST_CHECKS = [
  ['facts', 'Fact check', 'Lists factual claims, numbers and dates and judges each one'],
  ['references', 'References check', 'Fetches every cited link and checks it exists and supports the sentence'],
  ['studies', 'Studies & statistics', 'Are studies named, current and quoted correctly?'],
  ['copyright', 'Copyright', 'Notices, third-party text, quotes, images, logos and characters'],
  ['license', 'Licences', 'Content, image, font and Creative Commons licences and attributions'],
  ['legal', 'Legal & compliance', 'Privacy, cookie consent, terms, disclosures, children’s privacy'],
  ['ymyl', 'YMYL safety', 'Health, money, legal and safety advice'],
  ['originality', 'Originality', 'Copied, spun, templated or low-effort AI text'],
  ['freshness', 'Freshness', 'Outdated facts, years, prices, laws and versions'],
  ['bias', 'Balance & tone', 'One-sided or sensational claims, unsupported superlatives'],
  ['trademark', 'Brands & trademarks', 'Third-party brands, logos or characters suggesting endorsement'],
];
const VERDICT = {
  verified: ['Verified', 'good'],
  likely_true: ['Likely true', 'good'],
  unverifiable: ['Unverifiable', 'muted'],
  outdated: ['Outdated', 'warn'],
  misleading: ['Misleading', 'warn'],
  disputed: ['Disputed', 'bad'],
  false: ['False', 'bad'],
  supports: ['Supports', 'good'],
  partial: ['Partly supports', 'warn'],
  does_not_support: ['Does not support', 'bad'],
  broken: ['Broken', 'bad'],
  unreliable: ['Unreliable source', 'bad'],
  irrelevant: ['Irrelevant', 'warn'],
  unchecked: ['Not checked', 'muted'],
  ok: ['OK', 'good'],
  risk: ['Risk', 'bad'],
  missing: ['Missing', 'warn'],
};
const vchip = v => {
  const x = VERDICT[v] || [v, 'muted'];
  return `<span class="vchip ${x[1]}">${esc(x[0])}</span>`;
};
const yes = (v, good = true) => `<span class="${!!v === good ? 'good-t' : 'bad-t'}">${v ? 'Yes' : 'No'}</span>`;

const TrustUI = {
  opts(ids, redo) {
    const c = S.cfg;
    return {
      provider: AIUI.providerId(),
      model: c.aiModel || '',
      language: c.aiLanguage || 'English',
      instructions: c.aiInstructions || '',
      checks: c.trustChecks || [],
      web: !!c.trustWeb,
      fetchRefs: c.trustFetchRefs !== false,
      maxRefs: c.trustMaxRefs || 10,
      scope: c.trustScope || 'top',
      max: c.trustMax || 10,
      concurrency: c.aiConcurrency || 2,
      ids: ids || null,
      redo: !!redo,
    };
  },
  async start(ids, redo, over) {
    if (!S.rows.length) return App.toast('Crawl a website first', 'bad');
    if (!AIUI.ready()) {
      setTab('aiinsights');
      return App.toast(`Connect ${AIUI.name()} first`, 'bad');
    }
    if (ids) TS.audits[ids[0]] = undefined;
    const res = await cs.trustStart({ ...TrustUI.opts(ids, redo || !!ids), ...(over || {}) });
    if (!res.ok) return App.toast(res.error, 'bad');
    App.toast(`Trust audit started for ${res.total} page${res.total > 1 ? 's' : ''}`);
  },
  reset() {
    Object.assign(TS, { job: null, list: null, audits: {}, pages: {} });
  },
  onProgress(st) {
    const was = TS.job && TS.job.running;
    TS.job = st;
    if (st.finished && was) {
      TS.list = null;
      TS.audits = {};
      App.toast(
        st.stopped
          ? 'Trust audit stopped'
          : `Trust audit finished — ${st.done - st.failed} page(s)${st.failed ? `, ${st.failed} failed` : ''}`,
        st.failed ? 'bad' : 'good',
      );
    }
    if (S.tab === 'trust') Views.trust(document.querySelector('#customView'));
    if (window.YmylUI) YmylUI.onProgress(st);
    if (S.record && S.detailTab === 'trust') {
      if (st.finished) TS.audits[S.record.id] = undefined;
      TrustUI.renderPage(document.querySelector('#dview'), S.record);
    }
  },
  progress() {
    const st = TS.job;
    if (!st || !st.running) return '';
    const pct = st.total ? Math.round((st.done / st.total) * 100) : 0;
    return `<div class="rv-prog"><div class="rv-bar"><div style="transform:scaleX(${pct / 100})"></div></div><div class="rv-meta"><span class="spin"></span><b>${st.done} / ${st.total}</b> pages audited${st.failed ? ` · <span class="bad-t">${st.failed} failed</span>` : ''}<span class="muted u">${st.current.map(esc).join(' · ')}</span><button class="btn small" data-act="trust-stop">Stop</button></div></div>`;
  },
  bind(el, ctx = {}) {
    el.querySelectorAll('[data-trust]').forEach(
      b => (b.onclick = () => TrustUI.start(b.dataset.trust === 'page' ? [ctx.id] : null, b.dataset.trust === 'redo')),
    );
    el.querySelectorAll('[data-act="trust-stop"]').forEach(b => (b.onclick = () => cs.trustStop()));
    el.querySelectorAll('[data-act="ai-settings"]').forEach(b => (b.onclick = () => openConfig('ai')));
    el.querySelectorAll('[data-goto]').forEach(
      b =>
        (b.onclick = e => {
          e.preventDefault();
          setTab(b.dataset.goto);
        }),
    );
    el.querySelectorAll('a[data-url]').forEach(
      a =>
        (a.onclick = e => {
          e.preventDefault();
          cs.openExternal(a.dataset.url);
        }),
    );
    el.querySelectorAll('[data-rid]').forEach(
      n =>
        (n.onclick = () => {
          S.detailTab = 'trust';
          App.goToRecord(Number(n.dataset.rid), 'internal');
        }),
    );
    el.querySelectorAll('[data-iss]').forEach(n => (n.onclick = () => App.openIssue(n.dataset.iss)));
  },

  /* ---- per-page panel ---- */
  renderPage(el, r) {
    if (!el || !r) return;
    if (!(r.kind === 'html' && r.internal && r.status === 200)) {
      el.innerHTML = '<div class="muted pad">Trust checks run on internal HTML pages that return 200.</div>';
      return;
    }
    const sig = TS.pages[r.id];
    const au = TS.audits[r.id];
    if (sig === undefined) {
      TS.pages[r.id] = null;
      cs.trustPage(r.id).then(x => {
        TS.pages[r.id] = x;
        if (S.record && S.record.id === r.id && S.detailTab === 'trust') TrustUI.renderPage(el, r);
      });
    }
    if (au === undefined) {
      TS.audits[r.id] = null;
      cs.trustGet(r.id).then(x => {
        TS.audits[r.id] = x || false;
        if (S.record && S.record.id === r.id && S.detailTab === 'trust') TrustUI.renderPage(el, r);
      });
    }
    const st = TS.job;
    const busy = st && st.running && st.current.includes(r.url);
    let aiBox;
    if (busy)
      aiBox = `<div class="ai-busy"><span class="spin"></span>${esc(AIUI.name())} is fact-checking this page${S.cfg.trustWeb ? ' and searching the web' : ''}…</div>`;
    else if (au === null || au === undefined) aiBox = '<div class="muted">Loading…</div>';
    else if (!au || au.error)
      aiBox = `<div class="ai-empty"><b>AI trust audit</b><div class="muted">${au && au.error ? `<span class="bad-t">Last attempt failed: ${esc(au.error)}</span><br>` : ''}${esc(AIUI.name())} fact-checks the claims on this page, checks every cited source${S.cfg.trustWeb ? ' (searching the web)' : ''}, and reviews studies, copyright, licences and legal compliance.</div><button class="btn primary" data-trust="page" ${AIUI.ready() && !(st && st.running) ? '' : 'disabled'}>Audit this page</button></div>`;
    else
      aiBox =
        trustAuditHtml(au) +
        `<div class="btnrow"><button class="btn small" data-trust="page" ${st && st.running ? 'disabled' : ''}>Audit again</button></div>`;
    el.innerHTML = `<div class="trust-p"><div class="trust-ai">${aiBox}</div><h4 class="ai-sec">Found in the page (no AI)</h4>${sig ? signalsHtml(sig) : '<div class="muted">Loading…</div>'}</div>`;
    TrustUI.bind(el, { id: r.id });
  },
};
window.TrustUI = TrustUI;
cs.onTrustProgress(st => TrustUI.onProgress(st));

function signalsHtml(s) {
  const t = s.trust || { score: null, failed: [] };
  const row = (l, v) => `<tr><td>${l}</td><td>${v}</td></tr>`;
  const refs = s.references || [];
  return `<div class="dcols"><div>
    <div class="trust-score"><b class="${tcls(t.score)}">${t.score ?? '–'}</b><span>Trust signals score</span></div>
    ${t.failed && t.failed.length ? `<div class="small muted">Missing: ${t.failed.map(esc).join(' · ')}</div>` : ''}
    <table class="tbl kv">
      ${row('Copyright notice', s.copyrightNotice ? esc(s.copyrightNotice) + (s.copyrightYear && s.copyrightYear < new Date().getFullYear() - 1 ? ' <span class="warn-t">(old year)</span>' : '') : '<span class="bad-t">None</span>')}
      ${row('Content licence', s.license ? esc(s.license) : '<span class="muted">None declared</span>')}
      ${row('Author / date', `${esc(s.author || '—')} · ${esc((s.dateModified || s.datePublished || '—').slice(0, 10))}`)}
      ${row('Privacy · Terms · Cookies', `${yes(s.privacyLink)} · ${yes(s.termsLink)} · ${yes(s.cookiePolicyLink)}`)}
      ${row('Editorial / fact-check policy', yes(s.editorialPolicyLink))}
      ${row('Trackers', (s.trackers || []).length ? esc(s.trackers.join(', ')) : '<span class="muted">None found</span>')}
      ${row('Consent manager', yes(s.consentManager, true))}
      ${row('Ads', s.ads ? 'Yes' : 'No')}${s.kidsAudience ? row('Children’s content', '<span class="warn-t">Yes — COPPA / GDPR-K apply</span>') : ''}
      ${s.affiliateLinks ? row('Affiliate links', `${s.affiliateLinks} · disclosure ${yes(s.disclosure)} · missing rel=sponsored ${s.affiliateNotSponsored}`) : ''}
      ${s.ymyl ? row('YMYL topic', `Yes · disclaimer ${yes(s.disclaimer)}`) : ''}
      ${row('Stock images / credits / licence metadata', `${s.stockImages || 0} / ${s.imageCredits || 0} / ${s.imageLicenseMeta || 0}`)}
    </table></div><div>
    <table class="tbl kv">
      ${row('References in content', `${s.referenceCount || 0} (${s.scholarlyReferences || 0} scholarly · ${s.authorityReferences || 0} authoritative)`)}
      ${row('Footnotes / DOIs', `${s.footnotes || 0} / ${s.doiCount || 0}`)}
      ${row('Study / research phrases', s.studyMentions ? `${s.studyMentions}${s.unsourcedClaims ? ' <span class="bad-t">— no sources linked</span>' : ''}<div class="small muted">${(s.studyMentionSamples || []).map(x => '“' + esc(x) + '”').join(', ')}</div>` : '0')}
      ${row('Quotes without source', s.quotesWithoutSource || 0)}
    </table>
    ${refs.length ? `<h4>Cited sources</h4><table class="tbl refs">${refs.map(x => `<tr><td>${lnk(x.url, x.host)}${x.scholarly ? ' <span class="vchip good">scholarly</span>' : x.authority ? ' <span class="vchip good">authority</span>' : ''}<div class="small muted">${esc(x.anchor)}</div></td></tr>`).join('')}</table>` : ''}
  </div></div>`;
}

function trustAuditHtml(a) {
  const s = a.scores || {};
  const chip = (l, v) =>
    `<span class="sc-chip"><span>${l}</span><b class="${v == null ? 'muted' : tcls(v)}">${v == null ? '–' : v}</b></span>`;
  const sec = (title, rows, head) =>
    rows.length
      ? `<h4 class="ai-sec">${title}</h4><table class="tbl rv-f"><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`
      : '';
  const link = u =>
    u
      ? `<span class="small">${lnk(
          u,
          prettyUrl(u)
            .replace(/^https?:\/\/(www\.)?/, '')
            .slice(0, 60),
        )}</span>`
      : '';
  return `<div class="rv">
    <div class="rv-head">${Charts.ring(a.score || 0, 'Trust', '')}<div class="rv-sum"><div class="rv-verdict">${esc(a.verdict)}</div>
      <div class="sc-chips">${chip('Accuracy', s.accuracy)}${chip('Sourcing', s.sourcing)}${chip('Legal', s.legal)}${chip('Originality', s.originality)}</div>
      <div class="muted small">${esc(provName(a.provider))} · ${esc(a.model || '')} · ${Math.round((a.ms || 0) / 1000)}s · ${a.web ? 'verified with web search' : 'no web search'} · ${a.refsFetched || 0} sources fetched</div></div></div>
    ${sec(
      'Claims',
      a.claims.map(
        c =>
          `<tr><td>${vchip(c.verdict)}<div class="small muted">${esc(c.type)} · ${esc(c.confidence)} confidence</div></td><td><q>${esc(c.claim)}</q></td><td>${esc(c.explanation)} ${link(c.evidenceUrl)}</td><td>${esc(c.fix)}</td></tr>`,
      ),
      ['Verdict', 'Claim', 'Why', 'Fix'],
    )}
    ${sec(
      'References',
      a.references.map(
        x =>
          `<tr><td>${vchip(x.verdict)}${x.status ? `<div class="small ${x.status >= 400 || x.status === 0 ? 'bad-t' : 'muted'}">HTTP ${x.status}</div>` : ''}</td><td>${link(x.url)}<div class="small muted">${esc(x.anchor || x.title || '')}</div></td><td colspan="2">${esc(x.note)}</td></tr>`,
      ),
      ['Verdict', 'Source', 'Note', ''],
    )}
    ${sec(
      'Studies & statistics',
      a.studies.map(
        x =>
          `<tr><td><q>${esc(x.mention)}</q></td><td>${esc(x.identified) || '<span class="muted">Not identified</span>'}</td><td>${esc(x.problems)}</td><td>${esc(x.fix)}</td></tr>`,
      ),
      ['Mention', 'Study', 'Problems', 'Fix'],
    )}
    ${sec(
      'Copyright, licences & legal',
      a.compliance.map(
        x => `<tr><td>${vchip(x.status)}</td><td><b>${esc(x.area)}</b></td><td>${esc(x.note)}</td><td>${esc(x.fix)}</td></tr>`,
      ),
      ['Status', 'Area', 'Note', 'Fix'],
    )}
    ${sec(
      'Findings',
      a.findings.map(
        f =>
          `<tr><td><span class="pri ${f.severity}">${f.severity}</span></td><td>${esc(f.area)}</td><td>${esc(f.finding)}</td><td>${esc(f.fix)}</td></tr>`,
      ),
      ['Priority', 'Check', 'Finding', 'Fix'],
    )}
  </div>`;
}
window.trustAuditHtml = trustAuditHtml;

Views.trust = function (el) {
  const c = S.cfg;
  const hasCrawl = !!S.rows.length;
  const st = TS.job;
  const running = st && st.running;
  if (!TS.list && hasCrawl) {
    TS.list = [];
    cs.trustList().then(l => {
      TS.list = l;
      if (S.tab === 'trust') Views.trust(el);
    });
  }
  const list = (TS.list || []).filter(x => !x.error).sort((a, b) => (a.score ?? 101) - (b.score ?? 101));
  const failed = (TS.list || []).filter(x => x.error);
  const pages = S.rows.filter(r => r.internal && r.kind === 'html' && r.status === 200 && r.trust);
  const avg = a => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : null);
  const sigAvg = avg(pages.map(r => r.trust.score));
  const aiAvg = avg(list.map(x => x.score || 0));
  const any = k => pages.some(r => r[k]);
  const cnt = f => pages.filter(f).length;
  const trustIssues = ((S.result && S.result.issues) || []).filter(i => i.cat === 'Trust & Legal');
  const names = (c.trustChecks || []).map(k => (TRUST_CHECKS.find(x => x[0] === k) || [k, k])[1]);
  const kpi = (v, l, cls) => `<div class="kpi"><div class="kv ${cls || ''}">${v}</div><div class="kl">${l}</div></div>`;
  el.innerHTML = `<div class="dash">
    <div class="card rv-ctl"><div class="ai-res-h"><h4>✦ Trust & Compliance audit</h4><div class="spacer"></div><button class="btn small" data-act="ai-settings">Audit settings…</button></div>
      <p class="muted">${esc(AIUI.ready() ? AIUI.name() : 'The AI')} checks each page for: <b>${names.map(esc).join(', ') || 'all checks'}</b>. ${c.trustWeb ? 'Claims and sources are <b>verified with live web search</b> (slower, more accurate).' : 'Web search is off: claims are judged from the AI’s knowledge and the fetched sources.'} Next run: up to <b>${c.trustMax || 10}</b> pages.</p>
      ${running ? TrustUI.progress() : `<div class="btnrow"><button class="btn primary" data-trust="run" ${hasCrawl && AIUI.ready() ? '' : 'disabled'}>Audit ${list.length ? 'more ' : ''}pages</button>${list.length ? '<button class="btn" data-trust="redo">Audit again from scratch</button>' : ''}${!AIUI.ready() ? ' ' + AIUI.connectLink() : ''}${!hasCrawl ? ' <span class="muted">Crawl a website first.</span>' : ''}</div>`}
    </div>
    ${
      hasCrawl
        ? `<div class="kpis">${kpi(sigAvg ?? '–', 'Trust signals score (avg)', tcls(sigAvg))}${kpi(aiAvg ?? '–', 'AI trust score (avg)', tcls(aiAvg))}${kpi(
            list.reduce((a, x) => a + (x.nBadClaims || 0), 0),
            'False / disputed / outdated claims',
            'bad-t',
          )}${kpi(
            list.reduce((a, x) => a + (x.nBadRefs || 0), 0),
            'Problem references',
            'warn-t',
          )}${kpi(
            cnt(r => r.unsourcedClaims),
            'Pages with unsourced research claims',
          )}${kpi(trustIssues.length, 'Trust & legal issue types')}</div>
    <div class="cards2"><div class="card"><h4>Site-wide signals</h4><table class="tbl kv">
      <tr><td>Privacy policy linked</td><td>${yes(any('privacyLink'))}</td></tr><tr><td>Terms of use linked</td><td>${yes(any('termsLink'))}</td></tr>
      <tr><td>Copyright notice</td><td>${yes(any('copyrightNotice'))} ${esc((pages.find(r => r.copyrightNotice) || {}).copyrightNotice || '')}</td></tr>
      <tr><td>Content licence</td><td>${esc((pages.find(r => r.license) || {}).license || '') || yes(false)}</td></tr>
      <tr><td>Editorial / fact-check policy</td><td>${yes(any('editorialPolicyLink'))}</td></tr>
      <tr><td>Trackers found</td><td>${esc([...new Set(pages.flatMap(r => r.trackers || []))].join(', ')) || 'None'}</td></tr>
      <tr><td>Consent manager</td><td>${yes(any('consentManager'))}</td></tr>
      <tr><td>Children’s content pages</td><td>${cnt(r => r.kidsAudience)}</td></tr>
      <tr><td>Pages with affiliate links / disclosed</td><td>${cnt(r => r.affiliateLinks)} / ${cnt(r => r.affiliateLinks && r.disclosure)}</td></tr>
      <tr><td>YMYL pages / with disclaimer</td><td>${cnt(r => r.ymyl)} / ${cnt(r => r.ymyl && r.disclaimer)}</td></tr>
      <tr><td>Pages citing sources / scholarly sources</td><td>${cnt(r => r.referenceCount)} / ${cnt(r => r.scholarlyReferences)}</td></tr>
    </table></div>
    <div class="card"><h4>Trust & legal issues</h4>${trustIssues.length ? `<table class="tbl">${trustIssues.map(i => `<tr class="click" data-iss="${i.id}"><td><span class="pri ${i.priority}">${i.priority}</span></td><td><b>${esc(i.name)}</b><div class="small muted">${esc(i.fix)}</div></td><td class="r">${i.siteWide && !i.urls.length ? 'site' : i.count}</td></tr>`).join('')}</table>` : '<div class="muted">No trust or legal issues found by the crawl checks.</div>'}</div></div>`
        : ''
    }
    ${
      list.length
        ? `<div class="card"><h4>AI-audited pages <span class="muted small">(lowest trust first — click a row for claims, sources and fixes)</span></h4><table class="tbl rv-t"><thead><tr><th>Page</th><th>Trust</th><th>Accuracy</th><th>Sourcing</th><th>Legal</th><th>Originality</th><th>Bad claims</th><th>Unverified</th><th>Bad refs</th><th>Risks</th><th>Verdict</th></tr></thead><tbody>
      ${list.map(x => `<tr class="click" data-rid="${x.id}"><td class="u">${lnkDrill(x.url)}</td><td><b class="${tcls(x.score)}">${x.score ?? '–'}</b></td>${['accuracy', 'sourcing', 'legal', 'originality'].map(k => `<td class="${x.scores[k] == null ? 'muted' : tcls(x.scores[k])}">${x.scores[k] ?? '–'}</td>`).join('')}<td class="${x.nBadClaims ? 'bad-t' : ''}">${x.nBadClaims}</td><td>${x.nUnverified}</td><td class="${x.nBadRefs ? 'warn-t' : ''}">${x.nBadRefs}</td><td>${x.nRisks}</td><td class="vd">${esc(x.verdict)}</td></tr>`).join('')}
    </tbody></table></div>`
        : hasCrawl && !running
          ? '<div class="card muted">No pages audited by AI yet. The crawl checks above need no AI.</div>'
          : ''
    }
    ${failed.length ? `<div class="card"><h4>Failed (${failed.length})</h4>${failed.map(x => `<div class="small">${lnk(x.url, x.url)} — <span class="bad-t">${esc(x.error)}</span></div>`).join('')}</div>` : ''}
    ${
      pages.length
        ? `<div class="card"><h4>Trust signals by page <span class="muted small">(no AI · lowest first)</span></h4><table class="tbl rv-t"><thead><tr><th>Page</th><th>Score</th><th>Sources</th><th>Research phrases</th><th>Missing</th></tr></thead><tbody>
      ${pages
        .slice()
        .sort((a, b) => a.trust.score - b.trust.score)
        .slice(0, 60)
        .map(
          r =>
            `<tr class="click" data-rid="${r.id}"><td class="u">${lnkDrill(r.url)}</td><td><b class="${tcls(r.trust.score)}">${r.trust.score}</b></td><td>${r.referenceCount || 0}</td><td class="${r.unsourcedClaims ? 'bad-t' : ''}">${r.studyMentions || 0}</td><td class="small muted">${r.trust.failed.map(esc).join(' · ')}</td></tr>`,
        )
        .join('')}
    </tbody></table></div>`
        : ''
    }
  </div>`;
  TrustUI.bind(el);
};
