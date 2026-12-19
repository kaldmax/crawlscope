'use strict';
/**
 * The update manifest (latest.json on the update server) and its signature.
 *
 * {
 *   "version": "1.2.0",            the newest version
 *   "minVersion": "1.1.0",         older apps must update before they can be used
 *   "date": "2026-12-19", "notes": "What changed",
 *   "files": { "darwin-arm64": { "url": "CrawlScope-1.2.0-arm64.dmg", "sha256": "…", "size": 123 }, … },
 *   "signature": "…"               Ed25519 over the manifest without this field (canonical JSON)
 * }
 * File URLs are relative to the manifest's own URL. The private key stays with whoever releases;
 * the app only has the public key, so a changed manifest or installer is refused even over http.
 */
const crypto = require('crypto');

/** 1.10.0 > 1.9.3; pre-release tags count as older than the release. */
function compareVersions(a, b) {
  const parse = v =>
    String(v || '0')
      .replace(/^v/i, '')
      .split('-');
  const [ma, pa] = parse(a);
  const [mb, pb] = parse(b);
  const na = ma.split('.').map(n => parseInt(n, 10) || 0);
  const nb = mb.split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(na.length, nb.length, 3); i++) {
    const d = (na[i] || 0) - (nb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  if (pa && !pb) return -1;
  if (!pa && pb) return 1;
  return pa === pb ? 0 : pa < pb ? -1 : 1;
}

/** JSON with sorted keys and no signature: what gets signed. */
function canonical(manifest) {
  const sort = v =>
    Array.isArray(v)
      ? v.map(sort)
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map(k => [k, sort(v[k])]),
          )
        : v;
  const copy = { ...manifest };
  delete copy.signature;
  return JSON.stringify(sort(copy));
}

function sign(manifest, privateKeyPem) {
  return { ...manifest, signature: crypto.sign(null, Buffer.from(canonical(manifest)), privateKeyPem).toString('base64') };
}

function verify(manifest, publicKeyPem) {
  if (!manifest || !manifest.signature) return false;
  try {
    return crypto.verify(null, Buffer.from(canonical(manifest)), publicKeyPem, Buffer.from(manifest.signature, 'base64'));
  } catch {
    return false;
  }
}

function keyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return {
    publicKey: publicKey.export({ type: 'spki', format: 'pem' }),
    privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  };
}

/** The installer for this computer: exact platform-arch, else the platform alone. */
function pickFile(manifest, platform, arch) {
  const f = (manifest && manifest.files) || {};
  return f[`${platform}-${arch}`] || f[platform] || (platform === 'darwin' && arch === 'arm64' ? f['darwin-x64'] : null) || null;
}

/** Which platform an installer built by electron-builder is for, from its file name. */
function platformOf(name) {
  const arch = /arm64|aarch64/i.test(name) ? 'arm64' : 'x64';
  if (/\.dmg$/i.test(name)) return 'darwin-' + arch;
  if (/setup.*\.exe$/i.test(name)) return 'win32-' + arch;
  if (/\.appimage$/i.test(name)) return 'linux-' + arch;
  return null;
}

/**
 * What the app should do with a manifest: 'required' (blocked until updated), 'available', or 'current'.
 * A manifest that is malformed, or unsigned when a key is set, is ignored ('invalid').
 */
function decide(manifest, current, { publicKey, platform, arch } = {}) {
  if (!manifest || typeof manifest.version !== 'string') return { state: 'invalid', reason: 'The update information could not be read.' };
  if (publicKey && !verify(manifest, publicKey))
    return { state: 'invalid', reason: 'The update information is not signed by the CrawlScope release key.' };
  const file = pickFile(manifest, platform || process.platform, arch || process.arch);
  const newer = compareVersions(manifest.version, current) > 0;
  const required = !!manifest.minVersion && compareVersions(current, manifest.minVersion) < 0;
  return {
    state: required ? 'required' : newer ? 'available' : 'current',
    version: manifest.version,
    minVersion: manifest.minVersion || null,
    current,
    notes: String(manifest.notes || '').slice(0, 4000),
    date: manifest.date || null,
    file: file && (required || newer) ? { url: file.url, sha256: file.sha256, size: file.size || 0 } : null,
    signed: !!publicKey,
  };
}

module.exports = { compareVersions, canonical, sign, verify, keyPair, pickFile, platformOf, decide };
