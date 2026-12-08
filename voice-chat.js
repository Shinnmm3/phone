'use strict';
const crypto = require('node:crypto');
const SYSTEM = "You are Shin, a friendly voice assistant. Answer in at most three short sentences using plain spoken language. You cannot access the user's phone, perform actions, or browse the web. Never claim that you performed an action.";

function providerRequest(provider, key, model, messages) {
  if (provider === 'gemini') return [
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    { 'x-goog-api-key': key, 'content-type': 'application/json' },
    {
      systemInstruction: { parts: [{ text: SYSTEM }] },
      contents: messages.map(({ role, content }) => ({ role: role === 'assistant' ? 'model' : 'user', parts: [{ text: content }] })),
      generationConfig: { maxOutputTokens: 220 },
    },
  ];
  return [
    'https://api.anthropic.com/v1/messages',
    { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    { model, max_tokens: 220, system: SYSTEM, messages },
  ];
}

function extractAnswer(provider, response) {
  const parts = provider === 'gemini' ? response?.candidates?.[0]?.content?.parts : response?.content;
  if (!Array.isArray(parts)) return '';
  return parts.filter(part => typeof part?.text === 'string'
    && (provider === 'gemini' ? part.thought !== true : part.type === 'text'))
    .map(part => part.text).join(' ').trim().slice(0, 1000);
}

function createVoiceChat({ env = process.env, fetchImpl = globalThis.fetch, clock = Date.now } = {}) {
  const provider = env.SHIN_CHAT_PROVIDER || (env.GEMINI_API_KEY ? 'gemini' : 'anthropic');
  const key = provider === 'gemini' ? env.GEMINI_API_KEY : provider === 'anthropic' ? env.ANTHROPIC_API_KEY : undefined;
  const token = env.SHIN_CHAT_TOKEN;
  const model = env.SHIN_CHAT_MODEL || (provider === 'gemini' ? 'gemini-3.1-flash-lite' : 'claude-haiku-4-5');
  const enabled = !!key && typeof token === 'string' && /^[A-Za-z0-9_-]{32,128}$/.test(token);
  const digest = text => crypto.createHash('sha256').update(text).digest();
  const expected = enabled ? digest(token) : null;
  const recent = [];
  return async function chat(device, data) {
    if (!enabled) return [503, { error: 'chat_disabled' }];
    if (typeof data?.accessCode !== 'string' || !crypto.timingSafeEqual(digest(data.accessCode), expected)) return [403, { error: 'invalid_chat_code' }];
    const question = typeof data.question === 'string' ? data.question.trim() : '';
    if (!question || question.length > 800) return [400, { error: 'invalid_question' }];
    const now = clock();
    while (recent.length && now - recent[0] >= 3600000) recent.shift();
    if (device.chatBusy || recent.length >= 60) return [429, { error: 'chat_busy' }];
    recent.push(now); device.chatBusy = true;
    try {
      const history = now - (device.chatAt || 0) < 300000 ? device.chatHistory || [] : [];
      const messages = [...history, { role: 'user', content: question }];
      const [url, headers, payload] = providerRequest(provider, key, model, messages);
      const result = await fetchImpl(url, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12000),
        headers, body: JSON.stringify(payload),
      });
      if (result.status === 429) return [429, { error: 'chat_busy' }];
      if (!result.ok) return [502, { error: 'chat_unavailable' }];
      const answer = extractAnswer(provider, await result.json());
      if (!answer) return [502, { error: 'chat_unavailable' }];
      device.chatHistory = [...messages, { role: 'assistant', content: answer }].slice(-6);
      device.chatAt = clock();
      return [200, { answer }];
    } catch {
      return [502, { error: 'chat_unavailable' }];
    } finally { device.chatBusy = false; }
  };
}
module.exports = { createVoiceChat };
