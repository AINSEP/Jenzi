import { randomUUID } from 'node:crypto';
import { type Dispatcher, getGlobalDispatcher, WebSocket } from 'undici';
import type { PhoneDevice } from '../contract.ts';
import { createPhoneDiagnostics, phonePng } from './phone-diagnostics.ts';

type Fields = Record<string, unknown>;
const object = (value: unknown): value is Fields => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
type Target = { page: string; name: string; origin: string; socket?: string };

// Metro rejects an inspector upgrade with 401. Undici otherwise immediately
// retries that status for URL credentials, bypassing the target's retry timer.
function inspectorSocket(url: string, origin: string) {
  let dispatched = false;
  const once: Dispatcher.DispatcherComposeInterceptor = dispatch => (options, handler) => {
    if (dispatched) throw new Error('Inspector upgrade already attempted.');
    dispatched = true;
    return dispatch(options, handler);
  };
  return new WebSocket(url, { headers: { Origin: origin }, dispatcher: getGlobalDispatcher().compose(once) });
}

/** RN InspectorProxy derives the debugger URL from the request and a remote device's page id.
 * Rebuild the path on our own loopback listener. Never follow a supplied host or arbitrary URL. */
export async function phoneTargets(origin: string, signal: AbortSignal, metroFetch = fetch) {
  const reply = await metroFetch(origin + '/json/list', { signal, redirect: 'error' });
  if (!reply.ok) {
    await reply.body?.cancel();
    throw new Error('Metro inspector unavailable.');
  }
  const pages: unknown = await reply.json();
  const targets = new Map<string, Target>();
  if (!Array.isArray(pages)) return targets;
  for (const page of pages) {
    if (!object(page) || !object(page.reactNative) || typeof page.id !== 'string') continue;
    const { logicalDeviceId: device, capabilities } = page.reactNative;
    if (typeof device !== 'string' || !/^[\w.-]{1,160}$/.test(device) || !page.id.startsWith(device + '-')) continue;
    const number = page.id.slice(device.length + 1);
    if (!/^\d{1,16}$/.test(number) || !object(capabilities) || capabilities.nativePageReloads !== true) continue;
    const url = origin.replace('http:', 'ws:') + '/inspector/debug?device=' + device + '&page=' + number;
    // A second debugger on an older JS engine would silently evict the owner's debugger.
    const socket = capabilities.supportsMultipleDebuggers === true && page.webSocketDebuggerUrl === url ? url : undefined;
    const name = typeof page.deviceName === 'string' ? page.deviceName.trim().slice(0, 120) : '';
    if (!targets.has(device)) targets.set(device, { page: page.id, name: name || 'Phone', origin, socket });
  }
  return targets;
}

/** One connection per selected RN runtime. No expression evaluation or general debugger command proxy. */
export function observePhone(target: Target, changed: () => void, priorFailures = 0) {
  const diagnostics = createPhoneDiagnostics();
  const id = randomUUID();
  let platform: PhoneDevice['platform'] = 'unknown';
  const socket = target.socket ? inspectorSocket(target.socket, target.origin) : undefined;
  let failures = Math.min(priorFailures + 1, 5);
  let retryAt: number | undefined;
  let serial = 2;
  let pending: { id: number; finish: (value: Fields) => void } | undefined;
  const expiry = socket && setTimeout(() => socket.close(), 5_000);
  const close = () => {
    // Metro logs each rejected upgrade. Cool down this target only, even if both error and close fire.
    retryAt ??= performance.now() + (failures ? Math.min(30_000, 1000 * 2 ** failures) : 0);
    clearTimeout(expiry);
    pending?.finish({});
    socket?.close();
  };
  socket?.addEventListener('close', close, { once: true });
  socket?.addEventListener('error', close, { once: true });
  socket?.addEventListener('open', () => {
    clearTimeout(expiry);
    socket.send(JSON.stringify({ id: 1, method: 'ReactNativeApplication.enable' }));
    socket.send(JSON.stringify({ id: 2, method: 'Runtime.enable' }));
  });
  socket?.addEventListener('message', ({ data }) => {
    if (typeof data !== 'string' || data.length > (pending ? 5_400_000 : 256_000)) return;
    let frame: unknown;
    try { frame = JSON.parse(data); } catch { return; }
    if (!object(frame)) return;
    failures = 0;
    if (pending && frame.id === pending.id) return pending.finish(object(frame.result) ? frame.result : {});
    if (!object(frame.params) || typeof frame.method !== 'string') return;
    if (frame.method === 'ReactNativeApplication.metadataUpdated') {
      const os = String(frame.params.platform).toLowerCase();
      platform = os === 'ios' || os === 'android' ? os : 'unknown';
    } else if (frame.method.startsWith('Runtime.')) {
      diagnostics.event(frame.method, frame.params);
    } else return;
    changed();
  });

  function image(signal: AbortSignal) {
    return new Promise<Fields>(resolve => {
      if (signal.aborted || pending || !socket || socket.readyState !== WebSocket.OPEN) return resolve({});
      const abort = () => finish({});
      function finish(value: Fields) {
        signal.removeEventListener('abort', abort);
        pending = undefined;
        resolve(value);
      }
      pending = { id: ++serial, finish };
      signal.addEventListener('abort', abort, { once: true });
      socket.send(JSON.stringify({ id: serial, method: 'Page.captureScreenshot', params: { format: 'png' } }));
    });
  }
  return {
    id, target, close,
    disconnected: () => retryAt !== undefined || socket?.readyState === WebSocket.CLOSED,
    retry: () => retryAt !== undefined && performance.now() >= retryAt ? failures : undefined,
    snapshot: (): PhoneDevice => ({ id, name: target.name, platform, diagnostics: diagnostics.snapshot() }),
    capture: async (signal: AbortSignal) => phonePng((await image(signal)).data),
  };
}
