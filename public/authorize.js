'use strict';
document.querySelector('#approve').addEventListener('click', async () => {
  const button = document.querySelector('#approve');
  button.disabled = true;
  try {
    const params = Object.fromEntries(new URLSearchParams(location.search));
    const response = await fetch('/oauth/approve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...params, key: document.querySelector('#key').value.trim() }) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not connect');
    location.replace(data.redirect);
  } catch (error) { document.querySelector('#error').textContent = error.message; button.disabled = false; }
});
