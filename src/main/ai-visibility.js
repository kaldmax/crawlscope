'use strict';
/**
 * AI visibility checks: every question asked of every chosen AI (with web search), analysed for
 * brand mentions and citations, and saved to the open project's history in PostgreSQL.
 */
const { ipcMain } = require('electron');
const V = require('../core/ai-visibility');
const aiProviders = require('./ai-providers');
const history = require('./history');
const { send } = require('./state');

let job = null; // { total, done, failed, current: Set, stop, finished, runId, error }
let lastRun = null; // the last run, kept here when there is no database

const accounts = () => require('./accounts');
async function db() {
  const { pool, S } = await history.getPool();
  return { query: (q, p) => pool.query(q, p), S };
}

function jobState() {
  if (!job) return { running: false };
  return {
    running: !job.finished,
    total: job.total,
    done: job.done,
    failed: job.failed,
    current: [...job.current],
    finished: job.finished,
    stopped: job.stop,
    runId: job.runId || null,
    error: job.error || null,
  };
}
const progress = () => send('vis:progress', jobState());

function start(raw) {
  if (job && !job.finished) return { ok: false, error: 'A visibility check is already running.' };
  let setup;
  try {
    setup = V.cleanSetup(raw || {});
  } catch (e) {
    return { ok: false, error: e.message };
  }
  const tasks = setup.questions.flatMap(question => setup.providers.map(provider => ({ question, provider })));
  const projectId = accounts().projectId();
  const userId = (accounts().current().user || {}).id;
  job = { total: tasks.length, done: 0, failed: 0, current: new Set(), stop: false, finished: false };
  const mine = job;
  const answers = [];
  const worker = async () => {
    while (tasks.length && !mine.stop) {
      const t = tasks.shift();
      const label = `${t.provider}: ${t.question}`;
      mine.current.add(label);
      progress();
      try {
        const out = await aiProviders.complete(t.provider, {
          system: V.SYSTEM,
          prompt: t.question,
          web: true,
          timeoutMs: 240000,
          group: 'vis',
        });
        answers.push({ ...t, model: out.model, answer: out.text, ...V.analyzeAnswer(out.text, out.sources || [], setup) });
      } catch (e) {
        if (mine.stop) break;
        mine.failed++;
        answers.push({ ...t, error: e.message });
      }
      mine.done++;
      mine.current.delete(label);
      progress();
    }
  };
  Promise.all([worker(), worker(), worker()]).then(async () => {
    const summary = V.summarize(answers, setup);
    summary.recommendations = V.recommendations(summary, setup);
    if (answers.length) {
      try {
        mine.runId = (await V.saveRun(await db(), { projectId, userId, setup, answers, summary })).id;
      } catch (e) {
        mine.error = 'Not saved to the database: ' + e.message;
      }
      lastRun = {
        id: mine.runId || 'local',
        run_at: new Date(),
        brand: setup.brands.join(', '),
        domain: setup.domain,
        providers: setup.providers,
        competitors: setup.competitors,
        summary,
        answers,
      };
    }
    mine.finished = true;
    mine.current.clear();
    progress();
  });
  return { ok: true, total: job.total };
}

function register() {
  ipcMain.handle('vis:start', (e, s) => start(s));
  ipcMain.handle('vis:stop', () => {
    if (job && !job.finished) {
      job.stop = true;
      aiProviders.cancel('vis');
    }
    return true;
  });
  ipcMain.handle('vis:state', () => jobState());
  ipcMain.handle('vis:runs', async () => {
    try {
      return { ok: true, runs: await V.listRuns(await db(), accounts().projectId()) };
    } catch (e) {
      return { ok: true, runs: lastRun ? [lastRun] : [], note: e.message };
    }
  });
  ipcMain.handle('vis:run', async (e, id) => {
    if (lastRun && (id === 'local' || id === lastRun.id)) return { ok: true, run: lastRun };
    try {
      return { ok: true, run: await V.getRun(await db(), accounts().projectId(), id) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('vis:delete', async (e, id) => {
    try {
      await V.deleteRun(await db(), accounts().projectId(), id);
      if (lastRun && lastRun.id === id) lastRun = null;
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
}

module.exports = { register };
