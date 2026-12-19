'use strict';
/**
 * The server CrawlScope works with, fixed by whoever builds the app; users cannot change it.
 *
 * - Built app: server.json next to package.json, written at build time by
 *   `npm run configure` from CRAWLSCOPE_LIVE_DB_URL (and the other variables below).
 * - Development: CRAWLSCOPE_DB_URL from the environment or the project's .env (the Docker database);
 *   CRAWLSCOPE_DB_SCHEMA can point tests and smoke runs at a throwaway schema.
 *
 * { dbUrl, dbSchema, dbSsl: 'disable' | 'require' | 'verify', updateUrl, updateKey (release public key, PEM) }
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '../..');
const DEFAULT_UPDATE_URL = 'http://seo.nathre.com/';
let cached = null;

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}
function envFile() {
  try {
    const out = {};
    for (const m of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').matchAll(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/gm))
      out[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    return out;
  } catch {
    return {};
  }
}

/** A PEM key, or the path of a file holding one. */
function readKey(v) {
  if (/-----BEGIN/.test(v)) return v;
  try {
    return fs.readFileSync(path.resolve(ROOT, v), 'utf8');
  } catch {
    return '';
  }
}

function isPackaged() {
  try {
    return require('electron').app.isPackaged;
  } catch {
    return false;
  }
}

function serverConfig() {
  if (cached) return cached;
  const built = readJson(path.join(ROOT, 'server.json')) || {};
  let cfg = {
    dbUrl: built.dbUrl || '',
    dbSchema: built.dbSchema || 'crawlscope',
    dbSsl: built.dbSsl || 'require',
    updateUrl: built.updateUrl || DEFAULT_UPDATE_URL,
    updateKey: built.updateKey || '',
  };
  if (!isPackaged()) {
    // development: the Docker database wins over a server.json made for a release
    const env = { ...envFile(), ...process.env };
    if (env.CRAWLSCOPE_DB_URL) cfg = { ...cfg, dbUrl: env.CRAWLSCOPE_DB_URL, dbSsl: env.CRAWLSCOPE_DB_SSL || 'disable', dev: true };
    if (env.CRAWLSCOPE_DB_SCHEMA) cfg.dbSchema = env.CRAWLSCOPE_DB_SCHEMA;
    if (env.CRAWLSCOPE_UPDATE_URL) cfg.updateUrl = env.CRAWLSCOPE_UPDATE_URL;
    if (env.CRAWLSCOPE_UPDATE_PUBLIC_KEY) cfg.updateKey = readKey(env.CRAWLSCOPE_UPDATE_PUBLIC_KEY);
  }
  cached = cfg;
  return cfg;
}

module.exports = { serverConfig, readKey, DEFAULT_UPDATE_URL };
