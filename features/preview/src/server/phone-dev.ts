import type { PhoneControlResult, PhoneDevice, PhoneRuntimeUpdate } from '../contract.ts';
import type { ErrorReporter } from '@jini-ai/core/errors/reporter';
import type { PhoneBridge, PhoneBridgeEvent } from './phone-bridge.ts';
import { createPhoneDiagnostics, phonePng } from './phone-diagnostics.ts';
import { observePhone, phoneTargets } from './phone-inspector.ts';
import { sendPhoneMessage } from './phone-messages.ts';
import { captureAndroidUsb, type UsbRun } from './phone-usb.ts';

type Connected = {
  id: string; name: string; platform: PhoneDevice['platform']; peerAddress?: string;
  diagnostics: ReturnType<typeof createPhoneDiagnostics>; closed: AbortController; capturing: boolean;
};

async function captureApp(device: Connected, bridge: PhoneBridge, request: AbortSignal, usbRun?: UsbRun,
  reporter?: Pick<ErrorReporter, 'record'>) {
  if (device.capturing) throw new Error('A phone capture is in progress.');
  const signal = AbortSignal.any([device.closed.signal, request]);
  device.capturing = true;
  try {
    const peer = device.platform === 'android' ? device.peerAddress : undefined;
    const deadline = peer ? AbortSignal.any([signal, AbortSignal.timeout(3000)]) : signal;
    let failure: unknown;
    const image = phonePng(await bridge.capture(device.id, deadline).catch((error: unknown) => { failure = error; return undefined; }));
    if (signal.aborted) return;
    const picture = image || !peer ? image : await captureAndroidUsb(peer, signal, usbRun);
    if (!picture && !signal.aborted) {
      reporter?.record({ error: new Error('No screen capture came back from the phone.',
        { cause: failure && { name: (failure as Error).name, code: (failure as NodeJS.ErrnoException).code } }), step: 'Capture the phone screen', operation: 'jenzi.preview' });
    }
    return picture;
  } finally {
    device.capturing = false;
  }
}

/** This session owns its Metro listener, inspector sockets and opaque target ids.
 * Only the runner supplies an origin. No phone data or UI input chooses a network destination. */
export function createPhoneRuntime({ origin, signal, emit, bridge, usbRun, reporter, metroFetch = fetch }: {
  metroFetch?: typeof fetch;
  origin: string; signal: AbortSignal; emit: (event: PhoneRuntimeUpdate) => void;
  bridge?: PhoneBridge; usbRun?: UsbRun; reporter?: Pick<ErrorReporter, 'record'>;
}) {
  const phones = new Map<string, ReturnType<typeof observePhone>>();
  const connected = new Map<string, Connected>();
  // A bridge and inspector can describe the same phone under unrelated ids.
  // Prefer the app channel, and keep socket addresses private to the USB matcher.
  const snapshot = (): PhoneRuntimeUpdate => ({ type: 'devices', devices: connected.size
    ? [...connected.values()].map(({ id, name, platform, diagnostics }) => ({ id, name, platform, diagnostics: diagnostics.snapshot() }))
    : [...phones.values()].filter(phone => !phone.disconnected()).map(phone => phone.snapshot()) });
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
  function receive(event: PhoneBridgeEvent) {
    if (signal.aborted) return;
    const previous = connected.get(event.id);
    if (event.type === 'log') {
      if (!previous) return;
      const label = event.level === 'error' ? 'Error' : event.level === 'warn' ? 'Warning' : 'Log';
      previous.diagnostics.record(label, event.message, event.stack, event.componentStack);
    } else {
      previous?.closed.abort();
      if (event.type === 'disconnect') connected.delete(event.id);
      else connected.set(event.id, { ...event, diagnostics: createPhoneDiagnostics(), closed: new AbortController(), capturing: false });
    }
    changed();
  }
  const unsubscribe = bridge?.listen(receive);
  function clear() {
    for (const phone of phones.values()) phone.close();
    if (phones.size) changed();
    phones.clear();
  }
  async function inspect() {
    try {
      const found = await phoneTargets(origin, AbortSignal.any([signal, AbortSignal.timeout(3_000)]), metroFetch);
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
    unsubscribe?.();
    for (const device of connected.values()) device.closed.abort();
    connected.clear();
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
    const device = typeof target === 'string' ? connected.get(target) : undefined;
    if (connected.size && !device) throw new Error('The selected phone disconnected.');
    if (device && bridge && action === 'capture') {
      const screenshot = await captureApp(device, bridge, lifetime, usbRun, reporter);
      if (device.closed.signal.aborted) throw new Error('The selected phone disconnected.');
      return { screenshot };
    }
    // A model name is not an identity. DevTools may use an inspector only for a unique match on both sides.
    const inspectors = [...phones.values()];
    const phone = device ? matchedInspector(device, inspectors) : inspectors.find(item => item.id === target);
    if (!phone || phone.disconnected()) throw new Error('The selected phone disconnected.');
    if (action === 'capture') return { screenshot: await phone.capture(lifetime) };
    if (action !== 'openDebugger') throw new Error('Unknown phone command.');
    const query = new URLSearchParams({ target: phone.target.page });
    const reply = await metroFetch(origin + '/open-debugger?' + query, { method: 'POST', redirect: 'error', signal: lifetime });
    await reply.body?.cancel();
    if (!reply.ok) throw new Error('Metro could not open React Native DevTools.');
    return {};
  }
  function matchedInspector(device: Connected, inspectors: ReturnType<typeof observePhone>[]) {
    const same = [...connected.values()].filter(item => item.name === device.name && item.platform === device.platform);
    if (same.length !== 1) return;
    const matches = inspectors.filter(item => {
      const { name, platform } = item.snapshot();
      return name === device.name && (platform === device.platform || platform === 'unknown');
    });
    if (matches.length === 1) return matches[0];
  }
  return { snapshot, control };
}
