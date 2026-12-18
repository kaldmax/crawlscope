'use strict';
/** AI crawlers / answer-engine user agents worth checking in robots.txt. */
const AI_BOTS = [
  { token: 'Googlebot', owner: 'Google', purpose: 'Search index + AI Overviews / AI Mode', critical: true },
  { token: 'Google-Extended', owner: 'Google', purpose: 'Gemini training & grounding (not AI Overviews)' },
  { token: 'Bingbot', owner: 'Microsoft', purpose: 'Bing index + Copilot answers', critical: true },
  { token: 'OAI-SearchBot', owner: 'OpenAI', purpose: 'ChatGPT search citations', critical: true },
  { token: 'ChatGPT-User', owner: 'OpenAI', purpose: 'ChatGPT live browsing on user request' },
  { token: 'GPTBot', owner: 'OpenAI', purpose: 'Model training' },
  { token: 'Claude-SearchBot', owner: 'Anthropic', purpose: 'Claude search citations', critical: true },
  { token: 'Claude-User', owner: 'Anthropic', purpose: 'Claude live fetch on user request' },
  { token: 'ClaudeBot', owner: 'Anthropic', purpose: 'Model training' },
  { token: 'PerplexityBot', owner: 'Perplexity', purpose: 'Perplexity answer index', critical: true },
  { token: 'Perplexity-User', owner: 'Perplexity', purpose: 'Live fetch on user request' },
  { token: 'Applebot', owner: 'Apple', purpose: 'Siri / Spotlight / Apple Intelligence search' },
  { token: 'Applebot-Extended', owner: 'Apple', purpose: 'Apple model training' },
  { token: 'DuckAssistBot', owner: 'DuckDuckGo', purpose: 'DuckAssist answers' },
  { token: 'Meta-ExternalAgent', owner: 'Meta', purpose: 'Meta AI training / answers' },
  { token: 'Amazonbot', owner: 'Amazon', purpose: 'Alexa / Rufus answers' },
  { token: 'CCBot', owner: 'Common Crawl', purpose: 'Open dataset used by many LLMs' },
  { token: 'Bytespider', owner: 'ByteDance', purpose: 'Doubao / model training' },
  { token: 'cohere-ai', owner: 'Cohere', purpose: 'Model training / retrieval' },
  { token: 'MistralAI-User', owner: 'Mistral', purpose: 'Le Chat live fetch' },
];

const USER_AGENTS = {
  crawlscope: 'Mozilla/5.0 (compatible; CrawlScope/1.0; +https://example.com/crawlscope)',
  chrome: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  googlebot: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  googlebotSmartphone:
    'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  bingbot: 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
  gptbot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.2; +https://openai.com/gptbot',
  oaisearchbot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot',
  claudebot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
  perplexitybot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)',
};
const ROBOTS_TOKENS = {
  crawlscope: 'CrawlScope',
  chrome: '*',
  googlebot: 'Googlebot',
  googlebotSmartphone: 'Googlebot',
  bingbot: 'Bingbot',
  gptbot: 'GPTBot',
  oaisearchbot: 'OAI-SearchBot',
  claudebot: 'ClaudeBot',
  perplexitybot: 'PerplexityBot',
};

module.exports = { AI_BOTS, USER_AGENTS, ROBOTS_TOKENS };
