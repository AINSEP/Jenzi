import { Button } from '@jini-ai/ui-kit/react';
import type { PhoneDevice } from '../contract.ts';
import { usePhoneDev } from './phone-dev.hooks';
import type { PreviewHost } from './host.ts';
import { PhoneDiagnosticsPanel } from './phone-diagnostics';
import { AndroidPhone } from './android-phone';

const actions = [
  ['toggleElementInspector', 'Element inspector'],
  ['togglePerformanceMonitor', 'Performance monitor'], ['devMenu', 'Open dev menu'],
] as const;
const platform = { ios: 'iOS', android: 'Android', unknown: 'Platform unknown' };

/** Expo dev commands address all clients. Debugging and capture belong to the selected runtime only. */
export function PhoneDev({ id, sessionId, devices, host, clearCache }: {
  id: string; sessionId: string; devices: PhoneDevice[]; host: PreviewHost; clearCache: () => void;
}) {
  const { device, select, busy, error, run, capture } = usePhoneDev(id, sessionId, devices, host);
  return <>
    <div className="phone-share-body">
      <strong>Connected phones</strong>
      {devices.length ? <ul className="phone-share-actions" aria-label="Connected phones">
        {devices.map(item => <li key={item.id}>
          <Button variant={item.id === device?.id ? 'primary' : 'secondary'} onPress={() => select(item.id)}>
            {item.name} · {platform[item.platform]}
          </Button>
        </li>)}
      </ul> : <p>Waiting for Expo Go to connect…</p>}
      <div className="phone-share-actions" role="group" aria-label="Controls for all connected phones">
        <Button variant="secondary" disabled={busy} onPress={() => void run('reload')}>Reload</Button>
        <Button variant="secondary" disabled={busy} onPress={clearCache}>Restart and clear cache</Button>
        {actions.map(([action, label]) =>
          <Button key={action} variant="secondary" disabled={busy} onPress={() => void run(action)}>{label}</Button>)}
      </div>
      {devices.length > 1 && <p>These controls affect all connected phones.</p>}
      {error && <p role="alert">{error}</p>}
    </div>
    {device && <div className="phone-share-body">
      <div className="phone-share-actions">
        <strong>{device.name}</strong>
        <Button variant="secondary" disabled={busy} onPress={() => void run('openDebugger')}>Open dev tools</Button>
      </div>
      <PhoneDiagnosticsPanel key={device.id} id={id} device={device} host={host} capture={capture} />
    </div>}
    <AndroidPhone id={id} sessionId={sessionId} host={host} />
  </>;
}
