import { useEffect, useRef, useState } from 'react';
import type { PhoneControl, PhoneDevice } from '../contract.ts';
import type { PreviewHost } from './host.ts';

export function usePhoneDev(id: string, sessionId: string, devices: PhoneDevice[], host: PreviewHost) {
  const [selected, select] = useState<string>();
  const device = devices.find(item => item.id === selected) ?? devices[0];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const requests = useRef(new Set<AbortController>());
  useEffect(() => {
    const pending = requests.current;
    return () => { for (const request of pending) request.abort(); };
  }, []);

  async function send(action: PhoneControl['action'], target?: string) {
    const request = new AbortController();
    requests.current.add(request);
    try { return await host.phoneControl({ id, sessionId, action, target }, request.signal); }
    finally { requests.current.delete(request); }
  }
  async function run(action: PhoneControl['action']) {
    setBusy(true);
    setError('');
    try { await send(action, action === 'openDebugger' ? device?.id : undefined); }
    catch { setError('Could not send the command. Check that Expo Go is connected.'); }
    finally { setBusy(false); }
  }
  async function capture() {
    if (device) return (await send('capture', device.id)).screenshot;
  }
  return { device, select, busy, error, run, capture };
}
