import { useEffect, useRef, useState } from 'react';
import type { AndroidPhoneAction, AndroidPhoneResult } from '../contract.ts';
import type { PreviewHost } from './host.ts';

export function useAndroidPhone(id: string, sessionId: string, host: PreviewHost) {
  const [devices, setDevices] = useState<AndroidPhoneResult['devices']>();
  const [selected, select] = useState<string>();
  const [screen, setScreen] = useState<string>();
  const [logs, setLogs] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const device = devices?.find(phone => phone.id === selected);

  function choose(target?: string) {
    select(target);
    setScreen(undefined);
    setLogs('');
    setError('');
  }

  async function act(action: AndroidPhoneAction) {
    if (pending.current || (action.action !== 'list' && !device)) return;
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setError('');
    try {
      const result = await host.androidPhone({ id, sessionId, ...action,
        ...(action.action !== 'list' && { target: device?.id }) }, request.signal);
      if (request.signal.aborted) return;
      if (result.devices) {
        setDevices(result.devices);
        const active = result.devices.find(item => item.enabled);
        choose(active?.id ?? (result.devices.length === 1 ? result.devices[0]?.id : undefined));
      }
      if (action.action === 'open' || action.action === 'disconnect') {
        choose(device?.id);
        setDevices(devices?.map(item => ({ ...item, enabled: action.action === 'open' && item.id === device?.id })));
      }
      if (result.logs !== undefined) setLogs(result.logs || 'No app logs since opening this preview.');
      if (result.screenshot) setScreen(result.screenshot);
      return result;
    } catch (failure) {
      if (!request.signal.aborted) {
        setScreen(undefined);
        setError(failure instanceof Error ? failure.message : 'Check the Android connection and try again.');
      }
    } finally {
      pending.current = null;
      if (!request.signal.aborted) setBusy(false);
    }
  }
  return { device, devices, choose, screen, logs, error, busy, act };
}

export function useAndroidGesture() {
  const [point, setPoint] = useState({ x: '', y: '', toX: '', toY: '', durationMs: '300' });
  const [text, setText] = useState('');
  const valid = (key: keyof typeof point) => /^\d{1,5}$/.test(point[key]);
  const tap = valid('x') && valid('y') ? { x: Number(point.x), y: Number(point.y) } : undefined;
  const swipe = tap && valid('toX') && valid('toY') && valid('durationMs')
    ? { ...tap, toX: Number(point.toX), toY: Number(point.toY), durationMs: Number(point.durationMs) } : undefined;
  return { point, setPoint, tap, swipe, text, setText };
}
