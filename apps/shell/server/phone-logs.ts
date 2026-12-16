import { redactSecretShapes } from '@jini-ai/diagnostics/redaction/secrets-only';

/** What workspace.phone_logs returns: the phone preview's Metro output (including errors Expo Go forwards from the phone), redacted. */
export function phoneLogsResult(raw: string, status: string) {
  const { text } = redactSecretShapes({ text: raw, policy: {} });
  const logs = text.replace(/\/Users\/[^/\s]+/g, '~').replace(/\/home\/[^/\s]+/g, '~').trim();
  return { running: status === 'ready' || status === 'pending', status,
    logs: logs || 'No phone preview output yet. Ask the owner to start the phone preview, then reproduce the problem.' };
}
