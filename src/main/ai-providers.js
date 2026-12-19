'use strict';
/**
 * AI providers that work WITHOUT an API key, using the user's own signed-in tools:
 *  - claude : Claude Code CLI, signed in with a Claude Pro/Max subscription (`claude auth login`)
 *  - codex  : OpenAI Codex CLI, signed in with a ChatGPT Plus/Pro account (`codex login`)
 *  - ollama : local models via Ollama (free, offline)
 *
 * Crawled page content is untrusted, so the CLIs run with tools disabled (Claude) or a
 * read-only sandbox (Codex) in an empty temporary folder.
 */
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const aiApi = require('./ai-api');
const integrations = require('./integrations');

const HOME = os.homedir();
const IS_WIN = process.platform === 'win32';
const CANDIDATES = {
  claude: [
    path.join(HOME, '.local/bin/claude'),
    path.join(HOME, '.claude/local/claude'),
    '/opt/homebrew/bin/claude',
    '/usr/local/bin/claude',
    path.join(HOME, '.npm-global/bin/claude'),
    path.join(HOME, 'AppData/Roaming/npm/claude.cmd'),
  ],
  codex: [
    '/opt/homebrew/bin/codex',
    '/usr/local/bin/codex',
    path.join(HOME, '.local/bin/codex'),
    path.join(HOME, '.npm-global/bin/codex'),
    path.join(HOME, 'AppData/Roaming/npm/codex.cmd'),
  ],
};

const INFO = {
  claude: {
    name: 'Claude',
    via: 'Claude Code sign-in (Claude Pro / Max)',
    install: IS_WIN ? 'irm https://claude.ai/install.ps1 | iex' : 'curl -fsSL https://claude.ai/install.sh | bash',
    login: 'claude auth login',
  },
  codex: { name: 'ChatGPT', via: 'Codex CLI sign-in (ChatGPT Plus / Pro)', install: 'npm install -g @openai/codex', login: 'codex login' },
  anthropic: { name: 'Claude API', via: 'Anthropic API key (pay as you go)', api: true },
  openai: { name: 'OpenAI API', via: 'OpenAI API key', api: true },
  gemini: { name: 'Google Gemini', via: 'Gemini API key (AI Studio)', api: true },
  mistral: { name: 'Mistral', via: 'Mistral API key', api: true },
  perplexity: { name: 'Perplexity', via: 'Perplexity API key (answers with web search)', api: true },
  ollama: {
    name: 'Ollama (local)',
    via: 'Free local models, no account',
    install: 'https://ollama.com/download',
    login: 'ollama pull llama3.1',
  },
};

let shellPath = null;
function loginShellPath() {
  if (shellPath !== null) return Promise.resolve(shellPath);
  if (IS_WIN) {
    shellPath = process.env.PATH || '';
    return Promise.resolve(shellPath);
  }
  return new Promise(res => {
    execFile(process.env.SHELL || '/bin/zsh', ['-lc', 'printf %s "$PATH"'], { timeout: 6000 }, (err, out) => {
      shellPath = !err && out ? out.trim() : '';
      res(shellPath);
    });
  });
}

async function env() {
  const extra = [
    '/opt/homebrew/bin',
    '/usr/local/bin',
    path.join(HOME, '.local/bin'),
    path.join(HOME, '.npm-global/bin'),
    ...managerBinDirs().filter(d => fs.existsSync(d)),
  ];
  const p = [await loginShellPath(), process.env.PATH || '', ...extra].filter(Boolean).join(path.delimiter);
  const e = { ...process.env, PATH: p, NO_COLOR: '1' };
  delete e.ELECTRON_RUN_AS_NODE;
  return e;
}

// Node version managers install global CLIs outside the default PATH (apps opened from Finder don't load ~/.zshrc)
function managerBinDirs() {
  const dirs = [
    path.join(HOME, '.volta/bin'),
    path.join(HOME, '.bun/bin'),
    path.join(HOME, 'Library/pnpm'),
    path.join(HOME, '.local/share/pnpm'),
    path.join(HOME, '.yarn/bin'),
  ];
  for (const base of [
    path.join(HOME, '.nvm/versions/node'),
    path.join(HOME, '.fnm/node-versions'),
    path.join(HOME, '.local/share/fnm/node-versions'),
  ]) {
    try {
      const vers = fs.readdirSync(base).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      for (const v of vers) dirs.push(path.join(base, v, 'bin'), path.join(base, v, 'installation/bin'));
    } catch {}
  }
  return dirs;
}
const binCache = {};
async function findBin(name) {
  if (binCache[name]) return binCache[name];
  for (const c of [...(CANDIDATES[name] || []), ...managerBinDirs().map(d => path.join(d, name))])
    if (fs.existsSync(c)) return (binCache[name] = c);
  const e = await env();
  const found = await new Promise(res =>
    execFile(IS_WIN ? 'where' : 'which', [name], { env: e, timeout: 5000 }, (err, out) => res(err ? null : out.split(/\r?\n/)[0].trim())),
  );
  if (found) binCache[name] = found;
  return found;
}

function run(bin, args, { input, timeoutMs = 300000, cwd } = {}, track) {
  return env().then(
    e =>
      new Promise((resolve, reject) => {
        const env2 = { ...e, PATH: [path.dirname(bin), e.PATH].join(path.delimiter) };
        const child = spawn(bin, args, { env: env2, cwd: cwd || os.tmpdir(), shell: IS_WIN && /\.cmd$/i.test(bin) });
        if (track) track(child);
        let out = '',
          err = '';
        const t = setTimeout(() => {
          child.kill('SIGTERM');
          reject(new Error('Timed out after ' + Math.round(timeoutMs / 1000) + 's'));
        }, timeoutMs);
        child.stdout.on('data', d => {
          out += d;
        });
        child.stderr.on('data', d => {
          err += d;
        });
        child.on('error', er => {
          clearTimeout(t);
          reject(er);
        });
        child.on('close', code => {
          clearTimeout(t);
          resolve({ code, out, err });
        });
        if (input != null) child.stdin.end(input);
        else child.stdin.end();
      }),
  );
}

async function ollamaTags() {
  try {
    const r = await fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(2500) });
    const j = await r.json();
    return (j.models || []).map(m => m.name);
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
async function detect(id) {
  const base = { id, ...INFO[id], installed: false, signedIn: false, detail: '' };
  try {
    if (aiApi.API_IDS.includes(id)) {
      const ok = integrations.has(id);
      const v = integrations.summary()[id];
      return { ...base, installed: ok, signedIn: ok, model: v.model, detail: ok ? `Key saved (${v.fields.key})` : 'No API key saved.' };
    }
    if (id === 'ollama') {
      const models = await ollamaTags();
      if (models === null) return { ...base, detail: 'Ollama is not running (start the Ollama app).' };
      return {
        ...base,
        installed: true,
        signedIn: models.length > 0,
        models,
        detail: models.length ? `${models.length} model(s): ${models.slice(0, 4).join(', ')}` : 'No models yet — run: ollama pull llama3.1',
      };
    }
    const bin = await findBin(id);
    if (!bin) return { ...base, detail: `${id === 'claude' ? 'Claude Code' : 'Codex CLI'} is not installed.` };
    base.installed = true;
    base.bin = bin;
    if (id === 'claude') {
      const r = await run(bin, ['auth', 'status', '--json'], { timeoutMs: 20000 });
      let j = {};
      try {
        j = JSON.parse(r.out);
      } catch {}
      const sub = j.authMethod === 'claude.ai';
      return {
        ...base,
        signedIn: !!j.loggedIn,
        plan: j.subscriptionType || '',
        detail: j.loggedIn
          ? sub
            ? `Signed in with Claude ${j.subscriptionType ? j.subscriptionType[0].toUpperCase() + j.subscriptionType.slice(1) + ' ' : ''}subscription`
            : `Signed in (${j.authMethod || 'API'})`
          : 'Not signed in.',
      };
    }
    if (id === 'codex') {
      const r = await run(bin, ['login', 'status'], { timeoutMs: 20000 });
      const text = (r.out + r.err).trim();
      const ok = r.code === 0 && /logged in/i.test(text);
      return {
        ...base,
        signedIn: ok,
        detail: ok
          ? text
              .split('\n')[0]
              .replace(/[\w.+-]+@[\w.-]+/g, '')
              .trim()
          : r.code === 127 || /env: node|No such file/.test(text)
            ? 'Codex is installed but Node.js could not be found to run it.'
            : 'Not signed in.',
      };
    }
  } catch (e) {
    return { ...base, detail: e.message };
  }
  return base;
}

async function detectAll() {
  return Promise.all(Object.keys(INFO).map(detect));
}

// Each running request belongs to a job group ('task', 'review', 'trust'), so stopping one job leaves the others alone.
const running = new Map(); // child process (or abortable) -> group
function cancel(group) {
  let n = 0;
  for (const [c, g] of running) {
    if (group && g !== group) continue;
    try {
      c.kill('SIGTERM');
    } catch {}
    running.delete(c);
    n++;
  }
  return n > 0;
}

/**
 * Run a prompt through a provider. Returns { text, provider, model, ms }.
 * `group` names the job the request belongs to, so cancel(group) stops only that job.
 */
async function complete(id, { system, prompt, model, timeoutMs = 300000, images = [], web = false, group = 'task' }) {
  const t0 = Date.now();
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'crawlscope-ai-'));
  let current = null;
  const track = c => {
    current = c;
    running.set(c, group);
  };
  try {
    if (aiApi.API_IDS.includes(id)) return await aiApi.complete(id, { system, prompt, model, images, web, timeoutMs, track });
    if (id === 'claude') {
      const bin = await findBin('claude');
      if (!bin) throw new Error('Claude Code is not installed.');
      // web: only the read-only WebSearch / WebFetch tools, used to verify facts and references
      const args = [
        '-p',
        '--output-format',
        'json',
        '--tools',
        web ? 'WebSearch,WebFetch' : '',
        ...(web ? ['--allowedTools', 'WebSearch WebFetch'] : []),
        '--strict-mcp-config',
        '--disable-slash-commands',
        '--no-session-persistence',
        '--setting-sources',
        '',
        '--system-prompt',
        system || 'You are a helpful assistant.',
      ];
      if (model) args.push('--model', model);
      let input = prompt;
      if (images.length) {
        // stream-json input lets us attach screenshots as image blocks
        args[args.indexOf('json')] = 'stream-json';
        args.push('--input-format', 'stream-json', '--verbose');
        input =
          JSON.stringify({
            type: 'user',
            message: {
              role: 'user',
              content: [
                ...images.map(im => ({ type: 'image', source: { type: 'base64', media_type: im.mime || 'image/jpeg', data: im.data } })),
                { type: 'text', text: prompt },
              ],
            },
          }) + '\n';
      }
      const r = await run(bin, args, { input, timeoutMs, cwd: work }, track);
      let j;
      try {
        j = images.length
          ? JSON.parse(
              r.out
                .split('\n')
                .filter(l => l.includes('"type":"result"'))
                .pop(),
            )
          : JSON.parse(r.out);
      } catch {
        throw new Error((r.err || r.out || 'Claude Code returned no output').trim().slice(0, 400));
      }
      if (j.is_error)
        throw new Error(
          /login|auth|credential/i.test(j.result || '')
            ? 'Claude Code is not signed in. Run: claude auth login'
            : (j.result || 'Claude Code error').slice(0, 400),
        );
      const usedModel = Object.keys(j.modelUsage || {})[0] || model || 'default';
      return { text: j.result || '', provider: 'claude', model: usedModel.replace(/\[.*\]$/, ''), ms: Date.now() - t0 };
    }
    if (id === 'codex') {
      const bin = await findBin('codex');
      if (!bin) throw new Error('Codex CLI is not installed.');
      const outFile = path.join(work, 'answer.md');
      const args = [
        ...(web ? ['--search'] : []),
        'exec',
        '--skip-git-repo-check',
        '--sandbox',
        'read-only',
        '--color',
        'never',
        '--output-last-message',
        outFile,
      ];
      if (model) args.push('--model', model);
      images.forEach((im, i) => {
        const f = path.join(work, `shot-${i}.${/png/.test(im.mime) ? 'png' : 'jpg'}`);
        fs.writeFileSync(f, Buffer.from(im.data, 'base64'));
        args.push('--image', f);
      });
      args.push('-');
      const full = `${system ? system + '\n\n' : ''}${web ? 'Do not run any commands. You may use web search only to verify facts and sources.' : 'Do not run any commands or tools; answer directly from the data provided.'}\n\n${prompt}`;
      const r = await run(bin, args, { input: full, timeoutMs, cwd: work }, track);
      const text = fs.existsSync(outFile) ? fs.readFileSync(outFile, 'utf8') : '';
      if (!text.trim())
        throw new Error(
          /login|auth|sign/i.test(r.err + r.out)
            ? 'Codex is not signed in. Run: codex login'
            : (r.err || r.out || 'Codex returned no output').trim().slice(-400),
        );
      return { text, provider: 'codex', model: model || 'default', ms: Date.now() - t0 };
    }
    if (id === 'ollama') {
      const models = await ollamaTags();
      if (!models) throw new Error('Ollama is not running.');
      const m = model || models[0];
      if (!m) throw new Error('No Ollama models installed. Run: ollama pull llama3.1');
      const ctrl = new AbortController();
      track({ kill: () => ctrl.abort() });
      const to = setTimeout(() => ctrl.abort(), timeoutMs);
      const res = await fetch('http://127.0.0.1:11434/api/chat', {
        method: 'POST',
        signal: ctrl.signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: m,
          stream: false,
          options: { num_ctx: 32768 },
          messages: [
            { role: 'system', content: system || '' },
            { role: 'user', content: prompt, ...(images.length ? { images: images.map(im => im.data) } : {}) },
          ],
        }),
      }).finally(() => clearTimeout(to));
      const j = await res.json();
      if (j.error) throw new Error(j.error);
      return { text: (j.message && j.message.content) || '', provider: 'ollama', model: m, ms: Date.now() - t0 };
    }
    throw new Error('Unknown AI provider: ' + id);
  } finally {
    if (current) running.delete(current);
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/** Open a terminal window running the sign-in command (macOS / Windows / Linux). */
function openSignIn(id) {
  const cmd = INFO[id] && INFO[id].login;
  if (!cmd || id === 'ollama') return false;
  if (process.platform === 'darwin')
    spawn('osascript', ['-e', `tell application "Terminal" to do script "${cmd}"`, '-e', 'tell application "Terminal" to activate'], {
      detached: true,
    });
  else if (IS_WIN) spawn('cmd.exe', ['/c', 'start', 'cmd.exe', '/k', cmd], { detached: true });
  else spawn('x-terminal-emulator', ['-e', `bash -lc "${cmd}; exec bash"`], { detached: true });
  return true;
}

module.exports = { detectAll, detect, complete, cancel, openSignIn, INFO };
