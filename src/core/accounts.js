'use strict';
/**
 * Accounts and projects, stored in the user's PostgreSQL database (tables from history-schema.js).
 *
 * - Passwords are hashed with scrypt and a random salt per user; the plain password is never stored.
 * - A session is a random token. The app keeps the token; the database keeps only its SHA-256 hash.
 * - After 5 wrong passwords in a row an account is locked for 5 minutes.
 * - Every project call checks that the user is a member of the project; only owners can share,
 *   remove members or delete the project.
 *
 * No Electron dependency: `db` is { query(sql, params), S } where S is the quoted schema name.
 */
const crypto = require('crypto');

const SCRYPT = { N: 32768, r: 8, p: 1, len: 64 };
const SESSION_DAYS = 30;
const MAX_FAILS = 5;
const LOCK_MINUTES = 5;

class AccountError extends Error {}
const fail = msg => {
  throw new AccountError(msg);
};

function scrypt(password, salt, o = SCRYPT) {
  return new Promise((resolve, reject) =>
    crypto.scrypt(password, salt, o.len, { N: o.N, r: o.r, p: o.p, maxmem: 128 * o.N * o.r * 2 }, (e, k) => (e ? reject(e) : resolve(k))),
  );
}
async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}
async function verifyPassword(password, stored) {
  const [alg, N, r, p, salt, key] = String(stored || '').split('$');
  if (alg !== 'scrypt') return false;
  const want = Buffer.from(key, 'base64');
  const got = await scrypt(password, Buffer.from(salt, 'base64'), { N: Number(N), r: Number(r), p: Number(p), len: want.length });
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}
// compared against when the email is unknown, so a wrong email takes as long as a wrong password
let DUMMY = null;

const sha256 = t => crypto.createHash('sha256').update(t).digest('hex');
const normEmail = e =>
  String(e || '')
    .trim()
    .toLowerCase();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function checkPassword(password, email) {
  const p = String(password || '');
  if (p.length < 10) fail('Use at least 10 characters for the password.');
  if (p.length > 200) fail('That password is too long.');
  if (p.toLowerCase() === normEmail(email) || /^(.)\1+$/.test(p) || /^(0123456789|1234567890|password\d*|qwertyuiop)$/i.test(p))
    fail('That password is too easy to guess.');
}

const publicUser = u => ({ id: u.id, email: u.email, name: u.name });

async function register(db, { email, name, password }) {
  const e = normEmail(email);
  if (!EMAIL_RE.test(e) || e.length > 200) fail('Enter a valid email address.');
  const n = String(name || '').trim();
  if (!n) fail('Enter your name.');
  if (n.length > 100) fail('That name is too long.');
  checkPassword(password, e);
  const hash = await hashPassword(String(password));
  try {
    const r = await db.query(`INSERT INTO ${db.S}.users (email, name, pass_hash) VALUES ($1, $2, $3) RETURNING id, email, name`, [
      e,
      n,
      hash,
    ]);
    return publicUser(r.rows[0]);
  } catch (err) {
    if (err.code === '23505') fail('An account with this email already exists. Sign in instead.');
    throw err;
  }
}

async function newSession(db, userId, device) {
  const token = crypto.randomBytes(32).toString('base64url');
  await db.query(
    `INSERT INTO ${db.S}.sessions (token_hash, user_id, expires_at, device) VALUES ($1, $2, now() + interval '${SESSION_DAYS} days', $3)`,
    [sha256(token), userId, String(device || '').slice(0, 100)],
  );
  return token;
}

/** Checks email and password. Returns { user, token }. */
async function signIn(db, { email, password, device }) {
  const e = normEmail(email);
  const r = await db.query(`SELECT * FROM ${db.S}.users WHERE lower(email) = $1`, [e]);
  const u = r.rows[0];
  if (!u) {
    if (!DUMMY) DUMMY = await hashPassword('not-a-real-password');
    await verifyPassword(String(password || ''), DUMMY);
    fail('Email or password is wrong.');
  }
  if (u.locked_until && new Date(u.locked_until) > new Date()) {
    const mins = Math.max(1, Math.ceil((new Date(u.locked_until) - Date.now()) / 60000));
    fail(`Too many wrong passwords. Try again in ${mins} minute${mins === 1 ? '' : 's'}.`);
  }
  if (!(await verifyPassword(String(password || ''), u.pass_hash))) {
    await db.query(
      `UPDATE ${db.S}.users SET
         locked_until = CASE WHEN failed_logins + 1 >= ${MAX_FAILS} THEN now() + interval '${LOCK_MINUTES} minutes' ELSE locked_until END,
         failed_logins = CASE WHEN failed_logins + 1 >= ${MAX_FAILS} THEN 0 ELSE failed_logins + 1 END
       WHERE id = $1`,
      [u.id],
    );
    fail('Email or password is wrong.');
  }
  await db.query(`UPDATE ${db.S}.users SET failed_logins = 0, locked_until = NULL, last_login = now() WHERE id = $1`, [u.id]);
  await db.query(`DELETE FROM ${db.S}.sessions WHERE user_id = $1 AND expires_at < now()`, [u.id]);
  return { user: publicUser(u), token: await newSession(db, u.id, device) };
}

/** The user a session token belongs to, or null when it is unknown or expired. */
async function sessionUser(db, token) {
  if (!token) return null;
  const r = await db.query(
    `UPDATE ${db.S}.sessions s SET last_seen = now() FROM ${db.S}.users u
     WHERE s.token_hash = $1 AND s.expires_at > now() AND u.id = s.user_id RETURNING u.id, u.email, u.name`,
    [sha256(token)],
  );
  return r.rows[0] ? publicUser(r.rows[0]) : null;
}

async function signOut(db, token) {
  if (token) await db.query(`DELETE FROM ${db.S}.sessions WHERE token_hash = $1`, [sha256(token)]);
}

async function changePassword(db, userId, { current, next, keepToken }) {
  const u = (await db.query(`SELECT * FROM ${db.S}.users WHERE id = $1`, [userId])).rows[0];
  if (!u || !(await verifyPassword(String(current || ''), u.pass_hash))) fail('The current password is wrong.');
  checkPassword(next, u.email);
  await db.query(`UPDATE ${db.S}.users SET pass_hash = $2 WHERE id = $1`, [userId, await hashPassword(String(next))]);
  // sign out everywhere else
  await db.query(`DELETE FROM ${db.S}.sessions WHERE user_id = $1 AND token_hash <> $2`, [userId, sha256(keepToken || '')]);
}

/* ------------------------------ projects ------------------------------ */
function cleanWebsite(w) {
  const t = String(w || '').trim();
  if (!t) return '';
  try {
    const u = new URL(/^https?:\/\//i.test(t) ? t : 'https://' + t);
    return u.href;
  } catch {
    fail('Enter the website as an address, such as https://www.example.com/');
  }
}

async function role(db, userId, projectId) {
  const r = await db.query(`SELECT role FROM ${db.S}.project_members WHERE project_id = $1 AND user_id = $2`, [projectId, userId]);
  return r.rows[0] ? r.rows[0].role : null;
}
async function need(db, userId, projectId, owner) {
  const r = await role(db, userId, projectId);
  if (!r) fail('This project does not exist, or you are not a member of it.');
  if (owner && r !== 'owner') fail('Only the project owner can do this.');
  return r;
}

async function listProjects(db, userId) {
  const r = await db.query(
    `SELECT p.id, p.name, p.website, m.role, p.created_at, p.updated_at,
       (SELECT count(*)::int FROM ${db.S}.project_members x WHERE x.project_id = p.id) AS members,
       (SELECT count(*)::int FROM ${db.S}.crawls c WHERE c.project_id = p.id) AS crawls,
       (SELECT max(finished_at) FROM ${db.S}.crawls c WHERE c.project_id = p.id) AS last_crawl,
       (SELECT health FROM ${db.S}.crawls c WHERE c.project_id = p.id ORDER BY finished_at DESC, id DESC LIMIT 1) AS health,
       (SELECT health FROM ${db.S}.crawls c WHERE c.project_id = p.id ORDER BY finished_at DESC, id DESC LIMIT 1 OFFSET 1) AS prev_health,
       (SELECT urls FROM ${db.S}.crawls c WHERE c.project_id = p.id ORDER BY finished_at DESC, id DESC LIMIT 1) AS last_urls,
       (SELECT high_issues FROM ${db.S}.crawls c WHERE c.project_id = p.id ORDER BY finished_at DESC, id DESC LIMIT 1) AS high_issues
     FROM ${db.S}.projects p JOIN ${db.S}.project_members m ON m.project_id = p.id AND m.user_id = $1
     ORDER BY coalesce((SELECT max(finished_at) FROM ${db.S}.crawls c WHERE c.project_id = p.id), p.updated_at) DESC`,
    [userId],
  );
  return r.rows;
}

async function createProject(db, userId, { name, website, settings }) {
  const n = String(name || '').trim();
  if (!n) fail('Give the project a name.');
  if (n.length > 100) fail('That name is too long.');
  const w = cleanWebsite(website);
  const r = await db.query(`INSERT INTO ${db.S}.projects (name, website, created_by, settings) VALUES ($1, $2, $3, $4) RETURNING id`, [
    n,
    w,
    userId,
    JSON.stringify(settings || {}),
  ]);
  const id = r.rows[0].id;
  await db.query(`INSERT INTO ${db.S}.project_members (project_id, user_id, role) VALUES ($1, $2, 'owner')`, [id, userId]);
  // crawls of this website saved before projects existed join the first project made for it
  if (w) {
    const site = new URL(w).hostname.replace(/^www\./, '').toLowerCase();
    await db.query(`UPDATE ${db.S}.crawls SET project_id = $1 WHERE project_id IS NULL AND site = $2`, [id, site]);
  }
  return getProject(db, userId, id);
}

async function getProject(db, userId, projectId) {
  const r = await need(db, userId, projectId);
  const p = (await db.query(`SELECT id, name, website, settings, created_at, updated_at FROM ${db.S}.projects WHERE id = $1`, [projectId]))
    .rows[0];
  return { ...p, role: r };
}

async function updateProject(db, userId, projectId, { name, website, settings }) {
  await need(db, userId, projectId);
  const sets = [];
  const vals = [projectId];
  if (name !== undefined) {
    const n = String(name).trim();
    if (!n) fail('Give the project a name.');
    vals.push(n.slice(0, 100));
    sets.push(`name = $${vals.length}`);
  }
  if (website !== undefined) {
    vals.push(cleanWebsite(website));
    sets.push(`website = $${vals.length}`);
  }
  if (settings !== undefined) {
    vals.push(JSON.stringify(settings || {}));
    sets.push(`settings = $${vals.length}`);
  }
  if (!sets.length) return getProject(db, userId, projectId);
  await db.query(`UPDATE ${db.S}.projects SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`, vals);
  return getProject(db, userId, projectId);
}

/** Deletes the project with its saved crawls and files. Owners only. */
async function deleteProject(db, userId, projectId) {
  await need(db, userId, projectId, true);
  await db.query(`DELETE FROM ${db.S}.projects WHERE id = $1`, [projectId]);
}

async function members(db, userId, projectId) {
  await need(db, userId, projectId);
  const r = await db.query(
    `SELECT u.id, u.email, u.name, m.role, m.added_at FROM ${db.S}.project_members m JOIN ${db.S}.users u ON u.id = m.user_id
     WHERE m.project_id = $1 ORDER BY m.role DESC, u.name`,
    [projectId],
  );
  return r.rows;
}

/** Shares a project with someone who already has an account. */
async function addMember(db, userId, projectId, { email, role: newRole = 'editor' }) {
  await need(db, userId, projectId, true);
  if (!['owner', 'editor'].includes(newRole)) fail('Unknown role.');
  const u = (await db.query(`SELECT id FROM ${db.S}.users WHERE lower(email) = $1`, [normEmail(email)])).rows[0];
  if (!u) fail('No account uses that email. Ask them to register in CrawlScope first, with the same database.');
  await db.query(
    `INSERT INTO ${db.S}.project_members (project_id, user_id, role) VALUES ($1, $2, $3)
     ON CONFLICT (project_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
    [projectId, u.id, newRole],
  );
  return members(db, userId, projectId);
}

async function removeMember(db, userId, projectId, memberId) {
  // anyone may leave; only owners may remove others
  if (Number(memberId) !== Number(userId)) await need(db, userId, projectId, true);
  else await need(db, userId, projectId);
  const owners = (await db.query(`SELECT user_id FROM ${db.S}.project_members WHERE project_id = $1 AND role = 'owner'`, [projectId])).rows;
  if (owners.length === 1 && Number(owners[0].user_id) === Number(memberId))
    fail('A project needs an owner. Make someone else an owner first.');
  await db.query(`DELETE FROM ${db.S}.project_members WHERE project_id = $1 AND user_id = $2`, [projectId, memberId]);
  return Number(memberId) === Number(userId) ? [] : members(db, userId, projectId);
}

/* ------------------------------ project files ------------------------------ */
async function listFiles(db, userId, projectId) {
  await need(db, userId, projectId);
  const r = await db.query(`SELECT id, name, kind, data, added_at FROM ${db.S}.project_files WHERE project_id = $1 ORDER BY added_at`, [
    projectId,
  ]);
  return r.rows;
}
/** Saves an uploaded file's parsed data; a file with the same name replaces the old one. */
async function saveFile(db, userId, projectId, { name, kind, data }) {
  await need(db, userId, projectId);
  await db.query(`DELETE FROM ${db.S}.project_files WHERE project_id = $1 AND name = $2`, [projectId, name]);
  await db.query(`INSERT INTO ${db.S}.project_files (project_id, name, kind, data, added_by) VALUES ($1, $2, $3, $4, $5)`, [
    projectId,
    String(name).slice(0, 300),
    kind || null,
    JSON.stringify(data),
    userId,
  ]);
}
async function removeFile(db, userId, projectId, name) {
  await need(db, userId, projectId);
  await db.query(`DELETE FROM ${db.S}.project_files WHERE project_id = $1 AND name = $2`, [projectId, name]);
}

module.exports = {
  AccountError,
  hashPassword,
  verifyPassword,
  register,
  signIn,
  sessionUser,
  signOut,
  changePassword,
  listProjects,
  createProject,
  getProject,
  updateProject,
  deleteProject,
  members,
  addMember,
  removeMember,
  listFiles,
  saveFile,
  removeFile,
  role,
};
