'use strict';
/** Page screenshots (desktop and mobile) using an off-screen Chromium window. */
const { BrowserWindow, session } = require('electron');

const DEVICES = {
  desktop: { width: 1366, height: 900, maxHeight: 2600, outWidth: 900, ua: null },
  mobile: {
    width: 390,
    height: 844,
    maxHeight: 2400,
    outWidth: 390,
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  },
};

let win = null;
let chain = Promise.resolve();
// custom headers and basic auth of the crawl being captured (for its own site only)
let headersFor = null;

async function getWin() {
  if (win && !win.isDestroyed()) return win;
  const ses = session.fromPartition('crawlscope-shots');
  ses.setPermissionRequestHandler((wc, perm, cb) => cb(false));
  ses.webRequest.onBeforeSendHeaders((details, cb) => {
    let extra = null;
    try {
      extra = headersFor ? headersFor(details.url) : null;
    } catch {}
    cb({ requestHeaders: extra ? { ...details.requestHeaders, ...extra } : details.requestHeaders });
  });
  win = new BrowserWindow({
    show: false,
    width: 1366,
    height: 900,
    paintWhenInitiallyHidden: true,
    webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  win.webContents.setAudioMuted(true);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-prompt-auth', e => e.preventDefault());
  await win.loadURL('about:blank');
  return win;
}

const wait = ms => new Promise(r => setTimeout(r, ms));

async function shoot(url, device, { userAgent, waitMs = 1800, timeoutMs = 25000 } = {}) {
  const d = DEVICES[device] || DEVICES.desktop;
  const w = await getWin();
  const wc = w.webContents;
  const dbg = wc.debugger;
  if (!dbg.isAttached()) dbg.attach('1.3');
  const cmd = (m, p) => dbg.sendCommand(m, p || {});
  // Emulate the device through the DevTools protocol (works in a hidden window, no repaint needed)
  await cmd('Emulation.setDeviceMetricsOverride', { width: d.width, height: d.height, deviceScaleFactor: 1, mobile: device === 'mobile' });
  await cmd('Emulation.setTouchEmulationEnabled', { enabled: device === 'mobile', maxTouchPoints: 5 });
  await cmd('Network.setUserAgentOverride', { userAgent: d.ua || userAgent || wc.session.getUserAgent() });
  await Promise.race([
    wc.loadURL(url).catch(e => {
      if (!/ERR_ABORTED/.test(e.message)) throw e;
    }),
    wait(timeoutMs).then(() => {
      throw new Error('Screenshot timeout');
    }),
  ]);
  await wait(waitMs);
  // trigger lazy-loaded images, then return to the top
  await wc
    .executeJavaScript(
      `(async () => {
    const h = Math.max(document.body ? document.body.scrollHeight : 0, document.documentElement.scrollHeight);
    for (let y = 0; y < Math.min(h, ${d.maxHeight}); y += 700) { window.scrollTo(0, y); await new Promise(r => setTimeout(r, 120)); }
    window.scrollTo(0, 0);
  })()`,
    )
    .catch(() => {});
  await wait(500);
  const m = await cmd('Page.getLayoutMetrics');
  const full = Math.ceil((m.cssContentSize || m.contentSize).height);
  const h = Math.max(d.height, Math.min(full, d.maxHeight));
  const scale = Math.min(1, d.outWidth / d.width);
  const shot = await cmd('Page.captureScreenshot', {
    format: 'jpeg',
    quality: 72,
    captureBeyondViewport: true,
    fromSurface: true,
    clip: { x: 0, y: 0, width: d.width, height: h, scale },
  });
  const bytes = Buffer.from(shot.data, 'base64').length;
  return {
    device,
    width: Math.round(d.width * scale),
    height: Math.round(h * scale),
    fullHeight: full,
    data: shot.data,
    mime: 'image/jpeg',
    bytes,
  };
}

/** Take screenshots one at a time (a single off-screen window is reused). */
function capture(url, devices = ['desktop'], opts = {}) {
  const job = chain.then(async () => {
    headersFor = opts.headersFor || null;
    const shots = {};
    for (const dv of devices) {
      try {
        shots[dv] = await shoot(url, dv, opts);
      } catch (e) {
        shots[dv] = { device: dv, error: e.message };
      }
    }
    try {
      win.webContents.loadURL('about:blank');
    } catch {}
    headersFor = null;
    return shots;
  });
  chain = job.catch(() => {});
  return job;
}

function close() {
  if (win && !win.isDestroyed()) win.destroy();
  win = null;
}

module.exports = { capture, close, DEVICES };
