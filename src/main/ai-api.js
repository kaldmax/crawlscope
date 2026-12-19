'use strict';
/**
 * AI providers reached with the user's own API key: Claude API (official Anthropic SDK),
 * OpenAI, Google Gemini and Mistral (their REST APIs). Keys come from the encrypted
 * integrations store. Crawled pages are sent only as data; no tools run except the
 * providers' own read-only web search when the trust audit asks for it.
 */
const Anthropic = require('@anthropic-ai/sdk');
const integrations = require('./integrations');

const API_IDS = ['anthropic', 'openai', 'gemini', 'mistral', 'perplexity'];
const PERPLEXITY_MODELS = ['sonar-pro', 'sonar', 'sonar-reasoning-pro', 'sonar-deep-research'];
const modelCache = new Map(); // id -> { at, models: [{ id, name }] }

const keyOf = id => {
  const k = integrations.get(id).key;
  if (!k) throw new Error(`No ${integrations.DEFS[id].name} key saved. Add it under Configuration → Integrations.`);
  return k;
};

async function http(url, { method = 'GET', headers = {}, body, signal, timeoutMs = 60000 } = {}) {
  const res = await fetch(url, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
    signal: signal || AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  const j = (() => {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  })();
  if (!res.ok) {
    const msg = (j && ((j.error && (j.error.message || j.error)) || j.message || j.detail)) || text.slice(0, 300) || res.statusText;
    const e = new Error(`${res.status}: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`.slice(0, 400));
    e.status = res.status;
    throw e;
  }
  return j;
}

const anthropicClient = (timeoutMs = 300000) => new Anthropic({ apiKey: keyOf('anthropic'), maxRetries: 2, timeout: timeoutMs });

/** Text models the account can use, newest first where the provider says so. */
async function listModels(id, { fresh = false } = {}) {
  const c = modelCache.get(id);
  if (c && !fresh && Date.now() - c.at < 3600000) return c.models;
  let models = [];
  if (id === 'anthropic') {
    for await (const m of anthropicClient(30000).models.list({ limit: 100 })) models.push({ id: m.id, name: m.display_name || m.id });
  } else if (id === 'openai') {
    const j = await http('https://api.openai.com/v1/models', { headers: { authorization: 'Bearer ' + keyOf('openai') } });
    models = (j.data || [])
      .filter(
        m => /^(gpt-|o\d|chatgpt-)/.test(m.id) && !/(audio|realtime|tts|transcribe|image|embedding|search|instruct|moderation)/.test(m.id),
      )
      .sort((a, b) => (b.created || 0) - (a.created || 0))
      .map(m => ({ id: m.id, name: m.id }));
  } else if (id === 'gemini') {
    const j = await http('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', {
      headers: { 'x-goog-api-key': keyOf('gemini') },
    });
    models = (j.models || [])
      .filter(
        m =>
          (m.supportedGenerationMethods || []).includes('generateContent') &&
          /gemini/.test(m.name) &&
          !/(embedding|tts|image|live)/.test(m.name),
      )
      .map(m => ({ id: m.name.replace(/^models\//, ''), name: m.displayName || m.name }))
      .reverse();
  } else if (id === 'mistral') {
    const j = await http('https://api.mistral.ai/v1/models', { headers: { authorization: 'Bearer ' + keyOf('mistral') } });
    const seen = new Set();
    models = (j.data || [])
      .filter(m => (!m.capabilities || m.capabilities.completion_chat) && !/(embed|moderation|ocr|transcribe)/.test(m.id))
      .filter(m => !seen.has(m.id) && seen.add(m.id))
      .map(m => ({ id: m.id, name: m.name || m.id }));
  } else if (id === 'perplexity') {
    // Perplexity has no model list; a tiny request checks the key
    await http('https://api.perplexity.ai/chat/completions', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + keyOf('perplexity') },
      body: { model: 'sonar', messages: [{ role: 'user', content: 'Say OK.' }], max_tokens: 5 },
    });
    models = PERPLEXITY_MODELS.map(m => ({ id: m, name: m }));
  } else throw new Error('Unknown API provider: ' + id);
  modelCache.set(id, { at: Date.now(), models });
  return models;
}

/** The model to use when the user has not picked one: the provider's newest flagship. */
async function defaultModel(id) {
  const saved = integrations.get(id).model;
  if (saved) return saved;
  const prefer = {
    anthropic: [/opus/, /sonnet/],
    openai: [/^gpt-\d(\.\d)?$/, /^gpt-/],
    gemini: [/pro(-latest)?$/, /pro/, /flash/],
    mistral: [/^mistral-large-latest$/, /large/, /medium/],
    perplexity: [/^sonar-pro$/],
  }[id];
  const list = await listModels(id).catch(() => []);
  for (const re of prefer) {
    const m = list.find(x => re.test(x.id));
    if (m) return m.id;
  }
  if (list[0]) return list[0].id;
  return {
    anthropic: 'claude-opus-5-5',
    openai: 'gpt-5',
    gemini: 'gemini-2.5-pro',
    mistral: 'mistral-large-latest',
    perplexity: 'sonar-pro',
  }[id];
}

// Adaptive thinking exists on the newer Opus / Sonnet models only.
const adaptive = model => /claude-(opus|sonnet)-(4-6|[5-9])/.test(model);

async function complete(id, { system, prompt, model, images = [], web = false, timeoutMs = 300000, track }) {
  const t0 = Date.now();
  const ctrl = new AbortController();
  if (track) track({ kill: () => ctrl.abort() });
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const m = model || (await defaultModel(id));
  const sources = []; // web pages the answer cites, when it searched the web
  const cite = (url, title) => url && /^https?:/i.test(url) && sources.push({ url, title: title || '' });
  try {
    let text = '';
    if (id === 'anthropic') {
      const client = anthropicClient(timeoutMs);
      const messages = [
        {
          role: 'user',
          content: [
            ...images.map(im => ({ type: 'image', source: { type: 'base64', media_type: im.mime || 'image/jpeg', data: im.data } })),
            { type: 'text', text: prompt },
          ],
        },
      ];
      const params = {
        model: m,
        max_tokens: 16000,
        // the instructions repeat across every page of an audit, so cache them
        system: [{ type: 'text', text: system || 'You are a helpful assistant.', cache_control: { type: 'ephemeral' } }],
        messages,
        ...(adaptive(m) ? { thinking: { type: 'adaptive' } } : {}),
        ...(web ? { tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 8 }] } : {}),
      };
      let msg;
      for (let i = 0; i < 4; i++) {
        msg = await client.messages.stream(params, { signal: ctrl.signal }).finalMessage();
        if (msg.stop_reason !== 'pause_turn') break;
        messages.push({ role: 'assistant', content: msg.content });
      }
      text = msg.content
        .filter(b => b.type === 'text')
        .map(b => b.text)
        .join('');
      for (const b of msg.content) for (const c of (b.type === 'text' && b.citations) || []) cite(c.url, c.title);
      if (msg.stop_reason === 'refusal') throw new Error('Claude declined to answer this request.');
    } else if (id === 'openai') {
      const input = [
        {
          role: 'user',
          content: [
            ...images.map(im => ({ type: 'input_image', image_url: `data:${im.mime || 'image/jpeg'};base64,${im.data}` })),
            { type: 'input_text', text: prompt },
          ],
        },
      ];
      const j = await http('https://api.openai.com/v1/responses', {
        method: 'POST',
        signal: ctrl.signal,
        headers: { authorization: 'Bearer ' + keyOf('openai') },
        body: { model: m, instructions: system || '', input, ...(web ? { tools: [{ type: 'web_search' }] } : {}) },
      });
      text =
        j.output_text ||
        (j.output || [])
          .filter(o => o.type === 'message')
          .flatMap(o => o.content || [])
          .filter(c => c.type === 'output_text')
          .map(c => c.text)
          .join('');
      for (const o of j.output || [])
        for (const c of (o.type === 'message' && o.content) || [])
          for (const a of c.annotations || []) if (a.type === 'url_citation') cite(a.url, a.title);
    } else if (id === 'gemini') {
      const j = await http(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`, {
        method: 'POST',
        signal: ctrl.signal,
        headers: { 'x-goog-api-key': keyOf('gemini') },
        body: {
          ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
          contents: [
            {
              role: 'user',
              parts: [...images.map(im => ({ inline_data: { mime_type: im.mime || 'image/jpeg', data: im.data } })), { text: prompt }],
            },
          ],
          ...(web ? { tools: [{ google_search: {} }] } : {}),
        },
      });
      const cand = (j.candidates || [])[0];
      if (!cand) throw new Error('Gemini returned no answer' + (j.promptFeedback ? ` (${j.promptFeedback.blockReason || 'blocked'})` : ''));
      text = ((cand.content && cand.content.parts) || []).map(p => p.text || '').join('');
      // Google's grounding links are redirects; the title carries the site's domain
      for (const g of (cand.groundingMetadata && cand.groundingMetadata.groundingChunks) || []) if (g.web) cite(g.web.uri, g.web.title);
    } else if (id === 'mistral') {
      const j = await http('https://api.mistral.ai/v1/chat/completions', {
        method: 'POST',
        signal: ctrl.signal,
        headers: { authorization: 'Bearer ' + keyOf('mistral') },
        body: {
          model: m,
          messages: [
            { role: 'system', content: system || '' },
            {
              role: 'user',
              content: images.length
                ? [
                    ...images.map(im => ({ type: 'image_url', image_url: `data:${im.mime || 'image/jpeg'};base64,${im.data}` })),
                    { type: 'text', text: prompt },
                  ]
                : prompt,
            },
          ],
        },
      });
      text = (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '';
      if (Array.isArray(text)) text = text.map(c => c.text || '').join('');
    } else if (id === 'perplexity') {
      // Perplexity always searches the web; images are not sent
      const j = await http('https://api.perplexity.ai/chat/completions', {
        method: 'POST',
        signal: ctrl.signal,
        headers: { authorization: 'Bearer ' + keyOf('perplexity') },
        body: {
          model: m,
          messages: [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: prompt }],
        },
      });
      text = (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '';
      if (j.search_results && j.search_results.length) for (const r of j.search_results) cite(r.url, r.title);
      else for (const u of j.citations || []) cite(u);
    } else throw new Error('Unknown API provider: ' + id);
    if (!text.trim()) throw new Error(`${integrations.DEFS[id].name} returned an empty answer.`);
    return { text, sources, provider: id, model: m, ms: Date.now() - t0 };
  } catch (e) {
    if (ctrl.signal.aborted) throw new Error(Date.now() - t0 >= timeoutMs ? 'The AI request timed out.' : 'Cancelled.', { cause: e });
    if (e instanceof Anthropic.AuthenticationError)
      throw new Error('The Claude API key was rejected. Check it under Configuration → Integrations.', { cause: e });
    if (e instanceof Anthropic.RateLimitError)
      throw new Error('Claude API rate limit reached. Wait a minute or lower “Pages at once”.', { cause: e });
    if (e instanceof Anthropic.APIError) throw new Error(`Claude API error ${e.status || ''}: ${e.message}`.slice(0, 400), { cause: e });
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** Check a key works: list the models it can use. */
async function test(id) {
  const models = await listModels(id, { fresh: true });
  return { ok: true, detail: `${models.length} model${models.length === 1 ? '' : 's'} available`, models };
}

module.exports = { API_IDS, listModels, defaultModel, complete, test };
