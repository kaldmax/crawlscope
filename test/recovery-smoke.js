'use strict';
/**
 * Crash-recovery test in the real app (`npm run smoke:recovery`):
 *   1. crawl the fixture site slowly and kill the app mid-crawl, without any cleanup
 *   2. launch again, restore the checkpoint and resume
 *   3. crawl the site once more without interruption
 * The recovered crawl must end with the same pages as the uninterrupted one.
 */
const { spawn } = require('child_process');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const fixture = require('./fixture-server');

const root = path.join(__dirname, '..');
const profile = path.join(os.tmpdir(), 'crawlscope-smoke-profile'); // the settings folder --smoke runs use
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'crawlscope-recovery-'));
const read = name => JSON.parse(fs.readFileSync(path.join(out, name), 'utf8'));
const checkpoint = () => ['recovery.cscrawl', 'recovery.json'].map(f => path.join(profile, f));

function launch(name, flags) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE; // set by Electron-based editors; makes the electron binary run as plain Node
  const args = ['.', `--smoke=http://localhost:${fixture.port()}/`, `--shot=${path.join(out, name)}`, '--tabs=internal', ...flags];
  // not spawnSync: the fixture site is served by this process and must keep answering
  return new Promise(resolve => {
    const app = spawn(require('electron'), args, { cwd: root, env, stdio: 'ignore' });
    const timer = setTimeout(() => app.kill(), 90000);
    app.on('exit', code => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

(async () => {
  const server = await fixture.start(0);
  try {
    for (const f of checkpoint()) fs.rmSync(f, { force: true });

    await launch('crash', ['--rate=3', '--checkpointMs=400', '--crashAfter=3500']);
    assert.ok(
      checkpoint().every(f => fs.existsSync(f)),
      'a checkpoint was written before the crash',
    );
    const left = JSON.parse(fs.readFileSync(checkpoint()[1], 'utf8'));
    assert.equal(left.state, 'running');
    assert.ok(left.crawled > 0 && left.queued > 0, 'the checkpoint is of a crawl in progress');

    await launch('recovered', ['--recover']);
    const recover = read('recovered-recover.json');
    assert.equal(recover.restore.ok, true, recover.restore.error);
    assert.equal(recover.uiState, 'paused', 'the restored crawl waits for the user to resume it');
    assert.equal(recover.rowsAfterRestore, left.crawled, 'the pages crawled before the crash are back');
    const recovered = read('recovered-diag.json');
    assert.equal(recovered.state, 'finished');
    assert.deepEqual(read('recovered-errors.json'), []);
    assert.ok(
      checkpoint().every(f => !fs.existsSync(f)),
      'the checkpoint is removed after a clean quit',
    );

    await launch('reference', []);
    const reference = read('reference-diag.json');
    assert.equal(recovered.crawled, reference.crawled, 'the recovered crawl covers the same URLs as an uninterrupted one');
    assert.deepEqual(recovered.issues.slice().sort(), reference.issues.slice().sort(), 'and finds the same issues');

    console.log(
      `Crash recovery OK: crashed at ${left.crawled} URLs with ${left.queued} queued, resumed to ${recovered.crawled} (uninterrupted crawl: ${reference.crawled}).`,
    );
  } finally {
    server.close();
    fs.rmSync(out, { recursive: true, force: true });
  }
})().catch(e => {
  console.error(e.message || e);
  process.exit(1);
});
