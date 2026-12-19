'use strict';
/** Accounts and projects. Needs a PostgreSQL: set CRAWLSCOPE_TEST_DB_URL (see README › Development). */
const test = require('node:test');
const assert = require('node:assert');
const A = require('../src/core/accounts');
const { migrate, ident } = require('../src/main/history-schema');

const URL_ = process.env.CRAWLSCOPE_TEST_DB_URL;
const skip = URL_ ? false : 'set CRAWLSCOPE_TEST_DB_URL to run the database tests';
let pool, db;
const schema = 'cs_test_acc_' + process.pid;

test.before(async () => {
  if (!URL_) return;
  const { Pool } = require('pg');
  pool = new Pool({ connectionString: URL_, max: 3 });
  await migrate(pool, schema);
  db = { query: (q, p) => pool.query(q, p), S: ident(schema) };
});
test.after(async () => {
  if (!pool) return;
  await pool.query(`DROP SCHEMA IF EXISTS ${ident(schema)} CASCADE`);
  await pool.end();
});

const pw = 'correct horse battery';

test('passwords are hashed with a salt, never stored as typed', { skip }, async () => {
  const a = await A.hashPassword(pw);
  const b = await A.hashPassword(pw);
  assert.notEqual(a, b);
  assert.ok(!a.includes(pw));
  assert.ok(await A.verifyPassword(pw, a));
  assert.ok(!(await A.verifyPassword(pw + 'x', a)));
});

test('register, sign in, session, sign out', { skip }, async () => {
  const u = await A.register(db, { email: 'Sara@Example.com', name: 'Sara', password: pw });
  assert.equal(u.email, 'sara@example.com');
  await assert.rejects(A.register(db, { email: 'sara@example.com', name: 'S', password: pw }), /already exists/);
  await assert.rejects(A.register(db, { email: 'x@example.com', name: 'X', password: 'short' }), /at least 10/);
  await assert.rejects(A.register(db, { email: 'not-an-email', name: 'X', password: pw }), /valid email/);
  const stored = (await pool.query(`SELECT pass_hash FROM ${db.S}.users WHERE id = $1`, [u.id])).rows[0].pass_hash;
  assert.ok(stored.startsWith('scrypt$') && !stored.includes(pw));
  await assert.rejects(A.signIn(db, { email: 'sara@example.com', password: 'wrong password!' }), /Email or password is wrong/);
  await assert.rejects(A.signIn(db, { email: 'nobody@example.com', password: pw }), /Email or password is wrong/);
  const { user, token } = await A.signIn(db, { email: 'SARA@example.com', password: pw });
  assert.equal(user.id, u.id);
  const rows = (await pool.query(`SELECT token_hash FROM ${db.S}.sessions`)).rows;
  assert.ok(
    rows.every(r => r.token_hash !== token),
    'only the hash of the token is stored',
  );
  assert.equal((await A.sessionUser(db, token)).id, u.id);
  assert.equal(await A.sessionUser(db, 'made-up'), null);
  await A.signOut(db, token);
  assert.equal(await A.sessionUser(db, token), null);
});

test('five wrong passwords lock the account for a while', { skip }, async () => {
  await A.register(db, { email: 'lock@example.com', name: 'L', password: pw });
  for (let i = 0; i < 5; i++) await assert.rejects(A.signIn(db, { email: 'lock@example.com', password: 'nope nope nope' }));
  await assert.rejects(A.signIn(db, { email: 'lock@example.com', password: pw }), /Too many wrong passwords/);
});

test('projects: members only, owners share and delete, crawls go with the project', { skip }, async () => {
  const owner = await A.register(db, { email: 'own@example.com', name: 'Owner', password: pw });
  const mate = await A.register(db, { email: 'mate@example.com', name: 'Mate', password: pw });
  const stranger = await A.register(db, { email: 'str@example.com', name: 'Stranger', password: pw });
  await pool.query(`INSERT INTO ${db.S}.crawls (site) VALUES ('shop.example.com'), ('other.example.com')`);
  const p = await A.createProject(db, owner.id, { name: 'Shop', website: 'shop.example.com', settings: { maxUrls: 100 } });
  assert.equal((await A.listProjects(db, owner.id))[0].crawls, 1, 'an earlier crawl of the site joins the project');
  assert.equal(p.website, 'https://shop.example.com/');
  assert.equal(p.role, 'owner');
  assert.deepEqual(p.settings, { maxUrls: 100 });
  await assert.rejects(A.getProject(db, stranger.id, p.id), /not a member/);
  await assert.rejects(A.addMember(db, owner.id, p.id, { email: 'nobody@example.com' }), /register/);
  await A.addMember(db, owner.id, p.id, { email: 'MATE@example.com' });
  assert.equal((await A.listProjects(db, mate.id)).length, 1);
  await A.updateProject(db, mate.id, p.id, { settings: { maxUrls: 200, keywords: 'shoes' } });
  assert.deepEqual((await A.getProject(db, owner.id, p.id)).settings, { maxUrls: 200, keywords: 'shoes' });
  await assert.rejects(A.addMember(db, mate.id, p.id, { email: 'str@example.com' }), /Only the project owner/);
  await assert.rejects(A.deleteProject(db, mate.id, p.id), /Only the project owner/);
  await assert.rejects(A.removeMember(db, owner.id, p.id, owner.id), /needs an owner/);
  await A.saveFile(db, mate.id, p.id, { name: 'gsc.csv', kind: 'gsc', data: { rows: [1, 2] } });
  await A.saveFile(db, mate.id, p.id, { name: 'gsc.csv', kind: 'gsc', data: { rows: [3] } });
  const files = await A.listFiles(db, owner.id, p.id);
  assert.equal(files.length, 1);
  assert.deepEqual(files[0].data, { rows: [3] });
  await pool.query(`INSERT INTO ${db.S}.crawls (site, project_id) VALUES ('shop.example.com', $1)`, [p.id]);
  assert.equal((await A.listProjects(db, owner.id))[0].crawls, 2);
  await A.removeMember(db, mate.id, p.id, mate.id); // leaving
  assert.equal((await A.listProjects(db, mate.id)).length, 0);
  await A.deleteProject(db, owner.id, p.id);
  assert.equal((await pool.query(`SELECT count(*)::int n FROM ${db.S}.crawls WHERE project_id = $1`, [p.id])).rows[0].n, 0);
  assert.equal((await pool.query(`SELECT count(*)::int n FROM ${db.S}.project_files`)).rows[0].n, 0);
});

test('changing the password signs out other sessions', { skip }, async () => {
  await A.register(db, { email: 'ch@example.com', name: 'C', password: pw });
  const a = await A.signIn(db, { email: 'ch@example.com', password: pw });
  const b = await A.signIn(db, { email: 'ch@example.com', password: pw });
  await assert.rejects(
    A.changePassword(db, a.user.id, { current: 'wrong', next: 'a new long password', keepToken: a.token }),
    /current password/,
  );
  await A.changePassword(db, a.user.id, { current: pw, next: 'a new long password', keepToken: a.token });
  assert.ok(await A.sessionUser(db, a.token));
  assert.equal(await A.sessionUser(db, b.token), null);
  await A.signIn(db, { email: 'ch@example.com', password: 'a new long password' });
});
