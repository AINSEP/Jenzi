import { createAdminSurfaceClient } from './surface-client.js';

const client = createAdminSurfaceClient({
  parent: window.parent,
  listen(handler) {
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  },
});
await client.ready;
const ping = await client.call({ action: 'ping', payload: {} });
const undeclared = await client.call({ action: 'not-declared', payload: {} }).then(
  () => 'allowed', error => error.code);
document.querySelector('#probe').textContent = JSON.stringify({ ping, undeclared });
