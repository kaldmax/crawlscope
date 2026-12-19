#!/usr/bin/env node
'use strict';
/**
 * Writes server.json, the server settings built into the app (users cannot change them).
 * Run before `npm run dist`:
 *
 *   CRAWLSCOPE_LIVE_DB_URL=postgres://user:pass@host:5432/db \
 *   CRAWLSCOPE_LIVE_DB_SSL=require \
 *   CRAWLSCOPE_UPDATE_URL=https://seo.nathre.com/ \
 *   npm run configure
 *
 * server.json is in .gitignore: it holds the database password.
 */
const fs = require('fs');
const path = require('path');

const env = process.env;
const dbUrl = env.CRAWLSCOPE_LIVE_DB_URL;
if (!dbUrl) {
  console.error('Set CRAWLSCOPE_LIVE_DB_URL to the live PostgreSQL connection string.');
  process.exit(1);
}
try {
  const u = new URL(dbUrl);
  if (!/^postgres(ql)?:$/.test(u.protocol)) throw new Error('not a postgres:// URL');
} catch (e) {
  console.error('CRAWLSCOPE_LIVE_DB_URL is not valid: ' + e.message);
  process.exit(1);
}
const cfg = {
  dbUrl,
  dbSchema: env.CRAWLSCOPE_LIVE_DB_SCHEMA || 'crawlscope',
  dbSsl: env.CRAWLSCOPE_LIVE_DB_SSL || 'require',
  updateUrl: env.CRAWLSCOPE_UPDATE_URL || 'http://seo.nathre.com/',
  updateKey: '',
};
// the release public key (npm run release -- keygen): updates not signed with its private key are refused
const keyFile = path.resolve(env.CRAWLSCOPE_UPDATE_PUBLIC_KEY || path.join(__dirname, '..', 'update-public.pem'));
if (fs.existsSync(keyFile)) cfg.updateKey = fs.readFileSync(keyFile, 'utf8');
else console.warn('No update-public.pem: updates will only be checked by their checksum. Run `npm run release -- keygen` first.');
if (cfg.updateUrl.startsWith('http:'))
  console.warn('Updates come over plain http. Serve them over https: anyone on the network path could block or replace them.');
const out = path.join(__dirname, '..', 'server.json');
fs.writeFileSync(out, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 });
console.log(
  `Wrote ${out} (database ${new URL(dbUrl).host}, schema ${cfg.dbSchema}, SSL ${cfg.dbSsl}, updates from ${cfg.updateUrl}${cfg.updateKey ? ', signed' : ''})`,
);
