'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { once } = require('node:events');

test('pairing, OAuth, approved phone requests, and disconnect', async t => {
  const port = 18437, base = `http://localhost:${port}`;
  const server = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: String(port), PUBLIC_BASE_URL: base }, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => server.kill());
  await once(server.stdout, 'data');
  const post = (path, body, token) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  const key = crypto.randomBytes(32).toString('base64url');
  assert.equal((await post('/api/device', { platform: 'Android', timeZone: 'UTC' }, key)).status, 200);
  const metadata = await (await fetch(`${base}/.well-known/oauth-protected-resource/mcp`)).json();
  assert.equal(metadata.resource, `${base}/mcp`);
  assert.equal((await post('/mcp', {})).status, 401);
  const redirect = 'http://localhost:9876/callback';
  const client = await (await post('/oauth/register', { client_name: 'Test Claude', redirect_uris: [redirect], token_endpoint_auth_method: 'none' })).json();
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const auth = { client_id: client.client_id, redirect_uri: redirect, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state: 'state' };
  assert.equal((await post('/oauth/approve', { ...auth, key: 'wrong' })).status, 400);
  const approval = await (await post('/oauth/approve', { ...auth, key })).json();
  const callback = new URL(approval.redirect); assert.equal(callback.searchParams.get('state'), 'state');
  const grant = { grant_type: 'authorization_code', client_id: client.client_id, redirect_uri: redirect, code: callback.searchParams.get('code'), code_verifier: verifier };
  const token = await (await post('/oauth/token', grant)).json(); assert.ok(token.access_token);
  assert.equal((await post('/oauth/token', grant)).status, 400, 'authorization code is single use');
  const rpc = (id, method, params = {}) => post('/mcp', { jsonrpc: '2.0', id, method, params }, token.access_token).then(r => r.json());
  assert.equal((await rpc(1, 'initialize')).result.serverInfo.name, 'pocket-bridge');
  assert.ok((await rpc(2, 'tools/list')).result.tools.some(tool => tool.name === 'request_open_app'));
  assert.equal(JSON.parse((await rpc(3, 'tools/call', { name: 'get_phone_status' })).result.content[0].text).online, true);
  const pending = rpc(4, 'tools/call', { name: 'request_location' });
  let requests = [];
  for (let i = 0; i < 30 && !requests.length; i++) { requests = (await (await fetch(`${base}/api/requests`, { headers: { authorization: `Bearer ${key}` } })).json()).requests; if (!requests.length) await new Promise(resolve => setTimeout(resolve, 10)); }
  assert.equal(requests[0].type, 'request_location');
  assert.equal((await post('/api/respond', { id: requests[0].id, approved: true, result: '{"latitude":1}' }, key)).status, 200);
  assert.equal((await pending).result.content[0].text, '{"latitude":1}');
  const invalid = await rpc(5, 'tools/call', { name: 'request_open_app', arguments: { app_name: '  ' } });
  assert.equal(invalid.error.code, -32602);
  const unsupported = await rpc(6, 'tools/call', { name: 'request_open_app', arguments: { app_name: 'Camera' } });
  assert.equal(unsupported.result.isError, true, 'old or browser companions cannot receive app requests');
  assert.equal((await post('/api/device', { platform: 'Android', capabilities: ['open_app'] }, key)).status, 200);
  const opening = rpc(7, 'tools/call', { name: 'request_open_app', arguments: { app_name: 'Camera' } });
  requests = [];
  for (let i = 0; i < 30 && !requests.length; i++) { requests = (await (await fetch(`${base}/api/requests`, { headers: { authorization: `Bearer ${key}` } })).json()).requests; if (!requests.length) await new Promise(resolve => setTimeout(resolve, 10)); }
  assert.equal(requests[0].type, 'request_open_app');
  assert.equal(requests[0].appName, 'Camera');
  assert.equal((await post('/api/respond', { id: requests[0].id, approved: false }, key)).status, 200);
  assert.equal((await opening).result.isError, true, 'a declined request is not reported as opened');
  const openingAgain = rpc(8, 'tools/call', { name: 'request_open_app', arguments: { app_name: 'Camera' } });
  requests = [];
  for (let i = 0; i < 30 && !requests.length; i++) { requests = (await (await fetch(`${base}/api/requests`, { headers: { authorization: `Bearer ${key}` } })).json()).requests; if (!requests.length) await new Promise(resolve => setTimeout(resolve, 10)); }
  assert.equal((await post('/api/respond', { id: requests[0].id, approved: true, result: 'Opened Camera' }, key)).status, 409);
  assert.equal((await post('/api/claim', { id: requests[0].id }, key)).status, 200);
  assert.equal((await post('/api/claim', { id: requests[0].id }, key)).status, 409);
  assert.equal((await post('/api/respond', { id: requests[0].id, approved: true, result: 'Opened Camera' }, key)).status, 200);
  assert.equal((await post('/api/claim', { id: requests[0].id }, key)).status, 404);
  assert.equal((await openingAgain).result.content[0].text, 'Opened Camera');
  const rotated = await (await post('/oauth/token', { grant_type: 'refresh_token', client_id: client.client_id, refresh_token: token.refresh_token })).json(); assert.ok(rotated.access_token);
  assert.equal((await post('/api/disconnect', {}, key)).status, 200);
  assert.equal((await post('/mcp', { jsonrpc: '2.0', id: 5, method: 'tools/list' }, rotated.access_token)).status, 401);
});

test('uses Render HTTPS URL in OAuth metadata and honors an explicit override', async t => {
  for (const [port, overrides, expected] of [
    [18438, { RENDER_EXTERNAL_URL: 'https://pocket-test.onrender.com', PUBLIC_BASE_URL: '' }, 'https://pocket-test.onrender.com'],
    [18439, { RENDER_EXTERNAL_URL: 'https://pocket-test.onrender.com', PUBLIC_BASE_URL: 'https://custom.example' }, 'https://custom.example']
  ]) {
    const server = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: String(port), ...overrides }, stdio: ['ignore', 'pipe', 'inherit'] });
    t.after(() => server.kill());
    await once(server.stdout, 'data');
    const metadata = await (await fetch(`http://localhost:${port}/.well-known/oauth-authorization-server`)).json();
    assert.equal(metadata.issuer, expected);
    assert.equal(metadata.token_endpoint, `${expected}/oauth/token`);
    server.kill();
  }
});
