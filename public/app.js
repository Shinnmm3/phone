'use strict';
const $ = selector => document.querySelector(selector);
let key = localStorage.getItem('pocket-device-key');
if (!key) { const bytes = crypto.getRandomValues(new Uint8Array(32)); key = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); localStorage.setItem('pocket-device-key', key); }
const headers = () => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${key}` });
let keyVisible = false, lastRequests = '';
$('#mcp-url').textContent = `${location.origin}/mcp`;
function displayKey() { $('#key-display').textContent = keyVisible ? key : '••••••••••••••••'; $('#toggle-key').textContent = keyVisible ? 'Hide connection key' : 'Show connection key'; }
$('#toggle-key').addEventListener('click', () => { keyVisible = !keyVisible; displayKey(); });
function toast(message) { $('#toast').textContent = message; $('#toast').classList.add('show'); clearTimeout(toast.timer); toast.timer = setTimeout(() => $('#toast').classList.remove('show'), 3000); }
async function copy(value) { try { await navigator.clipboard.writeText(value); toast('Copied to clipboard'); } catch { toast('Could not copy. Select the text to copy it.'); } }
document.querySelectorAll('[data-copy]').forEach(button => button.addEventListener('click', () => copy(button.dataset.copy === 'url' ? `${location.origin}/mcp` : key)));
function status(online) { $('#status-label').textContent = online ? 'This page is open' : 'Offline'; $('#status-dot').classList.toggle('offline', !online); }
async function connect() { const response = await fetch('/api/device', { method: 'POST', headers: headers(), body: JSON.stringify({ platform: navigator.userAgentData?.platform || navigator.platform || 'Phone browser', timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }) }); if (!response.ok) throw new Error('Could not connect'); }
function render(requests) {
  const serial = JSON.stringify(requests); if (serial === lastRequests) return; lastRequests = serial;
  $('#request-count').textContent = `${requests.length} PENDING`;
  const container = $('#requests'); container.replaceChildren();
  if (!requests.length) { const empty = document.createElement('div'); empty.className = 'empty-state'; empty.innerHTML = '<span>✳</span><div><strong>All quiet for now.</strong><p>When Claude needs something, you’ll see it here.</p></div>'; container.append(empty); return; }
  requests.forEach(request => { const row = document.createElement('div'); row.className = 'request-row'; const info = document.createElement('div'); const title = document.createElement('strong'); title.textContent = request.type === 'request_location' ? 'Claude is asking for your location' : 'Claude is asking for clipboard text'; const detail = document.createElement('p'); detail.textContent = 'Share only if you want to. This request expires after one minute.'; info.append(title, detail); const actions = document.createElement('div'); actions.className = 'request-actions'; const deny = document.createElement('button'); deny.className = 'deny-button'; deny.textContent = 'Decline'; deny.addEventListener('click', () => respond(request, false)); const allow = document.createElement('button'); allow.className = 'allow-button'; allow.textContent = 'Approve'; allow.addEventListener('click', () => respond(request, true)); actions.append(deny, allow); row.append(info, actions); container.append(row); });
}
async function respond(request, approved) {
  let result = '';
  if (approved) {
    try {
      if (request.type === 'request_location') { const position = await new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: false, timeout: 15000, maximumAge: 0 })); result = JSON.stringify({ latitude: position.coords.latitude, longitude: position.coords.longitude, accuracyMeters: position.coords.accuracy }); }
      else result = await navigator.clipboard.readText();
    } catch { approved = false; toast('Permission was denied or unavailable in this browser.'); }
  }
  try { const response = await fetch('/api/respond', { method: 'POST', headers: headers(), body: JSON.stringify({ id: request.id, approved, result }) }); if (!response.ok) throw new Error(); lastRequests = ''; await poll(); } catch { toast('This request expired or could not be sent.'); }
}
async function poll() { try { const response = await fetch('/api/requests', { headers: headers() }); if (response.status === 401) { await connect(); return; } if (!response.ok) throw new Error(); const data = await response.json(); status(true); render(data.requests); } catch { status(false); } }
$('#disconnect').addEventListener('click', async () => { if (!confirm('Disconnect this phone and revoke its Claude connections?')) return; try { await fetch('/api/disconnect', { method: 'POST', headers: headers() }); localStorage.removeItem('pocket-device-key'); location.reload(); } catch { toast('Could not disconnect. Try again when online.'); } });
connect().then(poll).catch(() => status(false)); setInterval(poll, 3000);
