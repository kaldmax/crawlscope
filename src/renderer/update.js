/* Updates: a required update blocks the window until it is installed; an optional one shows a
   notice that can be put off until the next version. */
const UPD = { st: null, busy: false, got: 0, total: 0, err: '' };

function updMb(n) {
  return (n / 1048576).toFixed(n > 104857600 ? 0 : 1) + ' MB';
}

function updDraw() {
  const st = UPD.st;
  let el = document.getElementById('updGate');
  const required = st && st.state === 'required';
  const later = st && st.state === 'available' && localStorage.getItem('cs:updLater') === st.version;
  if (!st || !(required || (st.state === 'available' && !later))) {
    if (el) el.remove();
    return;
  }
  if (!el) {
    el = document.createElement('div');
    el.id = 'updGate';
    document.body.appendChild(el);
  }
  el.className = required ? 'upd-block' : 'upd-note';
  const pct = UPD.total ? Math.min(100, Math.round((UPD.got / UPD.total) * 100)) : 0;
  const progress = UPD.busy
    ? `<div class="upd-bar"><i style="width:${pct}%"></i></div><p class="muted small">${UPD.got ? `Downloading ${updMb(UPD.got)}${UPD.total ? ' of ' + updMb(UPD.total) : ''}…` : 'Starting the download…'}</p>`
    : '';
  const action = st.file
    ? `<button class="btn primary" id="updGo" ${UPD.busy ? 'disabled' : ''}>${UPD.busy ? 'Updating…' : 'Download and install'}</button>`
    : `<button class="btn primary" id="updSite">Download from the website</button>`;
  const notes = st.notes ? `<div class="upd-notes" dir="auto">${esc(st.notes)}</div>` : '';
  el.innerHTML = required
    ? `<div class="upd-box"><img src="../assets/icon.png" width="56" height="56" alt=""><h2>Update CrawlScope to continue</h2>
      <p>This version (${esc(st.current)}) is no longer supported. Version <b>${esc(st.version)}</b> is ready; it takes a minute and your projects and crawls are kept.</p>
      ${notes}${progress}${UPD.err ? `<p class="bad-t small">${esc(UPD.err)}</p>` : ''}<div class="btnrow">${action}</div>
      <p class="muted small">${st.file ? 'CrawlScope closes and opens again on the new version.' : 'There is no automatic installer for this computer yet.'}</p></div>`
    : `<div><b>CrawlScope ${esc(st.version)} is available</b><span class="muted small">You have ${esc(st.current)}.</span>${progress}${UPD.err ? `<span class="bad-t small">${esc(UPD.err)}</span>` : ''}</div>
      <div class="btnrow">${action}<button class="btn ghost" id="updLater" ${UPD.busy ? 'disabled' : ''}>Later</button></div>`;
  const go = el.querySelector('#updGo');
  if (go)
    go.onclick = async () => {
      UPD.busy = true;
      UPD.err = '';
      updDraw();
      const r = await cs.updateInstall();
      UPD.busy = false;
      if (!r.ok) UPD.err = r.error;
      else if (r.how === 'dmg')
        UPD.err = 'In the window that opened, drag CrawlScope onto Applications and replace the old one, then open it again.';
      else if (r.how === 'shown') UPD.err = 'The new version was downloaded and is shown in its folder: open it to finish.';
      updDraw();
    };
  const site = el.querySelector('#updSite');
  if (site) site.onclick = () => cs.updateSite();
  const l = el.querySelector('#updLater');
  if (l)
    l.onclick = () => {
      localStorage.setItem('cs:updLater', st.version);
      updDraw();
    };
}

cs.onUpdateStatus(st => {
  UPD.st = st;
  updDraw();
});
cs.onUpdateProgress(p => {
  UPD.got = p.got;
  UPD.total = p.total;
  updDraw();
});
cs.updateStatus().then(st => {
  UPD.st = st;
  updDraw();
});
