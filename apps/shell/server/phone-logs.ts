import { redactSecretShapes } from '@jini-ai/diagnostics/redaction/secrets-only';
import type { PhoneDevice } from '../composition/preview-contract.ts';

type LivePhones = { sessionId: string; devices: PhoneDevice[] };

function clean(raw: string) {
  const { text } = redactSecretShapes({ text: raw, policy: {} });
  return text.replace(/\/(?:Users|home)\/[^/\s]+|[A-Z]:\\Users\\[^\\\s]+/gi, '~').trim();
}

/** Preserve the panel's bounded, redacted exception and stack together, separate from web errors. */
export function phoneRuntimeErrors(live?: LivePhones) {
  return (live?.devices ?? []).flatMap(({ id, platform, diagnostics }) => diagnostics.error
    ? [{ deviceId: id, platform, message: diagnostics.error }] : []);
}

/** Metro output survives shutdown. Device diagnostics belong only to the current live session. */
export function phoneLogsResult(raw: string, status: string, live?: LivePhones) {
  const lines = [clean(raw)];
  const devices = (live?.devices ?? []).map(({ id, platform, name, diagnostics }) => {
    if (diagnostics.logs || diagnostics.error) {
      lines.push(['Phone ' + id + ' (' + platform + ', untrusted app output)', diagnostics.logs, diagnostics.error]
        .filter(Boolean).join('\n'));
    }
    return { id, platform, name: clean(name) };
  });
  return { running: status === 'ready' || status === 'pending', status, sessionId: live?.sessionId, devices,
    logs: lines.filter(Boolean).join('\n') || 'No phone preview output yet. Start the phone preview, then reproduce the problem.' };
}
