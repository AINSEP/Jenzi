import type { PhoneControlResult, PhoneRuntimeUpdate } from '../contract.ts';
import { observePhone, phoneTargets } from './phone-inspector.ts';
import { sendPhoneMessage } from './phone-messages.ts';

/** This session owns its Metro listener, inspector sockets and opaque target ids.
 * Only the runner supplies an origin. No phone data or UI input chooses a network destination. */
export function createPhoneRuntime({ origin, signal, emit }: {
  origin: string; signal: AbortSignal; emit: (event: PhoneRuntimeUpdate) => void;
}) {
  const phones = new Map<string, ReturnType<typeof observePhone>>();
  const snapshot = (): PhoneRuntimeUpdate => ({ type: 'devices', devices: [...phones.values()].map(phone => phone.snapshot()) });
  let refresh: ReturnType<typeof setTimeout> | undefined;
  let publish: ReturnType<typeof setTimeout> | undefined;
  // Coalesce bursts of console events into a single bounded update on the existing preview stream.
  function changed() {
    if (signal.aborted || publish) return;
    publish = setTimeout(() => {
      publish = undefined;
      if (!signal.aborted) emit(snapshot());
    }, 100);
  }
  function clear() {
    for (const phone of phones.values()) phone.close();
    if (phones.size) changed();
    phones.clear();
  }
  async function inspect() {
    try {
      const found = await phoneTargets(origin, AbortSignal.any([signal, AbortSignal.timeout(3_000)]));
      if (signal.aborted) return;
      for (const [device, phone] of phones) {
        const target = found.get(device);
        if (target?.page === phone.target.page && target.socket === phone.target.socket) {
          const failures = phone.retry();
          if (failures !== undefined) {
            phones.set(device, observePhone(target, changed, failures));
            changed();
          }
          continue;
        }
        phone.close();
        phones.delete(device);
        changed();
      }
      for (const [device, target] of found) {
        if (phones.has(device)) continue;
        phones.set(device, observePhone(target, changed));
        changed();
      }
    } catch {
      // Metro can restart its inspector during reload. Drop stale targets without stopping the QR.
      clear();
    } finally {
      if (!signal.aborted) refresh = setTimeout(inspect, 1_000);
    }
  }
  signal.addEventListener('abort', () => {
    clearTimeout(refresh);
    clearTimeout(publish);
    clear();
  }, { once: true });
  void inspect();

  async function control(action: unknown, target: unknown, request: AbortSignal): Promise<PhoneControlResult> {
    const lifetime = AbortSignal.any([signal, request, AbortSignal.timeout(6_000)]);
    lifetime.throwIfAborted();
    if (action === 'reload' || action === 'devMenu' || action === 'toggleElementInspector' || action === 'togglePerformanceMonitor') {
      if (target !== undefined) throw new Error('Expo broadcasts apply to all connected phones.');
      await sendPhoneMessage(origin, action, lifetime);
      return {};
    }
    const phone = [...phones.values()].find(device => device.id === target);
    if (!phone || phone.disconnected()) throw new Error('The selected phone disconnected.');
    if (action === 'capture') return { screenshot: await phone.capture(lifetime) };
    if (action !== 'openDebugger') throw new Error('Unknown phone command.');
    const query = new URLSearchParams({ target: phone.target.page });
    const reply = await fetch(origin + '/open-debugger?' + query, { method: 'POST', redirect: 'error', signal: lifetime });
    await reply.body?.cancel();
    if (!reply.ok) throw new Error('Metro could not open React Native DevTools.');
    return {};
  }
  return { snapshot, control };
}
