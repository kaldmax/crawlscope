#!/usr/bin/env node
'use strict';
/**
 * Release tools for the update server.
 *
 *   npm run release -- keygen
 *       Makes update-private.pem (keep it secret, never commit it) and update-public.pem
 *       (built into the app by `npm run configure`). Do this once.
 *
 *   npm run release -- manifest [--min 1.2.0] [--notes "What changed"] [--dir dist]
 *       After `npm run dist`: writes dist/latest.json for this version, listing each installer
 *       with its SHA-256 and size, signed with update-private.pem. Upload latest.json and the
 *       installers to the same folder on the update server (http://seo.nathre.com/ by default).
 *       --min forces every older version to update before it can be used.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const M = require('../src/core/update-manifest');

const ROOT = path.join(__dirname, '..');
const argv = process.argv.slice(2);
const opt = (name, def) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 ? argv[i + 1] : def;
};
const privFile = path.resolve(process.env.CRAWLSCOPE_UPDATE_PRIVATE_KEY || path.join(ROOT, 'update-private.pem'));
const pubFile = path.join(ROOT, 'update-public.pem');

if (argv[0] === 'keygen') {
  if (fs.existsSync(privFile)) {
    console.error(
      `${privFile} already exists. Apps built with its public key only accept updates signed by it; delete it yourself if you really want a new one.`,
    );
    process.exit(1);
  }
  const k = M.keyPair();
  fs.writeFileSync(privFile, k.privateKey, { mode: 0o600 });
  fs.writeFileSync(pubFile, k.publicKey);
  console.log(`Wrote ${privFile} (secret: back it up, never commit or upload it) and ${pubFile}.`);
} else if (argv[0] === 'manifest') {
  const version = require('../package.json').version;
  const dir = path.resolve(ROOT, opt('dir', 'dist'));
  const files = {};
  for (const name of fs.readdirSync(dir)) {
    const key = M.platformOf(name);
    if (!key || !name.includes(version)) continue;
    const buf = fs.readFileSync(path.join(dir, name));
    files[key] = { url: encodeURIComponent(name), sha256: crypto.createHash('sha256').update(buf).digest('hex'), size: buf.length };
  }
  if (!Object.keys(files).length) {
    console.error(`No installers for ${version} in ${dir}. Run npm run dist first.`);
    process.exit(1);
  }
  let manifest = { version, minVersion: opt('min', ''), date: new Date().toISOString().slice(0, 10), notes: opt('notes', ''), files };
  if (!manifest.minVersion) delete manifest.minVersion;
  if (fs.existsSync(privFile)) manifest = M.sign(manifest, fs.readFileSync(privFile, 'utf8'));
  else console.warn('No update-private.pem: latest.json is not signed. Apps built with a public key will refuse it.');
  fs.writeFileSync(path.join(dir, 'latest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(
    `Wrote ${path.join(dir, 'latest.json')}: ${version}${manifest.minVersion ? `, required from ${manifest.minVersion}` : ''}, ${Object.keys(files).join(', ')}`,
  );
  console.log('Upload latest.json and these installers to the same folder on the update server.');
} else {
  console.log('Usage: npm run release -- keygen | manifest [--min x.y.z] [--notes "…"] [--dir dist]');
}
