/**
 * Every engine event proves the stream is alive, even an empty or signature-only thinking delta or a usage
 * report. The inactivity watchdog must measure stream silence, so it is told about each event, not only text.
 *
 * The one exception is the daemon's own `slow_running` notice. The daemon makes it up every 45 s when the
 * engine has been quiet, so counting it would reset the watchdog forever and a silent engine would never end.
 */
export function withStreamLiveness<E>(onProgress: () => void, record: (event: E) => void): (event: E) => void {
  return event => {
    if (!isDaemonNotice(event)) {
      try { onProgress(); } catch { /* a dead watchdog must not lose the event */ }
    }
    record(event);
  };
}

function isDaemonNotice(event: unknown): boolean {
  const payload = (event as { payload?: { type?: unknown } } | null)?.payload;
  return payload?.type === 'slow_running';
}
