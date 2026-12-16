import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { console, Session } from 'node:inspector';

// Mount only this known fixture. The fake phone never evaluates workspace input or
// debugger commands. The inspector console keeps phone output out of Metro stdout.
function App() {
  console.log('Fetching the trolley', 'ghp_' + 'a'.repeat(36), '/Users/owner/Store');
  function calculateSubtotal() {
    throw new Error('Missing trolley price');
  }
  return calculateSubtotal();
}
export const phoneSource = 'export default ' + App.toString();
export const phonePng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jSwQAAAAASUVORK5CYII=';

function mount(send) {
  if (readFileSync('src/App.tsx', 'utf8').trim() !== phoneSource) return;
  // Forward actual CDP console frames. ExceptionsManager.js:104 in RN 0.88
  // reports an uncaught app exception through console.error(error).
  const session = new Session();
  session.connect();
  session.post('Runtime.enable', error => {
    if (error) throw error;
    session.on('Runtime.consoleAPICalled', send);
    try { App(); }
    catch (failure) { console.error(failure); }
    finally { session.disconnect(); }
  });
}

export function installPhoneRuntime(socket, target, platform) {
  const send = frame => socket.send(JSON.stringify(frame));
  let enabled = false;
  socket.on('message', bytes => {
    const { id, method } = JSON.parse(String(bytes));
    if (method === 'ReactNativeApplication.enable') {
      send({ method: 'ReactNativeApplication.metadataUpdated',
        params: { deviceName: target.deviceName, platform, appIdentifier: target.appId } });
      return send({ id, result: {} });
    }
    if (method === 'Runtime.enable') {
      send({ id, result: {} });
      if (!enabled) {
        enabled = true;
        mount(send);
      }
      return;
    }
    if (method === 'Page.captureScreenshot') {
      appendFileSync('captures.log', target.id + '\n');
      if (existsSync('capture-unavailable')) {
        return send({ id, error: { code: -32603, message: 'Failed to capture screenshot' } });
      }
      return send({ id, result: { data: phonePng } });
    }
    send({ id, error: { code: -32601, message: 'Method not found' } });
  });
}
