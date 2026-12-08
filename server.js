'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');
const { createVoiceChat } = require('./voice-chat');

// State is deliberately process-local: restarting revokes pairings and tokens.
const devices = new Map(), clients = new Map(), codes = new Map(), tokens = new Map(), refreshTokens = new Map();
const random = () => crypto.randomBytes(32).toString('base64url');
const hash = value => crypto.createHash('sha256').update(value).digest('base64url');
const port = Number(process.env.PORT || 3000);
const publicBase = process.env.PUBLIC_BASE_URL || process.env.RENDER_EXTERNAL_URL;
const configuredBase = publicBase ? new URL(publicBase).origin : null;
const baseFor = req => configuredBase || `http://localhost:${port}`;
const json = (res, status, data, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers }); res.end(JSON.stringify(data)); };
const error = (res, status, message) => json(res, status, { error: message });
const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function body(req) {
  const chunks = []; let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > 16384) throw new Error('Request too large'); chunks.push(chunk); }
  const text = Buffer.concat(chunks).toString('utf8');
  return req.headers['content-type']?.includes('application/json') ? JSON.parse(text || '{}') : Object.fromEntries(new URLSearchParams(text));
}
function bearer(req) { const match = /^Bearer ([A-Za-z0-9_-]+)$/.exec(req.headers.authorization || ''); return match?.[1]; }
function deviceFor(req) { const key = bearer(req); return key && key.length >= 40 ? devices.get(hash(key)) : null; }
function validRedirect(uri) { try { const u = new URL(uri); return !u.hash && !u.username && !u.password && (u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname))); } catch { return false; } }
function authorization(params) {
  const client = clients.get(params.client_id);
  if (!client || params.response_type !== 'code' || !client.redirect_uris.includes(params.redirect_uri) || params.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(params.code_challenge || '')) return null;
  return client;
}
function rpc(res, id, result, err) { return json(res, 200, { jsonrpc: '2.0', id: id ?? null, ...(err ? { error: err } : { result }) }); }
const tools = [
  { name: 'get_phone_status', description: 'Get the companion connection status and basic browser information. Does not access private phone data.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'request_location', description: 'Ask the phone owner to share their current location. Requires their approval and browser location permission for each request.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'request_clipboard', description: 'Ask the phone owner to share the current clipboard text. Requires their approval and browser permission for each request.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'request_open_app', description: 'Ask the phone owner to open an installed Android launcher app by its exact name or package name. The owner must approve and choose the app on the phone. This cannot control the app after opening it.', inputSchema: { type: 'object', properties: { app_name: { type: 'string', minLength: 1, maxLength: 100, description: 'Exact app name or Android package name.' } }, required: ['app_name'], additionalProperties: false } }
];
function createServer({ voiceChat = createVoiceChat() } = {}) {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, baseFor(req)), pathname = url.pathname, base = baseFor(req);
      if (req.method === 'GET' && (pathname === '/.well-known/oauth-protected-resource' || pathname === '/.well-known/oauth-protected-resource/mcp')) return json(res, 200, { resource: `${base}/mcp`, authorization_servers: [base], bearer_methods_supported: ['header'] });
      if (req.method === 'GET' && pathname === '/.well-known/oauth-authorization-server') return json(res, 200, { issuer: base, authorization_endpoint: `${base}/oauth/authorize`, token_endpoint: `${base}/oauth/token`, registration_endpoint: `${base}/oauth/register`, response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'] });
      if (req.method === 'POST' && pathname === '/oauth/register') {
        const data = await body(req);
        if (!Array.isArray(data.redirect_uris) || !data.redirect_uris.length || data.redirect_uris.length > 10 || !data.redirect_uris.every(validRedirect) || (data.token_endpoint_auth_method && data.token_endpoint_auth_method !== 'none')) return error(res, 400, 'invalid_client_metadata');
        const client = { client_id: random(), client_name: String(data.client_name || 'MCP client').slice(0, 100), redirect_uris: data.redirect_uris, token_endpoint_auth_method: 'none' };
        clients.set(client.client_id, client); return json(res, 201, client);
      }
      if (req.method === 'GET' && pathname === '/oauth/authorize') {
        const params = Object.fromEntries(url.searchParams), client = authorization(params);
        if (!client) return error(res, 400, 'invalid_request');
        const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connect to Pocket</title><link rel="stylesheet" href="/style.css"></head><body class="auth-body"><main class="auth-card"><div class="brand-mark">✳</div><p class="eyebrow">POCKET BRIDGE / CONNECT</p><h1>Connect your phone.</h1><p><strong>${escape(client.client_name)}</strong> wants to connect to your phone companion. Enter the connection key shown in Pocket on your phone.</p><label for="key">Connection key</label><input id="key" autocomplete="off" spellcheck="false" placeholder="Paste your connection key"><p class="auth-note">Only approve a connection you started. You will still approve each private request on your phone.</p><button id="approve" class="primary">Approve connection <span>↗</span></button><p id="error" role="alert"></p></main><script src="/authorize.js"></script></body></html>`;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'self'; style-src 'self'; script-src 'self'; base-uri 'none'; frame-ancestors 'none'", 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' }); return res.end(html);
      }
      if (req.method === 'POST' && pathname === '/oauth/approve') {
        const data = await body(req), client = authorization(data);
        const key = typeof data.key === 'string' ? data.key : '';
        const deviceHash = hash(key), device = devices.get(deviceHash);
        if (!client || !device || key.length < 40) return error(res, 400, 'Invalid connection request or key');
        const code = random(); codes.set(hash(code), { clientId: client.client_id, redirectUri: data.redirect_uri, challenge: data.code_challenge, deviceHash, expires: Date.now() + 120000 });
        const redirect = new URL(data.redirect_uri); redirect.searchParams.set('code', code); if (data.state) redirect.searchParams.set('state', data.state);
        return json(res, 200, { redirect: redirect.toString() });
      }
      if (req.method === 'POST' && pathname === '/oauth/token') {
        const data = await body(req); let deviceHash;
        if (data.grant_type === 'authorization_code') {
          const codeHash = hash(String(data.code || '')), code = codes.get(codeHash); codes.delete(codeHash);
          if (!code || code.expires < Date.now() || code.clientId !== data.client_id || code.redirectUri !== data.redirect_uri || !/^[A-Za-z0-9._~-]{43,128}$/.test(data.code_verifier || '') || hash(data.code_verifier) !== code.challenge) return error(res, 400, 'invalid_grant');
          deviceHash = code.deviceHash;
        } else if (data.grant_type === 'refresh_token') {
          const tokenHash = hash(String(data.refresh_token || '')), entry = refreshTokens.get(tokenHash);
          if (!entry || entry.clientId !== data.client_id || entry.expires < Date.now()) return error(res, 400, 'invalid_grant');
          refreshTokens.delete(tokenHash); deviceHash = entry.deviceHash;
        } else return error(res, 400, 'unsupported_grant_type');
        if (!devices.has(deviceHash)) return error(res, 400, 'invalid_grant');
        const access = random(), refresh = random(); tokens.set(hash(access), { deviceHash, expires: Date.now() + 3600000 }); refreshTokens.set(hash(refresh), { deviceHash, clientId: data.client_id, expires: Date.now() + 30 * 86400000 });
        return json(res, 200, { access_token: access, token_type: 'Bearer', expires_in: 3600, refresh_token: refresh });
      }
      if (pathname === '/api/device' && req.method === 'POST') {
        const key = bearer(req); if (!key || key.length < 40 || key.length > 100) return error(res, 401, 'Invalid device key');
        const deviceHash = hash(key); let device = devices.get(deviceHash);
        if (!device) { device = { deviceHash, pending: new Map(), lastSeen: 0, info: {} }; devices.set(deviceHash, device); }
        const data = await body(req); device.lastSeen = Date.now(); device.info = { platform: String(data.platform || 'Phone browser').slice(0, 120), timeZone: String(data.timeZone || '').slice(0, 80) }; device.canOpenApps = Array.isArray(data.capabilities) && data.capabilities.includes('open_app');
        return json(res, 200, { connected: true });
      }
      if (pathname === '/api/shin/chat' && req.method === 'POST') {
        const device = deviceFor(req); if (!device) return error(res, 401, 'Unknown device');
        const [status, result] = await voiceChat(device, await body(req));
        return json(res, status, result);
      }
      if (pathname === '/api/requests' && req.method === 'GET') {
        const device = deviceFor(req); if (!device) return error(res, 401, 'Unknown device');
        device.lastSeen = Date.now(); return json(res, 200, { requests: [...device.pending.values()].map(({ id, type, created, appName }) => ({ id, type, created, ...(appName ? { appName } : {}) })) });
      }
      if (pathname === '/api/claim' && req.method === 'POST') {
        const device = deviceFor(req); if (!device) return error(res, 401, 'Unknown device');
        const data = await body(req), pending = device.pending.get(data.id);
        if (!pending || pending.type !== 'request_open_app') return error(res, 404, 'Request expired');
        if (pending.claimed) return error(res, 409, 'Request already claimed');
        pending.claimed = true; return json(res, 200, { ok: true });
      }
      if (pathname === '/api/respond' && req.method === 'POST') {
        const device = deviceFor(req); if (!device) return error(res, 401, 'Unknown device');
        const data = await body(req), pending = device.pending.get(data.id); if (!pending) return error(res, 404, 'Request expired');
        if (pending.type === 'request_open_app' && data.approved === true && !pending.claimed) return error(res, 409, 'Request must be claimed');
        device.pending.delete(data.id); pending.finish(data.approved === true ? { text: String(data.result || '').slice(0, 10000), isError: false } : { text: 'The phone owner declined or could not complete this request.', isError: true });
        return json(res, 200, { ok: true });
      }
      if (pathname === '/api/disconnect' && req.method === 'POST') {
        const device = deviceFor(req); if (!device) return error(res, 401, 'Unknown device');
        for (const item of device.pending.values()) item.finish({ text: 'Phone disconnected.', isError: true });
        devices.delete(device.deviceHash); for (const [key, value] of tokens) if (value.deviceHash === device.deviceHash) tokens.delete(key); for (const [key, value] of refreshTokens) if (value.deviceHash === device.deviceHash) refreshTokens.delete(key);
        return json(res, 200, { ok: true });
      }
      if (pathname === '/mcp') {
        const token = bearer(req), entry = token && tokens.get(hash(token));
        if (!entry || entry.expires < Date.now() || !devices.has(entry.deviceHash)) return json(res, 401, { error: 'Authentication required' }, { 'WWW-Authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"` });
        if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }); return res.end(); }
        const data = await body(req); if (data.jsonrpc !== '2.0' || typeof data.method !== 'string') return rpc(res, data.id, null, { code: -32600, message: 'Invalid Request' });
        if (data.id === undefined) { res.writeHead(202); return res.end(); }
        if (data.method === 'initialize') return rpc(res, data.id, { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'pocket-bridge', version: '1.0.0' } });
        if (data.method === 'ping') return rpc(res, data.id, {});
        if (data.method === 'tools/list') return rpc(res, data.id, { tools });
        if (data.method === 'tools/call') {
          const device = devices.get(entry.deviceHash), name = data.params?.name;
          if (!tools.some(t => t.name === name)) return rpc(res, data.id, null, { code: -32602, message: 'Unknown tool' });
          if (name === 'get_phone_status') return rpc(res, data.id, { content: [{ type: 'text', text: JSON.stringify({ online: Date.now() - device.lastSeen < 15000, ...device.info }) }] });
          const appName = name === 'request_open_app' && typeof data.params?.arguments?.app_name === 'string' ? data.params.arguments.app_name.trim() : '';
          if (name === 'request_open_app' && (!appName || appName.length > 100 || /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(appName))) return rpc(res, data.id, null, { code: -32602, message: 'A valid app_name is required' });
          if (name === 'request_open_app' && !device.canOpenApps) return rpc(res, data.id, { content: [{ type: 'text', text: 'This companion cannot open apps. Install the updated Android app and connect it to Claude.' }], isError: true });
          if (Date.now() - device.lastSeen >= 15000) return rpc(res, data.id, { content: [{ type: 'text', text: 'The phone companion is offline. Open Pocket on the phone and try again.' }], isError: true });
          if (device.pending.size >= 5) return rpc(res, data.id, { content: [{ type: 'text', text: 'Too many pending requests.' }], isError: true });
          const id = random(); let timer;
          const result = await new Promise(resolve => { const finish = value => { clearTimeout(timer); resolve(value); }; device.pending.set(id, { id, type: name, created: Date.now(), appName, finish }); timer = setTimeout(() => { device.pending.delete(id); finish({ text: 'Request timed out waiting for approval on the phone.', isError: true }); }, 60000); });
          return rpc(res, data.id, { content: [{ type: 'text', text: result.text }], ...(result.isError ? { isError: true } : {}) });
        }
        return rpc(res, data.id, null, { code: -32601, message: 'Method not found' });
      }
      if (req.method === 'GET' && ['/', '/style.css', '/app.js', '/authorize.js', '/manifest.webmanifest', '/icon.svg'].includes(pathname)) {
        const file = pathname === '/' ? 'index.html' : pathname.slice(1), type = file.endsWith('.css') ? 'text/css' : file.endsWith('.js') ? 'text/javascript' : file.endsWith('.svg') ? 'image/svg+xml' : file.endsWith('.webmanifest') ? 'application/manifest+json' : 'text/html';
        res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'" }); return fs.createReadStream(path.join(__dirname, 'public', file)).pipe(res);
      }
      return error(res, 404, 'Not found');
    } catch (err) { if (!res.headersSent) error(res, 400, 'Invalid request'); else res.end(); }
  });
}
if (require.main === module) createServer().listen(port, '0.0.0.0', () => console.log(`Pocket Bridge listening on http://localhost:${port}`));
module.exports = { createServer };
