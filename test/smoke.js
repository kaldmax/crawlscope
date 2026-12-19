'use strict';
/**
 * Launches the real Electron app against the fixture site, crawls it, and saves screenshots of key views.
 * Extra arguments are passed to the app (see src/main/smoke.js), e.g. `npm run smoke -- --render`.
 */
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const fixture = require('./fixture-server');

const AI_FLAGS = /^--(compFile|ai|trust|review)/;

(async () => {
  const server = await fixture.start(4791);
  const outDir = path.join(__dirname, '..', 'screenshots');
  const errorsFile = path.join(outDir, 'app-errors.json');
  fs.mkdirSync(outDir, { recursive: true });
  // results of an earlier run must not be mistaken for this one's
  fs.rmSync(errorsFile, { force: true });

  const electron = require('electron');
  const extra = process.argv.slice(2);
  // Editors built on Electron set this, which makes the electron binary behave like plain Node.
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const args = ['.', `--smoke=http://localhost:${fixture.port()}/`, `--shot=${path.join(outDir, 'app')}`, ...extra];
  const app = spawn(electron, args, { cwd: path.join(__dirname, '..'), stdio: 'inherit', env });

  const timeoutMs = extra.some(a => AI_FLAGS.test(a))
    ? 2400000
    : extra.some(a => /^--(render|lighthouse|grammar)/.test(a))
      ? 600000
      : 90000;
  const timer = setTimeout(() => {
    console.error('Smoke test timed out');
    app.kill();
    process.exit(1);
  }, timeoutMs);
  app.on('exit', code => {
    clearTimeout(timer);
    server.close();
    if (!fs.existsSync(errorsFile)) {
      console.error('Smoke test failed: the app exited (code ' + code + ') before finishing its run.');
      process.exit(1);
    }
    const errs = JSON.parse(fs.readFileSync(errorsFile, 'utf8'));
    console.log('Screenshots in', outDir, '| renderer errors:', errs.length ? errs : 'none');
    process.exit(errs.length ? 1 : code);
  });
})();
