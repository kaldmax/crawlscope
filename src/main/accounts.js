'use strict';
/**
 * The signed-in user and the open project, for the main process.
 *
 * The session token is kept on this computer, encrypted with the OS keychain, so the user stays
 * signed in for 30 days. It is tied to the database it came from. The renderer never sees it.
 *
 * Opening a project switches the app's data: its settings (sent to the window), its uploaded
 * files (Search Console, Analytics and keyword exports), its crawl history, its schedules and
 * its last crawl, which is reopened from Documents/CrawlScope/projects/.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const os = require('os');
const { app, ipcMain, safeStorage } = require('electron');
const A = require('../core/accounts');
const history = require('./history');
const { ctx, emptySearchData, events } = require('./state');

const MAX_FILE_JSON = 50 * 1024 * 1024; // uploads larger than this stay on this computer only
const tokenFile = () => path.join(app.getPath('userData'), 'session.bin');

let user = null;
let token = null;
let project = null; // { id, name, website, role }

async function db() {
  const { pool, S } = await history.getPool();
  return { query: (q, p) => pool.query(q, p), S };
}
const dbKey = () => {
  const s = history.status();
  return s.connected ? `${s.host}/${s.database}/${s.schema}` : '';
};

function saveToken(t) {
  token = t;
  if (!t) return fs.rmSync(tokenFile(), { force: true });
  const data = JSON.stringify({ token: t, db: dbKey() });
  fs.writeFileSync(tokenFile(), safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(data) : Buffer.from(data), { mode: 0o600 });
}
function readToken() {
  try {
    const buf = fs.readFileSync(tokenFile());
    const v = JSON.parse(safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString());
    return v.db === dbKey() ? v.token : null;
  } catch {
    return null;
  }
}

const projectDir = id => path.join(app.getPath('documents'), 'CrawlScope', 'projects', String(id));
const lastCrawlFile = id => path.join(projectDir(id), 'latest.cscrawl');

/** What the window may know: whether the database works, who is signed in, which project is open. */
async function state() {
  // automated test runs go straight to the app unless they test accounts (--accounts)
  if (ctx.args.smoke && !ctx.args.accounts) return { skip: true };
  const s = history.status();
  if (!s.connected) return { db: false, user: null, project: null };
  if (!user) {
    const t = token || readToken();
    if (t) {
      try {
        user = await A.sessionUser(await db(), t);
      } catch (e) {
        return { db: false, dbError: e.message, user: null, project: null };
      }
      if (user) token = t;
      else saveToken(null);
    } else {
      // checks the database is reachable (and creates the tables) before showing the sign-in screen
      try {
        await db();
      } catch (e) {
        return { db: false, dbError: e.message, user: null, project: null };
      }
    }
  }
  return { db: true, dbInfo: { host: s.host, database: s.database, fromEnv: s.fromEnv }, user, project };
}

function requireUser() {
  if (!user) throw new A.AccountError('Sign in first.');
  return user;
}
function requireProject() {
  requireUser();
  if (!project) throw new A.AccountError('Open a project first.');
  return project;
}

/** Saves the open project's current crawl, so it is there the next time the project is opened. */
function saveLastCrawl() {
  const c = ctx.crawler;
  if (!project || !c || !c.records.length || c.state === 'running') return;
  try {
    fs.mkdirSync(projectDir(project.id), { recursive: true });
    fs.writeFileSync(lastCrawlFile(project.id), zlib.gzipSync(JSON.stringify(c.serialize())));
    // lets the MCP server for AI tools name the project (src/mcp/server.js)
    fs.writeFileSync(
      path.join(projectDir(project.id), 'project.json'),
      JSON.stringify({ name: project.name, website: project.website || '' }),
    );
  } catch {}
}

async function openProject(id) {
  requireUser();
  const p = await A.getProject(await db(), user.id, Number(id));
  if (project && project.id !== p.id) saveLastCrawl();
  const session = require('./crawl-session');
  if (!project || project.id !== p.id) {
    session.dropCrawler();
    ctx.sdata = emptySearchData();
    ctx.dataSite = '';
    const files = await A.listFiles(await db(), user.id, p.id);
    ctx.sdata.imports = files.map(f => f.data).filter(Boolean);
  }
  project = { id: p.id, name: p.name, website: p.website, role: p.role };
  history.setProject(p.id);
  let restored = false;
  const f = lastCrawlFile(p.id);
  if (!ctx.crawler && fs.existsSync(f)) {
    try {
      const data = JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString('utf8'));
      // the project's uploaded files are newer than the ones saved in the crawl
      if (data.site) data.site.searchData = { ...(data.site.searchData || emptySearchData()), imports: ctx.sdata.imports };
      session.openCrawlData(data);
      restored = true;
    } catch {}
  }
  return { project: { ...project, settings: p.settings || {} }, restored };
}

function closeProject() {
  saveLastCrawl();
  project = null;
  history.setProject(null);
  require('./crawl-session').dropCrawler();
  ctx.sdata = emptySearchData();
}

/** Keeps an uploaded file with the open project (called by the search-data import). */
async function fileAdded(x) {
  if (!project || !user) return null;
  const json = JSON.stringify(x);
  if (json.length > MAX_FILE_JSON) return `${x.name} is too large to keep with the project; it is used for this session only.`;
  await A.saveFile(await db(), user.id, project.id, { name: x.name, kind: x.kind, data: x });
  return null;
}
async function fileRemoved(name) {
  if (!project || !user) return;
  await A.removeFile(await db(), user.id, project.id, name);
}

// settings never sent to the database: they stay in this computer's settings only
const LOCAL_ONLY = ['basicAuthPass'];
async function saveSettings(settings) {
  const p = requireProject();
  const clean = { ...(settings || {}) };
  for (const k of LOCAL_ONLY) delete clean[k];
  await A.updateProject(await db(), user.id, p.id, { settings: clean });
  return true;
}

function register() {
  const safe = fn => async (e, a) => {
    try {
      return { ok: true, ...(await fn(a || {})) };
    } catch (err) {
      // account errors are meant for the user; anything else is a database or network problem
      return { ok: false, error: err instanceof A.AccountError ? err.message : 'Database error: ' + err.message };
    }
  };
  ipcMain.handle('auth:state', safe(state));
  ipcMain.handle(
    'auth:register',
    safe(async a => {
      const d = await db();
      await A.register(d, a);
      const r = await A.signIn(d, { email: a.email, password: a.password, device: os.hostname() });
      user = r.user;
      saveToken(r.token);
      return { user };
    }),
  );
  ipcMain.handle(
    'auth:signin',
    safe(async a => {
      const r = await A.signIn(await db(), { email: a.email, password: a.password, device: os.hostname() });
      user = r.user;
      saveToken(r.token);
      return { user };
    }),
  );
  ipcMain.handle(
    'auth:signout',
    safe(async () => {
      closeProject();
      await A.signOut(await db(), token).catch(() => {});
      user = null;
      saveToken(null);
      return {};
    }),
  );
  ipcMain.handle(
    'auth:password',
    safe(async a => {
      await A.changePassword(await db(), requireUser().id, { current: a.current, next: a.next, keepToken: token });
      return {};
    }),
  );
  ipcMain.handle(
    'projects:list',
    safe(async () => ({ projects: await A.listProjects(await db(), requireUser().id) })),
  );
  ipcMain.handle(
    'projects:create',
    safe(async a => {
      const p = await A.createProject(await db(), requireUser().id, { name: a.name, website: a.website, settings: a.settings });
      return openProject(p.id);
    }),
  );
  ipcMain.handle(
    'projects:open',
    safe(async a => openProject(a.id)),
  );
  ipcMain.handle(
    'projects:close',
    safe(async () => {
      closeProject();
      return {};
    }),
  );
  ipcMain.handle(
    'projects:update',
    safe(async a => {
      const p = await A.updateProject(await db(), requireUser().id, requireProject().id, { name: a.name, website: a.website });
      project = { ...project, name: p.name, website: p.website };
      return { project };
    }),
  );
  ipcMain.handle(
    'projects:delete',
    safe(async a => {
      const id = Number(a.id);
      await A.deleteProject(await db(), requireUser().id, id);
      if (project && project.id === id) {
        project = null;
        history.setProject(null);
        require('./crawl-session').dropCrawler();
      }
      fs.rmSync(projectDir(id), { recursive: true, force: true });
      return {};
    }),
  );
  ipcMain.handle(
    'projects:settings',
    safe(async a => ({ saved: await saveSettings(a.settings) })),
  );
  ipcMain.handle(
    'projects:members',
    safe(async () => ({ members: await A.members(await db(), requireUser().id, requireProject().id) })),
  );
  ipcMain.handle(
    'projects:addMember',
    safe(async a => ({ members: await A.addMember(await db(), requireUser().id, requireProject().id, { email: a.email, role: a.role }) })),
  );
  ipcMain.handle(
    'projects:removeMember',
    safe(async a => ({ members: await A.removeMember(await db(), requireUser().id, requireProject().id, Number(a.userId)) })),
  );

  // keep each project's last crawl on disk, and save it before the app quits
  events.on('crawl-done', () => saveLastCrawl());
  app.on('before-quit', () => saveLastCrawl());
}

/** Signs in the smoke test's user without the window (test runs only). */
async function _smokeSignIn(email, password) {
  const r = await A.signIn(await db(), { email, password, device: 'smoke' });
  user = r.user;
  token = r.token;
}

module.exports = {
  register,
  state,
  fileAdded,
  fileRemoved,
  current: () => ({ user, project }),
  projectId: () => (project ? project.id : null),
  _smokeSignIn,
};
