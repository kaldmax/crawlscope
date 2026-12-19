'use strict';
const test = require('node:test');
const assert = require('node:assert');
const M = require('../src/core/update-manifest');

test('versions compare numerically, pre-releases first', () => {
  assert.equal(M.compareVersions('1.10.0', '1.9.3'), 1);
  assert.equal(M.compareVersions('1.2', '1.2.0'), 0);
  assert.equal(M.compareVersions('v2.0.0', '2.0.1'), -1);
  assert.equal(M.compareVersions('2.0.0-beta.1', '2.0.0'), -1);
});

test('signed manifests decide required, available or current; changes are refused', () => {
  const k = M.keyPair();
  const files = {
    'darwin-arm64': { url: 'CrawlScope-1.2.0-arm64.dmg', sha256: 'a'.repeat(64), size: 10 },
    'win32-x64': { url: 'CrawlScope Setup 1.2.0.exe', sha256: 'b'.repeat(64) },
  };
  const m = M.sign({ version: '1.2.0', minVersion: '1.1.0', notes: 'New', files }, k.privateKey);
  const env = { publicKey: k.publicKey, platform: 'darwin', arch: 'arm64' };
  const req = M.decide(m, '1.0.0', env);
  assert.equal(req.state, 'required');
  assert.equal(req.file.url, 'CrawlScope-1.2.0-arm64.dmg');
  assert.equal(M.decide(m, '1.1.5', env).state, 'available');
  assert.equal(M.decide(m, '1.2.0', env).state, 'current');
  assert.equal(M.decide(m, '1.2.0', env).file, null);
  // anything changed after signing, or another key, is refused
  assert.equal(M.decide({ ...m, minVersion: '9.0.0' }, '1.0.0', env).state, 'invalid');
  assert.equal(
    M.decide({ ...m, files: { ...files, 'darwin-arm64': { ...files['darwin-arm64'], url: 'http://evil.test/x.dmg' } } }, '1.0.0', env)
      .state,
    'invalid',
  );
  assert.equal(M.decide(m, '1.0.0', { ...env, publicKey: M.keyPair().publicKey }).state, 'invalid');
  // an Intel build falls back from arm64 on a Mac; no Linux build means no file
  assert.equal(M.pickFile({ files: { 'darwin-x64': { url: 'x' } } }, 'darwin', 'arm64').url, 'x');
  assert.equal(M.decide(m, '1.0.0', { publicKey: k.publicKey, platform: 'linux', arch: 'x64' }).file, null);
});

test('installer names map to platforms', () => {
  assert.equal(M.platformOf('CrawlScope-1.2.0-arm64.dmg'), 'darwin-arm64');
  assert.equal(M.platformOf('CrawlScope-1.2.0.dmg'), 'darwin-x64');
  assert.equal(M.platformOf('CrawlScope Setup 1.2.0.exe'), 'win32-x64');
  assert.equal(M.platformOf('CrawlScope 1.2.0.exe'), null); // the portable build is not an installer
  assert.equal(M.platformOf('CrawlScope-1.2.0.AppImage'), 'linux-x64');
  assert.equal(M.platformOf('CrawlScope-1.2.0-mac.zip'), null);
});
