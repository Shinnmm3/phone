'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createServer } = require('../server');
const { createVoiceChat } = require('../voice-chat');
const code = 'test-access-code-not-a-real-secret-123';
const env = { ANTHROPIC_API_KEY: 'mock-key', SHIN_CHAT_TOKEN: code };

test('voice endpoint requires both a registered device and a chat code; sends text only and retains recent turns', async t => {
  const calls = [];
  let now = 500000;
  const voiceChat = createVoiceChat({ env, clock: () => now, fetchImpl: async (url, options) => {
    assert.equal(url, 'https://api.anthropic.com/v1/messages');
    assert.equal(options.headers['x-api-key'], 'mock-key');
    calls.push(JSON.parse(options.body));
    return { ok: true, json: async () => ({ content: [{type:'text',text:'Here is a brief answer.'}] }) };
  } });
  const server = createServer({ voiceChat }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const key = 'd'.repeat(43);
  const post = (path, body, auth = key) => fetch('http://127.0.0.1:' + server.address().port + path, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + auth }, body: JSON.stringify(body),
  });
  const ask = (question, accessCode = code) => post('/api/shin/chat', { question, accessCode });
  assert.equal((await ask('hello')).status, 401);
  assert.equal((await post('/api/device', { platform: 'Android' })).status, 200);
  assert.equal((await ask('hello', 'wrong')).status, 403);
  assert.equal((await ask('x'.repeat(801))).status, 400);
  assert.equal(calls.length, 0);
  assert.deepEqual(await (await ask('Why is the sky blue?')).json(), { answer: 'Here is a brief answer.' });
  assert.equal((await ask('What about sunsets?')).status, 200);
  assert.deepEqual(calls[1].messages.map(m => m.role), ['user', 'assistant', 'user']);
  assert.equal(calls[1].tools, undefined);
  assert.ok(!JSON.stringify(calls).includes(key));
  now += 300001;
  assert.equal((await ask('New topic')).status, 200);
  assert.equal(calls[2].messages.length, 1);
  assert.equal((await post('/api/disconnect', {})).status, 200);
  assert.equal((await ask('hello')).status, 401);
});

test('voice is off by default and budget and provider errors are bounded', async () => {
  assert.equal((await createVoiceChat({env:{}})({}, {}))[0], 503);
  let calls = 0;
  const chat = createVoiceChat({ env, fetchImpl: async () => { calls++; throw new Error('private details'); } });
  for (let i = 0; i < 60; i++) assert.deepEqual(await chat({}, {question:'test',accessCode:code}), [502, {error:'chat_unavailable'}]);
  assert.equal((await chat({}, {question:'test',accessCode:code}))[0], 429);
  assert.equal(calls, 60);
});

test('Gemini uses its own key and text-only format, without calling Anthropic on quota failure', async () => {
  const calls = [];
  const chat = createVoiceChat({
    env: { ...env, GEMINI_API_KEY: 'mock-gemini', SHIN_CHAT_PROVIDER: 'gemini' },
    fetchImpl: async (url, options) => {
      assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent');
      assert.equal(options.headers['x-goog-api-key'], 'mock-gemini');
      assert.equal(options.headers['x-api-key'], undefined);
      calls.push(JSON.parse(options.body));
      if (calls.length === 2) return { status: 429, ok: false };
      return { ok: true, json: async () => ({candidates: [{content:{parts:[{text:'hidden',thought:true},{text:'A free-tier reply.'}]}}]}) };
    },
  });
  const device = {};
  assert.deepEqual(await chat(device, { accessCode: code, question: 'Hello' }), [200, {answer:'A free-tier reply.'}]);
  assert.deepEqual(calls[0].contents, [{role:'user',parts:[{text:'Hello'}]}]);
  assert.equal(calls[0].tools, undefined);
  assert.deepEqual(await chat(device, { accessCode: code, question: 'And then?' }), [429, {error:'chat_busy'}]);
  assert.deepEqual(calls[1].contents.map(m => m.role), ['user','model','user']);
  assert.equal(calls.length, 2);
  const missingKey = createVoiceChat({ env: { ...env, SHIN_CHAT_PROVIDER: 'gemini' }, fetchImpl: () => assert.fail('unexpected fallback') });
  assert.equal((await missingKey({}, { accessCode: code, question: 'Hello' }))[0], 503);
});

test('Gemini failures expose only safe categories after device and chat authentication', async t => {
  let response = { status: 400, ok: false };
  const voiceChat = createVoiceChat({ env: { GEMINI_API_KEY: 'private-api-key', SHIN_CHAT_TOKEN: code, SHIN_CHAT_PROVIDER: 'gemini' },
    fetchImpl: async (_url, options) => {
      assert.equal(JSON.parse(options.body).generationConfig.maxOutputTokens, 1024);
      return response;
    }
  });
  const server = createServer({ voiceChat }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const deviceKey = 'e'.repeat(43);
  const post = (path, body) => fetch('http://127.0.0.1:' + server.address().port + path, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + deviceKey }, body: JSON.stringify(body),
  });
  assert.equal((await post('/api/device', { platform: 'Android' })).status, 200);
  const ask = () => post('/api/shin/chat', { question: 'Hello', accessCode: code });
  for (const [status, reason] of [[400, 'provider_request'], [401, 'provider_auth'], [403, 'provider_auth'], [404, 'provider_model'], [500, 'provider_unavailable']]) {
    response = { status, ok: false, json: () => { throw new Error('do not leak provider error'); } };
    const result = await ask();
    assert.equal(result.status, 502);
    const body = await result.json();
    assert.deepEqual(body, { error: 'chat_unavailable', reason });
    assert.ok(!JSON.stringify(body).includes('private-api-key'));
  }
  response = { status: 200, ok: true, json: async () => ({ candidates: [{ finishReason: 'MAX_TOKENS' }] }) };
  assert.deepEqual(await (await ask()).json(), { error: 'chat_unavailable', reason: 'provider_output_limit' });
  response = { status: 200, ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: 'private reasoning', thought: true }] } }] }) };
  assert.deepEqual(await (await ask()).json(), { error: 'chat_unavailable', reason: 'provider_empty' });
  response = { status: 200, ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: 'Hello there.' }] } }] }) };
  assert.deepEqual(await (await ask()).json(), { answer: 'Hello there.' });
});
